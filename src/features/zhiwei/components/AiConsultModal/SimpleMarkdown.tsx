import { Fragment, type ReactNode } from 'react'

/** 行内粗体 / 行内代码轻量解析（纯 React，不使用 dangerouslySetInnerHTML） */
const renderInline = (line: string): ReactNode[] => {
  const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  return parts.map((p, idx) => {
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) {
      return (
        <strong key={idx} className="font-bold text-[#003054]">
          {p.slice(2, -2)}
        </strong>
      )
    }
    if (p.startsWith('`') && p.endsWith('`') && p.length > 2) {
      return (
        <code key={idx} className="rounded bg-[#003054]/8 px-1 py-0.5 font-mono text-[12px] text-[#003054]">
          {p.slice(1, -1)}
        </code>
      )
    }
    return <Fragment key={idx}>{p}</Fragment>
  })
}

const isTableRow = (s: string) => /^\|.*\|$/.test(s.trim())
const isDividerRow = (s: string) => /^\|[\s:-]+(?:\|[\s:-]+)*\|?$/.test(s.trim())
const splitCells = (s: string) =>
  s
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim())

/** 安全轻量的 Markdown 渲染器（支持标题、无序/有序列表、引用、表格、加粗与代码） */
export function SimpleMarkdown({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let i = 0

  while (i < lines.length) {
    const raw = lines[i]
    const trimmed = raw.trim()
    if (!trimmed) {
      i++
      continue
    }

    // 表格块
    if (isTableRow(trimmed)) {
      const tableLines: string[] = []
      while (i < lines.length && isTableRow(lines[i].trim())) {
        tableLines.push(lines[i].trim())
        i++
      }
      const hasHeader = tableLines.length >= 2 && isDividerRow(tableLines[1])
      const headers = hasHeader ? splitCells(tableLines[0]) : []
      const bodyRows = (hasHeader ? tableLines.slice(2) : tableLines).filter((r) => !isDividerRow(r)).map(splitCells)
      blocks.push(
        <div key={blocks.length} className="my-2 overflow-x-auto rounded-md border border-[#CBD5E1]">
          <table className="w-full border-collapse text-left text-[12.5px]">
            {hasHeader && (
              <thead className="bg-[#F1EFE9] font-bold text-[#003054]">
                <tr>
                  {headers.map((h, ci) => (
                    <th key={ci} className="border-b border-[#CBD5E1] px-2.5 py-1.5">
                      {renderInline(h)}
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {bodyRows.map((row, ri) => (
                <tr key={ri} className="border-b border-[#E2E8F0] last:border-b-0">
                  {row.map((cell, ci) => (
                    <td key={ci} className="px-2.5 py-1.5 align-top">
                      {renderInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }

    // 标题（支持 # 至 ######，防止四级标题原样露出 ####）
    const hMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed)
    if (hMatch) {
      const level = hMatch[1].length
      const cls =
        level === 1
          ? 'mt-3 mb-1 text-[15.5px] font-bold text-[#003054]'
          : level === 2
            ? 'mt-2.5 mb-1 text-[14.5px] font-bold text-[#003054]'
            : level === 3
              ? 'mt-2 mb-0.5 text-[13.5px] font-bold text-[#A85600]'
              : 'mt-2 mb-0.5 text-[13px] font-bold text-[#003054]'
      blocks.push(
        <div key={blocks.length} className={cls}>
          {renderInline(hMatch[2])}
        </div>,
      )
      i++
      continue
    }

    // 引用块
    if (trimmed.startsWith('> ')) {
      const quotes: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quotes.push(lines[i].trim().slice(2))
        i++
      }
      blocks.push(
        <blockquote key={blocks.length} className="my-1.5 border-l-2 border-[#F8961D] bg-[#FFFBEB] px-3 py-1.5 text-[12.5px] text-[#003054]">
          {quotes.map((q, qi) => (
            <p key={qi} className="leading-[1.6]">
              {renderInline(q)}
            </p>
          ))}
        </blockquote>,
      )
      continue
    }

    // 无序 / 有序列表
    if (/^(?:[-*·•]\s+|\d+[.、]\s+)/.test(trimmed)) {
      const ordered = /^\d+[.、]\s+/.test(trimmed)
      const items: string[] = []
      while (i < lines.length && /^(?:[-*·•]\s+|\d+[.、]\s+)/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^(?:[-*·•]\s+|\d+[.、]\s+)/, ''))
        i++
      }
      const ListTag = ordered ? 'ol' : 'ul'
      blocks.push(
        <ListTag key={blocks.length} className={`my-1 space-y-1 pl-5 ${ordered ? 'list-decimal' : 'list-disc'}`}>
          {items.map((it, ii) => (
            <li key={ii} className="leading-[1.65]">
              {renderInline(it)}
            </li>
          ))}
        </ListTag>,
      )
      continue
    }

    // 普通段落
    const para: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !isTableRow(lines[i].trim()) &&
      !/^#{1,6}\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith('> ') &&
      !/^(?:[-*·•]\s+|\d+[.、]\s+)/.test(lines[i].trim())
    ) {
      para.push(lines[i].trim())
      i++
    }
    blocks.push(
      <p key={blocks.length} className="my-1 leading-[1.7]">
        {para.map((ln, li) => (
          <Fragment key={li}>
            {li > 0 && <br />}
            {renderInline(ln)}
          </Fragment>
        ))}
      </p>,
    )
  }

  return <div className="space-y-1 text-[13.5px] text-[#003054]">{blocks}</div>
}
