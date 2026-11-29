-- ============================================================================
-- SparkAstro / 紫微斗数 Gemini 4 Carbon 点卡账本与 Stripe 自动入账脚本
-- 特点：
--   1. 只存用户点数批次、兑换码、Stripe 订单幂等记录与扣点流水，绝不存储生辰八字与对话内容
--   2. 每笔购买/兑换独立 30 天有效期，过期自动失效（不顺延旧批次）
--   3. FIFO 优先扣除最快到期的有效批次；写操作通过 service_role 或 private.check_server_secret 双重鉴权
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.ziwei_config (
  key text primary key,
  secret_sha256 text not null,
  updated_at timestamptz not null default now()
);

insert into private.ziwei_config (key, secret_sha256)
values ('server_secret', 'REPLACE_WITH_SHA256_HEX_OF_ZIWEI_SERVER_SECRET')
on conflict (key) do nothing;

create or replace function private.check_server_secret(p_secret text)
returns void
language plpgsql
security definer
set search_path = private, extensions
as $$
declare
  v_expected text;
begin
  if (select auth.role()) = 'service_role' then
    return;
  end if;

  select secret_sha256 into v_expected
  from private.ziwei_config
  where key = 'server_secret';

  if v_expected is null
     or v_expected = 'REPLACE_WITH_SHA256_HEX_OF_ZIWEI_SERVER_SECRET'
     or encode(extensions.digest(coalesce(p_secret, ''), 'sha256'), 'hex') <> v_expected then
    raise exception 'unauthorized_server_call' using errcode = '42501';
  end if;
end;
$$;

revoke all on function private.check_server_secret(text) from public, anon, authenticated;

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

create index if not exists idx_ziwei_redemptions_user on public.ziwei_code_redemptions (user_id);
create index if not exists idx_ziwei_redemptions_grant on public.ziwei_code_redemptions (grant_id);

create table if not exists public.ziwei_usage_logs (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  grant_id uuid references public.ziwei_credit_grants(id) on delete set null,
  delta int not null,
  model text not null default 'gemini-4-carbon',
  reason text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_ziwei_usage_logs_user on public.ziwei_usage_logs (user_id);
create index if not exists idx_ziwei_usage_logs_grant on public.ziwei_usage_logs (grant_id);

create table if not exists public.ziwei_stripe_orders (
  session_id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  pack_id text not null,
  credits int not null check (credits > 0),
  amount_total int not null default 0,
  currency text not null default 'myr',
  grant_id uuid not null references public.ziwei_credit_grants(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists idx_ziwei_stripe_orders_user on public.ziwei_stripe_orders (user_id);
create index if not exists idx_ziwei_stripe_orders_grant on public.ziwei_stripe_orders (grant_id);

alter table public.ziwei_credit_grants enable row level security;
alter table public.ziwei_redeem_codes enable row level security;
alter table public.ziwei_code_redemptions enable row level security;
alter table public.ziwei_usage_logs enable row level security;
alter table public.ziwei_stripe_orders enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'ziwei_credit_grants' and policyname = 'users can read own grants'
  ) then
    create policy "users can read own grants"
      on public.ziwei_credit_grants for select
      to authenticated
      using ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'ziwei_code_redemptions' and policyname = 'users can read own redemptions'
  ) then
    create policy "users can read own redemptions"
      on public.ziwei_code_redemptions for select
      to authenticated
      using ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'ziwei_stripe_orders' and policyname = 'users can read own stripe orders'
  ) then
    create policy "users can read own stripe orders"
      on public.ziwei_stripe_orders for select
      to authenticated
      using ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'ziwei_usage_logs' and policyname = 'users can read own usage logs'
  ) then
    create policy "users can read own usage logs"
      on public.ziwei_usage_logs for select
      to authenticated
      using ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'ziwei_redeem_codes' and policyname = 'no direct public access to redeem codes'
  ) then
    create policy "no direct public access to redeem codes"
      on public.ziwei_redeem_codes for select
      to anon, authenticated
      using (false);
  end if;
end
$$;

-- 0) 轻量心跳（防止免费库长期无访问休眠）
create or replace function public.ziwei_ping()
returns jsonb
language sql
security invoker
set search_path = public
as $$
  select jsonb_build_object('ok', true, 'ts', now());
$$;

-- 1) 查询有效钱包（仅统计未过期且剩余 > 0 的批次）
create or replace function public.ziwei_get_wallet(
  p_user_id uuid,
  p_server_secret text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  perform private.check_server_secret(p_server_secret);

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
  ) into v_result;

  return v_result;
end;
$$;

