import { useEffect, useMemo, useRef, useState, type ClipboardEvent } from 'react'
import type { BirthInput, ResolvedBirth } from '../../core/calendar'
import { BRANCHES, mod12 } from '../../core/constants/base'
import {
  CREDIT_PACKS, MAX_QUESTION_CHARS, PHONE_COUNTRIES, buildStripePaymentUrl,
  formatAccountLabel, markdownToCleanText, normalizePhoneE164, validateUserQuestion,
  type ChatTurn, type PackId, type WalletState,
} from '../../core/aiChat'
import {
  FOCUS_CHIPS, KIDS_CHIPS, MARITAL_CHIPS, PARTNER_RELATIONS, STATUS_CHIPS, YEAR_SPAN_LIMIT,
  buildPrompt, chipLabel, clampYear, extractPureC5vucTree,
  type FocusKey, type KidsKey, type MaritalKey, type PartnerAttachment, type RectifyScope, type StatusKey,
} from '../../core/exporter'
import type { Chart } from '../../core/ziwei'
import {
  deleteCloudThread, fetchApiConfig, fetchCloudThreads, fetchWallet, getValidToken, loadAuthSession,
  pushCloudThread, redeemCode, sendWhatsAppOtp, signOutAuth, streamCarbonChat, testTopup, verifyWhatsAppOtp,
  type ApiConfig, type AuthSession,
} from '../../state/aiClient'
import { downloadText, upsertCase, type SavedCase } from '../../state/cases'
import {
  EMPTY_PROFILE_MEMORY, buildThreadTitle, chartFingerprint, formatChartShortLabel,
  formatThreadTranscript, loadChartProfile, loadLocalThreads, loadStorageMode, mergeThreadLists,
  newThreadId, saveChartProfile, saveLocalThreads, saveStorageMode, upsertThreadList,
  type ConsultThread, type RichChatMessage, type StorageMode,
} from '../../state/chatHistory'
import { useLang, useT } from '../../state/lang'
import { btnCls, inputCls, labelCls, primaryBtnCls, segCls } from '../theme'
import { PartnerPickerModal } from './PartnerPickerModal'
import { SimpleMarkdown } from './SimpleMarkdown'

export type AiConsultScene = 'life' | 'annual' | 'career' | 'rectify'

interface Props {
  birth: ResolvedBirth
  chart: Chart
  overlap?: string[][]
  cases?: SavedCase[]
  onUpdateCases?: (c: SavedCase[]) => void
  initialScene?: AiConsultScene
  justPaid?: boolean
  /** 切换到免费「复制提示词」窗口 */
  onOpenCopyModal: () => void
  onClose: () => void
}

const SCENE_CARDS: { key: AiConsultScene; icon: string; title: string; shortTitle: string; sub: string }[] = [
  { key: 'life', icon: '🧭', title: '一生总格局 + 十年大运', shortTitle: '大运全景', sub: '性格天赋、适合方向、感情与大运起伏' },
  { key: 'annual', icon: '📅', title: '年度精批 + 12 流月', shortTitle: '年度12流月', sub: '今年或明年 1～12 月顺逆节奏' },
  { key: 'career', icon: '🎯', title: '未来 3～5 年规划', shortTitle: '未来3～5年', sub: '转职、做生意、感情置产逐年对比' },
  { key: 'rectify', icon: '🔍', title: 'AI 时辰定盘印证', shortTitle: '时辰定盘', sub: '不确定时辰时对比相邻两张盘' },
]

const FIRST_TURN_QUESTION: Record<AiConsultScene, string> = {
  life: '请结合我的命盘与上述信息，帮我做一次通透的一生总格局与大运交底。',
  annual: '请帮我细看这一整年与农历十二个流月的顺逆节奏和发力时机。',
  career: '请帮我梳理接下来这几年的运势起伏、进退节奏与关键注意事项。',
  rectify: '请对比这几张候选时辰命盘的鲜明反差，并帮我核对过往经历来定盘。',
}

const PARTNER_STARTER_QUESTION: Record<'spouse' | 'business' | 'family', string> = {
  spouse: '请结合我们两人的命盘做深度夫妻感情合参：三观性格互补点、夫妻宫互参、今年流年相处重点与避坑建议。',
  business: '请结合我们两人的命盘做生意合伙合参：各自优势分工（谁宜主外谁宜主内）、财官互补度、合作风险与流年节奏。',
  family: '请结合我们两人的命盘做家人亲子合参：双方性格特质、沟通互动盲点与彼此赋能的最佳相处方式。',
}

const FOLLOWUP_SUGGESTIONS = [
  '今年哪几个月最适合主动发力？',
  '感情与伴侣相处最需要注意什么？',
  '事业合作和求财节奏怎么安排更稳？',
]

const chipCls = (on: boolean) =>
  `rounded-full border-[1.5px] px-2.5 py-1 text-left text-[12px] leading-[17px] transition-colors ${segCls(on)}`
const segBtn = (on: boolean) => `rounded-md border-[1.5px] px-2.5 py-1 text-[12px] ${segCls(on)}`

