import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AddButton } from '../../../../shared/components/add-button'
import { DetailTabBar } from '../../../../shared/components/detail-tab-bar'
import { ErrorState } from '../../../../shared/components/error-state'
import { SkeletonBlock } from '../../../../shared/components/skeleton-block'
import { PERMISSION_GRANT_MANAGE } from '../../../../shared/lib/permissions'
import { ENTRY_TYPE_MCP } from '../../../../shared/types/entry-type'
import { shortenKey } from '../../../../shared/lib/shorten-key'
import { useAgents } from '../../../agents'
import { MCP_SERVER_EVENT_TYPES } from '../../../audit'
import { useAuthStore } from '../../../auth'
import { agentsCoveringMcpServer, McpGrantAccessDialog, OrgGrantsPanel, useOrgGrants } from '../../../grants'
import { EntryDeletion } from '../../components/entry-deletion'
import { EntryLogsTab } from '../../components/entry-logs-tab'
import { VaultDetailHeader } from '../../components/vault-detail-header'
import { useMemberSyncStore } from '../../sync/member-sync-store'
import type { McpEntryHead } from '../mcp-material'
import { canManageMcpAccess } from '../mcp-grant-material'
import { useMcpAccessRenewal } from '../use-mcp-access-renewal'
import { useRepairMcpGrants } from '../use-repair-mcp-grants'
import { useMcpStateKeyRotation } from '../use-mcp-state-key-rotation'
import { useMcpServer } from '../use-mcp-server'
import { McpDetailsTab, type McpEntryPresentation } from './mcp-details-tab'
import { McpEntryEditForm } from './mcp-entry-edit-form'
import { McpOlderDataNotice } from './mcp-older-data-notice'
import { McpToolsTab } from './mcp-tools-tab'

type McpDetailTab = 'details' | 'tools' | 'agents' | 'logs'

export interface McpEntryDetailProps {
  head: McpEntryHead
  entry: McpEntryPresentation
  onBack: () => void
  onDeleted: () => void
  hideHeader: boolean
}

export function McpEntryDetail({ head, entry, onBack, onDeleted, hideHeader }: McpEntryDetailProps) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<McpDetailTab>('details')
  const [grantOpen, setGrantOpen] = useState(false)
  // Above the server query: a newer revision reloads the server but must not discard what was typed.
  const [editing, setEditing] = useState<{ description: string } | null>(null)
  const detail = useMcpServer(head)
  const repair = useRepairMcpGrants(head)
  const endingAccess = useMcpStateKeyRotation(head, detail.data?.stateKeyRotationRequired)
  const renewal = useMcpAccessRenewal(head)
  const agents = useAgents()
  const canManageGrants = useAuthStore((state) => (state.permissions & PERMISSION_GRANT_MANAGE) !== 0)
  const canGrant = useAuthStore((state) => canManageMcpAccess(state.permissions))
  const grants = useOrgGrants({ entryId: head.entryId }, canManageGrants)
  // Whole-Vault access can allow tool calls too, and only the Vault list has it.
  const vaultGrants = useOrgGrants({ vaultId: head.vaultId }, canManageGrants)
  const agentCount = useMemo(() => agentsCoveringMcpServer(
    [...grants.data?.items ?? [], ...vaultGrants.data?.items ?? []], head.entryId).size, [grants.data, vaultGrants.data, head.entryId])
  const reload = () => {
    // A failed open can also mean that the local ciphertext is behind the server.
    useMemberSyncStore.getState().retry()
    void detail.refetch()
  }
  const tabs: { id: McpDetailTab; label: string }[] = [
    { id: 'details', label: t('vault.entry.detail.detailsTab') },
    { id: 'tools', label: t('mcp.detail.toolsTab') },
    { id: 'agents', label: t('vault.entry.detail.agentsTab') },
    { id: 'logs', label: t('vault.entry.detail.logsTab') },
  ]
  const actions = tab === 'agents' && canManageGrants ? (
    <div className="flex items-center gap-2">
      <span className="text-meta text-[var(--cv-t3)]">{t('vault.entry.detail.agentsWithAccess', { count: agentCount })}</span>
      {canGrant ? <AddButton onClick={() => setGrantOpen(true)} label={t('vault.detail.addAgent')} disabled={!detail.data?.tools || detail.data.olderThanSeen} /> : null}
    </div>
  ) : undefined
  return (
    <div>
      {hideHeader ? null : (
        <VaultDetailHeader title={entry.name} subtitle={t('vault.entry.detail.subtitleAgents', { count: agentCount })} onBack={onBack} />
      )}
      <DetailTabBar tabs={tabs} active={tab} onChange={setTab} ariaLabel={t('vault.entry.detail.tabsLabel')} wide={hideHeader} actions={actions} />
      {detail.data?.olderThanSeen ? <div className="mb-3.5"><McpOlderDataNotice /></div> : null}
      {endingAccess.failed && (tab === 'details' || tab === 'agents') ? (
        <div className="mb-3.5">
          <ErrorState message={t('mcp.access.notEnded')} retryLabel={t('mcp.access.endAgain')} onRetry={endingAccess.retry} />
        </div>
      ) : null}
      {editing && tab === 'details' ? (
        <div className="mb-3.5">
          <McpEntryEditForm head={head} entry={entry} description={detail.data ? detail.data.description ?? '' : editing.description} onDone={() => setEditing(null)} />
        </div>
      ) : null}
      {tab === 'agents' && renewal.failedAgentIds.length > 0 ? (
        <div className="mb-3.5">
          <ErrorState onRetry={() => { repair.retry(); renewal.retry() }} message={t('mcp.access.renewFailed', {
            agents: renewal.failedAgentIds.map((id) => agents.data?.find((agent) => agent.agentId === id)?.name ?? shortenKey(id)).join(', '),
          })} />
        </div>
      ) : null}
      {tab === 'agents' ? <OrgGrantsPanel entryId={head.entryId} mcpServerVaultId={head.vaultId} />
        : tab === 'logs' ? <EntryLogsTab vaultId={head.vaultId} entryId={head.entryId} entryName={entry.name} eventTypes={MCP_SERVER_EVENT_TYPES} />
        : detail.data ? (
        tab === 'details' ? <McpDetailsTab server={detail.data} entry={entry} isEditing={editing !== null} onEdit={() => setEditing({ description: detail.data?.description ?? '' })} /> : <McpToolsTab server={detail.data} onReload={reload} />
      ) : detail.isError ? (
        <ErrorState message={t('vault.entry.detail.loadError')} onRetry={reload} />
      ) : (
        <div className="flex flex-col gap-3.5"><SkeletonBlock className="h-20" /><SkeletonBlock className="h-48" /></div>
      )}
      {tab === 'details' ? (
        <div className="mt-3.5">
          <EntryDeletion vaultId={head.vaultId} entryId={head.entryId} entryType={ENTRY_TYPE_MCP} label={entry.name} onDeleted={onDeleted} />
        </div>
      ) : null}
      {grantOpen ? <McpGrantAccessDialog vaultId={head.vaultId} entryId={head.entryId} onClose={() => setGrantOpen(false)} /> : null}
    </div>
  )
}
