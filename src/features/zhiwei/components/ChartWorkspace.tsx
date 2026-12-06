import { useMemo, useState, type ReactNode } from 'react'
import { resolveBirth, type BirthInput } from '../core/calendar'
import { computeChart, type PlateType } from '../core/ziwei'
import { toLang, type Lang } from '../core/i18n'
import { EMPTY_SELECTION, buildOverlay, overlapNames, type HoroSelection } from '../state/overlay'
import { DEFAULT_INPUT, findSameCase, upsertCase, type SavedCase } from '../state/cases'
import {
  effectiveInput, hourBarInfo, hourShiftReducer, shiftInput,
  type HourShiftAction, type HourShiftState,
} from '../state/hourShift'
import { formatAlert } from '../state/alerts'
import { ChartGrid } from './ChartGrid/ChartGrid'
import type { ViewMode } from './ChartGrid/PalaceCell'
import { CenterPalace } from './CenterPalace/CenterPalace'
import { HoroscopePanel } from './HoroscopePanel/HoroscopePanel'
import { BirthInputModal } from './BirthInputModal/BirthInputModal'
import { CaseListDrawer } from './CaseListDrawer/CaseListDrawer'
import { AiConsultModal, type AiConsultScene } from './AiConsultModal/AiConsultModal'
import { ExportPromptModal } from './ExportPromptModal/ExportPromptModal'
import { HourCompareBar } from './HourCompareBar/HourCompareBar'
import { RectifyPromptModal } from './RectifyPromptModal/RectifyPromptModal'
import { primaryBtnCls } from './theme'

interface Props {
  lang: Lang
  backHref?: string
  pageTitle: string
  navBtn: string
  badge: string
  headerCls: string
  titleCls: string
  backLink: string
  faqBtn: ReactNode
  langBtn: ReactNode
  shift: HourShiftState
  cases: SavedCase[]
  showAiChat: AiConsultScene | null
  showRectify: boolean
  justPaid: boolean
  onBackToEntry: () => void
  onUpdateCases: (c: SavedCase[]) => void
  onApplyInput: (i: BirthInput) => void
  onShiftChange: (updater: (s: HourShiftState) => HourShiftState) => void
  onSetShowAiChat: (s: AiConsultScene | null) => void
  onSetShowRectify: (v: boolean) => void
  onClearJustPaid: () => void
}

