import { useTranslation } from 'react-i18next'
import { ErrorState } from '../../../shared/components/error-state'
import { SkeletonBlock } from '../../../shared/components/skeleton-block'
import type { McpScope } from '../../../shared/crypto/mcp-grant'
import type { McpEntryHead } from '../../vaults/mcp/mcp-material'
import { useMcpEntryHead } from '../../vaults/mcp/use-mcp-entry-head'
import { useMcpServer } from '../../vaults/mcp/use-mcp-server'
import { McpToolScopeFields } from './mcp-tool-scope-fields'

interface McpServerScopeFieldsProps {
  vaultId: string
  entryId: string
  value: McpScope
  onChange: (next: McpScope) => void
  disabled: boolean
}

/** Scope fields for the tools of one MCP server, read and verified when they are shown. */
export function McpServerScopeFields({ vaultId, entryId, ...fields }: McpServerScopeFieldsProps) {
  const { t } = useTranslation()
  const head = useMcpEntryHead(vaultId, entryId)
  return head ? <LoadedScopeFields head={head} {...fields} /> : <p className="text-meta text-[var(--cv-t3)]">{t('vault.entry.detail.loadError')}</p>
}

function LoadedScopeFields({ head, ...fields }: Omit<McpServerScopeFieldsProps, 'vaultId' | 'entryId'> & { head: McpEntryHead }) {
  const { t } = useTranslation()
  const server = useMcpServer(head)
  if (server.data?.tools) return <McpToolScopeFields tools={server.data.tools} {...fields} />
  return server.data || server.isError
    ? <ErrorState message={t('vault.entry.detail.loadError')} onRetry={() => server.refetch()} />
    : <SkeletonBlock className="h-16" />
}
