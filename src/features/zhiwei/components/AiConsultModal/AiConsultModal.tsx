import { useEffect, useMemo, useRef, useState } from 'react'
import type { ResolvedBirth } from '../../core/calendar'
import { BRANCHES, mod12 } from '../../core/constants/base'
import {
  CREDIT_PACKS, MAX_QUESTION_CHARS, PHONE_COUNTRIES, buildStripePaymentUrl,
  formatAccountLabel, normalizePhoneE164, validateUserQuestion,
  type ChatTurn, type PackId, type WalletState,
} from '../../core/aiChat'
import {
  FOCUS_CHIPS, KIDS_CHIPS, MARITAL_CHIPS, STATUS_CHIPS, YEAR_SPAN_LIMIT, buildPrompt, chipLabel, clampYear,
  type FocusKey, type KidsKey, type MaritalKey, type RectifyScope, type StatusKey,
} from '../../core/exporter'
import type { Chart } from '../../core/ziwei'
import {
  fetchApiConfig, fetchWallet, getValidToken, loadAuthSession, redeemCode,
  sendWhatsAppOtp, signOutAuth, streamCarbonChat, testTopup, verifyWhatsAppOtp,
  type ApiConfig, type AuthSession,
} from '../../state/aiClient'
import { useLang, useT } from '../../state/lang'
import { Modal } from '../Modal'
import { btnCls, inputCls, labelCls, primaryBtnCls, segCls } from '../theme'
import { SimpleMarkdown } from './SimpleMarkdown'

export type AiConsultScene = 'life' | 'annual' | 'career' | 'rectify'

interface Props {
  birth: ResolvedBirth
  chart: Chart
  overlap?: string[][]
  initialScene?: AiConsultScene
  justPaid?: boolean
  /** 切换到免费「复制提示词」窗口 */
  onOpenCopyModal: () => void
  onClose: () => void
}

const SCENE_CARDS: { key: AiConsultScene; icon: string; title: string; sub: string }[] = [
  { key: 'life', icon: '🧭', title: '一生总格局 + 十年大运', sub: '性格天赋、适合方向、感情与大运起伏' },
  { key: 'annual', icon: '📅', title: '年度精批 + 12 流月', sub: '今年或明年 1～12 月顺逆节奏' },
  { key: 'career', icon: '🎯', title: '未来 3～5 年规划', sub: '转职、做生意、感情置产逐年对比' },
  { key: 'rectify', icon: '🔍', title: 'AI 时辰定盘印证', sub: '不确定时辰时对比相邻两张盘' },
]

const FIRST_TURN_QUESTION: Record<AiConsultScene, string> = {
  life: '请结合我的命盘与上述信息，帮我做一次通透的一生总格局与大运交底。',
  annual: '请帮我细看这一整年与农历十二个流月的顺逆节奏和发力时机。',
  career: '请帮我梳理接下来这几年的运势起伏、进退节奏与关键注意事项。',
  rectify: '请对比这几张候选时辰命盘的鲜明反差，并帮我核对过往经历来定盘。',
}

const FOLLOWUP_SUGGESTIONS = [
  '今年哪几个月最适合主动发力？',
  '感情与伴侣相处最需要注意什么？',
  '事业合作和求财节奏怎么安排更稳？',
]

const chipCls = (on: boolean) => `rounded-full border-[1.5px] px-2.5 py-1 text-left text-[12px] leading-[17px] transition-colors ${segCls(on)}`
const segBtn = (on: boolean) => `rounded-md border-[1.5px] px-2.5 py-1 text-[12.5px] ${segCls(on)}`

