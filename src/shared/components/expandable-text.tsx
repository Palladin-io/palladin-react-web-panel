import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

const CLAMP = { 2: 'line-clamp-2', 6: 'line-clamp-6' } as const
const CHARACTERS_PER_LINE = 100

export interface ExpandableTextProps {
  /** Plain text: measured for length and rendered as text, never as markup. */
  text: string
  lines: keyof typeof CLAMP
  className?: string
  /** Joins the lines of the collapsed preview, so blank lines and headings do not use up its lines. */
  flowCollapsed?: boolean
  /** Rendering of `text`, e.g. isolated bidirectional text. */
  children?: ReactNode
}

/** Text clamped to its first lines, with "Show all" whenever the rendered text does not fit. */
export function ExpandableText({ text, lines, className = '', flowCollapsed = false, children }: ExpandableTextProps) {
  const { t } = useTranslation()
  const ref = useRef<HTMLSpanElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflowing, setOverflowing] = useState(false)
  // Without layout (tests, before the first paint) the length decides; with layout the clamped box does.
  const estimatedLong = text.split('\n').length > lines || text.length > lines * CHARACTERS_PER_LINE

  useLayoutEffect(() => {
    const element = ref.current
    if (!element || expanded) return undefined
    const measure = () => setOverflowing(element.scrollHeight > element.clientHeight + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [expanded, text])

  return <>
    {/* `line-clamp-*` brings its own display; `block` would cancel it. */}
    <span ref={ref} className={`break-words ${!expanded && flowCollapsed ? 'whitespace-normal' : 'whitespace-pre-wrap'} ${className} ${expanded ? 'block' : CLAMP[lines]}`}>
      {children ?? text}
    </span>
    {expanded || overflowing || estimatedLong ? (
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}
        className="mt-1 text-meta font-medium text-[var(--cv-t1)] underline-offset-2 hover:underline">
        {t(expanded ? 'common.showLess' : 'common.showAll')}
      </button>
    ) : null}
  </>
}
