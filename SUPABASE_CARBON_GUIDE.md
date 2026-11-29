# 紫微斗数「Gemini 4 Carbon 直批 + 点卡钱包」上线配置指南

前端、鉴权客户端、30 天点卡 SQL 脚本和 Netlify Edge 流式代理已经全部部署就位。你只需按下面 **4 步** 在 Supabase、Google AI Studio 和 Netlify 后台填入环境变量，整套系统即可上线运行。

---

## 第 1 步：建 Supabase 项目与数据表（约 3 分钟）

1. 登录 https://supabase.com/dashboard ，新建一个免费项目（Region 选 **Singapore**，东南亚延迟最低）。
2. 打开左侧 **SQL Editor → New Query**，把仓库里的 [ziwei_credits.sql](file:///Users/sparkm2pro/Documents/SparkAstro/supabase/ziwei_credits.sql) **整份复制粘贴并点击 Run**。
   - 会自动建好 4 张表：`ziwei_credit_grants`、`ziwei_redeem_codes`、`ziwei_code_redemptions`、`ziwei_usage_logs`，以及 30 天独立过期、FIFO 扣点、失败退款等服务端函数。
   - 同时已经预置了 3 组测试兑换码：`SPARK10`（10次）、`SPARK23`（23次）、`SPARK65`（65次）。
3. **开启登录方式与回调地址**：
   - 打开 **Authentication → URL Configuration**：
     - `Site URL` 填：`https://sparkliang.com/zhiwei`
     - `Redirect URLs` 添加：`https://sparkliang.com/zhiwei`（如需本地调试可再加 `http://localhost:8888/zhiwei`）
   - 打开 **Authentication → Providers**：
     - **Email**：默认已开启（支持 6 位数字验证码 OTP 免密登录；如需在邮件模板里直接显示 6 位数字，可在 `Authentication → Email Templates → Magic Link` 中包含 `{{ .Token }}`）。
     - **Google**（可选但最顺手）：去 Google Cloud Console 创建 OAuth Client ID，回调填 Supabase 提示的 `https://<你的项目ID>.supabase.co/auth/v1/callback`，把 Client ID / Secret 填回 Supabase 的 Google Provider。
4. 在 **Project Settings → API** 复制以下三个值备用：
   - `Project URL`（对应 `SUPABASE_URL`）
   - `anon public` Key（对应 `SUPABASE_ANON_KEY`）
   - `service_role secret` Key（对应 `SUPABASE_SERVICE_ROLE_KEY`，**绝不可暴露到前端**）

---

## 第 2 步：获取 Google `Gemini 4 Carbon` API Key（约 2 分钟）

1. 打开 Google AI Studio（https://aistudio.google.com），用你的主账号登录。
   - 如果你订阅了 Google AI Pro，可在左侧栏点 **"Claim free API credits"** 领取每月赠送的 \$10 USD 开发者额度，并按引导绑定 Cloud 账单（预付账户通常需先小额充值激活）。
2. 在 AI Studio 点击 **Get API key → Create API key**，复制生成的 Key（对应 `GEMINI_API_KEY`）。

---

## 第 3 步：在 Netlify 填入环境变量并重新部署（约 1 分钟）

进入 Netlify 控制台 → 你的站点 → **Site configuration → Environment variables → Add a variable**，添加以下变量：

| 变量名 | 填写内容 | 说明 |
| :--- | :--- | :--- |
| `SUPABASE_URL` | `https://xxxxx.supabase.co` | 第 1 步复制的项目 URL |
| `SUPABASE_ANON_KEY` | `eyJhbG...` | 第 1 步复制的 `anon public` |
| `SUPABASE_SERVICE_ROLE_KEY` | `eyJhbG...` | 第 1 步复制的 `service_role`（仅 Edge Function 使用） |
| `GEMINI_API_KEY` | `AIzaSy...` | 第 2 步生成的 Google API Key |
| `GEMINI_MODEL` | `gemini-4-carbon` | 可不填，默认就是 `gemini-4-carbon` |
| `ALLOW_TEST_TOPUP` | `true` | 内测期设为 `true` 可在钱包一键测试充值；**正式对外接支付时务必改成 `false` 或删掉！** |

填完后在 Netlify **Deploys → Trigger deploy → Deploy site** 触发一次部署即可生效！

---

## 第 4 步：怎么自己发兑换码给付费客户？（在接 Stripe / CHIP 之前）

在还没接自动支付网关之前，如果有客户通过 WhatsApp + DuitNow QR 付款给你（例如 RM 10 / RM 20 / RM 50），你可以随时在 Supabase SQL Editor 跑下面这条 SQL 生成一次性专属兑换码发给他：

```sql
insert into public.ziwei_redeem_codes (code, credits, valid_days, max_uses, note)
values ('SL-883920', 23, 30, 1, '客户陈先生 RM20');
```

等后续要接 **Stripe** 或 **CHIP / Billplz** 自动收款时，只要在支付成功的 Webhook 回调里调用数据库现成的 `ziwei_grant_pack(user_id, pack_id, credits, 'stripe')` 函数即可无缝入账。
