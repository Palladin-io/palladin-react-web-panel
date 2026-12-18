import type { TFunction } from 'i18next'
import { isolatedText } from '../../../shared/lib/isolated-text'
import type { McpScopeKind } from '../../../shared/crypto/mcp-grant'
import { MCP_SCOPE_LABEL_KEYS, mcpScopeLabelKey } from '../../grants/mcp-scope-presentation'

const CATALOG_PARTS = ['added', 'changed', 'removed'] as const
const SETTING_LABEL_KEYS: Record<string, string> = {
  agentsCanReconnect: 'mcp.detail.agentsCanReconnect', autoApproveToolChanges: 'mcp.detail.autoApproveToolChanges',
}

/** Audit rows name a tool only by its keyed reference; the server stores no tool name. */
export function mcpToolRefs(metadata: Readonly<Record<string, string>>): string[] {
  return [metadata.toolRef ?? '', ...CATALOG_PARTS.map((part) => metadata[part] ?? '')].flatMap((refs) => refs.split(',')).filter(Boolean)
}

/** The grant scope kind as the audit stores it, for example `ReadOnly`. */
function scopeLabel(value: string | undefined, t: TFunction): string {
  const kind = value ? `${value[0].toLowerCase()}${value.slice(1)}` : ''
  return kind in MCP_SCOPE_LABEL_KEYS ? t(mcpScopeLabelKey(kind as McpScopeKind, null)) : value ?? ''
}

/** The values MCP sentences interpolate; other sentences ignore them. */
export function mcpAuditValues(metadata: Readonly<Record<string, string>>, t: TFunction, toolName: (toolRef: string) => string): Record<string, string> {
  const { toolRef, scopeKindFrom, scopeKindTo, from, to, code, setting, enabled } = metadata
  const access = (value: string | undefined) => value ? t(`mcp.access.${value}`, { defaultValue: value }) : ''
  return {
    tool: toolRef ? isolatedText(toolName(toolRef)) : '',
    fromScope: scopeLabel(scopeKindFrom, t), scope: scopeLabel(scopeKindTo, t),
    from: access(from), to: access(to),
    reason: code ? t(`audit.mcpReason.${code}`, { defaultValue: code }) : '',
    summary: CATALOG_PARTS.flatMap((part) => {
      const count = Number(metadata[`${part}Count`] ?? 0)
      return count > 0 ? [t(`audit.mcpCatalog.${part}`, { count })] : []
    }).join(', '),
    setting: setting ? t(SETTING_LABEL_KEYS[setting] ?? '', { defaultValue: setting }) : '',
    value: t(enabled === 'true' ? 'mcp.detail.on' : 'mcp.detail.off'),
  }
}

export function mcpAuditDetails(metadata: Readonly<Record<string, string>>, toolName: (toolRef: string) => string): { labelKey: string; value: string | undefined }[] {
  return [
    { labelKey: 'audit.detail.mcpTool', value: metadata.toolRef ? toolName(metadata.toolRef) : undefined },
    ...CATALOG_PARTS.map((part) => {
      const refs = metadata[part]?.split(',').filter(Boolean) ?? []
      // The audit lists at most 50 tools of each kind.
      const more = Number(metadata[`${part}Count`] ?? refs.length) - refs.length
      return { labelKey: `mcp.catalog.${part}`, value: [...refs.map(toolName), ...(more > 0 ? [`+${more}`] : [])].join(', ') || undefined }
    }),
    { labelKey: 'audit.detail.mcpCode', value: metadata.toolRef ? metadata.code : undefined },
  ]
}
