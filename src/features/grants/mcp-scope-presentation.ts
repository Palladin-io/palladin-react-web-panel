import type { TFunction } from 'i18next'
import type { McpScope, McpScopeKind } from '../../shared/crypto/mcp-grant'

export const MCP_SCOPE_KINDS: readonly McpScopeKind[] = ['all', 'readOnly', 'readWrite', 'selected']

export const MCP_SCOPE_LABEL_KEYS: Record<McpScopeKind, string> = {
  all: 'mcp.scope.all',
  readOnly: 'mcp.scope.readOnly',
  readWrite: 'mcp.scope.readWrite',
  selected: 'mcp.scope.selectedOption',
}

export function mcpScopeLabel(scope: McpScope, t: TFunction): string {
  return scope.kind === 'selected' ? t('mcp.scope.selected', { count: scope.tools.length }) : t(MCP_SCOPE_LABEL_KEYS[scope.kind])
}

/** A scope of selected tools needs at least one. */
export function isMcpScopeComplete(scope: McpScope): boolean {
  return scope.kind !== 'selected' || scope.tools.length > 0
}

/** A member may narrow what the Agent asked for, never widen it. */
export const NARROWER_MCP_SCOPE_KINDS: Record<McpScopeKind, readonly McpScopeKind[]> = {
  all: ['all', 'readWrite', 'readOnly', 'selected'],
  readWrite: ['readWrite', 'readOnly', 'selected'],
  readOnly: ['readOnly', 'selected'],
  selected: ['selected'],
}
