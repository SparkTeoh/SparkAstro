import {
  MAX_CONTINUE_HOPS,
  stripContinuationOverlap,
  type ChatTurn,
  type PackId,
  type WalletState,
} from '../core/aiChat'
import type { ConsultThread } from './chatHistory'

export interface AuthSession {
  accessToken: string
  refreshToken: string
  expiresAt: number
  userId: string
  phone: string
  email: string
}

export interface ApiConfig {
  configured: boolean
  aiConfigured: boolean
  supabaseUrl: string
  supabaseAnonKey: string
  allowTestTopup: boolean
  modelLabel: string
  paymentLinks: Partial<Record<PackId, string>>
}

const AUTH_KEY = 'ziwei-carbon-auth'

const decodeJwtClaims = (jwt: string): { sub: string; phone: string; email: string } => {
  try {
    const payload = jwt.split('.')[1]
    if (!payload) return { sub: '', phone: '', email: '' }
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const json = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join(''),
    )
    const obj = JSON.parse(json) as { sub?: string; phone?: string; email?: string }
    return { sub: obj.sub ?? '', phone: obj.phone ?? '', email: obj.email ?? '' }
  } catch {
    return { sub: '', phone: '', email: '' }
  }
}

export const loadAuthSession = (): AuthSession | null => {
  try {
    const raw = localStorage.getItem(AUTH_KEY)
    if (!raw) return null
    const s = JSON.parse(raw) as Partial<AuthSession>
    if (!s.accessToken || !s.refreshToken) return null
    const claims = decodeJwtClaims(s.accessToken)
    return {
      accessToken: s.accessToken,
      refreshToken: s.refreshToken,
      expiresAt: s.expiresAt ?? 0,
      userId: s.userId ?? claims.sub,
      phone: s.phone ?? claims.phone,
      email: s.email ?? claims.email,
    }
  } catch {
    return null
  }
}

export const saveAuthSession = (s: AuthSession | null) => {
  try {
    if (!s) localStorage.removeItem(AUTH_KEY)
    else localStorage.setItem(AUTH_KEY, JSON.stringify(s))
  } catch {
    /* ignore */
  }
}

/** 处理 OAuth 回跳 URL hash（#access_token=...）并清理地址栏 */
export const parseOAuthHash = (): AuthSession | null => {
  try {
    const hash = window.location.hash
    if (!hash || !hash.includes('access_token=')) return null
    const params = new URLSearchParams(hash.slice(1))
    const accessToken = params.get('access_token')
    const refreshToken = params.get('refresh_token')
    const expiresIn = Number(params.get('expires_in') ?? '3600')
    if (!accessToken || !refreshToken) return null
    const claims = decodeJwtClaims(accessToken)
    const session: AuthSession = {
      accessToken,
      refreshToken,
      expiresAt: Date.now() + expiresIn * 1000,
      userId: claims.sub,
      phone: claims.phone,
      email: claims.email,
    }
    saveAuthSession(session)
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
    return session
  } catch {
    return null
  }
}

/** 识别 Stripe Checkout 付款成功回跳参数（?paid=1&session_id=...）并清理地址栏 */
export const consumePaidReturnFlag = (): boolean => {
  try {
    const params = new URLSearchParams(window.location.search)
    if (params.get('paid') !== '1') return false
    params.delete('paid')
    params.delete('session_id')
    const nextSearch = params.toString()
    window.history.replaceState(null, '', window.location.pathname + (nextSearch ? `?${nextSearch}` : '') + window.location.hash)
    return true
  } catch {
    return false
  }
}

export const signOutAuth = () => saveAuthSession(null)

export const fetchApiConfig = async (): Promise<ApiConfig> => {
  try {
    const res = await fetch('/api/ziwei/config')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = (await res.json()) as Partial<ApiConfig>
    return {
      configured: Boolean(data.configured),
      aiConfigured: Boolean(data.aiConfigured),
      supabaseUrl: data.supabaseUrl ?? '',
      supabaseAnonKey: data.supabaseAnonKey ?? '',
      allowTestTopup: Boolean(data.allowTestTopup),
      modelLabel: data.modelLabel ?? 'Gemini 4 Carbon',
      paymentLinks: data.paymentLinks ?? {},
    }
  } catch {
    return {
      configured: false,
      aiConfigured: false,
      supabaseUrl: '',
      supabaseAnonKey: '',
      allowTestTopup: false,
      modelLabel: 'Gemini 4 Carbon',
      paymentLinks: {},
    }
  }
}

const sbErrorMessage = async (res: Response, fallback: string) => {
  try {
    const d = (await res.json()) as { msg?: string; error_description?: string; message?: string; error?: string }
    const raw = d.msg || d.error_description || d.message || d.error || fallback
    if (res.status === 429 || /rate|seconds|over_sms|too many/i.test(raw)) {
      return '验证码发送过于频繁，请稍候 60 秒再试'
    }
    if (/token.*expired|invalid.*otp|otp.*expired/i.test(raw)) {
      return '验证码错误或已过期，请核对或重新获取'
    }
    return raw
  } catch {
    return res.status === 429 ? '验证码发送过于频繁，请稍候 60 秒再试' : fallback
  }
}

