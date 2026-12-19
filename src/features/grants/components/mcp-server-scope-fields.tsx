import { useTranslation } from 'react-i18next'
import { ErrorState } from '../../../shared/components/error-state'
import { SkeletonBlock } from '../../../shared/components/skeleton-block'
import type { McpScope } from '../../../shared/crypto/mcp-grant'
import type { McpEntryHead } from '../../vaults/mcp/mcp-material'
import { useMcpEntryHead } from '../../vaults/mcp/use-mcp-entry-head'
import { useMcpServer } from '../../vaults/mcp/use-mcp-server'
import { McpOlderDataNotice } from '../../vaults/mcp/components/mcp-older-data-notice'
import { McpAddressRow } from '../../vaults/mcp/components/mcp-review-rows'
import { useMemberSyncStore } from '../../vaults/sync/member-sync-store'
import { ReadCard } from '../../../shared/components/read-rows'
import { McpToolScopeFields } from './mcp-tool-scope-fields'

interface McpServerScopeFieldsProps {
  vaultId: string
  entryId: string
  value: McpScope
  onChange: (next: McpScope) => void
  disabled: boolean
  /** The dialog shows the host itself, above everything else. */
  hideHost?: boolean
}

/** Scope fields for the tools of one MCP server, read and verified when they are shown. */
export function McpServerScopeFields({ vaultId, entryId, ...fields }: McpServerScopeFieldsProps) {
  const { t } = useTranslation()
  const head = useMcpEntryHead(vaultId, entryId)
  return head ? <LoadedScopeFields head={head} {...fields} /> : <p className="text-meta text-[var(--cv-t3)]">{t('vault.entry.detail.loadError')}</p>
}

function LoadedScopeFields({ head, hideHost = false, disabled, ...fields }: Omit<McpServerScopeFieldsProps, 'vaultId' | 'entryId'> & { head: McpEntryHead }) {
  const { t } = useTranslation()
  const server = useMcpServer(head)
  if (server.data?.tools) return (
    <div className="flex flex-col gap-4">
      {hideHost ? null : <McpServerHost {...head} />}
      <McpToolScopeFields tools={server.data.tools} disabled={disabled || server.data.olderThanSeen} {...fields} />
      {server.data.olderThanSeen ? <McpOlderDataNotice /> : null}
    </div>
  )
  return server.data || server.isError
    ? <ErrorState message={t('vault.entry.detail.loadError')} onRetry={() => server.refetch()} />
    : <SkeletonBlock className="h-16" />
}

/** The host the access is bound to, from the member index. */
export function McpServerHost({ vaultId, entryId }: { vaultId: string; entryId: string }) {
  const { t } = useTranslation()
  const host = useMemberSyncStore((state) => state.vaults.get(vaultId)?.entries.get(entryId)?.payload?.urlDomain)
  return host ? <ReadCard><McpAddressRow label={t('mcp.detail.host')} value={host} /></ReadCard> : null
}