-- 2) FIFO 原子扣减 1 次（优先扣最快到期的未过期批次）
create or replace function public.ziwei_consume_credit(
  p_user_id uuid,
  p_model text default 'gemini-4-carbon',
  p_server_secret text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_grant_id uuid;
  v_balance int;
begin
  perform private.check_server_secret(p_server_secret);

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
create or replace function public.ziwei_refund_credit(
  p_grant_id uuid,
  p_user_id uuid,
  p_server_secret text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.check_server_secret(p_server_secret);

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
create or replace function public.ziwei_redeem_code(
  p_user_id uuid,
  p_code text,
  p_server_secret text default null
)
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
  perform private.check_server_secret(p_server_secret);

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

-- 5) 配套充值入账（供测试充值及人工发放；独立 30 天过期）
create or replace function public.ziwei_grant_pack(
  p_user_id uuid,
  p_pack_id text,
  p_credits int,
  p_source text default 'test',
  p_server_secret text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_grant_id uuid;
begin
  perform private.check_server_secret(p_server_secret);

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

-- 6) Stripe Checkout Webhook 幂等入账（独立 30 天过期，事务锁防并发重复回调）
create or replace function public.ziwei_grant_stripe_payment(
  p_session_id text,
  p_pack_id text,
  p_credits int,
  p_user_id uuid default null,
  p_customer_email text default null,
  p_amount_total int default 0,
  p_currency text default 'myr',
  p_server_secret text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := p_user_id;
  v_grant_id uuid;
begin
  perform private.check_server_secret(p_server_secret);

  if coalesce(trim(p_session_id), '') = '' or p_credits is null or p_credits <= 0 then
    return jsonb_build_object('ok', false, 'error', 'invalid_payment_payload');
  end if;

  perform pg_advisory_xact_lock(hashtext(p_session_id));

  if exists (select 1 from public.ziwei_stripe_orders where session_id = p_session_id) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  if v_uid is null and coalesce(trim(p_customer_email), '') <> '' then
    select id into v_uid
    from auth.users
    where lower(email) = lower(trim(p_customer_email))
    order by created_at asc
    limit 1;
  end if;

  if v_uid is null or not exists (select 1 from auth.users where id = v_uid) then
    return jsonb_build_object('ok', false, 'error', 'user_not_found');
  end if;

  insert into public.ziwei_credit_grants (user_id, pack_id, source, credits_total, credits_remaining, expires_at)
  values (
    v_uid,
    p_pack_id,
    'stripe',
    p_credits,
    p_credits,
    now() + interval '30 days'
  )
  returning id into v_grant_id;

  insert into public.ziwei_stripe_orders (session_id, user_id, pack_id, credits, amount_total, currency, grant_id)
  values (p_session_id, v_uid, p_pack_id, p_credits, coalesce(p_amount_total, 0), coalesce(p_currency, 'myr'), v_grant_id);

  insert into public.ziwei_usage_logs (user_id, grant_id, delta, reason)
  values (v_uid, v_grant_id, p_credits, 'stripe:' || p_session_id);

  return jsonb_build_object('ok', true, 'duplicate', false, 'grant_id', v_grant_id, 'credits_added', p_credits);
end;
$$;

-- 允许 Edge Function 经 anon/service_role 调用 RPC，由 private.check_server_secret 校验密钥
grant execute on function public.ziwei_ping() to anon, authenticated, service_role;
grant execute on function public.ziwei_get_wallet(uuid, text) to anon, authenticated, service_role;
grant execute on function public.ziwei_consume_credit(uuid, text, text) to anon, authenticated, service_role;
grant execute on function public.ziwei_refund_credit(uuid, uuid, text) to anon, authenticated, service_role;
grant execute on function public.ziwei_redeem_code(uuid, text, text) to anon, authenticated, service_role;
grant execute on function public.ziwei_grant_pack(uuid, text, int, text, text) to anon, authenticated, service_role;
grant execute on function public.ziwei_grant_stripe_payment(text, text, int, uuid, text, int, text, text) to anon, authenticated, service_role;

-- 预置 3 个测试/体验兑换码（上线后可随时在表里改 max_uses 或停用）
insert into public.ziwei_redeem_codes (code, credits, valid_days, max_uses, note)
values
  ('SPARK10', 10, 30, 50, '10次体验兑换码（RM 10 档）'),
  ('SPARK23', 23, 30, 50, '23次进阶兑换码（RM 20 送 3 档）'),
  ('SPARK65', 65, 30, 20, '65次深度兑换码（RM 50 送 15 档）')
on conflict (code) do nothing;
