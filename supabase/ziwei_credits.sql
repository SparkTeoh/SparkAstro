-- ============================================================================
-- SparkAstro / 紫微斗数 Gemini 4 Carbon 点卡账本数据库脚本
-- 运行方式：在 Supabase Dashboard -> SQL Editor 中整份粘贴并 Run
-- 特点：
--   1. 只存用户点数批次、兑换码与扣点流水，绝不存储生辰八字与对话内容
--   2. 每笔充值/兑换独立 30 天有效期，过期自动失效（不顺延旧批次）
--   3. FIFO 优先扣除最快到期的有效批次；所有写操作严格限制为 service_role
-- ============================================================================

create table if not exists public.ziwei_credit_grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  pack_id text not null,
  source text not null default 'redeem',
  credits_total int not null check (credits_total > 0),
  credits_remaining int not null check (credits_remaining >= 0 and credits_remaining <= credits_total),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_ziwei_grants_user_active
  on public.ziwei_credit_grants (user_id, expires_at asc)
  where credits_remaining > 0;

create table if not exists public.ziwei_redeem_codes (
  code text primary key,
  credits int not null check (credits > 0),
  valid_days int not null default 30 check (valid_days > 0),
  max_uses int not null default 1 check (max_uses > 0),
  used_count int not null default 0 check (used_count >= 0),
  active boolean not null default true,
  expires_at timestamptz,
  note text,
  created_at timestamptz not null default now()
);

create table if not exists public.ziwei_code_redemptions (
  code text not null references public.ziwei_redeem_codes(code) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  grant_id uuid not null references public.ziwei_credit_grants(id) on delete cascade,
  redeemed_at timestamptz not null default now(),
  primary key (code, user_id)
);

create table if not exists public.ziwei_usage_logs (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  grant_id uuid references public.ziwei_credit_grants(id) on delete set null,
  delta int not null,
  model text not null default 'gemini-4-carbon',
  reason text not null,
  created_at timestamptz not null default now()
);

alter table public.ziwei_credit_grants enable row level security;
alter table public.ziwei_redeem_codes enable row level security;
alter table public.ziwei_code_redemptions enable row level security;
alter table public.ziwei_usage_logs enable row level security;

drop policy if exists "users can read own grants" on public.ziwei_credit_grants;
create policy "users can read own grants"
  on public.ziwei_credit_grants for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "users can read own redemptions" on public.ziwei_code_redemptions;
create policy "users can read own redemptions"
  on public.ziwei_code_redemptions for select
  to authenticated
  using (auth.uid() = user_id);

-- 1) 查询有效钱包（仅统计未过期且剩余 > 0 的批次）
create or replace function public.ziwei_get_wallet(p_user_id uuid)
returns jsonb
language sql
security definer
set search_path = public
as $$
  with active as (
    select
      id,
      pack_id as "packId",
      credits_total as total,
      credits_remaining as remaining,
      expires_at as "expiresAt"
    from public.ziwei_credit_grants
    where user_id = p_user_id
      and credits_remaining > 0
      and expires_at > now()
    order by expires_at asc, created_at asc
  )
  select jsonb_build_object(
    'balance', coalesce((select sum(remaining)::int from active), 0),
    'grants', coalesce((select jsonb_agg(to_jsonb(active.*)) from active), '[]'::jsonb)
  );
$$;

-- 2) FIFO 原子扣减 1 次（优先扣最快到期的未过期批次）
create or replace function public.ziwei_consume_credit(p_user_id uuid, p_model text default 'gemini-4-carbon')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_grant_id uuid;
  v_balance int;
begin
  select id into v_grant_id
  from public.ziwei_credit_grants
  where user_id = p_user_id
    and credits_remaining > 0
    and expires_at > now()
  order by expires_at asc, created_at asc
  for update skip locked
  limit 1;

  if v_grant_id is null then
    return jsonb_build_object('ok', false, 'error', 'insufficient_credits', 'remaining', 0);
  end if;

  update public.ziwei_credit_grants
  set credits_remaining = credits_remaining - 1
  where id = v_grant_id;

  insert into public.ziwei_usage_logs (user_id, grant_id, delta, model, reason)
  values (p_user_id, v_grant_id, -1, coalesce(p_model, 'gemini-4-carbon'), 'chat_turn');

  select coalesce(sum(credits_remaining)::int, 0) into v_balance
  from public.ziwei_credit_grants
  where user_id = p_user_id
    and credits_remaining > 0
    and expires_at > now();

  return jsonb_build_object('ok', true, 'grant_id', v_grant_id, 'remaining', v_balance);
end;
$$;

