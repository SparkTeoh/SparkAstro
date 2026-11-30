# 紫微斗数「Supabase 点卡 + Stripe 收款 + Gemini 4 Carbon」上线指南

以下项目和后端接口已全部通过自动化连接并部署完成：
- **Supabase 独立免费项目**：`sparkastro-ziwei`（`mllifyavsiytamdrtueg`，新加坡节点 `ap-southeast-1`）
  - 已建好 5 张表（`ziwei_credit_grants`、`ziwei_redeem_codes`、`ziwei_code_redemptions`、`ziwei_usage_logs`、`ziwei_stripe_orders`）+ 30 天 FIFO 扣点 / 退款 / Stripe 幂等入账函数。体验兑换码不写进仓库，需要时在 SQL Editor 里单独生成（见 `ziwei_credits.sql` 末尾说明）。
- **Stripe 正式收款产品（FINSPARK SDN BHD）**：
  - `RM 10 · 10 次提问包`
  - `RM 20 · 23 次进阶包（送 3 次）`
  - `RM 50 · 65 次深度包（送 15 次）`
  - 已自动创建 3 条 Payment Links 与线上 Webhook（`https://sparkliang.com/api/ziwei/stripe-webhook`），付款完成即自动将对应次数（独立 30 天有效）写入用户钱包。
- **Netlify 环境变量**：除 `GEMINI_API_KEY` 外，其余变量（`SUPABASE_*`、`ZIWEI_SERVER_SECRET`、`STRIPE_WEBHOOK_SECRET`、`STRIPE_LINK_PACK_*`、`GEMINI_MODEL`、`ALLOW_TEST_TOPUP`）均已配置就绪。

---

## 你最后只需要自己补完的 2 个小步骤

### 1. 在 Netlify 填入你的 `GEMINI_API_KEY`
1. 打开 [Google AI Studio](https://aistudio.google.com) → **Get API key** 复制你的 Key（须开启 Pay-as-you-go 计费才能调用 `gemini-4-carbon`）。
2. 打开 Netlify 控制台 → 站点 **`roaring-platypus-9bf8be` (`sparkliang.com`)** → **Project configuration → Environment variables → Add a variable**：
   - Key 填：`GEMINI_API_KEY`
   - Value 填：你的 `AIza...` 密钥（建议勾选 **Contains secret values**）
3. 去 **Deploys → Trigger deploy → Deploy site** 触发一次重新发布即可正式启用站内 AI 直批。

### 2. 在 Supabase 设置邮箱登录回跳地址（强烈建议，约 30 秒）
为了让用户点邮箱里的登录链接直接跳回 `/zhiwei`（而不是默认跳向 localhost）：
1. 打开 Supabase 控制台项目 **`sparkastro-ziwei`** → **Authentication → URL Configuration**：
   - **Site URL** 改为：`https://sparkliang.com/zhiwei`
   - **Redirect URLs** 新增：`https://sparkliang.com/zhiwei`
2. *(可选)* 若你想让邮件正文直接显示 6 位数字验证码而不是只放登录链接，可在 **Authentication → Email Templates → Magic Link** 里加入 `{{ .Token }}`。

---

## 日常怎么人工发兑换码给客户？

如果你想额外送体验码或帮通过 DuitNow QR / WhatsApp 转账的客户手动加次数，随时在 Supabase SQL Editor 运行：

```sql
insert into public.ziwei_redeem_codes (code, credits, valid_days, max_uses, note)
values ('<填入你自己生成的随机兑换码>', 23, 30, 1, '客户陈先生 RM20');
```
