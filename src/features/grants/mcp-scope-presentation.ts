import type { TFunction } from 'i18next'
import type { McpScope, McpScopeKind } from '../../shared/crypto/mcp-grant'

export const MCP_SCOPE_KINDS: readonly McpScopeKind[] = ['all', 'readOnly', 'readWrite', 'selected']

export const MCP_SCOPE_LABEL_KEYS: Record<McpScopeKind, string> = {
  all: 'mcp.scope.all',
  readOnly: 'mcp.scope.readOnly',
  readWrite: 'mcp.scope.readWrite',
  selected: 'mcp.scope.selectedOption',
}

/** "No delete" is promised only when the server marked every tool the scope covers. */
export function mcpScopeLabelKey(kind: McpScopeKind, tools: readonly { access: string }[] | null): string {
  return kind === 'readWrite' && (!tools || tools.some(({ access }) => access === 'unknown')) ? 'mcp.scope.readWriteUnmarked' : MCP_SCOPE_LABEL_KEYS[kind]
}

/** Without the tools it covers, a read and write scope cannot promise that nothing is deleted. */
export function mcpScopeLabel(scope: McpScope, t: TFunction, tools: readonly { access: string }[] | null = null): string {
  return scope.kind === 'selected' ? t('mcp.scope.selected', { count: scope.tools.length }) : t(mcpScopeLabelKey(scope.kind, tools))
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