const fmtDate = (iso: string) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const fmtShortTime = (ms: number) => {
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return ''
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${m}-${day} ${hh}:${mm}`
}

const copyTextToClipboard = async (text: string): Promise<boolean> => {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* fallback below */
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

export function AiConsultModal({
  birth,
  chart,
  overlap,
  cases = [],
  onUpdateCases,
  initialScene = 'life',
  justPaid = false,
  onOpenCopyModal,
  onClose,
}: Props) {
  const t = useT()
  const lang = useLang()
  const birthYear = birth.ziwei.lunarYear
  const [thisYear] = useState(() => clampYear(birthYear, new Date().getFullYear()))
  const yearOpts = useMemo(() => Array.from({ length: YEAR_SPAN_LIMIT + 1 }, (_, i) => birthYear + i), [birthYear])

  const currentChartKey = useMemo(() => chartFingerprint(birth.input), [birth.input])
  const currentChartLabel = useMemo(() => formatChartShortLabel(birth.input), [birth.input])

  // 场景、双人合参与问诊背景
  const [scene, setScene] = useState<AiConsultScene>(initialScene)
  const [startYear, setStartYear] = useState(thisYear)
  const [span, setSpan] = useState<3 | 5>(5)
  const [targetYear, setTargetYear] = useState(thisYear)
  const [rectifyScope, setRectifyScope] = useState<RectifyScope>('next')
  const [partner, setPartner] = useState<PartnerAttachment | null>(null)
  const [showPartnerModal, setShowPartnerModal] = useState(false)
  const [showProfileBox, setShowProfileBox] = useState(false)

  const [pastEvents, setPastEvents] = useState('')
  const [status, setStatus] = useState<StatusKey | null>(null)
  const [marital, setMarital] = useState<MaritalKey | null>(null)
  const [kids, setKids] = useState<KidsKey | null>(null)
  const [occupation, setOccupation] = useState('')
  const [pastContext, setPastContext] = useState('')
  const [focus, setFocus] = useState<FocusKey[]>([])
  const [firstExtra, setFirstExtra] = useState('')

  // 历史记录与存储模式（默认本地隐私优先）
  const [storageMode, setStorageMode] = useState<StorageMode>('local')
  const [threads, setThreads] = useState<ConsultThread[]>([])
  const [activeThreadId, setActiveThreadId] = useState<string>(() => newThreadId())
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [syncBusy, setSyncBusy] = useState(false)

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

  // 对话流与交互提示状态
  const [messages, setMessages] = useState<RichChatMessage[]>([])
  const [composerInput, setComposerInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [thinking, setThinking] = useState(false)
  const [elapsedSec, setElapsedSec] = useState(0)
  const [chatErr, setChatErr] = useState('')
  const [toast, setToast] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [pendingSwitchHint, setPendingSwitchHint] = useState<string | null>(null)

  const abortRef = useRef<AbortController | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const lastContextSigRef = useRef<string>('')

  const curHour = BRANCHES[birth.ziwei.hour] + '时'
  const prevHour = BRANCHES[mod12(birth.ziwei.hour - 1)] + '时'
  const nextHour = BRANCHES[mod12(birth.ziwei.hour + 1)] + '时'

  const showToast = (msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2600)
  }

  const contextSignature = useMemo(() => {
    const sub =
      scene === 'annual' ? String(targetYear) : scene === 'career' ? `${startYear}-${span}` : scene === 'rectify' ? rectifyScope : 'life'
    const pSig = partner ? `${partner.relation}:${partner.label}` : 'single'
    return `${scene}:${sub}:${pSig}`
  }, [scene, targetYear, startYear, span, rectifyScope, partner])

  const describeCurrentContext = () => {
    const sceneTitle =
      scene === 'annual'
        ? `${targetYear}年年度精批+12流月`
        : scene === 'career'
          ? `${startYear}年起未来${span}年规划`
          : scene === 'rectify'
            ? 'AI时辰定盘印证'
            : '一生总格局+十年大运'
    if (partner) {
      const rel = PARTNER_RELATIONS.find((r) => r.key === partner.relation)?.label ?? '合参'
      return `${sceneTitle} · 双人合参：${partner.label}（${rel}）`
    }
    return sceneTitle
  }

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

  // 客户端挂载后加载本地历史记录、存储偏好与当前命盘画像记忆
  useEffect(() => {
    const savedMode = loadStorageMode()
    setStorageMode(savedMode)

    const prof = loadChartProfile(currentChartKey)
    setStatus(prof.status)
    setMarital(prof.marital)
    setKids(prof.kids)
    setOccupation(prof.occupation)
    setPastContext(prof.pastContext)
    setPastEvents(prof.pastEvents)
    setFocus(prof.focus)

    const local = loadLocalThreads()
    setThreads(local)
    // 若用户直接点「用 AI 印证定盘」进来，则开新定盘页；否则自动恢复当前命盘最近一场未关对话
    const latestForChart = initialScene === 'rectify' ? undefined : local.find((th) => th.chartKey === currentChartKey && th.messages.length > 0)
    if (latestForChart) {
      setActiveThreadId(latestForChart.id)
      setMessages(latestForChart.messages)
      setScene(latestForChart.scene)
      setTargetYear(clampYear(birthYear, latestForChart.targetYear || thisYear))
      setStartYear(clampYear(birthYear, latestForChart.startYear || thisYear))
      setSpan(latestForChart.span === 3 ? 3 : 5)
      setRectifyScope(latestForChart.rectifyScope || 'next')
      setPartner(latestForChart.partner ?? null)
    }
  }, [currentChartKey, birthYear, thisYear, initialScene])

  // 自动记忆当前命盘的问诊背景
  useEffect(() => {
    const isEmpty =
      !status && !marital && !kids && !occupation.trim() && !pastContext.trim() && !pastEvents.trim() && focus.length === 0
    if (isEmpty && loadChartProfile(currentChartKey) === EMPTY_PROFILE_MEMORY) return
    saveChartProfile(currentChartKey, {
      status,
      marital,
      kids,
      occupation,
      pastContext,
      pastEvents,
      focus,
    })
  }, [currentChartKey, status, marital, kids, occupation, pastContext, pastEvents, focus])

  // 初始化 API 配置、钱包与可选云端同步
  useEffect(() => {
    let alive = true
    const timers: number[] = []
    fetchApiConfig().then(async (cfg) => {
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
        if (loadStorageMode() === 'cloud') {
          const token = await getValidToken(cfg.supabaseUrl, cfg.supabaseAnonKey)
          if (token && alive) {
            try {
              const remote = await fetchCloudThreads(token)
              if (!alive) return
              setThreads((cur) => {
                const merged = mergeThreadLists(cur, remote)
                saveLocalThreads(merged)
                return merged
              })
            } catch {
              /* keep local silently */
            }
          }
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
        question: messages.length === 0 ? firstExtra : undefined,
        partner,
      }),
    [
      birth, chart, scene, lang, overlap, startYear, span, targetYear,
      rectifyScope, pastEvents, status, marital, kids, occupation, pastContext, focus, firstExtra, partner, messages.length,
    ],
  )

  const persistActiveThread = async (
    nextMsgs: RichChatMessage[],
    overridePartner: PartnerAttachment | null = partner,
    overrideScene: AiConsultScene = scene,
  ) => {
    if (!nextMsgs.some((m) => m.text.trim().length > 0)) return
    const firstUserQ = nextMsgs.find((m) => m.role === 'user')?.text ?? ''
    const existing = threads.find((th) => th.id === activeThreadId)
    const now = Date.now()
    const threadObj: ConsultThread = {
      id: activeThreadId,
      title: existing?.title || buildThreadTitle(currentChartLabel, firstUserQ, overridePartner),
      chartKey: currentChartKey,
      chartLabel: currentChartLabel,
      scene: overrideScene,
      targetYear,
      startYear,
      span,
      rectifyScope,
      partner: overridePartner,
      messages: nextMsgs,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
    setThreads((cur) => {
      const next = upsertThreadList(cur, threadObj)
      saveLocalThreads(next)
      return next
    })
    if (storageMode === 'cloud' && config?.configured && session) {
      const token = await getValidToken(config.supabaseUrl, config.supabaseAnonKey)
      if (token) {
        void pushCloudThread(token, threadObj).catch(() => {})
      }
    }
  }

  const handleToggleStorageMode = async (nextMode: StorageMode) => {
    if (nextMode === storageMode) return
    if (nextMode === 'local') {
      setStorageMode('local')
      saveStorageMode('local')
      showToast('已切换为仅保存在本机浏览器')
      return
    }
    if (!session || !config?.configured) {
      setShowWallet(true)
      setWalletMsg({ kind: 'err', text: '请先用 WhatsApp 登录账号，即可开启跨手机与电脑云端对话同步' })
      return
    }
    setSyncBusy(true)
    try {
      const token = await getValidToken(config.supabaseUrl, config.supabaseAnonKey)
      if (!token) {
        setShowWallet(true)
        return
      }
      setStorageMode('cloud')
      saveStorageMode('cloud')
      const remote = await fetchCloudThreads(token)
      const merged = mergeThreadLists(threads, remote)
      setThreads(merged)
      saveLocalThreads(merged)
      // 把本地已有的前 10 条同步上云
      for (const th of merged.slice(0, 10)) {
        await pushCloudThread(token, th).catch(() => {})
      }
      showToast('☁️ 已开启云端同步，换设备登录同一手机号即可查看对话')
    } catch (e) {
      setChatErr(e instanceof Error ? e.message : '开启云端同步失败')
    } finally {
      setSyncBusy(false)
    }
  }

  const startNewThread = () => {
    if (streaming) return
    setActiveThreadId(newThreadId())
    setMessages([])
    setPartner(null)
    setPendingSwitchHint(null)
    setChatErr('')
    setComposerInput('')
    lastContextSigRef.current = ''
    setSidebarOpen(false)
  }

  const selectThread = (th: ConsultThread) => {
    if (streaming) return
    setActiveThreadId(th.id)
    setMessages(th.messages)
    setScene(th.scene)
    setTargetYear(clampYear(birthYear, th.targetYear || thisYear))
    setStartYear(clampYear(birthYear, th.startYear || thisYear))
    setSpan(th.span === 3 ? 3 : 5)
    setRectifyScope(th.rectifyScope || 'next')
    setPartner(th.partner ?? null)
    setPendingSwitchHint(null)
    setChatErr('')
    setSidebarOpen(false)
  }

  const handleDeleteThread = async (id: string) => {
    setThreads((cur) => {
      const next = cur.filter((x) => x.id !== id)
      saveLocalThreads(next)
      return next
    })
    if (id === activeThreadId) {
      setActiveThreadId(newThreadId())
      setMessages([])
      setPendingSwitchHint(null)
    }
    if (storageMode === 'cloud' && config?.configured && session) {
      const token = await getValidToken(config.supabaseUrl, config.supabaseAnonKey)
      if (token) void deleteCloudThread(token, id).catch(() => {})
    }
  }

  const handleSwitchScene = (nextScene: AiConsultScene) => {
    setScene(nextScene)
    if (nextScene === 'rectify' && partner) {
      setPartner(null)
    }
    if (messages.length > 0) {
      const card = SCENE_CARDS.find((c) => c.key === nextScene)!
      setPendingSwitchHint(
        nextScene === 'annual'
          ? `承接前文，请进一步细看我 ${targetYear} 年及农历十二个流月的顺逆节奏与注意事项。`
          : nextScene === 'career'
            ? `承接前文，请帮我梳理 ${startYear} 年起未来 ${span} 年的逐年运势节奏与关键抉择。`
            : nextScene === 'rectify'
              ? FIRST_TURN_QUESTION.rectify
              : `承接前文，请从一生总格局与十年大运脉络帮我做整体梳理。`,
      )
      showToast(`已切换底层排盘视角为「${card.shortTitle}」，对话记录完整保留`)
    }
  }

  const handleAttachPartner = (att: PartnerAttachment, saveCaseInput?: BirthInput) => {
    if (saveCaseInput && onUpdateCases) {
      onUpdateCases(upsertCase(cases, saveCaseInput))
    }
    if (scene === 'rectify') setScene('life')
    setPartner(att)
    setShowPartnerModal(false)
    const starter = PARTNER_STARTER_QUESTION[att.relation]
    if (messages.length > 0) {
      setPendingSwitchHint(`承接刚才的分析，现在把「${att.label}」的命盘也加进来：${starter}`)
    }
    showToast(`💞 已挂载合参命盘：${att.label}`)
  }

  const handleComposerPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const text = e.clipboardData?.getData('text') ?? ''
    if (text.length < 180) return
    if (!text.includes('紫微斗数命盘数据') && !text.includes('紫微斗數命盤數據')) return
    const parsed = extractPureC5vucTree(text)
    if (!parsed.ok) return
    e.preventDefault()
    if (scene === 'rectify') setScene('life')
    const att: PartnerAttachment = {
      kind: 'pasted',
      label: parsed.label,
      relation: partner?.relation ?? 'spouse',
      rawTree: parsed.tree,
    }
    setPartner(att)
    if (messages.length > 0) {
      setPendingSwitchHint(`承接刚才的分析，请结合刚挂载的「${att.label}」做双人合参对比。`)
    }
    showToast(`📎 已自动识别并挂载粘贴命盘：${att.label}`)
  }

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
    const targetPhone =
      sentPhone ||
      (() => {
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

  const sendTurn = async (rawQuestion: string, clearComposerAfter = true) => {
    setChatErr('')
    if (!config?.configured) {
      setShowWallet(true)
      setChatErr('站内 AI 接口尚未配置环境变量，请先配置或点击右上角「免费复制提示词」。')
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
      setChatErr('请先用 WhatsApp 登录账号并领取或充值点数。')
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

    const prevMessages = messages
    const isFirstTurn = prevMessages.length === 0
    const contextChanged = !isFirstTurn && lastContextSigRef.current !== '' && lastContextSigRef.current !== contextSignature
    const contextNote = isFirstTurn
      ? partner
        ? describeCurrentContext()
        : undefined
      : contextChanged
        ? `已切换排盘视角：${describeCurrentContext()}`
        : undefined
    lastContextSigRef.current = contextSignature
    setPendingSwitchHint(null)

    const now = Date.now()
    const userTurn: RichChatMessage = { role: 'user', text: v.text, createdAt: now, contextNote }
    const modelPlaceholder: RichChatMessage = { role: 'model', text: '', createdAt: now + 1 }
    const initialNext = [...prevMessages, userTurn, modelPlaceholder]
    setMessages(initialNext)
    if (clearComposerAfter) setComposerInput('')
    setStreaming(true)
    setThinking(true)

    const ctrl = new AbortController()
    abortRef.current = ctrl

    const apiHistory: ChatTurn[] = prevMessages
      .filter((m) => m.text.trim().length > 0)
      .map((m) => ({ role: m.role, text: m.text }))

    let latestMsgs = initialNext

    await streamCarbonChat({
      token,
      systemPrompt,
      history: apiHistory,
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
            copy[lastIdx] = { ...copy[lastIdx], text: copy[lastIdx].text + delta }
          }
          latestMsgs = copy
          saveLocalThreads(
            upsertThreadList(loadLocalThreads(), {
              id: activeThreadId,
              title:
                threads.find((th) => th.id === activeThreadId)?.title ||
                buildThreadTitle(currentChartLabel, copy.find((m) => m.role === 'user')?.text ?? v.text, partner),
              chartKey: currentChartKey,
              chartLabel: currentChartLabel,
              scene,
              targetYear,
              startYear,
              span,
              rectifyScope,
              partner,
              messages: copy,
              createdAt: threads.find((th) => th.id === activeThreadId)?.createdAt ?? now,
              updatedAt: Date.now(),
            }),
          )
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
        void persistActiveThread(latestMsgs)
      },
      onError: (msg, refunded) => {
        setThinking(false)
        setStreaming(false)
        setMessages((cur) => {
          const last = cur[cur.length - 1]
          if (last && last.role === 'model' && !last.text) {
            const rolled = cur.slice(0, -2)
            latestMsgs = rolled
            return rolled
          }
          latestMsgs = cur
          return cur
        })
        if (latestMsgs.some((m) => m.role === 'model' && m.text.trim())) {
          void persistActiveThread(latestMsgs)
        }
        setChatErr(refunded ? `${msg}（本次点数已自动退回）` : msg)
        if (config && session) void refreshWallet(config, session)
      },
    })
  }

  const startFirstConsult = () => {
    const baseQ = partner ? PARTNER_STARTER_QUESTION[partner.relation] : FIRST_TURN_QUESTION[scene]
    const fullQ = firstExtra.trim() ? `${baseQ} 我特别想了解：${firstExtra.trim()}` : baseQ
    const trimmed = fullQ.length > MAX_QUESTION_CHARS ? fullQ.slice(0, MAX_QUESTION_CHARS) : fullQ
    void sendTurn(trimmed, false)
  }

  const handleCopySingle = async (idx: number, rawMd: string, clean: boolean) => {
    const out = clean ? markdownToCleanText(rawMd) : rawMd
    const ok = await copyTextToClipboard(out)
    if (ok) {
      const key = `${idx}-${clean ? 'clean' : 'raw'}`
      setCopiedId(key)
      window.setTimeout(() => setCopiedId((cur) => (cur === key ? null : cur)), 2000)
    }
  }

  const buildCurrentThreadSnapshot = (): ConsultThread => {
    const existing = threads.find((th) => th.id === activeThreadId)
    const firstQ = messages.find((m) => m.role === 'user')?.text ?? ''
    return {
      id: activeThreadId,
      title: existing?.title || buildThreadTitle(currentChartLabel, firstQ, partner),
      chartKey: currentChartKey,
      chartLabel: currentChartLabel,
      scene,
      targetYear,
      startYear,
      span,
      rectifyScope,
      partner,
      messages,
      createdAt: existing?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
    }
  }

  const handleCopyAll = async () => {
    const txt = formatThreadTranscript(buildCurrentThreadSnapshot())
    const ok = await copyTextToClipboard(txt)
    if (ok) {
      setCopiedId('all')
      window.setTimeout(() => setCopiedId((cur) => (cur === 'all' ? null : cur)), 2000)
      showToast('✓ 已复制整场问诊批文（可直接粘贴到 WhatsApp 或备忘录）')
    }
  }

  const handleDownloadTranscript = () => {
    const snap = buildCurrentThreadSnapshot()
    const txt = formatThreadTranscript(snap)
    const safeName = currentChartLabel.replace(/[^\u4e00-\u9fa5a-zA-Z0-9_-]+/g, '-')
    downloadText(`紫微直批-${safeName}.txt`, txt, 'text/plain;charset=utf-8')
  }

  const yearSelect = (value: number, onChange: (y: number) => void) => (
    <select
      className="h-7 rounded border border-[#003054]/35 bg-white px-1.5 text-[12px] text-[#003054] focus:border-[#003054] focus:outline-none"
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
    >
      {yearOpts.map((y) => (
        <option key={y} value={y}>
          {y}
          {t('年')}（{y - birthYear + 1}
          {t('虚岁')}）
        </option>
      ))}
    </select>
  )

  const hasCompletedReply = messages.some((m) => m.role === 'model' && m.text.trim().length > 0)

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#F1EFE9] text-[#003054]">
      <div className="flex items-center justify-between border-b-[1.5px] border-[#003054] px-3.5 py-2.5">
        <div className="truncate text-[14px] font-bold text-[#003054]">
          {t('⚡ AI 大师直批 · Gemini 4 Carbon')}
        </div>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="px-1.5 text-lg leading-none text-[#4A6072] hover:text-[#003054] md:hidden"
          aria-label="close sidebar"
        >
          ×
        </button>
      </div>

      <div className="flex flex-col gap-2.5 border-b border-[#003054]/15 p-3">
        <button
          type="button"
          disabled={streaming}
          onClick={startNewThread}
          className={primaryBtnCls + ' w-full py-2 text-[13px]'}
        >
          ＋ {t('新建问诊对话')}
        </button>

        {/* 存储方式双选：默认本地保存，可选云端同步 */}
        <div className="rounded-lg border border-[#003054]/20 bg-white p-2">
          <div className="mb-1 flex items-center justify-between text-[11px] font-bold text-[#4A6072]">
            <span>{t('记录保存方式')}</span>
            {syncBusy && <span className="text-[#A85600]">{t('同步中…')}</span>}
          </div>
          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              disabled={syncBusy}
              onClick={() => void handleToggleStorageMode('local')}
              className={`rounded px-2 py-1 text-[11.5px] transition-colors ${
                storageMode === 'local'
                  ? 'bg-[#003054] font-bold text-white'
                  : 'bg-[#F8FAFC] text-[#4A6072] hover:text-[#003054]'
              }`}
            >
              📱 {t('本地存（首选）')}
            </button>
            <button
              type="button"
              disabled={syncBusy}
              onClick={() => void handleToggleStorageMode('cloud')}
              className={`rounded px-2 py-1 text-[11.5px] transition-colors ${
                storageMode === 'cloud'
                  ? 'bg-[#003054] font-bold text-white'
                  : 'bg-[#F8FAFC] text-[#4A6072] hover:text-[#003054]'
              }`}
            >
              ☁️ {t('云端同步')}
            </button>
          </div>
        </div>
      </div>

      {/* 历史对话列表 */}
      <div className="flex-1 overflow-y-auto p-2.5">
        <div className="mb-1.5 px-1 text-[11px] font-bold text-[#4A6072]">
          {t('历史问诊记录')}（{threads.length}）
        </div>
        {threads.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[#94A3B8] px-3 py-4 text-center text-[12px] text-[#4A6072]">
            {t('暂无历史记录，发起提问后会自动保存在这里')}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {threads.map((th) => {
              const isCur = th.id === activeThreadId && messages.length > 0
              const isSameChart = th.chartKey === currentChartKey
              return (
                <div
                  key={th.id}
                  className={`group flex items-start justify-between gap-1 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                    isCur
                      ? 'border-[#003054] bg-[#FFFBEB] shadow-[2px_2px_0_#003054]'
                      : 'border-[#003054]/15 bg-white hover:border-[#003054]/50'
                  }`}
                >
                  <button
                    type="button"
                    disabled={streaming}
                    onClick={() => selectThread(th)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate text-[12.5px] font-bold text-[#003054]">{t(th.title)}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-[#4A6072]">
                      {isSameChart && (
                        <span className="rounded bg-[#003054]/10 px-1 py-0.2 text-[10px] font-bold text-[#003054]">
                          {t('当前盘')}
                        </span>
                      )}
                      {th.partner && (
                        <span className="rounded bg-[#FFFBEB] px-1 py-0.2 text-[10px] font-bold text-[#A85600]">
                          💞 {t('合盘')}
                        </span>
                      )}
                      <span>{fmtShortTime(th.updatedAt)}</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    title={t('删除此记录')}
                    onClick={() => void handleDeleteThread(th.id)}
                    className="px-1 text-[12px] text-[#94A3B8] hover:text-[#C62828]"
                  >
                    🗑
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <div className="border-t border-[#003054]/15 p-3">
        <button type="button" onClick={onClose} className={btnCls + ' w-full py-1.5 text-[12.5px]'}>
          ← {t('返回星盘界面')}
        </button>
      </div>
    </div>
  )

  return (
    <div className="fixed inset-0 z-50 flex h-[100dvh] w-full overflow-hidden bg-[#F8FAFC] text-[#003054]">
      {/* 桌面端常驻左侧边栏 */}
      <aside className="hidden w-[272px] shrink-0 border-r-[1.5px] border-[#003054] md:block">
        {sidebarContent}
      </aside>

      {/* 手机端抽屉式左侧边栏 */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="h-full w-[280px] max-w-[84vw] border-r-[1.5px] border-[#003054] shadow-xl">
            {sidebarContent}
          </div>
          <div className="flex-1 bg-[#003054]/40" onClick={() => setSidebarOpen(false)} />
        </div>
      )}

      {/* 右侧 ChatGPT / Gemini 风格主对话工作区 */}
      <div className="flex min-w-0 flex-1 flex-col bg-white">
        {/* 顶部操作栏 */}
        <header className="flex flex-wrap items-center justify-between gap-2 border-b-[1.5px] border-[#003054] bg-[#F1EFE9] px-3 py-2 sm:px-4">
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className={btnCls + ' px-2 py-1 text-[12px] md:hidden'}
              aria-label={t('打开历史记录')}
            >
              ☰ {t('记录')}
              {threads.length > 0 ? `(${threads.length})` : ''}
            </button>
            <button
              type="button"
              onClick={onClose}
              className={btnCls + ' px-2 py-1 text-[12px]'}
              title={t('返回命盘网格')}
            >
              ← {t('返回星盘')}
            </button>
            <span className="hidden rounded bg-[#003054] px-2 py-0.5 font-mono text-[11px] font-bold text-white sm:inline">
              Gemini 4 Carbon
            </span>
            <span className="truncate text-[12px] text-[#4A6072]">
              {session
                ? formatAccountLabel(wallet?.phone || session.phone, wallet?.email || session.email) || t('已登录')
                : t('免月费 · 每次提问 1 次')}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pb-[2px] pr-[2px]">
            {hasCompletedReply && (
              <>
                <button
                  type="button"
                  onClick={() => void handleCopyAll()}
                  className={btnCls + ' px-2 py-1 text-[12px]'}
                >
                  {copiedId === 'all' ? `✓ ${t('已复制全文')}` : `📋 ${t('复制全文')}`}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadTranscript}
                  className={btnCls + ' hidden px-2 py-1 text-[12px] sm:inline-block'}
                >
                  📥 {t('下载报告')}
                </button>
              </>
            )}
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
              📋 <span className="hidden sm:inline">{t('免费复制提示词')}</span>
              <span className="sm:hidden">{t('提示词')}</span>
            </button>
          </div>
        </header>

        {/* 轻提示 Toast */}
        {toast && (
          <div className="border-b border-[#003054]/15 bg-[#FFFBEB] px-4 py-1.5 text-center text-[12px] font-medium text-[#003054]">
            {t(toast)}
          </div>
        )}

        {/* 可折叠钱包 / WhatsApp 登录 / Stripe 充值抽屉 */}
        {showWallet && (
          <div className="max-h-[55vh] overflow-y-auto border-b-[1.5px] border-[#003054] bg-[#FFFBEB] px-3 py-3 sm:px-6">
            <div className="mx-auto flex max-w-3xl flex-col gap-3">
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
                      {t('更换手机或电脑也能同步 30 天剩余次数；默认本地隐私保存对话，登录后也可自选开启云端同步。')}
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
                      className={inputCls + ' h-9 min-w-[160px] flex-1'}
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
                        if (storageMode === 'cloud') {
                          setStorageMode('local')
                          saveStorageMode('local')
                        }
                      }}
                      className="text-[12px] text-[#4A6072] underline hover:text-[#003054]"
                    >
                      {t('退出登录')}
                    </button>
                  </div>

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
                    {t('规则说明：不论单人详批或双人合参，每次提问统一扣 1 次；每笔点数自购买或兑换起满 30 天自动失效。')}
                  </div>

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
          </div>
        )}

        {/* 中间主滚动阅读区（宽屏舒适居中，像 ChatGPT / Gemini） */}
        <div className="flex-1 overflow-y-auto px-3 py-4 sm:px-6">
          <div className="mx-auto flex max-w-3xl flex-col gap-4">
            {messages.length === 0 ? (
              /* 欢迎空态：模式卡片 + 双人合盘入口 + 可选问诊背景 + 一键启动 */
              <div className="flex flex-col gap-3.5 py-2">
                <div className="text-center">
                  <div className="text-[18px] font-bold text-[#003054]">
                    {t('想怎么看这张命盘？')}
                  </div>
                  <div className="mt-1 text-[12.5px] text-[#4A6072]">
                    {t('可点选下方模式一键开批，也可直接在底部输入框自由提问、点「➕」加第二人合盘或直接粘贴命盘')}
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t('直批咨询模式')}>
                  {SCENE_CARDS.map((c) => (
                    <button
                      key={c.key}
                      type="button"
                      role="radio"
                      aria-checked={scene === c.key && !partner}
                      onClick={() => handleSwitchScene(c.key)}
                      className={`rounded-xl border-[1.5px] p-3 text-left transition-colors ${
                        scene === c.key && !partner
                          ? 'border-[#003054] bg-[#FFFBEB] shadow-[3px_3px_0_#003054]'
                          : 'border-[#003054]/25 bg-white hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="text-[13.5px] font-bold text-[#003054]">
                        {c.icon} {t(c.title)}
                      </div>
                      <div className="mt-0.5 text-[12px] text-[#4A6072]">{t(c.sub)}</div>
                    </button>
                  ))}

                  {/* 双人合盘专属大卡片 */}
                  <button
                    type="button"
                    onClick={() => setShowPartnerModal(true)}
                    className={`rounded-xl border-[1.5px] p-3 text-left transition-colors sm:col-span-2 ${
                      partner
                        ? 'border-[#003054] bg-[#FFFBEB] shadow-[3px_3px_0_#003054]'
                        : 'border-dashed border-[#003054]/45 bg-[#F8FAFC] hover:border-[#003054] hover:bg-[#FFFBEB]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[13.5px] font-bold text-[#003054]">
                          💞 {t('双人合盘（夫妻伴侣 / 生意合伙 / 父母子女）')}
                        </div>
                        <div className="mt-0.5 text-[12px] text-[#4A6072]">
                          {partner
                            ? `${t('已挂载合参对象：')}${partner.label}（${t('点此可更换')}）`
                            : t('从本机已排命例一键选取、现场输入老公/伴侣/合伙人生辰，或直接粘贴命盘一起合看')}
                        </div>
                      </div>
                      <span className="rounded-md border border-[#003054] bg-white px-2.5 py-1 text-[12px] font-bold text-[#003054]">
                        {partner ? `✓ ${t('已挂双盘')}` : `➕ ${t('选择第二人')}`}
                      </span>
                    </div>
                  </button>
                </div>

                {/* 可折叠的现实背景补充卡（已自动记忆，不挡视线） */}
                <div className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-bold text-[#003054]">
                      ⚙️ {t('补充现实背景与重点问题（选填，本盘会自动记住）')}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowProfileBox((v) => !v)}
                      className="text-[12px] font-medium text-[#A85600] underline"
                    >
                      {showProfileBox ? t('收起选项') : t('展开填写')}
                    </button>
                  </div>

                  {scene === 'rectify' && !partner ? (
                    <div className="mt-2.5 flex flex-col gap-2.5">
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
                      <input
                        className={inputCls + ' h-9'}
                        value={pastEvents}
                        placeholder={t('过往关键年份大事记（选填，例：2020年换工作，2023年结婚买房）')}
                        onChange={(e) => setPastEvents(e.target.value)}
                      />
                    </div>
                  ) : (
                    <>
                      {showProfileBox && (
                        <div className="mt-2.5 flex flex-col gap-2.5">
                          <div className="flex flex-wrap gap-1.5">
                            {STATUS_CHIPS.map((c) => (
                              <button key={c.key} type="button" aria-pressed={status === c.key} className={chipCls(status === c.key)} onClick={() => setStatus(status === c.key ? null : c.key)}>
                                {t(chipLabel(c))}
                              </button>
                            ))}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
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
                        </div>
                      )}
                      <input
                        className={inputCls + ' mt-2.5 h-9'}
                        maxLength={350}
                        value={firstExtra}
                        placeholder={t('我具体想重点问的问题（选填，例如：明年适不适合转行？）')}
                        onChange={(e) => setFirstExtra(e.target.value)}
                      />
                    </>
                  )}
                </div>

                <div className="flex justify-center pb-1">
                  <button
                    type="button"
                    disabled={streaming}
                    onClick={startFirstConsult}
                    className={primaryBtnCls + ' px-6 py-2.5 text-[14px]'}
                  >
                    ⚡ {t('开始 Gemini 4 Carbon 深度初批（消耗 1 次）')}
                  </button>
                </div>
              </div>
            ) : (
              /* 连续多轮对话流（切换模式/加人合盘不断档，每条可一键干净复制） */
              <>
                {messages.map((m, idx) => (
                  <div key={idx} className="flex flex-col gap-2">
                    {m.contextNote && (
                      <div className="my-1 flex items-center justify-center">
                        <span className="rounded-full border border-[#003054]/20 bg-[#FFFBEB] px-3 py-0.5 text-[11.5px] font-medium text-[#A85600]">
                          📌 {t(m.contextNote)}
                        </span>
                      </div>
                    )}
                    {m.role === 'user' ? (
                      <div className="ml-auto max-w-[88%] rounded-2xl border-[1.5px] border-[#003054] bg-[#003054] px-4 py-2.5 text-[13.5px] text-white sm:max-w-[80%]">
                        <div className="whitespace-pre-wrap leading-[1.65]">{m.text}</div>
                      </div>
                    ) : (
                      <div className="mr-auto w-full rounded-2xl border-[1.5px] border-[#003054] bg-white px-4 py-3.5 shadow-[2px_2px_0_#003054] sm:px-5">
                        {m.text ? (
                          <>
                            <SimpleMarkdown content={m.text} />
                            {(!streaming || idx < messages.length - 1) && (
                              <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-[#E2E8F0] pt-2 text-[11.5px]">
                                <button
                                  type="button"
                                  onClick={() => void handleCopySingle(idx, m.text, true)}
                                  className="rounded border border-[#003054]/30 bg-[#F8FAFC] px-2.5 py-1 font-medium text-[#003054] hover:border-[#003054] hover:bg-[#FFFBEB]"
                                >
                                  {copiedId === `${idx}-clean` ? `✓ ${t('已复制纯文本')}` : `📋 ${t('复制本段（适合发 WhatsApp）')}`}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleCopySingle(idx, m.text, false)}
                                  className="rounded border border-transparent px-2 py-1 text-[#4A6072] hover:text-[#003054]"
                                >
                                  {copiedId === `${idx}-raw` ? `✓ ${t('已复制原格式')}` : `📄 ${t('原格式')}`}
                                </button>
                              </div>
                            )}
                          </>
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
                    )}
                  </div>
                ))}
                {streaming && thinking && messages[messages.length - 1]?.text !== '' && (
                  <div className="text-[12px] text-[#A85600]">🧠 {t('正在推演…')}</div>
                )}
              </>
            )}

            {chatErr && (
              <div className="rounded-lg border border-[#C62828] bg-[#FEF2F2] px-3.5 py-2.5 text-[12.5px] text-[#C62828]" role="alert">
                {t(chatErr)}
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        </div>

        {/* 底部固定 ChatGPT / Gemini 风格输入与「➕ 挂盘胶囊」栏 */}
        <div className="border-t-[1.5px] border-[#003054]/20 bg-[#F8FAFC] px-3 py-2.5 sm:px-6">
          <div className="mx-auto flex max-w-3xl flex-col gap-2">
            {/* 中途切换视角/挂新盘后的一键衔接提问建议条 */}
            {pendingSwitchHint && !streaming && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#003054]/30 bg-[#FFFBEB] px-3 py-1.5 text-[12px]">
                <span className="text-[#003054]">💡 {t('已切换新盘面视角，可点右侧直接衔接前文继续批，或在下方输入你的问题：')}</span>
                <button
                  type="button"
                  onClick={() => void sendTurn(pendingSwitchHint)}
                  className={primaryBtnCls + ' px-2.5 py-1 text-[12px]'}
                >
                  ⚡ {t('承接前文直接批（1 次）')}
                </button>
              </div>
            )}

            {/* 第一排：当前挂载的主盘 + 视角切换胶囊 + ➕ 合参盘胶囊 */}
            <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
              <span className="inline-flex items-center gap-1 rounded-full border border-[#003054]/35 bg-white px-2.5 py-0.5 font-medium text-[#003054]">
                👤 {t('主盘：')}
                {t(currentChartLabel)}
              </span>

              {/* 推演视角无缝切换胶囊（中途切换不清空消息） */}
              <div className="inline-flex flex-wrap items-center gap-1 rounded-full border border-[#003054]/25 bg-white p-0.5">
                {SCENE_CARDS.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    disabled={streaming}
                    onClick={() => handleSwitchScene(c.key)}
                    className={`rounded-full px-2 py-0.5 text-[11.5px] transition-colors ${
                      scene === c.key
                        ? 'bg-[#003054] font-bold text-white'
                        : 'text-[#4A6072] hover:text-[#003054]'
                    }`}
                  >
                    {c.icon} {t(c.shortTitle)}
                  </button>
                ))}
              </div>

              {scene === 'annual' && (
                <div className="inline-flex items-center gap-1">
                  {yearSelect(targetYear, (yr) => {
                    setTargetYear(yr)
                    if (messages.length > 0) {
                      setPendingSwitchHint(`承接前文，请进一步细看我 ${yr} 年及农历十二个流月的顺逆节奏。`)
                    }
                  })}
                </div>
              )}

              {scene === 'career' && (
                <div className="inline-flex items-center gap-1">
                  {yearSelect(startYear, setStartYear)}
                  <button
                    type="button"
                    onClick={() => setSpan((s) => (s === 5 ? 3 : 5))}
                    className="h-7 rounded border border-[#003054]/35 bg-white px-2 text-[11.5px] font-medium text-[#003054]"
                  >
                    {t(`${span}年`)}
                  </button>
                </div>
              )}

              {/* 第二人合盘胶囊 / ➕ 按钮 */}
              {partner ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-[#003054] bg-[#FFFBEB] px-2.5 py-0.5 font-bold text-[#003054]">
                  <span>
                    💞 {t('合参：')}
                    {t(partner.label)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowPartnerModal(true)}
                    className="text-[11px] text-[#A85600] underline"
                  >
                    {t('换人')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPartner(null)
                      setPendingSwitchHint(null)
                    }}
                    className="ml-0.5 text-[13px] leading-none text-[#C62828]"
                    aria-label={t('移除合参命盘')}
                  >
                    ×
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  disabled={streaming}
                  onClick={() => setShowPartnerModal(true)}
                  className="inline-flex items-center gap-1 rounded-full border-[1.5px] border-dashed border-[#003054]/60 bg-white px-2.5 py-0.5 font-bold text-[#003054] hover:border-[#003054] hover:bg-[#FFFBEB]"
                >
                  ➕ {t('加人合盘 / 粘贴命盘')}
                </button>
              )}
            </div>

            {/* 追问快捷灵感胶囊 */}
            {messages.length > 0 && !streaming && !pendingSwitchHint && (
              <div className="flex flex-wrap gap-1.5">
                {FOLLOWUP_SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setComposerInput(t(s))}
                    className="rounded-full border border-[#003054]/25 bg-white px-2.5 py-0.5 text-[11.5px] text-[#4A6072] hover:border-[#003054] hover:text-[#003054]"
                  >
                    + {t(s)}
                  </button>
                ))}
              </div>
            )}

            {/* 类 ChatGPT 输入框（支持直接粘贴 C5VUC 命盘自动转为上方胶囊！） */}
            <div className="flex items-end gap-2 pb-[2px] pr-[2px]">
              <div className="relative flex-1">
                <textarea
                  rows={2}
                  maxLength={MAX_QUESTION_CHARS}
                  disabled={streaming}
                  value={composerInput}
                  onPaste={handleComposerPaste}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      if (composerInput.trim() && !streaming) {
                        void sendTurn(composerInput)
                      }
                    }
                  }}
                  placeholder={t(
                    messages.length === 0
                      ? '直接输入你想问的任何问题（或把本网复制的另一张命盘直接粘贴进来自动合盘）…'
                      : '接着追问具体月份、行业、感情或合盘细节（回车发送，Shift+回车换行）…',
                  )}
                  onChange={(e) => setComposerInput(e.target.value)}
                  className={inputCls + ' min-h-[52px] resize-none rounded-xl py-2 pr-14 text-[14px] leading-5'}
                />
                <span className="pointer-events-none absolute bottom-1.5 right-2.5 font-mono text-[10.5px] text-[#94A3B8]">
                  {composerInput.length}/{MAX_QUESTION_CHARS}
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
                  className={btnCls + ' h-[52px] rounded-xl px-4 text-[#C62828]'}
                >
                  {t('停止')}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!composerInput.trim()}
                  onClick={() => void sendTurn(composerInput)}
                  className={primaryBtnCls + ' h-[52px] rounded-xl px-4 text-[13.5px]'}
                >
                  {t('发送（1 次）')}
                </button>
              )}
            </div>

            <div className="text-center text-[11px] text-[#4A6072]">
              {storageMode === 'local'
                ? `🔒 ${t('仅记录剩余次数，绝不留存你的生辰八字与对话内容（当前对话自动保存在本机浏览器）')}`
                : `☁️ ${t('当前已开启云端同步：对话绑定你的手机号跨设备保存，可随时在左栏切回本地或删除')}`}
            </div>
          </div>
        </div>
      </div>

      {/* 第二人合盘选择 / 粘贴弹窗 */}
      {showPartnerModal && (
        <PartnerPickerModal
          cases={cases}
          initialRelation={partner?.relation ?? 'spouse'}
          onSelect={handleAttachPartner}
          onClose={() => setShowPartnerModal(false)}
        />
      )}
    </div>
  )
}
