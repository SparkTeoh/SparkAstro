/**
 * 站内 Gemini 4 Carbon 直批与点卡配套核心模块（纯函数 + 常量，供前端 UI、上下文瘦身与测试共用）
 */

export const CARBON_MODEL_ID = 'gemini-4-carbon'
export const MAX_QUESTION_CHARS = 500
/** 滑动窗口保留最近 N 轮（即 2N 条）完整对话，更早对话压缩为摘要以锁定成本 */
export const SLIDING_WINDOW_PAIRS = 6
export const MAX_HISTORY_SUMMARY_CHARS = 800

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
  email: string
  balance: number
  grants: CreditGrant[]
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

/** 规范化历史对话为严格交替的 user / model 序列 */
const normalizeTurns = (turns: ChatTurn[]): ChatTurn[] => {
  const out: ChatTurn[] = []
  for (const t of turns) {
    const text = (t.text ?? '').trim()
    if (!text) continue
    const role: 'user' | 'model' = t.role === 'model' ? 'model' : 'user'
    if (out.length === 0 && role === 'model') continue
    if (out.length > 0 && out[out.length - 1].role === role) {
      out[out.length - 1] = { role, text: out[out.length - 1].text + '\n' + text }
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
 * - 最近 6 轮（12 条）完整保留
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

/** 组装 Gemini 4 Carbon REST 请求体（初批用 medium，追问用 low；严禁传入 thinkingBudget 或 minimal） */
export const buildGeminiPayload = (
  systemPrompt: string,
  history: ChatTurn[],
  newQuestion: string,
  isFirstTurn: boolean,
) => ({
  systemInstruction: { parts: [{ text: systemPrompt }] },
  contents: buildCarbonContents(history, newQuestion),
  generationConfig: {
    thinkingConfig: {
      thinkingLevel: isFirstTurn ? 'medium' : 'low',
    },
    maxOutputTokens: isFirstTurn ? 10240 : 6144,
  },
})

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
