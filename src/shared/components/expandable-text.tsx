import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

const CLAMP = { 2: 'line-clamp-2', 6: 'line-clamp-6' } as const
const CHARACTERS_PER_LINE = 100

export interface ExpandableTextProps {
  /** Measured for length; rendered as plain text, keeping its line breaks, unless `children` render it. */
  text: string
  lines: keyof typeof CLAMP
  className?: string
  /** Puts "Show less" under a divider, apart from long expanded content. */
  dividedToggle?: boolean
  /** Rendering of `text` that owns its own line breaks, e.g. sanitised Markdown. */
  children?: ReactNode
}

/** Text clamped to its first lines, with "Show all" whenever the rendered text does not fit. */
export function ExpandableText({ text, lines, className = '', dividedToggle = false, children }: ExpandableTextProps) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)
  // Null until the clamped box has a layout; until then the source length decides.
  const [overflowing, setOverflowing] = useState<boolean | null>(null)
  const long = overflowing ?? (text.split('\n').length > lines || text.length > lines * CHARACTERS_PER_LINE)

  useLayoutEffect(() => {
    const element = ref.current
    if (!element || expanded) return undefined
    const measure = () => setOverflowing(element.clientHeight > 0 ? element.scrollHeight > element.clientHeight + 1 : null)
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [expanded, text])

  const toggle = (
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}
      className="mt-1 text-meta font-medium text-[var(--cv-t1)] underline-offset-2 hover:underline">
      {t(expanded ? 'common.showLess' : 'common.showAll')}
    </button>
  )
  return <>
    {/* `line-clamp-*` brings its own display; `block` would cancel it. */}
    <div ref={ref} className={`break-words ${children ? '' : 'whitespace-pre-wrap'} ${className} ${expanded ? 'block' : CLAMP[lines]}`}>
      {children ?? text}
    </div>
    {expanded && dividedToggle ? <div className="mt-2 border-t border-[var(--cv-divider)] pt-1">{toggle}</div>
      : expanded || long ? toggle : null}
  </>
}
