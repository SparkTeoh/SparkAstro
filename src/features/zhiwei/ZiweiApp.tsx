import { Suspense, lazy, useEffect, useState } from 'react'
import { type BirthInput } from './core/calendar'
import type { Lang } from './core/i18n'
import { LangContext } from './state/lang'
import { toLang } from './core/i18n'
import { DEFAULT_INPUT, loadCases, loadLastInput, saveCases, saveLastInput, upsertCase, type SavedCase } from './state/cases'
import { type HourShiftState } from './state/hourShift'
import { consumePaidReturnFlag, parseOAuthHash } from './state/aiClient'
import type { AiConsultScene } from './components/AiConsultModal/AiConsultModal'
import { EntryPage } from './components/EntryPage/EntryPage'
import { FaqModal } from './components/FaqSection/FaqSection'
import { ghostBtnCls } from './components/theme'

const ChartWorkspace = lazy(() => import('./components/ChartWorkspace'))

const LANG_KEY = 'ziwei-c5vuc-lang'
const initialLang = (): Lang => {
  try {
    return localStorage.getItem(LANG_KEY) === 'zh-Hant' ? 'zh-Hant' : 'zh-Hans'
  } catch {
    return 'zh-Hans'
  }
}

export interface ZiweiAppProps {
  /** 传入时在顶栏最左侧渲染返回宿主站点的链接（嵌入宿主站点时使用） */
  backHref?: string
  /** Astro SSR 注入时设为 true：保证首屏服务端与客户端水合一致后再读 localStorage */
  ssrHydrate?: boolean
}

/** entry：排盘入口首页（默认首屏）；chart：命盘详情页 */
type View = 'entry' | 'chart'

/** 宿主嵌入时的根样式：自带字体栈与背景，不依赖全局 html/body 样式 */
const ROOT_STYLE = {
  fontFamily:
    "'PingFang SC', 'PingFang TC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans CJK SC', 'Noto Sans SC', system-ui, sans-serif",
  WebkitTextSizeAdjust: '100%',
} as const

const navBtn = ghostBtnCls + ' px-2 py-1.5 text-[13px]'
const badge = 'rounded bg-[#003054] px-1.5 py-[1px] font-mono text-[11px] font-bold text-white'
const headerCls = 'sticky top-0 z-30 border-b-[1.5px] border-[#003054] bg-[#F1EFE9]/95 backdrop-blur'
const titleCls = 'truncate font-bold text-[#003054]'
const backLink = 'whitespace-nowrap text-[12px] text-[#4A6072] no-underline hover:text-[#003054]'
const PAGE_TITLE = '紫微斗数排盘'

