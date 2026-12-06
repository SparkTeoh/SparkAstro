import type { BirthInput } from '../core/calendar'
import { markdownToCleanText } from '../core/aiChat'
import {
  PARTNER_RELATIONS,
  type FocusKey,
  type KidsKey,
  type MaritalKey,
  type PartnerAttachment,
  type RectifyScope,
  type StatusKey,
} from '../core/exporter'

export type StorageMode = 'local' | 'cloud'
export type ConsultScene = 'life' | 'annual' | 'career' | 'rectify'

export interface RichChatMessage {
  role: 'user' | 'model'
  text: string
  createdAt: number
  /** 当该轮切换了推演视角或新挂了合参命盘时展示的轻量分隔提示 */
  contextNote?: string
}

export interface ConsultThread {
  id: string
  title: string
  chartKey: string
  chartLabel: string
  scene: ConsultScene
  targetYear: number
  startYear: number
  span: 3 | 5
  rectifyScope: RectifyScope
  partner: PartnerAttachment | null
  messages: RichChatMessage[]
  createdAt: number
  updatedAt: number
}

export interface ChartProfileMemory {
  status: StatusKey | null
  marital: MaritalKey | null
  kids: KidsKey | null
  occupation: string
  pastContext: string
  pastEvents: string
  focus: FocusKey[]
}

const THREADS_KEY = 'ziwei-c5vuc-ai-threads-v1'
const STORAGE_MODE_KEY = 'ziwei-c5vuc-ai-storage-mode'
const PROFILE_MAP_KEY = 'ziwei-c5vuc-ai-profiles-v1'
const MAX_LOCAL_THREADS = 40

const pad = (n: number) => String(n).padStart(2, '0')

const safeGet = (k: string): string | null => {
  try {
    if (typeof localStorage === 'undefined' || !localStorage) return null
    return localStorage.getItem(k)
  } catch {
    return null
  }
}

const safeSet = (k: string, v: string): boolean => {
  try {
    if (typeof localStorage === 'undefined' || !localStorage) return false
    localStorage.setItem(k, v)
    return true
  } catch {
    return false
  }
}

export const newThreadId = (): string =>
  'th_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8)

export const chartFingerprint = (i: BirthInput): string =>
  `${i.calendar}:${i.year}-${i.month}-${i.day}-${i.hour}-${i.minute}:${i.gender}:${i.isLeapMonth ? 1 : 0}:${Math.round(i.longitude * 100)}`

export const formatChartShortLabel = (i: BirthInput): string => {
  const gender = i.gender === 'male' ? '男' : '女'
  const datePart = `${i.year}-${pad(i.month)}-${pad(i.day)}`
  return i.name?.trim() ? `${i.name.trim()}（${gender}·${i.year}）` : `${gender} · ${datePart}`
}

export const loadStorageMode = (): StorageMode =>
  safeGet(STORAGE_MODE_KEY) === 'cloud' ? 'cloud' : 'local'

export const saveStorageMode = (mode: StorageMode): void => {
  safeSet(STORAGE_MODE_KEY, mode)
}

const isValidThread = (x: unknown): x is ConsultThread => {
  if (!x || typeof x !== 'object') return false
  const t = x as Partial<ConsultThread>
  return (
    typeof t.id === 'string' &&
    t.id.length >= 4 &&
    typeof t.title === 'string' &&
    typeof t.chartKey === 'string' &&
    Array.isArray(t.messages) &&
    typeof t.updatedAt === 'number'
  )
}

export const loadLocalThreads = (): ConsultThread[] => {
  try {
    const raw = safeGet(THREADS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isValidThread).sort((a, b) => b.updatedAt - a.updatedAt)
  } catch {
    return []
  }
}

export const saveLocalThreads = (threads: ConsultThread[]): void => {
  const sorted = [...threads].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_LOCAL_THREADS)
  if (!safeSet(THREADS_KEY, JSON.stringify(sorted))) {
    safeSet(THREADS_KEY, JSON.stringify(sorted.slice(0, 15)))
  }
}

export const upsertThreadList = (list: ConsultThread[], thread: ConsultThread): ConsultThread[] => {
  const filtered = list.filter((t) => t.id !== thread.id)
  return [thread, ...filtered].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_LOCAL_THREADS)
}

