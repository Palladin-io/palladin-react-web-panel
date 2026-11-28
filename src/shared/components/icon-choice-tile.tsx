import type { ReactNode } from 'react'

export interface IconChoiceTileProps {
  /** Glyph colour; also colours the border. Omit for neutral tiles such as "more". */
  color?: string
  /** Uploaded image or favicon rendered edge to edge, without a border. */
  image?: ReactNode
  selected?: boolean
  label: string
  onClick?: () => void
  disabled?: boolean
  /** `fixed` for inline picker rows; `fill` for browser grids that size the tile by column. */
  layout?: 'fixed' | 'fill'
  children?: ReactNode
}

/**
 * Selectable icon tile used by every Agent/Entry/Vault icon picker. It mirrors
 * EntityIconFrame so a choice looks like its result; selection is a neutral
 * outline around the tile, never a tinted fill.
 */
export function IconChoiceTile({
  color,
  image,
  selected = false,
  label,
  onClick,
  disabled,
  layout = 'fixed',
  children,
}: IconChoiceTileProps) {
  const size = layout === 'fill' ? 'h-10 w-full' : 'h-9 w-9 shrink-0'
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      aria-label={label}
      title={image ? label : undefined}
      className={`flex ${size} items-center justify-center overflow-hidden rounded-lg border-solid
        transition-colors outline-offset-2 hover:bg-[var(--cv-card-hover)]
        aria-pressed:outline-2 aria-pressed:outline-[var(--cv-t1)]
        focus-visible:outline-2 focus-visible:outline-[var(--cv-primary)]
        disabled:cursor-not-allowed disabled:opacity-40`}
      style={image ? undefined : {
        borderWidth: '1.5px',
        borderColor: color ?? 'var(--cv-border)',
        backgroundColor: 'var(--cv-card-bg)',
      }}
    >
      {image ?? children}
    </button>
  )
}
