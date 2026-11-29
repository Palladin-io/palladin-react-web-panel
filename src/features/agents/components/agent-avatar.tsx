import { useState, useSyncExternalStore } from 'react'
import { EntityIconFrame } from '../../../shared/components/entity-icon-frame'
import { Icon } from '../../../shared/components/icon'
import type { Agent } from '../api/agents-api'
import {
  agentAvatarColor,
  agentGlyphColor,
  agentInitials,
  isCustomAgentIcon,
} from './agent-presentation'
import {
  cachedPublicAsset,
  publicAssetCacheRevision,
  subscribePublicAssetCache,
} from '../../../shared/api/public-assets-api'

export interface AgentAvatarProps {
  agent: Pick<Agent, 'name' | 'agentId' | 'iconKey'> & { iconColor?: string | null }
  /** Design-pixel size before the global comfortable-density scale. */
  size?: number
  /** Inline chip variant without the frame; see `EntityIconFrame`. */
  bare?: boolean
}

/**
 * Agent identity tile with the cross-client precedence: uploaded image, then
 * the chosen glyph in its colour, then initials tinted from the stable agent id.
 */
export function AgentAvatar({ agent, size = 32, bare = false }: AgentAvatarProps) {
  useSyncExternalStore(subscribePublicAssetCache, publicAssetCacheRevision)
  const [failedSource, setFailedSource] = useState<string | null>(null)
  const glyphSize = Math.round(size * 0.5)
  const iconKey = agent.iconKey ?? null

  const imageSource = isCustomAgentIcon(iconKey)
    ? iconKey.startsWith('public-asset:')
      ? cachedPublicAsset(iconKey.slice('public-asset:'.length))?.url
      : iconKey
    : undefined
  if (imageSource != null && imageSource !== failedSource) {
    return (
      <EntityIconFrame
        size={size}
        bare={bare}
        image={<img src={imageSource} alt="" onError={() => setFailedSource(imageSource)} />}
      />
    )
  }

  const glyph = iconKey && !iconKey.includes(':') ? iconKey : null
  const color = glyph ? agentGlyphColor(glyph, agent.iconColor) : agentAvatarColor(agent.agentId)
  const initials = agentInitials(agent.name)
  return (
    <EntityIconFrame size={size} color={color} bare={bare}>
      {glyph ? <Icon name={glyph} size={glyphSize} color={color} />
        : initials || <Icon name="smart_toy" size={glyphSize} color={color} />}
    </EntityIconFrame>
  )
}
