import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export interface TooltipProps {
  /** Text shown in the tooltip. When empty, the tooltip is disabled. */
  content: ReactNode
  children: ReactNode
  /** Classes applied to the inline trigger wrapper (e.g. truncate utilities). */
  className?: string
  /** Hover/focus delay before showing, in ms. Much faster than the native title. */
  delayMs?: number
  /** Show even when the trigger is not clipped (for icon-only controls). */
  always?: boolean
  /** A click pins the bubble until the next click, a click elsewhere or Esc (for longer explanations). */
  clickable?: boolean
}

interface Coords {
  x: number
  y: number
  below?: boolean
}

/**
 * Lightweight tooltip that appears quickly (default 150ms) — a replacement for
 * the native `title` attribute, whose ~1.5s delay is not configurable. The
 * bubble is rendered through a portal to `document.body` and positioned with
 * `position: fixed`, so parents with `overflow-hidden` (cards, scroll areas)
 * never clip it. The trigger wrapper keeps the caller's classes, so existing
 * `truncate` layout is preserved.
 */
export function Tooltip({ content, children, className, delayMs = 150, always = false, clickable = false }: TooltipProps) {
  const triggerRef = useRef<HTMLSpanElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const bubbleRef = useRef<HTMLSpanElement>(null)
  const [coords, setCoords] = useState<Coords | null>(null)
  const [pinned, setPinned] = useState(false)

  // Centred on its own trigger and kept on screen by the bubble's measured width, so a short label
  // next to an icon near the edge stays attached to that icon.
  useLayoutEffect(() => {
    const bubble = bubbleRef.current
    if (!bubble || !coords) return
    const half = bubble.offsetWidth / 2
    bubble.style.left = `${Math.min(window.innerWidth - half - 12, Math.max(half + 12, coords.x))}px`
  })

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const show = useCallback(() => {
    if (!content) return
    const el = triggerRef.current
    // Only surface the tooltip when the text is actually clipped (truncated) —
    // no point repeating content that's already fully visible.
    if (!el || (!always && el.scrollWidth <= el.clientWidth + 1)) return
    clearTimer()
    timerRef.current = setTimeout(() => {
      const node = triggerRef.current
      if (!node) return
      const rect = node.getBoundingClientRect()
      const x = rect.left + rect.width / 2
      // A pinned explanation near the top of the page opens below its trigger instead of leaving the screen.
      const below = clickable && rect.top < 120
      setCoords({ x, y: below ? rect.bottom : rect.top, below })
    }, delayMs)
  }, [always, clickable, content, delayMs, clearTimer])

  const hide = useCallback(() => {
    clearTimer()
    setCoords(null)
  }, [clearTimer])

  useEffect(() => () => clearTimer(), [clearTimer])
  useEffect(() => {
    if (!pinned) return
    const outside = (event: MouseEvent) => {
      if (!triggerRef.current?.contains(event.target as Node)) { setPinned(false); hide() }
    }
    // Capture phase, so Esc closes the tooltip before a surrounding dialog sees it.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setPinned(false)
      hide()
    }
    document.addEventListener('mousedown', outside)
    document.addEventListener('keydown', escape, true)
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', escape, true) }
  }, [pinned, hide])
  const toggle = () => {
    if (pinned) { setPinned(false); hide() } else { setPinned(true); show() }
  }

  return (
    <span
      ref={triggerRef}
      className={className}
      onMouseEnter={show}
      onMouseLeave={pinned ? undefined : hide}
      onFocus={show}
      onBlur={pinned ? undefined : hide}
      onClick={clickable ? toggle : undefined}
    >
      {children}
      {coords && content
        ? createPortal(
            <span
              ref={bubbleRef}
              role="tooltip"
              style={{
                position: 'fixed',
                left: coords.x,
                top: coords.y,
                transform: coords.below ? 'translate(-50%, 0.375rem)' : 'translate(-50%, calc(-100% - 0.375rem))',
                width: 'max-content',
                maxWidth: 'min(20rem, 90vw)',
              }}
              className={`${clickable ? 'whitespace-pre-line ' : ''}pointer-events-none z-[100] block rounded-md border border-[var(--cv-border)]
                bg-[var(--cv-modal-bg)] px-2 py-1 text-meta leading-snug text-[var(--cv-t1)]
                shadow-[0_4px_20px_rgba(0,0,0,0.18)]`}
            >
              {content}
            </span>,
            document.body,
          )
        : null}
    </span>
  )
}
