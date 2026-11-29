import type { ReactNode } from 'react'

export interface EntityIconFrameProps {
  /** Design-pixel size before the global comfortable-density scale. */
  size: number
  /** Glyph or initials colour; also colours the border. Ignored for images. */
  color?: string
  /** Renders an uploaded image or favicon edge to edge, without a border. */
  image?: ReactNode
  children?: ReactNode
  className?: string
  /** Inline use inside a chip: no frame or fill, a half-size box that fits the glyph. */
  bare?: boolean
}

/**
 * Shared identity tile for Agents, Entries and Vaults: one size scale and radius,
 * neutral fill, a 1.5px border in the glyph colour, and frameless images.
 */
export function EntityIconFrame({ size, color, image, children, className = '', bare = false }: EntityIconFrameProps) {
  const dimension = `calc(${bare ? Math.round(size / 2) : size}px * var(--cv-density-scale))`
  if (image) {
    return (
      <span
        aria-hidden
        className={`inline-flex shrink-0 overflow-hidden ${bare ? 'rounded-[3px]' : 'rounded-lg'} [&>img]:h-full [&>img]:w-full [&>img]:object-cover ${className}`}
        style={{ width: dimension, height: dimension }}
      >
        {image}
      </span>
    )
  }
  return (
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center font-bold ${bare ? '' : 'rounded-lg border-solid'} ${className}`}
      style={{
        width: dimension,
        height: dimension,
        ...(bare ? {} : {
          borderWidth: '1.5px',
          borderColor: color ?? 'var(--cv-border)',
          backgroundColor: 'var(--cv-card-bg)',
        }),
        color,
        fontSize: `calc(${Math.round(size * (bare ? 0.36 : 0.38))}px * var(--cv-density-scale))`,
        ...(bare ? { lineHeight: 1 } : {}),
      }}
    >
      {children}
    </span>
  )
}