export default function App({ backHref, ssrHydrate = false }: ZiweiAppProps = {}) {
  const [lang, setLang] = useState<Lang>(() => (ssrHydrate ? 'zh-Hans' : initialLang()))
  const [view, setView] = useState<View>('entry')
  const [lastInput, setLastInput] = useState<BirthInput | null>(() => (ssrHydrate ? null : loadLastInput()))
  /** baseInput：正式设定的原始生辰；hourOffset：时辰对比栏的临时偏移 */
  const [shift, setShift] = useState<HourShiftState>(() => ({
    baseInput: ssrHydrate ? DEFAULT_INPUT : loadLastInput() ?? DEFAULT_INPUT,
    hourOffset: 0,
  }))
  const [cases, setCases] = useState<SavedCase[]>(() => (ssrHydrate ? [] : loadCases()))
  const [showAiChat, setShowAiChat] = useState<AiConsultScene | null>(null)
  const [showRectify, setShowRectify] = useState(false)
  const [justPaid, setJustPaid] = useState(false)
  const [showFaq, setShowFaq] = useState(false)
  const t = (s: string) => toLang(s, lang)

  useEffect(() => {
    if (ssrHydrate) {
      setLang(initialLang())
      const last = loadLastInput()
      if (last) {
        setLastInput(last)
        setShift({ baseInput: last, hourOffset: 0 })
      }
      setCases(loadCases())
    }
    const oauthSession = parseOAuthHash()
    const paid = consumePaidReturnFlag()
    if (oauthSession || paid) {
      setView('chart')
      setShowAiChat('life')
      if (paid) setJustPaid(true)
    }
    const prefetchTimer = window.setTimeout(() => {
      void import('./components/ChartWorkspace')
    }, 1200)
    return () => clearTimeout(prefetchTimer)
  }, [ssrHydrate])

  useEffect(() => {
    try {
      localStorage.setItem(LANG_KEY, lang)
    } catch {
      /* ignore */
    }
    // 嵌入宿主站点时不改写宿主的 <html lang> 与页面标题
    if (backHref) return
    document.documentElement.lang = lang
    document.title = toLang(`${PAGE_TITLE} · C5VUC`, lang)
  }, [lang, backHref])

  /** 正式设定一份生辰：同步重置 baseInput 与 hourOffset = 0 */
  const applyInput = (i: BirthInput) => {
    setShift({ baseInput: i, hourOffset: 0 })
    setLastInput(i)
    saveLastInput(i)
  }
  const updateCases = (c: SavedCase[]) => {
    setCases(c)
    saveCases(c)
  }
  /** 进入命盘详情页 */
  const openChart = (i: BirthInput) => {
    applyInput(i)
    setView('chart')
    window.scrollTo(0, 0)
  }
  /** 回到排盘入口首页 */
  const backToEntry = () => {
    setShowAiChat(null)
    setShowRectify(false)
    setShowFaq(false)
    setView('entry')
    window.scrollTo(0, 0)
  }

  const faqBtn = (
    <button className={navBtn} onClick={() => setShowFaq(true)} title={t('排盘须知与常见问题')} aria-label={t('排盘须知与常见问题')}>
      ❓ <span className="hidden min-[380px]:inline">{t('须知')}</span>
    </button>
  )

  const langBtn = (
    <button className={navBtn} onClick={() => setLang(lang === 'zh-Hans' ? 'zh-Hant' : 'zh-Hans')} title="简体 / 繁體" aria-label="简体 / 繁體">
      {lang === 'zh-Hans' ? '繁體' : '简体'}
    </button>
  )

  return (
    <LangContext.Provider value={lang}>
      <div className="zw-app-root min-h-screen bg-[#F1EFE9] text-[#003054]" style={ROOT_STYLE}>
        {view === 'entry' ? (
          <>
            <header className={headerCls + ' grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 py-2'}>
              <div className="min-w-0">
                {backHref && (
                  <a href={backHref} className={backLink}>
                    ← <span className="hidden min-[400px]:inline">sparkliang.com</span>
                  </a>
                )}
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <h1 className={titleCls + ' text-[17px]'}>{t(PAGE_TITLE)}</h1>
                <span className={badge}>C5VUC</span>
              </div>
              <div className="flex items-center justify-end gap-1">{faqBtn}{langBtn}</div>
            </header>
            <EntryPage
              cases={cases}
              lastInput={lastInput}
              onCasesChange={updateCases}
              onOpen={openChart}
              onStart={(i, save, caseId) => {
                if (save) updateCases(upsertCase(cases, i, caseId))
                openChart(i)
              }}
            />
          </>
        ) : (
          <Suspense
            fallback={
              <div className="mx-auto max-w-[560px] px-4 py-16 text-center text-[14px] font-bold text-[#003054]">
                {t('正在展开命盘…')}
              </div>
            }
          >
            <ChartWorkspace
              lang={lang}
              backHref={backHref}
              pageTitle={PAGE_TITLE}
              navBtn={navBtn}
              badge={badge}
              headerCls={headerCls}
              titleCls={titleCls}
              backLink={backLink}
              faqBtn={faqBtn}
              langBtn={langBtn}
              shift={shift}
              cases={cases}
              showAiChat={showAiChat}
              showRectify={showRectify}
              justPaid={justPaid}
              onBackToEntry={backToEntry}
              onUpdateCases={updateCases}
              onApplyInput={applyInput}
              onShiftChange={setShift}
              onSetShowAiChat={setShowAiChat}
              onSetShowRectify={setShowRectify}
              onClearJustPaid={() => setJustPaid(false)}
            />
          </Suspense>
        )}
        {showFaq && (
          <FaqModal
            onClose={() => setShowFaq(false)}
            onStartRectify={
              view === 'chart'
                ? () => {
                    setShowFaq(false)
                    setShowRectify(true)
                  }
                : undefined
            }
          />
        )}
      </div>
    </LangContext.Provider>
  )
}
