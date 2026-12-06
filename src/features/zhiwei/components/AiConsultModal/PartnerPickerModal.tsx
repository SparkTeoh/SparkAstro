import { useState } from 'react'
import type { BirthInput } from '../../core/calendar'
import {
  PARTNER_RELATIONS,
  extractPureC5vucTree,
  type PartnerAttachment,
  type PartnerRelation,
} from '../../core/exporter'
import { BLANK_INPUT, caseDesc, type SavedCase } from '../../state/cases'
import { formatChartShortLabel } from '../../state/chatHistory'
import { useT } from '../../state/lang'
import { BirthForm } from '../BirthForm/BirthForm'
import { Modal } from '../Modal'
import { btnCls, inputCls, labelCls, primaryBtnCls, segCls } from '../theme'

interface Props {
  cases: SavedCase[]
  initialRelation?: PartnerRelation
  onSelect: (partner: PartnerAttachment, saveCaseInput?: BirthInput) => void
  onClose: () => void
}

type TabKey = 'cases' | 'form' | 'paste'

export function PartnerPickerModal({ cases, initialRelation = 'spouse', onSelect, onClose }: Props) {
  const t = useT()
  const [relation, setRelation] = useState<PartnerRelation>(initialRelation)
  const [tab, setTab] = useState<TabKey>(() => (cases.length > 0 ? 'cases' : 'form'))
  const [pasteText, setPasteText] = useState('')
  const [customLabel, setCustomLabel] = useState('')
  const [pasteErr, setPasteErr] = useState('')

  const handleConfirmPaste = () => {
    setPasteErr('')
    const res = extractPureC5vucTree(pasteText)
    if (!res.ok) {
      setPasteErr(res.error)
      return
    }
    const finalLabel = customLabel.trim() ? customLabel.trim().slice(0, 24) : res.label
    onSelect({
      kind: 'pasted',
      label: finalLabel,
      relation,
      rawTree: res.tree,
    })
  }

  return (
    <Modal title={t('💞 挂载第二人命盘 · 双人合参')} onClose={onClose} wide>
      <div className="flex flex-col gap-3.5 text-[13px] text-[#003054]">
        {/* 第一步：选择双方关系 */}
        <div>
          <span className={labelCls}>{t('1. 选择你们的关系（AI 会按关系侧重对应宫位互参）')}</span>
          <div className="grid gap-1.5 sm:grid-cols-3">
            {PARTNER_RELATIONS.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => setRelation(r.key)}
                className={`rounded-lg border-[1.5px] px-3 py-2 text-left text-[13px] transition-colors ${segCls(relation === r.key)}`}
              >
                {r.icon} {t(r.label)}
              </button>
            ))}
          </div>
        </div>

        {/* 第二步：三种挂盘方式切换 */}
        <div>
          <span className={labelCls}>{t('2. 选择对方命盘来源')}</span>
          <div className="flex flex-wrap gap-1.5 border-b border-[#CBD5E1] pb-2">
            {(
              [
                ['cases', `📂 从已存命例选（${cases.length}）`],
                ['form', '✍️ 现场输入对方生辰'],
                ['paste', '📋 粘贴本网命盘文本'],
              ] as const
            ).map(([k, lb]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setTab(k)
                  setPasteErr('')
                }}
                className={`rounded-md border-[1.5px] px-3 py-1.5 text-[12.5px] ${segCls(tab === k)}`}
              >
                {t(lb)}
              </button>
            ))}
          </div>
        </div>

        {tab === 'cases' && (
          <div className="flex max-h-[46vh] flex-col gap-2 overflow-y-auto pr-1">
            {cases.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#94A3B8] bg-[#F8FAFC] p-4 text-center text-[12.5px] text-[#4A6072]">
                <div>{t('本机还没有保存过其他命例。')}</div>
                <button
                  type="button"
                  onClick={() => setTab('form')}
                  className={primaryBtnCls + ' mt-2.5 px-3.5 py-1.5 text-[12.5px]'}
                >
                  ✍️ {t('直接输入对方生辰')}
                </button>
              </div>
            ) : (
              cases.map((c) => (
                <div
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border-[1.5px] border-[#003054]/25 bg-white px-3 py-2 hover:border-[#003054] hover:bg-[#FFFBEB]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-bold text-[#003054]">
                      {c.input.name || t('未命名命例')}
                    </div>
                    <div className="truncate text-[12px] text-[#4A6072]">{t(caseDesc(c.input))}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onSelect({
                        kind: 'birth',
                        label: formatChartShortLabel(c.input),
                        relation,
                        input: c.input,
                      })
                    }
                    className={primaryBtnCls + ' px-3 py-1.5 text-[12.5px]'}
                  >
                    {t('挂入此盘')}
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'form' && (
          <div className="max-h-[58vh] overflow-y-auto rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] p-3">
            <BirthForm
              initial={BLANK_INPUT}
              submitLabel="挂入合参命盘"
              showSave
              onSubmit={(input, save) => {
                onSelect(
                  {
                    kind: 'birth',
                    label: formatChartShortLabel(input),
                    relation,
                    input,
                  },
                  save ? input : undefined,
                )
              }}
              onCancel={onClose}
            />
          </div>
        )}

        {tab === 'paste' && (
          <div className="flex flex-col gap-2.5">
            <div className="text-[12px] text-[#4A6072]">
              {t('可把在本站「提示词」里一键复制出来的命盘文本直接粘贴在下方（也支持直接粘贴进外面的聊天输入框自动识别）：')}
            </div>
            <input
              className={inputCls + ' h-9'}
              maxLength={24}
              value={customLabel}
              onChange={(e) => setCustomLabel(e.target.value)}
              placeholder={t('对方称呼备注（选填，例：老公 / 合伙人阿明）')}
            />
            <textarea
              rows={6}
              value={pasteText}
              onChange={(e) => {
                setPasteText(e.target.value)
                if (pasteErr) setPasteErr('')
              }}
              placeholder={t('在此粘贴包含「紫微斗数命盘数据 · ├安星参数 : C5VUC」的完整命盘文本…')}
              className={inputCls + ' font-mono text-[12px] leading-5'}
            />
            {pasteErr && (
              <div className="rounded border border-[#C62828] bg-[#FEF2F2] px-2.5 py-1.5 text-[12px] text-[#C62828]">
                {t(pasteErr)}
              </div>
            )}
            <div className="flex justify-end gap-2 pb-[3px] pr-[3px]">
              <button type="button" onClick={onClose} className={btnCls}>
                {t('取消')}
              </button>
              <button
                type="button"
                disabled={!pasteText.trim()}
                onClick={handleConfirmPaste}
                className={primaryBtnCls + ' px-4 py-1.5 text-[13px]'}
              >
                📎 {t('识别并挂载命盘')}
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
