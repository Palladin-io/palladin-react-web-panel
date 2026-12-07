import {
  AGENT_TYPE_AIDER,
  AGENT_TYPE_CLAUDE_CODE,
  AGENT_TYPE_CLINE,
  AGENT_TYPE_CODEX,
  AGENT_TYPE_COPILOT,
  AGENT_TYPE_CURSOR,
  AGENT_TYPE_DEVIN,
  AGENT_TYPE_GEMINI,
  AGENT_TYPE_GROK,
  AGENT_TYPE_HERMES,
  AGENT_TYPE_KIMI_CODE,
  AGENT_TYPE_OPEN_CLAW,
  AGENT_TYPE_ROO,
  type Agent,
} from '../api/agents-api'

/** Preset icons shown in the row (AI / automation themed). 19 items + 1 "more" = 20 = 4×5 grid. */
export const AGENT_ICON_OPTIONS = [
  'smart_toy', 'memory', 'hub', 'token', 'terminal',
  'psychology', 'auto_mode', 'support_agent', 'dns', 'code', 'api',
  'cloud', 'extension', 'bolt', 'computer',
  'assistant', 'data_object', 'settings_suggest', 'developer_mode',
] as const

/** Accent colour per agent icon glyph. */
export const AGENT_ICON_COLORS: Record<string, string> = {
  smart_toy: '#10B981',
  memory: '#8A95A6',
  hub: '#60A5FA',
  token: '#A78BFA',
  terminal: '#10B981',
  psychology: '#A78BFA',
  auto_mode: '#10B981',
  support_agent: '#60A5FA',
  dns: '#8A95A6',
  code: '#10B981',
  api: '#10B981',
  extension: '#A78BFA',
  computer: '#60A5FA',
  bolt: '#FFAB87',
  cloud: '#60A5FA',
  assistant: '#A78BFA',
  data_object: '#10B981',
  precision_manufacturing: '#FFAB87',
  settings_suggest: '#8A95A6',
  manage_search: '#60A5FA',
  batch_prediction: '#A78BFA',
  android: '#10B981',
  biotech: '#10B981',
  developer_mode: '#10B981',
}

/**
 * True when `iconKey` is an uploaded custom icon reference or local preview.
 * than a Material Symbols glyph name. Callers must render an `<img>` for
 * custom URLs — feeding a URL to the ligature font renders it as raw text.
 */
export function isCustomAgentIcon(value: string | null | undefined): value is string {
  return (
    typeof value === 'string' &&
    (value.startsWith('public-asset:') || value.startsWith('blob:'))
  )
}

/** Full browsable icon set (shown in the icon browser modal). */
export const AGENT_ICON_ALL = [
  'smart_toy', 'memory', 'hub', 'token', 'terminal', 'psychology', 'auto_mode', 'support_agent', 'dns',
  'code', 'api', 'extension', 'computer', 'bolt', 'cloud', 'assistant', 'data_object',
  'precision_manufacturing', 'settings_suggest', 'manage_search', 'batch_prediction', 'android',
  'biotech', 'developer_mode',
] as const

/** Initials tint shared with mobile: same palette and code-unit sum over the stable agent id. */
const AVATAR_PALETTE = ['#FFAB87', '#60A5FA', '#A78BFA', '#10B981', '#F4B942'] as const
const AVATAR_FALLBACK_COLOR = '#8A95A6'

export function agentAvatarColor(agentId: string): string {
  if (agentId.length === 0) return AVATAR_FALLBACK_COLOR
  let sum = 0
  for (let index = 0; index < agentId.length; index += 1) sum += agentId.charCodeAt(index)
  return AVATAR_PALETTE[sum % AVATAR_PALETTE.length]
}

export function agentGlyphColor(iconKey: string, iconColor: string | null | undefined): string {
  return iconColor || AGENT_ICON_COLORS[iconKey] || AVATAR_FALLBACK_COLOR
}

/**
 * Initials derived from the agent name — first letter of up to two words.
 * Returns an empty string when there is no name so callers can fall back
 * to the `smart_toy` glyph.
 */
export function agentInitials(name: string | null): string {
  return (name ?? '')
    .split(/\s+/)
    .map((word) => word.match(/[\p{L}\p{N}]/u)?.[0] ?? '')
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase()
}

/** Human-readable fallback name used wherever an agent has no name yet. */
export function agentDisplayName(
  agent: Pick<Agent, 'name'>,
  fallback: string,
): string {
  return agent.name?.trim() || fallback
}

/** i18n key for the human-readable label of a built-in agent type, or null for custom types. */
export function agentTypeLabelKey(type: string): string | null {
  switch (type) {
    case AGENT_TYPE_OPEN_CLAW:  return 'agents.typeOpenClaw'
    case AGENT_TYPE_CLAUDE_CODE: return 'agents.typeClaudeCode'
    case AGENT_TYPE_HERMES:     return 'agents.typeHermes'
    case AGENT_TYPE_CURSOR:     return 'agents.typeCursor'
    case AGENT_TYPE_COPILOT:    return 'agents.typeCopilot'
    case AGENT_TYPE_GEMINI:     return 'agents.typeGemini'
    case AGENT_TYPE_GROK:       return 'agents.typeGrok'
    case AGENT_TYPE_CODEX:      return 'agents.typeCodex'
    case AGENT_TYPE_KIMI_CODE:  return 'agents.typeKimiCode'
    case AGENT_TYPE_DEVIN:      return 'agents.typeDevin'
    case AGENT_TYPE_AIDER:      return 'agents.typeAider'
    case AGENT_TYPE_CLINE:      return 'agents.typeCline'
    case AGENT_TYPE_ROO:        return 'agents.typeRoo'
    default:                    return null
  }
}

/** Renders an agent public key as `{prefix}•••{suffix}`. */
export function formatPublicKey(
  agent: Pick<Agent, 'publicKeyPrefix' | 'publicKeySuffix'>,
): string {
  return `${agent.publicKeyPrefix}•••${agent.publicKeySuffix}`
}

/** Formats an ISO timestamp as a short, locale-aware date. */
export function formatAgentDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

/** Formats an ISO timestamp as a short, locale-aware date + time. */
export function formatAgentDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}