/** 排盘完成后的主工作区（懒加载拆包，首屏入口无需等待此块下载） */
export default function ChartWorkspace({
  lang,
  backHref,
  pageTitle,
  navBtn,
  badge,
  headerCls,
  titleCls,
  backLink,
  faqBtn,
  langBtn,
  shift,
  cases,
  showAiChat,
  showRectify,
  justPaid,
  onBackToEntry,
  onUpdateCases,
  onApplyInput,
  onShiftChange,
  onSetShowAiChat,
  onSetShowRectify,
  onClearJustPaid,
}: Props) {
  const { baseInput, hourOffset } = shift
  const input = useMemo(() => {
    try {
      return effectiveInput(shift)
    } catch {
      return shift.baseInput
    }
  }, [shift])

  const [plate, setPlate] = useState<PlateType>('heaven')
  const [mode, setMode] = useState<ViewMode>('sanhe')
  const [sel, setSel] = useState<HoroSelection>(EMPTY_SELECTION)
  const [active, setActive] = useState<number | null>(null)
  const [edit, setEdit] = useState<{ input: BirthInput; caseId: string | null } | null>(null)
  const [showCases, setShowCases] = useState(false)
  const [showExport, setShowExport] = useState(false)
  const [bannerClosed, setBannerClosed] = useState(false)
  const t = (s: string) => toLang(s, lang)

  const birth = useMemo(() => {
    try {
      return resolveBirth(input)
    } catch {
      return resolveBirth(DEFAULT_INPUT)
    }
  }, [input])
  const chart = useMemo(() => computeChart({ ...birth.ziwei, gender: input.gender, plate }), [birth, input.gender, plate])
  const overlay = useMemo(() => buildOverlay(chart, birth.ziwei.lunarYear, sel), [chart, birth, sel])
  const activePalace = active ?? overlay.layers[overlay.layers.length - 1]?.base ?? chart.lifeIndex
  const horoActive = sel.decade !== null || sel.year !== null
  const overlap = useMemo(() => (overlay.layers.length ? overlapNames(overlay.layers) : undefined), [overlay])
  const hourInfo = useMemo(() => hourBarInfo(shift), [shift])

  const resetChartView = () => {
    setSel(EMPTY_SELECTION)
    setActive(null)
    setBannerClosed(false)
  }

  const changeSel = (s: HoroSelection) => {
    setSel(s)
    setActive(null)
  }

  const applyInput = (i: BirthInput) => {
    onApplyInput(i)
    resetChartView()
  }

  const shiftHour = (a: HourShiftAction) => {
    onShiftChange((s) => hourShiftReducer(s, a))
    resetChartView()
  }

  const commitHour = () => {
    if (hourOffset === 0) return
    const linked = findSameCase(cases, baseInput)
    if (linked) onUpdateCases(upsertCase(cases, input, linked.id))
    applyInput(input)
  }

  const shiftClock = (minutes: number) => applyInput(shiftInput(input, minutes))

  return (
    <>
      <header className={headerCls + ' flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-2 py-2 sm:px-3'}>
        <div className="flex items-center gap-1">
          {backHref && (
            <a href={backHref} className={backLink + ' px-1'} title={t('返回主站')}>
              ← {t('主站')}
            </a>
          )}
          <button
            className={navBtn}
            onClick={() => {
              setShowCases(false)
              setShowExport(false)
              onSetShowRectify(false)
              setEdit(null)
              onBackToEntry()
            }}
          >
            ← {t('重新排盘')}
          </button>
          <button className={navBtn} onClick={() => setEdit({ input: baseInput, caseId: null })}>
            {t('修改资料')}
          </button>
          <button className={navBtn} onClick={() => setShowCases(true)}>
            {t('命例')}
          </button>
        </div>
        <div className="hidden min-w-0 flex-1 items-center justify-center gap-2 md:flex">
          <h1 className={titleCls + ' text-[17px]'}>{input.name || t(pageTitle)}</h1>
          <span className={badge}>C5VUC</span>
        </div>
        <div className="ml-auto flex items-center gap-1.5 pb-[3px] pr-[3px]">
          {faqBtn}
          {langBtn}
          <button className={navBtn} onClick={() => setShowExport(true)} title={t('免费复制 AI 详批提示词')}>
            📋 {t('提示词')}
          </button>
          <button className={primaryBtnCls + ' px-2.5 py-1.5 text-[13px]'} onClick={() => onSetShowAiChat('life')}>
            ⚡ {t('AI 直批')}
          </button>
        </div>
      </header>

      <main className="mx-auto flex max-w-[1000px] flex-col gap-3 px-2 py-3 sm:px-4">
        <div className="flex items-center justify-center gap-2 md:hidden">
          <h1 className={titleCls + ' text-[15px]'}>{input.name || t(pageTitle)}</h1>
          <span className={badge}>C5VUC</span>
        </div>
        {!bannerClosed && birth.alerts.length > 0 && (
          <div className="relative flex flex-col gap-1.5 rounded-lg border-[1.5px] border-[#C62828] bg-[#FEF2F2] px-3 py-2 pr-8 text-[12.5px] font-medium leading-5 text-[#C62828]">
            {birth.alerts.map((a, i) => (
              <div key={i} className={a.type === 'boundary' ? 'text-[#A85600]' : ''}>
                {t(formatAlert(a, input.placeName, input.longitude))}
              </div>
            ))}
            <div>
              <button
                type="button"
                onClick={() => onSetShowRectify(true)}
                className="rounded border-[1.5px] border-[#003054] bg-[#FFFBEB] px-2 py-0.5 text-[12px] font-bold text-[#003054] hover:bg-[#F8961D]"
              >
                🔍 {t('用 AI 印证定盘 →')}
              </button>
            </div>
            <button
              className="absolute right-2 top-1 text-lg text-[#C62828]/60 hover:text-[#C62828]"
              aria-label="close"
              onClick={() => setBannerClosed(true)}
            >
              ×
            </button>
          </div>
        )}

        <HourCompareBar
          info={hourInfo}
          onPrev={() => shiftHour({ type: 'prev' })}
          onNext={() => shiftHour({ type: 'next' })}
          onReset={() => shiftHour({ type: 'reset' })}
          onCommit={commitHour}
          onAiVerify={() => onSetShowRectify(true)}
        />

        <ChartGrid
          chart={chart}
          mode={mode}
          overlay={overlay}
          activePalace={activePalace}
          onSelectPalace={setActive}
          center={
            <CenterPalace
              birth={birth}
              chart={chart}
              plate={plate}
              onPlate={setPlate}
              onShiftDay={(d) => shiftClock(d * 1440)}
              onShiftHour={(d) => shiftClock(d * 120)}
              horoActive={horoActive}
              onBackToNatal={() => changeSel(EMPTY_SELECTION)}
            />
          }
        />

        <HoroscopePanel
          chart={chart}
          birthLunarYear={birth.ziwei.lunarYear}
          sel={sel}
          onChange={changeSel}
          mode={mode}
          onMode={setMode}
        />
        <footer className="pb-4 text-center text-[11px] text-[#4A6072]">
          {t('紫微斗数排盘 · C5VUC 钦天三合标准 · 仅供传统文化研究与个人规划参考')}
        </footer>
      </main>

      {edit && (
        <BirthInputModal
          initial={edit.input}
          onClose={() => setEdit(null)}
          onSubmit={(i) => {
            if (edit.caseId) onUpdateCases(upsertCase(cases, i, edit.caseId))
            applyInput(i)
            setEdit(null)
          }}
        />
      )}
      {showCases && (
        <CaseListDrawer
          cases={cases}
          current={input}
          onChange={onUpdateCases}
          onLoad={(c) => {
            applyInput(c.input)
            setShowCases(false)
          }}
          onEdit={(c) => {
            setShowCases(false)
            setEdit({ input: c.input, caseId: c.id })
          }}
          onClose={() => setShowCases(false)}
        />
      )}
      {showExport && (
        <ExportPromptModal
          birth={birth}
          chart={chart}
          overlap={overlap}
          onSwitchToRectify={() => {
            setShowExport(false)
            onSetShowRectify(true)
          }}
          onOpenAiChat={() => {
            setShowExport(false)
            onSetShowAiChat('life')
          }}
          onClose={() => setShowExport(false)}
        />
      )}
      {showRectify && <RectifyPromptModal birth={birth} chart={chart} onClose={() => onSetShowRectify(false)} />}
      {showAiChat && (
        <AiConsultModal
          birth={birth}
          chart={chart}
          overlap={overlap}
          cases={cases}
          onUpdateCases={onUpdateCases}
          initialScene={showAiChat}
          justPaid={justPaid}
          onOpenCopyModal={() => {
            onSetShowAiChat(null)
            onClearJustPaid()
            setShowExport(true)
          }}
          onClose={() => {
            onSetShowAiChat(null)
            onClearJustPaid()
          }}
        />
      )}
    </>
  )
}
