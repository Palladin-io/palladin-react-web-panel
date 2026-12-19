import { useTranslation } from 'react-i18next'
import type { McpScopeKind } from '../../../../shared/crypto/mcp-grant'
import type { McpToolView } from '../use-mcp-server'

/** Read & write covers tools whose effect the server did not declare, so they may delete as well. */
export function McpUnmarkedNotice({ scopeKind, tools }: { scopeKind: McpScopeKind; tools: McpToolView[] }) {
  const { t } = useTranslation()
  const count = scopeKind === 'readWrite' ? tools.filter((tool) => tool.access === 'unknown').length : 0
  return count > 0 ? <p className="text-meta text-[var(--cv-t3)]">{t('mcp.scope.unmarked', { count })}</p> : null
}
