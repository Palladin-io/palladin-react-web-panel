import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

const CLAMP = { 2: 'line-clamp-2', 6: 'line-clamp-6' } as const
const CHARACTERS_PER_LINE = 100

export interface ExpandableTextProps {
  /** Plain text: measured for length and rendered as text, never as markup. */
  text: string
  lines: keyof typeof CLAMP
  className?: string
  /** False inside a label, where a button would toggle the label's control. */
  expandable?: boolean
  /** Joins the lines of the collapsed preview, so blank lines and headings do not use up its lines. */
  flowCollapsed?: boolean
  /** Rendering of `text`, e.g. isolated bidirectional text. */
  children?: ReactNode
}

/** Long text shows its first lines, with "Show all" to read the rest. */
export function ExpandableText({ text, lines, className = '', expandable = true, flowCollapsed = false, children }: ExpandableTextProps) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const long = text.split('\n').length > lines || text.length > lines * CHARACTERS_PER_LINE
  const collapsed = long && !expanded
  return <>
    {/* `line-clamp-*` brings its own display; `block` would cancel it. */}
    <span className={`break-words ${collapsed && flowCollapsed ? 'whitespace-normal' : 'whitespace-pre-wrap'} ${className} ${collapsed ? CLAMP[lines] : 'block'}`}>{children ?? text}</span>
    {long && expandable ? (
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}
        className="mt-1 text-meta font-medium text-[var(--cv-t1)] underline-offset-2 hover:underline">
        {t(expanded ? 'common.showLess' : 'common.showAll')}
      </button>
    ) : null}
  </>
}