export const mergeThreadLists = (local: ConsultThread[], remote: ConsultThread[]): ConsultThread[] => {
  const map = new Map<string, ConsultThread>()
  for (const t of [...remote, ...local]) {
    if (!isValidThread(t)) continue
    const prev = map.get(t.id)
    if (
      !prev ||
      t.updatedAt > prev.updatedAt ||
      (t.updatedAt === prev.updatedAt && t.messages.length > prev.messages.length)
    ) {
      map.set(t.id, t)
    }
  }
  return Array.from(map.values())
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_LOCAL_THREADS)
}

export const EMPTY_PROFILE_MEMORY: ChartProfileMemory = {
  status: null,
  marital: null,
  kids: null,
  occupation: '',
  pastContext: '',
  pastEvents: '',
  focus: [],
}

export const loadChartProfile = (chartKey: string): ChartProfileMemory => {
  try {
    const raw = safeGet(PROFILE_MAP_KEY)
    if (!raw) return EMPTY_PROFILE_MEMORY
    const map = JSON.parse(raw) as Record<string, Partial<ChartProfileMemory>>
    const item = map?.[chartKey]
    if (!item || typeof item !== 'object') return EMPTY_PROFILE_MEMORY
    return {
      status: item.status ?? null,
      marital: item.marital ?? null,
      kids: item.kids ?? null,
      occupation: typeof item.occupation === 'string' ? item.occupation : '',
      pastContext: typeof item.pastContext === 'string' ? item.pastContext : '',
      pastEvents: typeof item.pastEvents === 'string' ? item.pastEvents : '',
      focus: Array.isArray(item.focus) ? item.focus : [],
    }
  } catch {
    return EMPTY_PROFILE_MEMORY
  }
}

export const saveChartProfile = (chartKey: string, profile: ChartProfileMemory): void => {
  try {
    const raw = safeGet(PROFILE_MAP_KEY)
    const map = raw ? (JSON.parse(raw) as Record<string, ChartProfileMemory>) : {}
    map[chartKey] = profile
    const keys = Object.keys(map)
    if (keys.length > 30) {
      delete map[keys[0]]
    }
    safeSet(PROFILE_MAP_KEY, JSON.stringify(map))
  } catch {
    /* ignore */
  }
}

export const buildThreadTitle = (
  chartLabel: string,
  firstQuestion: string,
  partner: PartnerAttachment | null,
): string => {
  const shortQ = firstQuestion.replace(/\s+/g, ' ').trim().slice(0, 18)
  if (partner) {
    return `合盘 · ${chartLabel.split('（')[0]} & ${partner.label.split(' · ')[0]}`
  }
  return shortQ ? `${chartLabel.split('（')[0]} · ${shortQ}` : `${chartLabel} 详批`
}

/** 导出整场问诊为干净纯文本报告（用于一键复制全文或下载 .txt） */
export const formatThreadTranscript = (thread: ConsultThread): string => {
  const dt = new Date(thread.updatedAt)
  const dateStr = Number.isNaN(dt.getTime())
    ? ''
    : `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`

  const header: string[] = [
    `══════════════════════════════════`,
    `⚡ 紫微斗数 AI 大师直批报告（Gemini 4 Carbon）`,
    `对话主题：${thread.title}`,
    `主盘信息：${thread.chartLabel}`,
  ]
  if (thread.partner) {
    const rel = PARTNER_RELATIONS.find((r) => r.key === thread.partner?.relation)?.label ?? '合参'
    header.push(`合参对象：${thread.partner.label}（${rel}）`)
  }
  if (dateStr) header.push(`记录时间：${dateStr}`)
  header.push(`══════════════════════════════════`, '')

  const body: string[] = []
  let round = 0
  for (const m of thread.messages) {
    if (!m.text.trim()) continue
    if (m.contextNote) {
      body.push(`── ${m.contextNote} ──`, '')
    }
    if (m.role === 'user') {
      round++
      body.push(`【第 ${round} 问】`, m.text.trim(), '')
    } else {
      body.push(`【大师批文】`, markdownToCleanText(m.text), '', `──────────────────────────────────`, '')
    }
  }

  return [...header, ...body].join('\n').trim() + '\n'
}