-- 3) 失败自动退还 1 次（原批次恢复，上限不超过 credits_total）
create or replace function public.ziwei_refund_credit(p_grant_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.ziwei_credit_grants
  set credits_remaining = least(credits_total, credits_remaining + 1)
  where id = p_grant_id
    and user_id = p_user_id;

  insert into public.ziwei_usage_logs (user_id, grant_id, delta, reason)
  values (p_user_id, p_grant_id, 1, 'upstream_error_refund');

  return jsonb_build_object('ok', true);
end;
$$;

-- 4) 兑换码充值（独立 30 天有效期，不顺延旧点数；同一用户同一码限领 1 次）
create or replace function public.ziwei_redeem_code(p_user_id uuid, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean text := upper(trim(coalesce(p_code, '')));
  v_row public.ziwei_redeem_codes%rowtype;
  v_grant_id uuid;
begin
  if v_clean = '' then
    return jsonb_build_object('ok', false, 'message', '请输入有效的兑换码');
  end if;

  select * into v_row
  from public.ziwei_redeem_codes
  where code = v_clean
  for update;

  if not found or not v_row.active then
    return jsonb_build_object('ok', false, 'message', '兑换码不存在或已停用');
  end if;

  if v_row.expires_at is not null and v_row.expires_at <= now() then
    return jsonb_build_object('ok', false, 'message', '该兑换码已过期');
  end if;

  if v_row.used_count >= v_row.max_uses then
    return jsonb_build_object('ok', false, 'message', '该兑换码已被领完');
  end if;

  if exists (
    select 1 from public.ziwei_code_redemptions
    where code = v_clean and user_id = p_user_id
  ) then
    return jsonb_build_object('ok', false, 'message', '你已使用过该兑换码');
  end if;

  insert into public.ziwei_credit_grants (user_id, pack_id, source, credits_total, credits_remaining, expires_at)
  values (
    p_user_id,
    'redeem:' || v_clean,
    'redeem',
    v_row.credits,
    v_row.credits,
    now() + make_interval(days => v_row.valid_days)
  )
  returning id into v_grant_id;

  insert into public.ziwei_code_redemptions (code, user_id, grant_id)
  values (v_clean, p_user_id, v_grant_id);

  update public.ziwei_redeem_codes
  set used_count = used_count + 1
  where code = v_clean;

  insert into public.ziwei_usage_logs (user_id, grant_id, delta, reason)
  values (p_user_id, v_grant_id, v_row.credits, 'redeem:' || v_clean);

  return jsonb_build_object(
    'ok', true,
    'credits_added', v_row.credits,
    'message', format('成功兑换 %s 次（有效期 %s 天）', v_row.credits, v_row.valid_days)
  );
end;
$$;

-- 5) 配套充值入账（供测试充值及后续 Stripe / CHIP Webhook 调用；独立 30 天过期）
create or replace function public.ziwei_grant_pack(
  p_user_id uuid,
  p_pack_id text,
  p_credits int,
  p_source text default 'test'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_grant_id uuid;
begin
  if p_credits is null or p_credits <= 0 then
    return jsonb_build_object('ok', false, 'error', 'invalid_credits');
  end if;

  insert into public.ziwei_credit_grants (user_id, pack_id, source, credits_total, credits_remaining, expires_at)
  values (
    p_user_id,
    p_pack_id,
    coalesce(p_source, 'test'),
    p_credits,
    p_credits,
    now() + interval '30 days'
  )
  returning id into v_grant_id;

  insert into public.ziwei_usage_logs (user_id, grant_id, delta, reason)
  values (p_user_id, v_grant_id, p_credits, 'grant:' || coalesce(p_source, 'test') || ':' || p_pack_id);

  return jsonb_build_object('ok', true, 'grant_id', v_grant_id, 'credits_added', p_credits);
end;
$$;

-- 收紧权限：仅允许服务端 service_role 调用全部 RPC，禁止浏览器 anon/authenticated 直接篡改点数
revoke all on function public.ziwei_get_wallet(uuid) from public, anon, authenticated;
revoke all on function public.ziwei_consume_credit(uuid, text) from public, anon, authenticated;
revoke all on function public.ziwei_refund_credit(uuid, uuid) from public, anon, authenticated;
revoke all on function public.ziwei_redeem_code(uuid, text) from public, anon, authenticated;
revoke all on function public.ziwei_grant_pack(uuid, text, int, text) from public, anon, authenticated;

grant execute on function public.ziwei_get_wallet(uuid) to service_role;
grant execute on function public.ziwei_consume_credit(uuid, text) to service_role;
grant execute on function public.ziwei_refund_credit(uuid, uuid) to service_role;
grant execute on function public.ziwei_redeem_code(uuid, text) to service_role;
grant execute on function public.ziwei_grant_pack(uuid, text, int, text) to service_role;

-- 预置 3 个测试/体验兑换码（上线后可随时在表里改 max_uses 或停用）
insert into public.ziwei_redeem_codes (code, credits, valid_days, max_uses, note)
values
  ('SPARK10', 10, 30, 50, '10次体验兑换码（RM 10 档）'),
  ('SPARK23', 23, 30, 50, '23次进阶兑换码（RM 20 送 3 档）'),
  ('SPARK65', 65, 30, 20, '65次深度兑换码（RM 50 送 15 档）')
on conflict (code) do nothing;
