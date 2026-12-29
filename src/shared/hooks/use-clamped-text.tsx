import { useLayoutEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

const CLAMP = { 2: 'line-clamp-2', 6: 'line-clamp-6' } as const
const CHARACTERS_PER_LINE = 100

export type ClampLines = keyof typeof CLAMP

export interface ClampedText {
  /** Callback ref for the element that holds the text. */
  attach: (element: HTMLDivElement | null) => void
  /** `line-clamp-*` while collapsed; it brings its own display, so `block` only once expanded. */
  className: string
  /** "Show all" / "Show less", or null while the text fits. */
  toggle: ReactNode
}

/** Clamps text to its first lines and offers "Show all" whenever the rendered text does not fit. */
export function useClampedText(text: string, lines: ClampLines): ClampedText {
  const { t } = useTranslation()
  const [element, setElement] = useState<HTMLDivElement | null>(null)
  const [expanded, setExpanded] = useState(false)
  // Null until the clamped box has a layout; until then the source length decides.
  const [overflowing, setOverflowing] = useState<boolean | null>(null)
  const long = overflowing ?? (text.split('\n').length > lines || text.length > lines * CHARACTERS_PER_LINE)

  useLayoutEffect(() => {
    if (!element || expanded) return undefined
    const measure = () => setOverflowing(element.clientHeight > 0 ? element.scrollHeight > element.clientHeight + 1 : null)
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element, expanded, text])

  return {
    attach: setElement,
    className: expanded ? 'block' : CLAMP[lines],
    toggle: expanded || long ? (
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}
        className="mt-1 text-meta font-medium text-[var(--cv-t1)] underline-offset-2 hover:underline">
        {t(expanded ? 'common.showLess' : 'common.showAll')}
      </button>
    ) : null,
  }
}
