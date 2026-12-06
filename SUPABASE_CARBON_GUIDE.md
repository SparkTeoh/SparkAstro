# 紫微斗数「Supabase 点卡 + Stripe 收款 + Gemini 4 Carbon」上线指南

以下项目和后端接口已全部通过自动化连接并部署完成：
- **Supabase 独立免费项目**：`sparkastro-ziwei`（`mllifyavsiytamdrtueg`，新加坡节点 `ap-southeast-1`）
  - 已建好 5 张表（`ziwei_credit_grants`、`ziwei_redeem_codes`、`ziwei_code_redemptions`、`ziwei_usage_logs`、`ziwei_stripe_orders`）+ 30 天 FIFO 扣点 / 退款 / Stripe 幂等入账函数。体验兑换码不写进仓库，需要时在 SQL Editor 里单独生成（见 `ziwei_credits.sql` 末尾说明）。
- **Stripe 正式收款产品（FINSPARK SDN BHD）**：
  - `RM 10 · 10 次提问包`
  - `RM 20 · 23 次进阶包（送 3 次）`
  - `RM 50 · 65 次深度包（送 15 次）`
  - 已自动创建 3 条 Payment Links 与线上 Webhook（`https://sparkliang.com/api/ziwei/stripe-webhook`），付款完成即自动将对应次数（独立 30 天有效）写入用户钱包。
- **会员登录（Twilio WhatsApp OTP）**：通过 Supabase **`sparkastro-ziwei` → Authentication → Auth Hooks (Send SMS Hook)** 对接本站 `/api/ziwei/sms-hook`，由 Edge Function 直接调用 Twilio Messages API 发送已批准的 WhatsApp Authentication 模板（绕过 Supabase 内置驱动的 `20422` 参数缺陷），前端仅展示 WhatsApp 手机号验证码登录（含 `+60` / `+65` 等区号自动格式化及 60 秒防刷冷却）。
- **Netlify 环境变量**：全部必需变量（`GEMINI_API_KEY`、`SUPABASE_*`、`ZIWEI_SERVER_SECRET`、`STRIPE_WEBHOOK_SECRET`、`STRIPE_LINK_PACK_*`、`GEMINI_MODEL`、`ALLOW_TEST_TOPUP`、`TWILIO_ACCOUNT_SID`、`TWILIO_AUTH_TOKEN`、`TWILIO_WHATSAPP_FROM`、`TWILIO_CONTENT_SID`、`SEND_SMS_HOOK_SECRET`）均已配置并生效。
- **全屏 ChatGPT 级直批工作台 & 双人合盘 & 历史记录存储**：
  - 支持中途切换排盘视角（大运全景 / 年度12流月 / 未来3～5年 / 时辰定盘）而保留完整上下文，支持「➕ 加人合盘 / 直接粘贴本网命盘自动识别」，单人或双人提问统一扣 1 次。
  - **记录存储双选**：默认「📱 本地存（首选）」（仅存浏览器 `localStorage`，零后台留存）；已登录 WhatsApp 账号的用户可自选切换「☁️ 云端同步」，由 `/api/ziwei/threads` 基于 Netlify Blobs（`ziwei-chat-threads`，`ap-southeast-1` 强一致性存储，不占用 Supabase 500MB 数据库额度）按 `user.id` 隔离读写与删除。

---

## 日常怎么人工发兑换码给客户？

如果你想额外送体验码或帮通过 DuitNow QR / WhatsApp 转账的客户手动加次数，随时在 Supabase SQL Editor 运行：

```sql
insert into public.ziwei_redeem_codes (code, credits, valid_days, max_uses, note)
values ('<填入你自己生成的随机兑换码>', 23, 30, 1, '客户陈先生 RM20');
```