/** 通过 Supabase + Twilio 发送 WhatsApp 6 位一次性验证码 */
export const sendWhatsAppOtp = async (supabaseUrl: string, anonKey: string, phoneE164: string): Promise<void> => {
  const res = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/otp`, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: phoneE164, channel: 'whatsapp', create_user: true }),
  })
  if (!res.ok) throw new Error(await sbErrorMessage(res, '发送 WhatsApp 验证码失败，请检查手机号码'))
}

export const verifyWhatsAppOtp = async (
  supabaseUrl: string,
  anonKey: string,
  phoneE164: string,
  token: string,
): Promise<AuthSession> => {
  const res = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/verify`, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'sms', phone: phoneE164, token: token.trim() }),
  })
  if (!res.ok) throw new Error(await sbErrorMessage(res, '验证码错误或已过期'))
  const data = (await res.json()) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
    user?: { id?: string; phone?: string; email?: string }
  }
  if (!data.access_token || !data.refresh_token) throw new Error('登录状态无效，请重试')
  const claims = decodeJwtClaims(data.access_token)
  const session: AuthSession = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    userId: data.user?.id ?? claims.sub,
    phone: data.user?.phone ?? claims.phone ?? phoneE164,
    email: data.user?.email ?? claims.email,
  }
  saveAuthSession(session)
  return session
}

/** 自动续期访问令牌；失效时清空本地登录态并返回 null */
export const getValidToken = async (supabaseUrl: string, anonKey: string): Promise<string | null> => {
  const cur = loadAuthSession()
  if (!cur) return null
  if (Date.now() < cur.expiresAt - 60_000) return cur.accessToken
  if (!supabaseUrl || !anonKey) return cur.accessToken
  try {
    const res = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: { apikey: anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: cur.refreshToken }),
    })
    if (!res.ok) {
      saveAuthSession(null)
      return null
    }
    const data = (await res.json()) as {
      access_token?: string
      refresh_token?: string
      expires_in?: number
      user?: { id?: string; phone?: string; email?: string }
    }
    if (!data.access_token || !data.refresh_token) {
      saveAuthSession(null)
      return null
    }
    const claims = decodeJwtClaims(data.access_token)
    const next: AuthSession = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
      userId: data.user?.id ?? claims.sub ?? cur.userId,
      phone: data.user?.phone ?? claims.phone ?? cur.phone,
      email: data.user?.email ?? claims.email ?? cur.email,
    }
    saveAuthSession(next)
    return next.accessToken
  } catch {
    return cur.accessToken
  }
}

export const fetchWallet = async (token: string): Promise<WalletState> => {
  const res = await fetch('/api/ziwei/wallet', {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(err.error || `获取账户点数失败 (${res.status})`)
  }
  return (await res.json()) as WalletState
}

export const redeemCode = async (
  token: string,
  code: string,
): Promise<{ message: string; creditsAdded: number; wallet: WalletState }> => {
  const res = await fetch('/api/ziwei/redeem', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: code.trim() }),
  })
  const data = (await res.json().catch(() => ({}))) as {
    error?: string
    message?: string
    creditsAdded?: number
    wallet?: WalletState
  }
  if (!res.ok || !data.wallet) throw new Error(data.error || '兑换失败，请确认兑换码')
  return {
    message: data.message || `已成功兑换 ${data.creditsAdded ?? 0} 次`,
    creditsAdded: data.creditsAdded ?? 0,
    wallet: data.wallet,
  }
}

export const testTopup = async (token: string, packId: PackId): Promise<WalletState> => {
  const res = await fetch('/api/ziwei/test-topup', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ packId }),
  })
  const data = (await res.json().catch(() => ({}))) as { error?: string; wallet?: WalletState }
  if (!res.ok || !data.wallet) throw new Error(data.error || '测试充值失败')
  return data.wallet
}

export interface StreamChatParams {
  token: string
  systemPrompt: string
  history: ChatTurn[]
  userMessage: string
  isFirstTurn: boolean
  onMeta?: (info: { remainingBalance?: number }) => void
  onThinking?: () => void
  onDelta: (text: string) => void
  onDone?: (info: { remainingBalance?: number }) => void
  onError: (msg: string, refunded?: boolean) => void
  signal?: AbortSignal
}

