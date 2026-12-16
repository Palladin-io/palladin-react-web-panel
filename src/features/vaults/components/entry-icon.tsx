import { EntityIconFrame } from '../../../shared/components/entity-icon-frame'
import { useState } from 'react'
import { Icon } from '../../../shared/components/icon'
import { ENTRY_TYPE_UNSUPPORTED, type ReadEntryType } from '../types'
import {
  ENTRY_ICON_COLORS,
  isCustomIconUrl,
  presentationForType,
} from './entry-presentation'
import { trustedPublicAssetUrl } from '../../../shared/api/public-assets-api'
import { parsePublicAssetIconReference } from '@palladin/crypto'

export interface EntryIconProps {
  /** Raw icon from the entry — a Material glyph name, or a favicon/blob URL. */
  icon: string | null | undefined
  type: ReadEntryType
  /** Explicit colour override (entry.color); otherwise derived from glyph/type. */
  color?: string | null
  /** Design-pixel size before the global comfortable-density scale. */
  size?: number
  /** Inline chip variant without the frame; see `EntityIconFrame`. */
  bare?: boolean
}

/**
 * Outlined entry avatar. Renders a favicon/blob URL as an `<img>` and falls back
 * to the entry type's Material glyph if the URL fails to load (e.g. a cached
 * favicon 404s) — never a broken image. Shared by the entries list, the entry
 * detail panel, and the dashboard "recent" cards so favicon handling stays in
 * one place. Catalog URLs are persisted only after publication, so a failed GET
 * falls back immediately instead of retrying a dead object URL.
 */
export function EntryIcon({ type, size = 32, bare = false, ...custom }: EntryIconProps) {
  const { icon, color } = type === ENTRY_TYPE_UNSUPPORTED ? {} : custom
  const [failedValue, setFailedValue] = useState<string | null>(null)
  const presentation = presentationForType(type)
  const publicAsset = parsePublicAssetIconReference(icon)
  const publicAssetUrl = publicAsset ? trustedPublicAssetUrl(publicAsset.url) : null
  const builtin = icon?.startsWith('builtin:') ? icon.slice('builtin:'.length) : icon
  const value = publicAssetUrl ?? builtin ?? presentation.defaultIcon
  const isUrl = publicAssetUrl !== null || isCustomIconUrl(value)
  const failed = failedValue === value
  const safeGlyph = !isUrl && value.includes(':') ? presentation.defaultIcon : value
  const glyphColor =
    color ??
    (!isUrl ? (ENTRY_ICON_COLORS[safeGlyph] ?? presentation.iconColor) : presentation.iconColor)

  if (isUrl && !failed) {
    return <EntityIconFrame size={size} bare={bare} image={<img src={value} alt="" onError={() => setFailedValue(value)} />} />
  }
  return (
    <EntityIconFrame size={size} color={glyphColor} bare={bare}>
      <Icon name={isUrl ? presentation.defaultIcon : safeGlyph} size={Math.round(size * 0.5)} color={glyphColor} />
    </EntityIconFrame>
  )
}
