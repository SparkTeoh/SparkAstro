declare const Deno: {
  env: {
    get(key: string): string | undefined
  }
}

const MAX_QUESTION_CHARS = 500
const SLIDING_WINDOW_PAIRS = 6
const MAX_HISTORY_SUMMARY_CHARS = 800

const PACK_CREDITS: Record<string, number> = {
  pack_10: 10,
  pack_20: 23,
  pack_50: 65,
}

interface ChatTurn {
  role: 'user' | 'model'
  text: string
}

interface SupaUser {
  id: string
  email?: string
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  })

const env = () => ({
  supabaseUrl: (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, ''),
  supabaseAnonKey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
  supabaseServiceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  geminiApiKey: Deno.env.get('GEMINI_API_KEY') ?? '',
  geminiModel: Deno.env.get('GEMINI_MODEL') || 'gemini-4-carbon',
  allowTestTopup: Deno.env.get('ALLOW_TEST_TOPUP') === 'true',
})

const verifySupabaseUser = async (req: Request, supabaseUrl: string, anonKey: string): Promise<SupaUser | null> => {
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return null
  const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: auth },
  })
  if (!res.ok) return null
  const user = (await res.json()) as Partial<SupaUser>
  return user.id ? { id: user.id, email: user.email } : null
}

const callRpc = async <T>(
  supabaseUrl: string,
  serviceKey: string,
  fn: string,
  args: Record<string, unknown>,
): Promise<T> => {
  const res = await fetch(`${supabaseUrl}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  })
  if (!res.ok) {
    const txt = await res.text().catch(() => '')
    throw new Error(`RPC ${fn} failed (${res.status}): ${txt.slice(0, 200)}`)
  }
  return (await res.json()) as T
}

const normalizeTurns = (turns: ChatTurn[]): ChatTurn[] => {
  const out: ChatTurn[] = []
  for (const t of turns) {
    const text = (t?.text ?? '').trim()
    if (!text) continue
    const role: 'user' | 'model' = t.role === 'model' ? 'model' : 'user'
    if (out.length === 0 && role === 'model') continue
    if (out.length > 0 && out[out.length - 1].role === role) {
      out[out.length - 1] = { role, text: out[out.length - 1].text + '\n' + text }
    } else {
      out.push({ role, text })
    }
  }
  if (out.length > 0 && out[out.length - 1].role === 'user') out.pop()
  return out
}

const buildCarbonContents = (history: ChatTurn[], newQuestion: string) => {
  const clean = normalizeTurns(history)
  const windowSize = SLIDING_WINDOW_PAIRS * 2
  const contents: { role: 'user' | 'model'; parts: { text: string }[] }[] = []

  if (clean.length > windowSize) {
    const older = clean.slice(0, clean.length - windowSize)
    const recent = clean.slice(clean.length - windowSize)
    const summaryLines = older
      .map((t) => {
        const s = t.text.replace(/\s+/g, ' ').trim()
        const lim = t.role === 'user' ? 60 : 90
        return `${t.role === 'user' ? '问' : '答'}：${s.length > lim ? s.slice(0, lim) + '…' : s}`
      })
      .join('\n')
    const summary =
      summaryLines.length > MAX_HISTORY_SUMMARY_CHARS
        ? summaryLines.slice(0, MAX_HISTORY_SUMMARY_CHARS - 1) + '…'
        : summaryLines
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

const extractGeminiChunk = (jsonLine: string): { thought: boolean; text: string } => {
  try {
    const data = JSON.parse(jsonLine) as {
      candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[]
    }
    const parts = data.candidates?.[0]?.content?.parts
    if (!Array.isArray(parts)) return { thought: false, text: '' }
    let hasThought = false
    let visible = ''
    for (const p of parts) {
      if (p.thought) hasThought = true
      else if (typeof p.text === 'string' && p.text.length > 0) visible += p.text
    }
    return { thought: hasThought, text: visible }
  } catch {
    return { thought: false, text: '' }
  }
}

export default async (request: Request): Promise<Response> => {
  const url = new URL(request.url)
  const path = url.pathname
  const cfg = env()
  const configured = Boolean(cfg.supabaseUrl && cfg.supabaseAnonKey && cfg.supabaseServiceKey && cfg.geminiApiKey)

  if (request.method === 'GET' && path === '/api/ziwei/config') {
    return json({
      configured,
      supabaseUrl: cfg.supabaseUrl,
      supabaseAnonKey: cfg.supabaseAnonKey,
      allowTestTopup: cfg.allowTestTopup,
      modelLabel: cfg.geminiModel,
    })
  }

  if (!configured) {
    return json({ error: '后端环境变量尚未完整配置（需设置 SUPABASE_* 与 GEMINI_API_KEY）' }, 503)
  }

  const user = await verifySupabaseUser(request, cfg.supabaseUrl, cfg.supabaseAnonKey)
  if (!user) return json({ error: '请先登录或重新验证登录状态' }, 401)

  if (request.method === 'GET' && path === '/api/ziwei/wallet') {
    const wallet = await callRpc<{ balance: number; grants: unknown[] }>(
      cfg.supabaseUrl,
      cfg.supabaseServiceKey,
      'ziwei_get_wallet',
      { p_user_id: user.id },
    )
    return json({ email: user.email ?? '', ...wallet })
  }

  if (request.method === 'POST' && path === '/api/ziwei/redeem') {
    const body = (await request.json().catch(() => ({}))) as { code?: string }
    const res = await callRpc<{ ok: boolean; message?: string; credits_added?: number }>(
      cfg.supabaseUrl,
      cfg.supabaseServiceKey,
      'ziwei_redeem_code',
      { p_user_id: user.id, p_code: body.code ?? '' },
    )
    if (!res.ok) return json({ error: res.message || '兑换失败' }, 400)
    const wallet = await callRpc<{ balance: number; grants: unknown[] }>(
      cfg.supabaseUrl,
      cfg.supabaseServiceKey,
      'ziwei_get_wallet',
      { p_user_id: user.id },
    )
    return json({
      message: res.message,
      creditsAdded: res.credits_added ?? 0,
      wallet: { email: user.email ?? '', ...wallet },
    })
  }

  if (request.method === 'POST' && path === '/api/ziwei/test-topup') {
    if (!cfg.allowTestTopup) return json({ error: '测试充值未开启' }, 403)
    const body = (await request.json().catch(() => ({}))) as { packId?: string }
    const credits = PACK_CREDITS[body.packId ?? '']
    if (!credits) return json({ error: '无效的点数配套' }, 400)
    await callRpc(cfg.supabaseUrl, cfg.supabaseServiceKey, 'ziwei_grant_pack', {
      p_user_id: user.id,
      p_pack_id: body.packId,
      p_credits: credits,
      p_source: 'test',
    })
    const wallet = await callRpc<{ balance: number; grants: unknown[] }>(
      cfg.supabaseUrl,
      cfg.supabaseServiceKey,
      'ziwei_get_wallet',
      { p_user_id: user.id },
    )
    return json({ wallet: { email: user.email ?? '', ...wallet } })
  }

  if (request.method === 'POST' && path === '/api/ziwei/chat') {
    const body = (await request.json().catch(() => ({}))) as {
      systemPrompt?: string
      history?: ChatTurn[]
      userMessage?: string
      isFirstTurn?: boolean
    }
    const systemPrompt = (body.systemPrompt ?? '').trim()
    const userMessage = (body.userMessage ?? '').trim()
    const history = Array.isArray(body.history) ? body.history : []
    const isFirstTurn = Boolean(body.isFirstTurn)

    if (!systemPrompt || systemPrompt.length > 60_000) {
      return json({ error: '命盘上下文长度异常，请重新打开窗口' }, 400)
    }
    if (!userMessage || userMessage.length > MAX_QUESTION_CHARS) {
      return json({ error: `单次提问请控制在 1～${MAX_QUESTION_CHARS} 字之间` }, 400)
    }

    const consume = await callRpc<{ ok: boolean; grant_id?: string; remaining?: number }>(
      cfg.supabaseUrl,
      cfg.supabaseServiceKey,
      'ziwei_consume_credit',
      { p_user_id: user.id, p_model: cfg.geminiModel },
    )
    if (!consume.ok || !consume.grant_id) {
      return json({ error: '可用点数不足或已过 30 天有效期，请先充值或兑换点数' }, 402)
    }

    const grantId = consume.grant_id
    const remainingAfterConsume = consume.remaining ?? 0
    const encoder = new TextEncoder()
    const sseLine = (event: string, payload: unknown) =>
      encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`)

    const stream = new ReadableStream({
      async start(controller) {
        let emittedChars = 0
        let keepaliveTimer: number | undefined

        const refundAndFail = async (msg: string) => {
          try {
            await callRpc(cfg.supabaseUrl, cfg.supabaseServiceKey, 'ziwei_refund_credit', {
              p_grant_id: grantId,
              p_user_id: user.id,
            })
            controller.enqueue(sseLine('error', { error: msg, refunded: true }))
          } catch {
            controller.enqueue(sseLine('error', { error: msg, refunded: false }))
          }
        }

        try {
          controller.enqueue(sseLine('meta', { remainingBalance: remainingAfterConsume }))
          keepaliveTimer = setInterval(() => {
            try {
              controller.enqueue(encoder.encode(': keepalive\n\n'))
            } catch {
              /* stream already closed */
            }
          }, 4000) as unknown as number

          const geminiPayload = {
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: buildCarbonContents(history, userMessage),
            generationConfig: {
              thinkingConfig: { thinkingLevel: isFirstTurn ? 'medium' : 'low' },
              maxOutputTokens: isFirstTurn ? 10240 : 6144,
            },
          }

          const upstream = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${cfg.geminiModel}:streamGenerateContent?alt=sse`,
            {
              method: 'POST',
              headers: {
                'x-goog-api-key': cfg.geminiApiKey,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify(geminiPayload),
            },
          )

          if (!upstream.ok || !upstream.body) {
            const errTxt = await upstream.text().catch(() => '')
            await refundAndFail(`AI 接口暂时繁忙 (${upstream.status})：${errTxt.slice(0, 140)}`)
            return
          }

          const reader = upstream.body.getReader()
          const decoder = new TextDecoder()
          let buf = ''

          const processEventBlock = (block: string) => {
            const dataLines = block
              .split('\n')
              .filter((l) => l.startsWith('data:'))
              .map((l) => l.slice(5).trim())
            if (!dataLines.length) return
            const joined = dataLines.join('\n')
            if (joined === '[DONE]') return
            const { thought, text } = extractGeminiChunk(joined)
            if (thought && !text) controller.enqueue(sseLine('thinking', {}))
            if (text) {
              emittedChars += text.length
              controller.enqueue(sseLine('delta', { text }))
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
              if (block.trim()) processEventBlock(block)
            }
          }
          if (buf.trim()) processEventBlock(buf)

          if (emittedChars === 0) {
            await refundAndFail('模型未生成有效内容，请稍后重试')
            return
          }

          controller.enqueue(sseLine('done', { remainingBalance: remainingAfterConsume }))
        } catch (err) {
          const msg = err instanceof Error ? err.message : '连接中断，请重试'
          if (emittedChars === 0) await refundAndFail(msg)
          else controller.enqueue(sseLine('error', { error: msg, refunded: false }))
        } finally {
          if (keepaliveTimer !== undefined) clearInterval(keepaliveTimer)
          try {
            controller.close()
          } catch {
            /* ignore */
          }
        }
      },
    })

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
      },
    })
  }

  return json({ error: '未知接口路径' }, 404)
}
