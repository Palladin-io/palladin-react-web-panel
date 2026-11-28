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
}

/**
 * Shared identity tile for Agents, Entries and Vaults: one size scale and radius,
 * neutral fill, a 1.5px border in the glyph colour, and frameless images.
 */
export function EntityIconFrame({ size, color, image, children, className = '' }: EntityIconFrameProps) {
  const dimension = `calc(${size}px * var(--cv-density-scale))`
  if (image) {
    return (
      <span
        aria-hidden
        className={`inline-flex shrink-0 overflow-hidden rounded-lg [&>img]:h-full [&>img]:w-full [&>img]:object-cover ${className}`}
        style={{ width: dimension, height: dimension }}
      >
        {image}
      </span>
    )
  }
  return (
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center rounded-lg border-solid font-bold ${className}`}
      style={{
        width: dimension,
        height: dimension,
        borderWidth: '1.5px',
        borderColor: color ?? 'var(--cv-border)',
        backgroundColor: 'var(--cv-card-bg)',
        color,
        fontSize: `calc(${Math.round(size * 0.38)}px * var(--cv-density-scale))`,
      }}
    >
      {children}
    </span>
  )
}