const fmtDate = (iso: string) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function AiConsultModal({ birth, chart, overlap, initialScene = 'life', justPaid = false, onOpenCopyModal, onClose }: Props) {
  const t = useT()
  const lang = useLang()
  const birthYear = birth.ziwei.lunarYear
  const [thisYear] = useState(() => clampYear(birthYear, new Date().getFullYear()))
  const yearOpts = useMemo(() => Array.from({ length: YEAR_SPAN_LIMIT + 1 }, (_, i) => birthYear + i), [birthYear])

  // 场景与问诊背景
  const [scene, setScene] = useState<AiConsultScene>(initialScene)
  const [startYear, setStartYear] = useState(thisYear)
  const [span, setSpan] = useState<3 | 5>(5)
  const [targetYear, setTargetYear] = useState(thisYear)
  const [rectifyScope, setRectifyScope] = useState<RectifyScope>('next')
  const [pastEvents, setPastEvents] = useState('')
  const [status, setStatus] = useState<StatusKey | null>(null)
  const [marital, setMarital] = useState<MaritalKey | null>(null)
  const [kids, setKids] = useState<KidsKey | null>(null)
  const [occupation, setOccupation] = useState('')
  const [pastContext, setPastContext] = useState('')
  const [focus, setFocus] = useState<FocusKey[]>([])
  const [firstExtra, setFirstExtra] = useState('')

  // 后端配置、登录态与钱包
  const [config, setConfig] = useState<ApiConfig | null>(null)
  const [session, setSession] = useState<AuthSession | null>(() => loadAuthSession())
  const [wallet, setWallet] = useState<WalletState | null>(null)
  const [showWallet, setShowWallet] = useState(justPaid)
  const [dialCode, setDialCode] = useState('+60')
  const [phoneInput, setPhoneInput] = useState('')
  const [sentPhone, setSentPhone] = useState('')
  const [otpInput, setOtpInput] = useState('')
  const [otpSent, setOtpSent] = useState(false)
  const [cooldownSec, setCooldownSec] = useState(0)
  const [authBusy, setAuthBusy] = useState(false)
  const [voucherCode, setVoucherCode] = useState('')
  const [walletMsg, setWalletMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(() =>
    justPaid ? { kind: 'ok', text: '🎉 付款成功！正在同步你的点数（30 天内有效）…' } : null,
  )

  // 对话状态
  const [messages, setMessages] = useState<ChatTurn[]>([])
  const [followInput, setFollowInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [thinking, setThinking] = useState(false)
  const [elapsedSec, setElapsedSec] = useState(0)
  const [chatErr, setChatErr] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)

  const curHour = BRANCHES[birth.ziwei.hour] + '时'
  const prevHour = BRANCHES[mod12(birth.ziwei.hour - 1)] + '时'
  const nextHour = BRANCHES[mod12(birth.ziwei.hour + 1)] + '时'

  const toggleFocus = (k: FocusKey) => setFocus((f) => (f.includes(k) ? f.filter((x) => x !== k) : [...f, k]))

  const refreshWallet = async (cfg: ApiConfig, sess: AuthSession | null) => {
    if (!cfg.configured || !sess) {
      setWallet(null)
      return
    }
    const token = await getValidToken(cfg.supabaseUrl, cfg.supabaseAnonKey)
    if (!token) {
      setSession(null)
      setWallet(null)
      return
    }
    try {
      const w = await fetchWallet(token)
      setWallet(w)
    } catch (e) {
      setWalletMsg({ kind: 'err', text: e instanceof Error ? e.message : '获取账户点数失败' })
    }
  }

  useEffect(() => {
    let alive = true
    const timers: number[] = []
    fetchApiConfig().then((cfg) => {
      if (!alive) return
      setConfig(cfg)
      const s = loadAuthSession()
      setSession(s)
      if (cfg.configured && s) {
        void refreshWallet(cfg, s)
        if (justPaid) {
          timers.push(window.setTimeout(() => { if (alive) void refreshWallet(cfg, s) }, 1500))
          timers.push(window.setTimeout(() => { if (alive) void refreshWallet(cfg, s) }, 4500))
        }
      }
    })
    return () => {
      alive = false
      for (const id of timers) clearTimeout(id)
      abortRef.current?.abort()
    }
  }, [justPaid])

  useEffect(() => {
    if (cooldownSec <= 0) return
    const tId = window.setTimeout(() => setCooldownSec((s) => Math.max(0, s - 1)), 1000)
    return () => clearTimeout(tId)
  }, [cooldownSec])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, thinking])

  useEffect(() => {
    if (!streaming || !thinking) {
      setElapsedSec(0)
      return
    }
    setElapsedSec(0)
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000)
    return () => clearInterval(id)
  }, [streaming, thinking])

  // 当切换场景或命盘时重置未开始的输入错误提示；若已开启对话可通过左上「重新选场景」清空
  const systemPrompt = useMemo(
    () =>
      buildPrompt(birth, chart, {
        mode: scene,
        lang,
        overlap,
        startYear,
        span,
        targetYear,
        rectifyScope,
        pastEvents,
        status,
        marital,
        kids,
        occupation,
        pastContext,
        focus,
        question: firstExtra,
      }),
    [
      birth, chart, scene, lang, overlap, startYear, span, targetYear,
      rectifyScope, pastEvents, status, marital, kids, occupation, pastContext, focus, firstExtra,
    ],
  )

  const handleSendWhatsAppOtp = async () => {
    if (!config || cooldownSec > 0) return
    const norm = normalizePhoneE164(dialCode, phoneInput)
    if (!norm.ok) {
      setWalletMsg({ kind: 'err', text: norm.error })
      return
    }
    setAuthBusy(true)
    setWalletMsg(null)
    try {
      await sendWhatsAppOtp(config.supabaseUrl, config.supabaseAnonKey, norm.phone)
      setSentPhone(norm.phone)
      setOtpSent(true)
      setCooldownSec(60)
      setWalletMsg({ kind: 'ok', text: `6 位验证码已发送至 WhatsApp（${norm.phone}），请查收并填入。` })
    } catch (e) {
      setWalletMsg({ kind: 'err', text: e instanceof Error ? e.message : '发送失败' })
    } finally {
      setAuthBusy(false)
    }
  }

  const handleVerifyWhatsAppOtp = async () => {
    if (!config || !otpInput.trim()) return
    const targetPhone = sentPhone || (() => {
      const r = normalizePhoneE164(dialCode, phoneInput)
      return r.ok ? r.phone : ''
    })()
    if (!targetPhone) {
      setWalletMsg({ kind: 'err', text: '请先输入有效的手机号码并获取验证码' })
      return
    }
    setAuthBusy(true)
    setWalletMsg(null)
    try {
      const s = await verifyWhatsAppOtp(config.supabaseUrl, config.supabaseAnonKey, targetPhone, otpInput)
      setSession(s)
      setOtpSent(false)
      setSentPhone('')
      setOtpInput('')
      setCooldownSec(0)
      await refreshWallet(config, s)
      setWalletMsg({ kind: 'ok', text: '登录成功！' })
    } catch (e) {
      setWalletMsg({ kind: 'err', text: e instanceof Error ? e.message : '验证失败' })
    } finally {
      setAuthBusy(false)
    }
  }

  const handleRedeem = async () => {
    if (!config || !voucherCode.trim()) return
    const token = await getValidToken(config.supabaseUrl, config.supabaseAnonKey)
    if (!token) {
      setSession(null)
      return
    }
    setAuthBusy(true)
    setWalletMsg(null)
    try {
      const res = await redeemCode(token, voucherCode)
      setWallet(res.wallet)
      setVoucherCode('')
      setWalletMsg({ kind: 'ok', text: res.message })
    } catch (e) {
      setWalletMsg({ kind: 'err', text: e instanceof Error ? e.message : '兑换失败' })
    } finally {
      setAuthBusy(false)
    }
  }

  const handleTestTopup = async (packId: PackId) => {
    if (!config) return
    const token = await getValidToken(config.supabaseUrl, config.supabaseAnonKey)
    if (!token) {
      setSession(null)
      return
    }
    setAuthBusy(true)
    setWalletMsg(null)
    try {
      const w = await testTopup(token, packId)
      setWallet(w)
      setWalletMsg({ kind: 'ok', text: '测试点数已到账（30 天有效）！' })
    } catch (e) {
      setWalletMsg({ kind: 'err', text: e instanceof Error ? e.message : '充值失败' })
    } finally {
      setAuthBusy(false)
    }
  }

  const sendTurn = async (rawQuestion: string, isFirstTurn: boolean) => {
    setChatErr('')
    if (!config?.configured) {
      setShowWallet(true)
      setChatErr('站内 AI 接口尚未配置环境变量，请先配置或点击下方「免费复制提示词」。')
      return
    }
    if (!config.aiConfigured) {
      setChatErr('站内 Gemini API 密钥尚未配置（你的点数安全保留，不会扣除）；你可先点击右上角「免费复制提示词」。')
      return
    }
    const token = await getValidToken(config.supabaseUrl, config.supabaseAnonKey)
    if (!token) {
      setSession(null)
      setShowWallet(true)
      setChatErr('请先登录账号并领取或充值点数。')
      return
    }
    if ((wallet?.balance ?? 0) <= 0) {
      setShowWallet(true)
      setChatErr('当前可用点数为 0，请先充值或使用兑换码。')
      return
    }

    const v = validateUserQuestion(rawQuestion)
    if (!v.ok) {
      setChatErr(v.error)
      return
    }

    const prevHistory = messages
    setMessages([...prevHistory, { role: 'user', text: v.text }, { role: 'model', text: '' }])
    if (!isFirstTurn) setFollowInput('')
    setStreaming(true)
    setThinking(true)

    const ctrl = new AbortController()
    abortRef.current = ctrl

    await streamCarbonChat({
      token,
      systemPrompt,
      history: prevHistory,
      userMessage: v.text,
      isFirstTurn,
      signal: ctrl.signal,
      onMeta: ({ remainingBalance }) => {
        if (typeof remainingBalance === 'number') {
          setWallet((w) => (w ? { ...w, balance: remainingBalance } : w))
        }
      },
      onThinking: () => setThinking(true),
      onDelta: (delta) => {
        setThinking(false)
        setMessages((cur) => {
          const copy = [...cur]
          const lastIdx = copy.length - 1
          if (lastIdx >= 0 && copy[lastIdx].role === 'model') {
            copy[lastIdx] = { role: 'model', text: copy[lastIdx].text + delta }
          }
          return copy
        })
      },
      onDone: ({ remainingBalance }) => {
        setThinking(false)
        setStreaming(false)
        if (typeof remainingBalance === 'number') {
          setWallet((w) => (w ? { ...w, balance: remainingBalance } : w))
        }
        if (config && session) void refreshWallet(config, session)
      },
      onError: (msg, refunded) => {
        setThinking(false)
        setStreaming(false)
        setMessages((cur) => {
          const last = cur[cur.length - 1]
          if (last && last.role === 'model' && !last.text) return cur.slice(0, -2)
          return cur
        })
        setChatErr(refunded ? `${msg}（本次点数已自动退回）` : msg)
        if (config && session) void refreshWallet(config, session)
      },
    })
  }

  const startFirstConsult = () => {
    const baseQ = FIRST_TURN_QUESTION[scene]
    const fullQ = firstExtra.trim() ? `${baseQ} 我特别想了解：${firstExtra.trim()}` : baseQ
    const trimmed = fullQ.length > MAX_QUESTION_CHARS ? fullQ.slice(0, MAX_QUESTION_CHARS) : fullQ
    void sendTurn(trimmed, true)
  }

  const yearSelect = (value: number, onChange: (y: number) => void) => (
    <select className={inputCls + ' h-8 w-auto'} value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {yearOpts.map((y) => (
        <option key={y} value={y}>
          {y}
          {t('年')}（{y - birthYear + 1}
          {t('虚岁')}）
        </option>
      ))}
    </select>
  )

  return (
    <Modal title={t('⚡ AI 大师直批 · Gemini 4 Carbon')} onClose={onClose} wide>
      <div className="flex flex-col gap-3 text-[13px] text-[#003054]">
        {/* 顶部状态条：模型标记 + 点数钱包 + 免费复制提示词切换 */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border-[1.5px] border-[#003054] bg-[#F1EFE9] px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-[#003054] px-2 py-0.5 font-mono text-[11px] font-bold text-white">
              Gemini 4 Carbon
            </span>
            <span className="text-[12px] text-[#4A6072]">
              {session
                ? formatAccountLabel(wallet?.phone || session.phone, wallet?.email || session.email) || t('已登录')
                : t('免月费 · 每次提问 1 次')}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {session ? (
              <button
                type="button"
                onClick={() => setShowWallet((v) => !v)}
                className="rounded-md border-[1.5px] border-[#003054] bg-white px-2.5 py-1 text-[12px] font-bold text-[#003054] hover:bg-[#FFFBEB]"
              >
                💎 {t('剩余')} {wallet?.balance ?? '…'} {t('次')} · {showWallet ? t('收起钱包') : t('充值 / 兑换')}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowWallet((v) => !v)}
                className={primaryBtnCls + ' px-2.5 py-1 text-[12px]'}
              >
                🔑 {t('登录 / 领取点数')}
              </button>
            )}
            <button
              type="button"
              onClick={onOpenCopyModal}
              className={btnCls + ' px-2 py-1 text-[12px]'}
              title={t('免费复制提示词去你自己的 ChatGPT 或 Claude')}
            >
              📋 {t('免费复制提示词')}
            </button>
          </div>
        </div>

        {/* 登录与点数钱包抽屉 */}
        {showWallet && (
          <div className="flex flex-col gap-3 rounded-lg border-[1.5px] border-[#003054] bg-[#FFFBEB] p-3">
            {!config ? (
              <div className="text-[12.5px] text-[#4A6072]">{t('正在连接接口配置…')}</div>
            ) : !config.configured ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#C62828]/40 bg-[#FEF2F2] p-2.5 text-[12.5px] text-[#C62828]">
                <span>{t('站内 AI 接口尚未完成后台配置（需设置 Supabase 与 Gemini API 密钥）。你仍可先免费使用「复制提示词」。')}</span>
                <button type="button" onClick={onOpenCopyModal} className={btnCls + ' text-[12px]'}>
                  📋 {t('去复制提示词')}
                </button>
              </div>
            ) : !session ? (
              <div className="flex flex-col gap-2.5">
                <div>
                  <div className="font-bold text-[#003054]">💬 {t('WhatsApp 手机号码快速登录')}</div>
                  <div className="text-[12px] text-[#4A6072]">
                    {t('更换手机或电脑也能同步 30 天剩余次数；生辰盘面仍只保留在本机。')}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <select
                    aria-label={t('国家或地区区号')}
                    className={inputCls + ' h-9 w-auto min-w-[140px]'}
                    value={dialCode}
                    disabled={otpSent}
                    onChange={(e) => setDialCode(e.target.value)}
                  >
                    {PHONE_COUNTRIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {t(c.label)}
                      </option>
                    ))}
                  </select>
                  <input
                    type="tel"
                    inputMode="tel"
                    aria-label={t('WhatsApp 手机号码')}
                    className={inputCls + ' h-9 flex-1 min-w-[160px]'}
                    placeholder={PHONE_COUNTRIES.find((c) => c.code === dialCode)?.placeholder ?? '012-345 6789'}
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                  />
                  <button
                    type="button"
                    disabled={authBusy || !phoneInput.trim() || cooldownSec > 0}
                    onClick={handleSendWhatsAppOtp}
                    className={primaryBtnCls + ' h-9 px-3.5 text-[12.5px]'}
                  >
                    {cooldownSec > 0
                      ? `${t('重新发送')} (${cooldownSec}s)`
                      : t(otpSent ? '重新发送' : '获取 WhatsApp 验证码')}
                  </button>
                </div>
                {otpSent && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      inputMode="numeric"
                      maxLength={6}
                      className={inputCls + ' h-9 w-40 font-mono tracking-widest'}
                      placeholder={t('6 位数字验证码')}
                      value={otpInput}
                      onChange={(e) => setOtpInput(e.target.value)}
                    />
                    <button
                      type="button"
                      disabled={authBusy || !otpInput.trim()}
                      onClick={handleVerifyWhatsAppOtp}
                      className={primaryBtnCls + ' h-9 px-4 text-[13px]'}
                    >
                      {t('确认登录')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOtpSent(false)
                        setSentPhone('')
                        setOtpInput('')
                        setCooldownSec(0)
                        setWalletMsg(null)
                      }}
                      className="text-[12px] text-[#4A6072] underline hover:text-[#003054]"
                    >
                      {t('改填其他号码')}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-[#003054]">
                      📱 {formatAccountLabel(wallet?.phone || session.phone, wallet?.email || session.email) || t('已登录')}
                    </span>
                    <span className="ml-2 text-[12px] text-[#4A6072]">
                      {t('当前总剩余')} <b className="text-[#A85600]">{wallet?.balance ?? 0}</b> {t('次')}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      signOutAuth()
                      setSession(null)
                      setWallet(null)
                    }}
                    className="text-[12px] text-[#4A6072] underline hover:text-[#003054]"
                  >
                    {t('退出登录')}
                  </button>
                </div>

                {/* 未过期点数批次明细 */}
                {wallet && wallet.grants.length > 0 && (
                  <div className="rounded border border-[#003054]/15 bg-white px-2.5 py-2 text-[12px]">
                    <div className="mb-1 font-bold text-[#003054]">{t('有效点数明细（优先扣最快到期批次）')}</div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[#4A6072]">
                      {wallet.grants.map((g) => (
                        <span key={g.id}>
                          • {t('剩余')} <b className="text-[#003054]">{g.remaining}</b>/{g.total} {t('次')}（{fmtDate(g.expiresAt)} {t('到期')}）
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* 三档配套卡片 */}
                <div className="grid gap-2 sm:grid-cols-3">
                  {CREDIT_PACKS.map((p) => (
                    <div
                      key={p.id}
                      className={`flex flex-col justify-between rounded-lg border-[1.5px] bg-white p-2.5 ${
                        p.popular ? 'border-[#003054] shadow-[3px_3px_0_#003054]' : 'border-[#003054]/35'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[16px] font-bold text-[#003054]">RM {p.priceMyr}</span>
                          <span className="rounded bg-[#FFFBEB] px-1.5 py-0.5 text-[11px] font-bold text-[#A85600]">{t(p.badge)}</span>
                        </div>
                        <div className="mt-1 font-bold text-[#003054]">{t(p.title)}</div>
                        <div className="text-[11.5px] text-[#4A6072]">
                          {t(p.unitNote)} · {t('30 天有效')}
                        </div>
                      </div>
                      <div className="mt-2.5 flex flex-col gap-1.5">
                        {(() => {
                          const payLink = config.paymentLinks?.[p.id]
                          const uid = wallet?.userId || session.userId
                          if (payLink && uid) {
                            return (
                              <a
                                href={buildStripePaymentUrl(payLink, uid, wallet?.email || session.email)}
                                className={(p.popular ? primaryBtnCls : btnCls) + ' block w-full py-1.5 text-center text-[12.5px] no-underline'}
                              >
                                💳 {t(`立即购买 RM ${p.priceMyr}`)}
                              </a>
                            )
                          }
                          return !config.allowTestTopup ? (
                            <span className="block rounded border border-dashed border-[#94A3B8] py-1 text-center text-[11px] text-[#4A6072]">
                              {t('即将开放线上付款')}
                            </span>
                          ) : null
                        })()}
                        {config.allowTestTopup && (
                          <button
                            type="button"
                            disabled={authBusy}
                            onClick={() => handleTestTopup(p.id)}
                            className={btnCls + ' w-full py-1 text-[12px]'}
                          >
                            ⚡ {t(`测试充 +${p.totalCredits} 次`)}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="text-[11.5px] text-[#4A6072]">
                  {t('规则说明：每次初批或追问扣 1 次；每笔点数自购买或兑换起满 30 天自动失效（不顺延）；不绑定单一命盘，可帮自己与家人朋友分析。')}
                </div>
                {!config.aiConfigured && (
                  <div className="rounded border border-[#F8961D] bg-white px-2.5 py-1.5 text-[11.5px] text-[#A85600]">
                    ✅ {t('账号登录、Stripe 线上购点与兑换码均已上线；待填入 GEMINI_API_KEY 后即可直接提问。')}
                  </div>
                )}

                {/* 兑换码充值 */}
                <div className="flex flex-wrap items-center gap-2 border-t border-[#003054]/15 pt-2">
                  <span className="text-[12px] font-bold text-[#003054]">🎟️ {t('兑换码充值')}</span>
                  <input
                    className={inputCls + ' h-8 w-44 font-mono uppercase'}
                    placeholder={t('输入兑换码')}
                    value={voucherCode}
                    onChange={(e) => setVoucherCode(e.target.value)}
                  />
                  <button type="button" disabled={authBusy || !voucherCode.trim()} onClick={handleRedeem} className={btnCls + ' h-8'}>
                    {t('立即兑换')}
                  </button>
                </div>
              </div>
            )}

            {walletMsg && (
              <div className={`text-[12px] font-medium ${walletMsg.kind === 'ok' ? 'text-[#15803D]' : 'text-[#C62828]'}`} role="status">
                {t(walletMsg.text)}
              </div>
            )}
          </div>
        )}

        {/* 尚未开始对话：选择本次咨询模式 + 可选问诊背景 + 启动初批 */}
        {messages.length === 0 ? (
          <div className="flex flex-col gap-3">
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t('直批咨询模式')}>
              {SCENE_CARDS.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  role="radio"
                  aria-checked={scene === c.key}
                  onClick={() => setScene(c.key)}
                  className={`rounded-lg border-[1.5px] p-2.5 text-left transition-colors ${
                    scene === c.key ? 'border-[#003054] bg-[#FFFBEB] shadow-[3px_3px_0_#003054]' : 'border-[#003054]/30 bg-white hover:bg-[#F8FAFC]'
                  }`}
                >
                  <div className="font-bold text-[#003054]">
                    {c.icon} {t(c.title)}
                  </div>
                  <div className="mt-0.5 text-[12px] text-[#4A6072]">{t(c.sub)}</div>
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-2.5 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] p-3">
              {scene === 'career' && (
                <div className="flex flex-wrap items-end gap-4">
                  <label>
                    <span className={labelCls}>{t('起始年份')}</span>
                    {yearSelect(startYear, setStartYear)}
                  </label>
                  <div>
                    <span className={labelCls}>{t('规划跨度')}</span>
                    <div className="flex gap-1">
                      {([3, 5] as const).map((n) => (
                        <button key={n} type="button" aria-pressed={span === n} className={segBtn(span === n)} onClick={() => setSpan(n)}>
                          {t(`未来 ${n} 年`)}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {scene === 'annual' && (
                <div>
                  <span className={labelCls}>{t('目标年份')}</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {yearSelect(targetYear, setTargetYear)}
                    <button type="button" aria-pressed={targetYear === thisYear} className={segBtn(targetYear === thisYear)} onClick={() => setTargetYear(thisYear)}>
                      {t('今年')}
                    </button>
                    <button
                      type="button"
                      aria-pressed={targetYear === clampYear(birthYear, thisYear + 1)}
                      className={segBtn(targetYear === clampYear(birthYear, thisYear + 1) && targetYear !== thisYear)}
                      onClick={() => setTargetYear(clampYear(birthYear, thisYear + 1))}
                    >
                      {t('明年')}
                    </button>
                  </div>
                </div>
              )}

              {scene === 'rectify' ? (
                <>
                  <div>
                    <span className={labelCls}>{t('候选时辰对比范围')}</span>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          ['next', `当前 vs 下一时辰（${curHour} vs ${nextHour}，推荐）`],
                          ['prev', `当前 vs 上一时辰（${prevHour} vs ${curHour}）`],
                          ['three', `前后三时辰对比（${prevHour} / ${curHour} / ${nextHour}）`],
                        ] as const
                      ).map(([k, lb]) => (
                        <button key={k} type="button" aria-pressed={rectifyScope === k} className={segBtn(rectifyScope === k)} onClick={() => setRectifyScope(k)}>
                          {t(lb)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <label>
                    <span className={labelCls}>{t('过往关键年份大事记（选填，留空则由 AI 盲测出题）')}</span>
                    <input
                      className={inputCls + ' h-9'}
                      value={pastEvents}
                      placeholder={t('例：2020年换工作，2023年结婚买房')}
                      onChange={(e) => setPastEvents(e.target.value)}
                    />
                  </label>
                </>
              ) : (
                <>
                  <div>
                    <span className={labelCls}>{t('问诊背景（全部选填，填了更贴合实际）')}</span>
                    <div className="flex flex-wrap gap-1.5">
                      {STATUS_CHIPS.map((c) => (
                        <button key={c.key} type="button" aria-pressed={status === c.key} className={chipCls(status === c.key)} onClick={() => setStatus(status === c.key ? null : c.key)}>
                          {t(chipLabel(c))}
                        </button>
                      ))}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {MARITAL_CHIPS.map((c) => (
                        <button key={c.key} type="button" aria-pressed={marital === c.key} className={chipCls(marital === c.key)} onClick={() => setMarital(marital === c.key ? null : c.key)}>
                          {t(chipLabel(c))}
                        </button>
                      ))}
                      <span className="text-[#94A3B8]">|</span>
                      {KIDS_CHIPS.map((c) => (
                        <button key={c.key} type="button" aria-pressed={kids === c.key} className={chipCls(kids === c.key)} onClick={() => setKids(kids === c.key ? null : c.key)}>
                          {t(chipLabel(c))}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      className={inputCls + ' h-9'}
                      value={occupation}
                      placeholder={t('具体工作 / 行业（选填）')}
                      onChange={(e) => setOccupation(e.target.value)}
                    />
                    <input
                      className={inputCls + ' h-9'}
                      value={pastContext}
                      placeholder={t('过去 1～3 年经营或生活近况（选填）')}
                      onChange={(e) => setPastContext(e.target.value)}
                    />
                  </div>
                  {scene !== 'life' && (
                    <div className="flex flex-wrap gap-1.5">
                      {FOCUS_CHIPS.map((c) => (
                        <button key={c.key} type="button" aria-pressed={focus.includes(c.key)} className={chipCls(focus.includes(c.key))} onClick={() => toggleFocus(c.key)}>
                          {t(chipLabel(c))}
                        </button>
                      ))}
                    </div>
                  )}
                  <input
                    className={inputCls + ' h-9'}
                    maxLength={350}
                    value={firstExtra}
                    placeholder={t('我具体想重点问的问题（选填，例如：明年适不适合转行？）')}
                    onChange={(e) => setFirstExtra(e.target.value)}
                  />
                </>
              )}
            </div>

            {chatErr && (
              <div className="rounded-md border border-[#C62828] bg-[#FEF2F2] px-3 py-2 text-[12.5px] text-[#C62828]" role="alert">
                {t(chatErr)}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pb-[3px] pr-[3px]">
              <span className="text-[11.5px] text-[#4A6072]">🔒 {t('仅记录剩余次数，绝不留存你的生辰八字与对话内容')}</span>
              <button type="button" disabled={streaming} onClick={startFirstConsult} className={primaryBtnCls + ' px-5 py-2 text-[14px]'}>
                ⚡ {t('开始 Gemini 4 Carbon 深度初批（消耗 1 次）')}
              </button>
            </div>
          </div>
        ) : (
          /* 进行中的多轮对话界面 */
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between text-[12px] text-[#4A6072]">
              <span>
                {t('当前专题：')}
                <b className="text-[#003054]">{t(SCENE_CARDS.find((s) => s.key === scene)!.title)}</b>
              </span>
              <button
                type="button"
                disabled={streaming}
                onClick={() => {
                  setMessages([])
                  setChatErr('')
                }}
                className="underline hover:text-[#003054] disabled:opacity-40"
              >
                ↺ {t('重新选择模式开始')}
              </button>
            </div>

            <div className="flex max-h-[46vh] flex-col gap-3 overflow-y-auto rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] p-3">
              {messages.map((m, idx) => (
                <div
                  key={idx}
                  className={
                    m.role === 'user'
                      ? 'ml-auto max-w-[85%] rounded-xl border-[1.5px] border-[#003054] bg-[#003054] px-3.5 py-2 text-[13px] text-white'
                      : 'mr-auto w-full rounded-xl border-[1.5px] border-[#003054] bg-white px-4 py-3 shadow-[2px_2px_0_#003054]'
                  }
                >
                  {m.role === 'user' ? (
                    <div className="whitespace-pre-wrap leading-[1.6]">{m.text}</div>
                  ) : m.text ? (
                    <SimpleMarkdown content={m.text} />
                  ) : thinking ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] font-medium text-[#A85600]">
                      <span>🧠 {t('Gemini 4 Carbon 正在推演星盘四化与叠宫，请稍候…')}</span>
                      <span className="font-mono text-[11.5px] text-[#4A6072]">
                        {elapsedSec > 0 ? `${elapsedSec}s · ` : ''}
                        {t('未出字前停止不扣点')}
                      </span>
                    </div>
                  ) : null}
                </div>
              ))}
              {streaming && thinking && messages[messages.length - 1]?.text !== '' && (
                <div className="text-[12px] text-[#A85600]">🧠 {t('正在推演…')}</div>
              )}
              <div ref={bottomRef} />
            </div>

            {chatErr && (
              <div className="rounded-md border border-[#C62828] bg-[#FEF2F2] px-3 py-2 text-[12.5px] text-[#C62828]" role="alert">
                {t(chatErr)}
              </div>
            )}

            {/* 追问快捷建议（仅非流式状态展示） */}
            {!streaming && (
              <div className="flex flex-wrap gap-1.5">
                {FOLLOWUP_SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setFollowInput(t(s))}
                    className="rounded-full border border-[#003054]/30 bg-white px-2.5 py-1 text-[11.5px] text-[#4A6072] hover:border-[#003054] hover:text-[#003054]"
                  >
                    + {t(s)}
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-end gap-2 pb-[3px] pr-[3px]">
              <div className="relative flex-1">
                <textarea
                  rows={2}
                  maxLength={MAX_QUESTION_CHARS}
                  disabled={streaming}
                  value={followInput}
                  placeholder={t('接着追问具体月份、行业、感情或合作细节（限 500 字）…')}
                  onChange={(e) => setFollowInput(e.target.value)}
                  className={inputCls + ' min-h-[54px] resize-none py-1.5 pr-14 leading-5'}
                />
                <span className="pointer-events-none absolute bottom-1.5 right-2 font-mono text-[10.5px] text-[#94A3B8]">
                  {followInput.length}/{MAX_QUESTION_CHARS}
                </span>
              </div>
              {streaming ? (
                <button
                  type="button"
                  onClick={() => {
                    abortRef.current?.abort()
                    setStreaming(false)
                    setThinking(false)
                    setMessages((cur) => {
                      const last = cur[cur.length - 1]
                      if (last && last.role === 'model' && !last.text) return cur.slice(0, -2)
                      return cur
                    })
                    if (config && session) {
                      window.setTimeout(() => {
                        void refreshWallet(config, session)
                      }, 900)
                    }
                  }}
                  className={btnCls + ' h-[54px] px-4 text-[#C62828]'}
                >
                  {t('停止')}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!followInput.trim()}
                  onClick={() => void sendTurn(followInput, false)}
                  className={primaryBtnCls + ' h-[54px] px-4 text-[13.5px]'}
                >
                  {t('发送（1 次）')}
                </button>
              )}
            </div>
            <div className="text-[11px] text-[#4A6072]">🔒 {t('本站数据库只记录账号剩余次数，绝不储存生辰八字与聊天记录（关闭窗口即清空）')}</div>
          </div>
        )}
      </div>
    </Modal>
  )
}
