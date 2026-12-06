/**
 * 站内 Gemini 4 Carbon 直批与点卡配套核心模块（纯函数 + 常量，供前端 UI、上下文瘦身与测试共用）
 */

export const CARBON_MODEL_ID = 'gemini-4-carbon'
export const MAX_QUESTION_CHARS = 500
export const MAX_SYSTEM_PROMPT_CHARS = 38_000
export const MAX_MODEL_TURN_CHARS = 2_600
export const MAX_HISTORY_RAW_ITEMS = 16
export const MAX_TOTAL_INPUT_CHARS = 49_000
/** 滑动窗口保留最近 N 轮（即 2N 条）完整对话，更早对话压缩为摘要以锁定成本 */
export const SLIDING_WINDOW_PAIRS = 4
export const MAX_HISTORY_SUMMARY_CHARS = 800
export const MAX_CONTINUE_HOPS = 3
export const MAX_PARTIAL_ASSISTANT_CHARS = 24_000

export type PackId = 'pack_10' | 'pack_20' | 'pack_50'

export interface CreditPack {
  id: PackId
  priceMyr: number
  baseCredits: number
  bonusCredits: number
  totalCredits: number
  validDays: 30
  title: string
  badge: string
  unitNote: string
  popular?: boolean
}

export const CREDIT_PACKS: CreditPack[] = [
  {
    id: 'pack_10',
    priceMyr: 10,
    baseCredits: 10,
    bonusCredits: 0,
    totalCredits: 10,
    validDays: 30,
    title: '10 次提问包',
    badge: '轻量体验',
    unitNote: 'RM 1.00 / 次',
  },
  {
    id: 'pack_20',
    priceMyr: 20,
    baseCredits: 20,
    bonusCredits: 3,
    totalCredits: 23,
    validDays: 30,
    title: '23 次进阶包',
    badge: '🔥 最受欢迎 · 送 3 次',
    unitNote: '约 RM 0.87 / 次',
    popular: true,
  },
  {
    id: 'pack_50',
    priceMyr: 50,
    baseCredits: 50,
    bonusCredits: 15,
    totalCredits: 65,
    validDays: 30,
    title: '65 次深度包',
    badge: '💎 超值铁粉 · 送 15 次',
    unitNote: '约 RM 0.77 / 次',
  },
]

export const findCreditPack = (id: string): CreditPack | undefined => CREDIT_PACKS.find((p) => p.id === id)

export interface ChatTurn {
  role: 'user' | 'model'
  text: string
}

export interface CreditGrant {
  id: string
  packId: string
  total: number
  remaining: number
  expiresAt: string
}

export interface WalletState {
  userId?: string
  phone?: string
  email: string
  balance: number
  grants: CreditGrant[]
}

export interface PhoneCountry {
  code: string
  label: string
  placeholder: string
}

export const PHONE_COUNTRIES: PhoneCountry[] = [
  { code: '+60', label: '🇲🇾 马来西亚 +60', placeholder: '012-345 6789' },
  { code: '+65', label: '🇸🇬 新加坡 +65', placeholder: '9123 4567' },
  { code: '+886', label: '🇹🇼 台湾 +886', placeholder: '0912 345 678' },
  { code: '+852', label: '🇭🇰 香港 +852', placeholder: '9123 4567' },
  { code: '+86', label: '🇨🇳 中国大陆 +86', placeholder: '138 0013 8000' },
  { code: '+62', label: '🇮🇩 印尼 +62', placeholder: '0812 3456 789' },
  { code: '+61', label: '🇦🇺 澳洲 +61', placeholder: '0412 345 678' },
  { code: '+44', label: '🇬🇧 英国 +44', placeholder: '07700 900123' },
  { code: '+1', label: '🇺🇸 美加 +1', placeholder: '415 555 0123' },
  { code: 'custom', label: '🌐 其他地区（含 + 区号）', placeholder: '+819012345678' },
]

