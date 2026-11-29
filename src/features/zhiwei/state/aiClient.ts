import type { ChatTurn, PackId, WalletState } from '../core/aiChat'

export interface AuthSession {
  accessToken: string
  refreshToken: string
  expiresAt: number
  email: string
}

export interface ApiConfig {
  configured: boolean
  supabaseUrl: string
  supabaseAnonKey: string
  allowTestTopup: boolean
  modelLabel: string
}

const AUTH_KEY = 'ziwei-carbon-auth'

const decodeJwtEmail = (jwt: string): string => {
  try {
    const payload = jwt.split('.')[1]
    if (!payload) return ''
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const json = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join(''),
    )
    const obj = JSON.parse(json) as { email?: string }
    return obj.email ?? ''
  } catch {
    return ''
  }
}

export const loadAuthSession = (): AuthSession | null => {
  try {
    const raw = localStorage.getItem(AUTH_KEY)
    if (!raw) return null
    const s = JSON.parse(raw) as Partial<AuthSession>
    if (!s.accessToken || !s.refreshToken) return null
    return {
      accessToken: s.accessToken,
      refreshToken: s.refreshToken,
      expiresAt: s.expiresAt ?? 0,
      email: s.email ?? decodeJwtEmail(s.accessToken),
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

/** 处理 Google OAuth 回跳 URL hash（#access_token=...）并清理地址栏 */
export const parseOAuthHash = (): AuthSession | null => {
  try {
    const hash = window.location.hash
    if (!hash || !hash.includes('access_token=')) return null
    const params = new URLSearchParams(hash.slice(1))
    const accessToken = params.get('access_token')
    const refreshToken = params.get('refresh_token')
    const expiresIn = Number(params.get('expires_in') ?? '3600')
    if (!accessToken || !refreshToken) return null
    const session: AuthSession = {
      accessToken,
      refreshToken,
      expiresAt: Date.now() + expiresIn * 1000,
      email: decodeJwtEmail(accessToken),
    }
    saveAuthSession(session)
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
    return session
  } catch {
    return null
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
      supabaseUrl: data.supabaseUrl ?? '',
      supabaseAnonKey: data.supabaseAnonKey ?? '',
      allowTestTopup: Boolean(data.allowTestTopup),
      modelLabel: data.modelLabel ?? 'Gemini 4 Carbon',
    }
  } catch {
    return {
      configured: false,
      supabaseUrl: '',
      supabaseAnonKey: '',
      allowTestTopup: false,
      modelLabel: 'Gemini 4 Carbon',
    }
  }
}

export const startGoogleLogin = (supabaseUrl: string) => {
  const redirect = window.location.origin + window.location.pathname
  window.location.href = `${supabaseUrl.replace(/\/$/, '')}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirect)}`
}

const sbErrorMessage = async (res: Response, fallback: string) => {
  try {
    const d = (await res.json()) as { msg?: string; error_description?: string; message?: string; error?: string }
    return d.msg || d.error_description || d.message || d.error || fallback
  } catch {
    return fallback
  }
}

export const sendEmailOtp = async (supabaseUrl: string, anonKey: string, email: string): Promise<void> => {
  const res = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/otp`, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim(), create_user: true }),
  })
  if (!res.ok) throw new Error(await sbErrorMessage(res, '发送验证码失败，请检查邮箱格式'))
}

export const verifyEmailOtp = async (
  supabaseUrl: string,
  anonKey: string,
  email: string,
  token: string,
): Promise<AuthSession> => {
  const res = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/verify`, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'email', email: email.trim(), token: token.trim() }),
  })
  if (!res.ok) throw new Error(await sbErrorMessage(res, '验证码错误或已过期'))
  const data = (await res.json()) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
    user?: { email?: string }
  }
  if (!data.access_token || !data.refresh_token) throw new Error('登录状态无效，请重试')
  const session: AuthSession = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    email: data.user?.email ?? decodeJwtEmail(data.access_token),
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
      user?: { email?: string }
    }
    if (!data.access_token || !data.refresh_token) {
      saveAuthSession(null)
      return null
    }
    const next: AuthSession = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
      email: data.user?.email ?? cur.email,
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
  const res = await fetch('/api/ziwei/chat', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ systemPrompt, history, userMessage, isFirstTurn }),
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
  let finished = false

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
      }
      if (eventName === 'meta') onMeta?.({ remainingBalance: parsed.remainingBalance })
      else if (eventName === 'thinking') onThinking?.()
      else if (eventName === 'delta' && parsed.text) onDelta(parsed.text)
      else if (eventName === 'error') {
        finished = true
        onError(parsed.error || 'AI 生成中断，已退回本次点数', Boolean(parsed.refunded))
      } else if (eventName === 'done') {
        finished = true
        onDone?.({ remainingBalance: parsed.remainingBalance })
      }
    } catch {
      /* ignore malformed SSE packet */
    }
  }

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let idx: number
    while ((idx = buf.indexOf('\n\n')) !== -1) {
      const block = buf.slice(0, idx)
      buf = buf.slice(idx + 2)
      handleBlock(block)
    }
  }
  if (buf.trim()) handleBlock(buf)
  if (!finished) onDone?.({})
}