export const streamCarbonChat = async ({
  token,
  systemPrompt,
  history,
  userMessage,
  isFirstTurn,
  onMeta,
  onThinking,
  onDelta,
  onDone,
  onError,
  signal,
}: StreamChatParams): Promise<void> => {
  let fullAssistantText = ''
  let currentResumeToken: string | undefined
  let latestResumeToken: string | undefined
  let netRetries = 0
  let needFirstChunkDedup = false

  for (let segment = 0; segment <= MAX_CONTINUE_HOPS + 2; segment++) {
    const state: { action: 'done' | 'continue' | 'error' } = { action: 'done' }
    let finished = false
    let latestBalance: number | undefined

    try {
      const res = await fetch('/api/ziwei/chat', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemPrompt,
          history,
          userMessage,
          isFirstTurn,
          ...(currentResumeToken
            ? { resumeToken: currentResumeToken, partialAssistant: fullAssistantText }
            : {}),
        }),
        signal,
      })

      if (!res.ok || !res.body) {
        const err = (await res.json().catch(() => ({}))) as { error?: string; refunded?: boolean }
        onError(err.error || `请求失败 (${res.status})`, Boolean(err.refunded))
        return
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buf = ''

      const handleBlock = (block: string) => {
        const trimmed = block.trim()
        if (!trimmed || trimmed.startsWith(':')) return
        let eventName = 'message'
        const dataLines: string[] = []
        for (const line of trimmed.split('\n')) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim()
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
        }
        if (!dataLines.length) return
        const rawData = dataLines.join('\n')
        try {
          const parsed = JSON.parse(rawData) as {
            text?: string
            error?: string
            refunded?: boolean
            remainingBalance?: number
            resumeToken?: string
          }
          if (eventName === 'meta') {
            if (typeof parsed.remainingBalance === 'number') {
              latestBalance = parsed.remainingBalance
              onMeta?.({ remainingBalance: parsed.remainingBalance })
            }
            if (parsed.resumeToken) latestResumeToken = parsed.resumeToken
          } else if (eventName === 'thinking') {
            if (fullAssistantText.length === 0) onThinking?.()
          } else if (eventName === 'delta' && parsed.text) {
            let chunk = parsed.text
            if (needFirstChunkDedup) {
              chunk = stripContinuationOverlap(fullAssistantText, chunk)
              needFirstChunkDedup = false
            }
            if (chunk) {
              fullAssistantText += chunk
              onDelta(chunk)
            }
          } else if (eventName === 'continue' && parsed.resumeToken) {
            latestResumeToken = parsed.resumeToken
            currentResumeToken = parsed.resumeToken
            needFirstChunkDedup = true
            state.action = 'continue'
            finished = true
          } else if (eventName === 'error') {
            state.action = 'error'
            finished = true
            onError(parsed.error || 'AI 生成中断，已退回本次点数', Boolean(parsed.refunded))
          } else if (eventName === 'done') {
            state.action = 'done'
            finished = true
            onDone?.({ remainingBalance: parsed.remainingBalance ?? latestBalance })
          }
        } catch {
          /* ignore malformed SSE packet */
        }
      }

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf = (buf + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n')
        let idx: number
        while ((idx = buf.indexOf('\n\n')) !== -1) {
          const block = buf.slice(0, idx)
          buf = buf.slice(idx + 2)
          handleBlock(block)
        }
      }
      buf = (buf + decoder.decode()).replace(/\r\n/g, '\n')
      if (buf.trim()) handleBlock(buf)
    } catch (err) {
      if (signal?.aborted) {
        onDone?.({})
        return
      }
      if (fullAssistantText.length >= 20 && latestResumeToken && netRetries < 2) {
        netRetries++
        await new Promise((r) => setTimeout(r, 700))
        currentResumeToken = latestResumeToken
        needFirstChunkDedup = true
        continue
      }
      const rawMsg = err instanceof Error ? err.message : ''
      const friendly =
        !rawMsg || /network error|failed to fetch|load failed|aborted/i.test(rawMsg)
          ? '网络连接中途断开，请点击重试'
          : rawMsg
      onError(friendly, false)
      return
    }

    if (state.action === 'continue') continue
    if (state.action === 'error') return
    if (!finished && fullAssistantText.length >= 20 && latestResumeToken && netRetries < 2) {
      netRetries++
      await new Promise((r) => setTimeout(r, 700))
      currentResumeToken = latestResumeToken
      needFirstChunkDedup = true
      continue
    }
    if (!finished) onDone?.({ remainingBalance: latestBalance })
    return
  }

  onDone?.({})
}

/** 拉取已登录账号在云端保存的问诊对话列表 */
export const fetchCloudThreads = async (token: string): Promise<ConsultThread[]> => {
  const res = await fetch('/api/ziwei/threads', {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(err.error || `云端记录读取失败 (${res.status})`)
  }
  const data = (await res.json().catch(() => ({}))) as { threads?: ConsultThread[] }
  return Array.isArray(data.threads) ? data.threads : []
}

/** 将单条问诊对话加密上传同步到当前登录账号的云端存储 */
export const pushCloudThread = async (token: string, thread: ConsultThread): Promise<void> => {
  if (!thread.messages.some((m) => m.role === 'model' && m.text.trim().length > 0)) return
  const res = await fetch('/api/ziwei/threads', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ thread }),
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(err.error || `云端同步失败 (${res.status})`)
  }
}

/** 从云端删除指定问诊对话（或清空全部） */
export const deleteCloudThread = async (token: string, threadId?: string): Promise<void> => {
  const qs = threadId ? `?id=${encodeURIComponent(threadId)}` : '?all=1'
  await fetch(`/api/ziwei/threads${qs}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  })
}