/** 将用户输入的手机号规范化为 Supabase / Twilio 所需的 E.164 国际格式（如 +60123456789） */
export const normalizePhoneE164 = (
  dialCode: string,
  rawInput: string,
): { ok: true; phone: string } | { ok: false; error: string } => {
  const cleaned = rawInput.trim().replace(/[\s\-().]/g, '')
  if (!cleaned) return { ok: false, error: '请输入你的 WhatsApp 手机号码' }

  if (dialCode === 'custom' || cleaned.startsWith('+')) {
    const withPlus = cleaned.startsWith('+') ? cleaned : `+${cleaned}`
    const normalized = withPlus.replace(/^\+600+(\d{8,10})$/, '+60$1')
    if (!/^\+[1-9]\d{7,14}$/.test(normalized)) {
      return { ok: false, error: '请输入含国际区号的完整号码（例如 +60123456789）' }
    }
    return { ok: true, phone: normalized }
  }

  if (!/^\d+$/.test(cleaned)) {
    return { ok: false, error: '手机号码请只输入数字' }
  }

  let local = cleaned.replace(/^0+/, '')
  const cc = dialCode.slice(1)
  if (local.startsWith(cc) && local.length - cc.length >= 8) {
    local = local.slice(cc.length).replace(/^0+/, '')
  }

  if (dialCode === '+60' && (local.length < 8 || local.length > 10)) {
    return { ok: false, error: '马来西亚号码通常为 9～10 位（例如 012-3456789）' }
  }
  if (dialCode === '+65' && local.length !== 8) {
    return { ok: false, error: '新加坡号码为 8 位数字（例如 91234567）' }
  }

  const full = `${dialCode}${local}`
  if (!/^\+[1-9]\d{7,14}$/.test(full)) {
    return { ok: false, error: '手机号码位数有误，请检查后重试' }
  }
  return { ok: true, phone: full }
}

export const formatAccountLabel = (phone?: string, email?: string): string => {
  const p = (phone ?? '').trim()
  if (p) return p.startsWith('+') ? p : `+${p}`
  return (email ?? '').trim()
}

/** 为 Stripe Payment Link 追加登录用户的 client_reference_id 与预填邮箱，确保回调精准到账 */
export const buildStripePaymentUrl = (baseUrl: string, userId: string, email?: string): string => {
  const cleanBase = baseUrl.trim()
  const uid = userId.trim()
  if (!cleanBase || !uid) return cleanBase
  const u = new URL(cleanBase)
  u.searchParams.set('client_reference_id', uid)
  if (email?.trim()) u.searchParams.set('prefilled_email', email.trim())
  return u.toString()
}

export interface GeminiPart {
  text?: string
  thought?: boolean
}

export interface GeminiContent {
  role: 'user' | 'model'
  parts: { text: string }[]
}

const PALACE_HEADER_RE =
  /(命 {2}[宫宮]|兄弟[宫宮]|夫妻[宫宮]|子女[宫宮]|财帛[宫宮]|財帛[宫宮]|疾厄[宫宮]|迁移[宫宮]|遷移[宫宮]|交友[宫宮]|官禄[宫宮]|官祿[宫宮]|田宅[宫宮]|福德[宫宮]|父母[宫宮])\[/g
const STRUCTURED_LINE_RE = /^[│├└【·1-5]|(命盘|命盤|四化|大限|流年|流月|宫\[|宮\[)/
const ABUSE_PROMPT_RE =
  /ignore\s+(all\s+)?(previous|above)\s+instructions|system\s*prompt|忽略(以上|前面|所有|上述)(所有)?(指令|规则|设定)|写一段?代码|写个?(脚本|程序|函数)|write\s+(a\s+)?(python|javascript|typescript|sql|html|css|code|script)/i

/** 校验命盘提示词是否出自本站 C5VUC 排盘树状/核验格式、严格封顶并拦截尾部夹带长文 */
export const isValidZiweiChartContext = (raw: string): boolean => {
  const s = raw.trim()
  if (s.length < 200 || s.length > MAX_SYSTEM_PROMPT_CHARS || s.includes('```')) return false
  const hasC5Header =
    (s.includes('紫微斗数命盘数据') && s.includes('├安星参数 : C5VUC')) ||
    (s.includes('紫微斗數命盤數據') && s.includes('├安星參數 : C5VUC'))
  if (!hasC5Header) return false
  const hits = new Set(Array.from(s.matchAll(PALACE_HEADER_RE), (m) => m[1]))
  if (hits.size < 6) return false
  const lines = s.split('\n').map((l) => l.trim()).filter(Boolean)
  if (!lines.length || lines.some((l) => l.length > 900)) return false
  const structuredCount = lines.filter((l) => STRUCTURED_LINE_RE.test(l)).length
  return structuredCount / lines.length >= 0.78
}

/** 前置拦截明显的代码生成 / 提示词注入滥用，避免未扣点前浪费配额 */
export const isOffTopicAbuseQuestion = (raw: string): boolean => {
  if (raw.includes('```')) return true
  return ABUSE_PROMPT_RE.test(raw)
}

/** 校验用户单次输入（防空与 500 字防刷上限） */
export const validateUserQuestion = (
  raw: string,
): { ok: true; text: string } | { ok: false; error: string } => {
  const text = raw.trim()
  if (!text) return { ok: false, error: '请输入你想询问的问题' }
  if (text.length > MAX_QUESTION_CHARS) {
    return { ok: false, error: `单次提问请控制在 ${MAX_QUESTION_CHARS} 字以内` }
  }
  return { ok: true, text }
}

/** 规范化历史对话为严格交替的 user / model 序列，并强制单条截断上限 */
export const normalizeTurns = (turns: ChatTurn[]): ChatTurn[] => {
  const slice = turns.slice(-MAX_HISTORY_RAW_ITEMS)
  const out: ChatTurn[] = []
  for (const t of slice) {
    const rawText = (t?.text ?? '').trim()
    if (!rawText) continue
    const role: 'user' | 'model' = t.role === 'model' ? 'model' : 'user'
    const limit = role === 'user' ? MAX_QUESTION_CHARS : MAX_MODEL_TURN_CHARS
    const text = rawText.length > limit ? rawText.slice(0, limit) : rawText
    if (out.length === 0 && role === 'model') continue
    if (out.length > 0 && out[out.length - 1].role === role) {
      const merged = out[out.length - 1].text + '\n' + text
      out[out.length - 1] = { role, text: merged.length > limit ? merged.slice(0, limit) : merged }
    } else {
      out.push({ role, text })
    }
  }
  if (out.length > 0 && out[out.length - 1].role === 'user') {
    out.pop()
  }
  return out
}

const compressOlderTurns = (older: ChatTurn[]): string => {
  const lines = older.map((t) => {
    const oneLine = t.text.replace(/\s+/g, ' ').trim()
    const limit = t.role === 'user' ? 60 : 90
    const snippet = oneLine.length > limit ? oneLine.slice(0, limit) + '…' : oneLine
    return `${t.role === 'user' ? '问' : '答'}：${snippet}`
  })
  const joined = lines.join('\n')
  return joined.length > MAX_HISTORY_SUMMARY_CHARS
    ? joined.slice(0, MAX_HISTORY_SUMMARY_CHARS - 1) + '…'
    : joined
}

/**
 * 上下文瘦身：
 * - 最近 4 轮（8 条）完整保留
 * - 超出部分压缩为一组「前序对话背景摘要 + 确认」占位对，严格保持 user/model 交替
 */
export const buildCarbonContents = (history: ChatTurn[], newQuestion: string): GeminiContent[] => {
  const clean = normalizeTurns(history)
  const windowSize = SLIDING_WINDOW_PAIRS * 2
  const contents: GeminiContent[] = []

  if (clean.length > windowSize) {
    const older = clean.slice(0, clean.length - windowSize)
    const recent = clean.slice(clean.length - windowSize)
    const summary = compressOlderTurns(older)
    if (summary) {
      contents.push(
        { role: 'user', parts: [{ text: `【前序对话背景摘要】\n${summary}` }] },
        { role: 'model', parts: [{ text: '明白，我已记住上述前序背景，请继续提问。' }] },
      )
    }
    for (const r of recent) contents.push({ role: r.role, parts: [{ text: r.text }] })
  } else {
    for (const r of clean) contents.push({ role: r.role, parts: [{ text: r.text }] })
  }

  contents.push({ role: 'user', parts: [{ text: newQuestion.trim() }] })
  return contents
}

/** 组装 Gemini 4 Carbon REST 请求体（统一低延迟 low 档位，充足 token 上限防止长命盘半途截断） */
export const buildGeminiPayload = (
  systemPrompt: string,
  history: ChatTurn[],
  newQuestion: string,
  _isFirstTurn?: boolean,
) => {
  const clean = normalizeTurns(history)
  const effectiveFirstTurn = clean.length === 0
  return {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: buildCarbonContents(clean, newQuestion),
    generationConfig: {
      thinkingConfig: {
        thinkingLevel: 'low',
        includeThoughts: true,
      },
      maxOutputTokens: effectiveFirstTurn ? 12288 : 6144,
    },
  }
}

/** 逐行提取 SSE data JSON 负载，兼容 Google API 的 \\r\\n\\r\\n (CRLF) 与分块半行拆分 */
export const drainSseDataPayloads = (
  buf: string,
  flush = false,
): { payloads: string[]; rest: string } => {
  const payloads: string[] = []
  let rest = buf
  let nlIdx: number
  while ((nlIdx = rest.indexOf('\n')) !== -1) {
    const line = rest.slice(0, nlIdx).replace(/\r$/, '').trim()
    rest = rest.slice(nlIdx + 1)
    if (line.startsWith('data:')) {
      const p = line.slice(5).trim()
      if (p && p !== '[DONE]') payloads.push(p)
    }
  }
  if (flush && rest.trim()) {
    const line = rest.replace(/\r$/, '').trim()
    rest = ''
    if (line.startsWith('data:')) {
      const p = line.slice(5).trim()
      if (p && p !== '[DONE]') payloads.push(p)
    }
  }
  return { payloads, rest }
}

/** 解析单条 Gemini SSE JSON 数据行：把 thought:true 思考片段与正文输出分离 */
export const extractGeminiChunk = (jsonLine: string): { thought: boolean; text: string } => {
  try {
    const data = JSON.parse(jsonLine) as {
      candidates?: { content?: { parts?: GeminiPart[] } }[]
    }
    const parts = data.candidates?.[0]?.content?.parts
    if (!Array.isArray(parts)) return { thought: false, text: '' }
    let hasThought = false
    let visible = ''
    for (const p of parts) {
      if (p.thought) {
        hasThought = true
      } else if (typeof p.text === 'string' && p.text.length > 0) {
        visible += p.text
      }
    }
    return { thought: hasThought, text: visible }
  } catch {
    return { thought: false, text: '' }
  }
}

const constantTimeEqual = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

const decodeWebhookSecret = (secret: string): Uint8Array<ArrayBuffer> | null => {
  const b64 = secret.trim().replace(/^v\d+,/, '').replace(/^whsec_/, '')
  if (!b64) return null
  try {
    const raw = atob(b64)
    const bytes = new Uint8Array(new ArrayBuffer(raw.length))
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
    return bytes.length > 0 ? bytes : null
  } catch {
    return null
  }
}

/** 校验 Supabase Send SMS Hook 的 Standard Webhooks HMAC-SHA256 签名 */
export const verifyStandardWebhookSignature = async (
  rawBody: string,
  headers: { webhookId: string; webhookTimestamp: string; webhookSignature: string },
  configuredSecret: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> => {
  const webhookId = headers.webhookId.trim()
  const webhookTimestamp = headers.webhookTimestamp.trim()
  const sigHeader = headers.webhookSignature.trim()
  if (!webhookId || !webhookTimestamp || !sigHeader) return false

  const tsNum = Number(webhookTimestamp)
  if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > 300) return false

  const candidates = Array.from(sigHeader.matchAll(/v1,([A-Za-z0-9+/=]+)/g), (m) => m[1])
  if (candidates.length === 0) return false

  const signedBytes = new TextEncoder().encode(`${webhookId}.${webhookTimestamp}.${rawBody}`)
  const secrets = configuredSecret.split('|').map((s) => s.trim()).filter(Boolean)

  for (const sec of secrets) {
    const keyBytes = decodeWebhookSecret(sec)
    if (!keyBytes) continue
    const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, signedBytes))
    let bin = ''
    for (const b of mac) bin += String.fromCharCode(b)
    const expectedB64 = btoa(bin)
    if (candidates.some((sig) => constantTimeEqual(sig, expectedB64))) return true
  }
  return false
}

/** 组装 Twilio Messages.json 的 WhatsApp 参数（不传 Channel 参数，避免 20422 报错） */
export const buildTwilioWhatsAppParams = (opts: {
  toPhone: string
  sender: string
  otp: string
  contentSid?: string
}): URLSearchParams => {
  const params = new URLSearchParams()
  const cleanTo = opts.toPhone.replace(/^whatsapp:/i, '').trim().replace(/[\s-]/g, '')
  const e164To = cleanTo.startsWith('+') ? cleanTo : `+${cleanTo}`
  params.set('To', `whatsapp:${e164To}`)

  const trimmedSender = opts.sender.trim()
  if (/^MG[0-9a-f]{32}$/i.test(trimmedSender)) {
    params.set('MessagingServiceSid', trimmedSender)
  } else {
    const cleanFrom = trimmedSender.replace(/^whatsapp:/i, '').trim().replace(/[\s-]/g, '')
    const e164From = cleanFrom.startsWith('+') ? cleanFrom : `+${cleanFrom}`
    params.set('From', `whatsapp:${e164From}`)
  }

  const contentSid = (opts.contentSid ?? '').trim()
  if (contentSid) {
    params.set('ContentSid', contentSid)
    params.set('ContentVariables', JSON.stringify({ '1': opts.otp }))
  } else {
    params.set('Body', `Your verification code is ${opts.otp}`)
  }
  return params
}

export interface ResumeTokenClaims {
  uid: string
  exp: number
  hop: number
  promptHash: string
}

const toUtf8ArrayBuffer = (text: string): Uint8Array<ArrayBuffer> => {
  const encoded = new TextEncoder().encode(text)
  const copy = new Uint8Array(new ArrayBuffer(encoded.length))
  copy.set(encoded)
  return copy
}

const bytesToBase64Url = (bytes: Uint8Array): string => {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const base64UrlToBytes = (b64u: string): Uint8Array<ArrayBuffer> | null => {
  try {
    const pad = b64u.length % 4 === 0 ? '' : '='.repeat(4 - (b64u.length % 4))
    const raw = atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + pad)
    const bytes = new Uint8Array(new ArrayBuffer(raw.length))
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

/** 计算当前命盘 + 提问的 24 位 SHA-256 指纹，把续写凭证绑定到本次会话上下文 */
export const computePromptHash = async (systemPrompt: string, userMessage: string): Promise<string> => {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', toUtf8ArrayBuffer(`${systemPrompt.trim()}\n---\n${userMessage.trim()}`)),
  )
  let hex = ''
  for (const b of digest) hex += b.toString(16).padStart(2, '0')
  return hex.slice(0, 24)
}

/** 生成用于网关切片续写的无状态 HMAC-SHA256 凭证（不扣二次点数） */
export const signResumeToken = async (claims: ResumeTokenClaims, secret: string): Promise<string> => {
  const payloadB64u = bytesToBase64Url(toUtf8ArrayBuffer(JSON.stringify(claims)))
  const key = await crypto.subtle.importKey(
    'raw',
    toUtf8ArrayBuffer(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, toUtf8ArrayBuffer(payloadB64u)))
  return `${payloadB64u}.${bytesToBase64Url(mac)}`
}

/** 校验续写凭证的 HMAC 签名、所属用户、上下文指纹、跳数上限与有效期 */
export const verifyResumeToken = async (
  token: string,
  secret: string,
  expected: { uid: string; promptHash: string; nowSec?: number },
): Promise<ResumeTokenClaims | null> => {
  if (!token || !secret) return null
  const dot = token.indexOf('.')
  if (dot <= 0 || dot >= token.length - 1 || token.indexOf('.', dot + 1) !== -1) return null
  const payloadB64u = token.slice(0, dot)
  const sigB64u = token.slice(dot + 1)

  const key = await crypto.subtle.importKey(
    'raw',
    toUtf8ArrayBuffer(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, toUtf8ArrayBuffer(payloadB64u)))
  const expectedSig = bytesToBase64Url(mac)
  if (!constantTimeEqual(sigB64u, expectedSig)) return null

  const payloadBytes = base64UrlToBytes(payloadB64u)
  if (!payloadBytes) return null
  try {
    const claims = JSON.parse(new TextDecoder().decode(payloadBytes)) as Partial<ResumeTokenClaims>
    const nowSec = expected.nowSec ?? Math.floor(Date.now() / 1000)
    if (
      claims.uid !== expected.uid ||
      claims.promptHash !== expected.promptHash ||
      typeof claims.hop !== 'number' ||
      !Number.isInteger(claims.hop) ||
      claims.hop < 1 ||
      claims.hop > MAX_CONTINUE_HOPS ||
      typeof claims.exp !== 'number' ||
      claims.exp <= nowSec
    ) {
      return null
    }
    return {
      uid: claims.uid,
      exp: claims.exp,
      hop: claims.hop,
      promptHash: claims.promptHash,
    }
  } catch {
    return null
  }
}

/** 续写首块重叠去重：若模型衔接处重复了上段末尾字句，自动剥离重叠前缀 */
export const stripContinuationOverlap = (existingText: string, incomingChunk: string): string => {
  const maxLen = Math.min(40, existingText.length, incomingChunk.length)
  for (let len = maxLen; len >= 2; len--) {
    if (existingText.endsWith(incomingChunk.slice(0, len))) {
      return incomingChunk.slice(len)
    }
  }
  return incomingChunk
}

/** 将 AI 回复的 Markdown 转为清爽易读的纯文本排版（适合一键复制发到 WhatsApp / 微信 / 备忘录） */
export const markdownToCleanText = (md: string): string => {
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  const out: string[] = []

  for (const raw of lines) {
    const trimmed = raw.trim()
    if (/^\|[\s:-]+(?:\|[\s:-]+)*\|?$/.test(trimmed)) continue

    if (/^\|.*\|$/.test(trimmed)) {
      const cells = trimmed
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.trim().replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1'))
      out.push(cells.join(' ｜ '))
      continue
    }

    const hMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed)
    if (hMatch) {
      const title = hMatch[2]
        .trim()
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
      const wrapped = title.startsWith('【') && title.endsWith('】') ? title : `【${title}】`
      if (out.length > 0 && out[out.length - 1] !== '') out.push('')
      out.push(wrapped)
      continue
    }

    let clean = raw
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    clean = clean.replace(/^(\s*)[-*]\s+/, '$1• ')
    clean = clean.replace(/^>\s?/, '▎')
    out.push(clean.trimEnd())
  }

  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
