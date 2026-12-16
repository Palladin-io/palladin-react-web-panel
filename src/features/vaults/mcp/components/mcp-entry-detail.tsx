import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DetailTabBar } from '../../../../shared/components/detail-tab-bar'
import { ErrorState } from '../../../../shared/components/error-state'
import { SkeletonBlock } from '../../../../shared/components/skeleton-block'
import { PERMISSION_GRANT_MANAGE } from '../../../../shared/lib/permissions'
import { useAuthStore } from '../../../auth'
import { GRANT_STATUS_ACTIVE, useOrgGrants } from '../../../grants'
import { VaultDetailHeader } from '../../components/vault-detail-header'
import { useMemberSyncStore } from '../../sync/member-sync-store'
import type { McpEntryHead } from '../mcp-material'
import { useMcpServer } from '../use-mcp-server'
import { McpDetailsTab, type McpEntryPresentation } from './mcp-details-tab'
import { McpToolsTab } from './mcp-tools-tab'

type McpDetailTab = 'details' | 'tools'

export interface McpEntryDetailProps {
  head: McpEntryHead
  entry: McpEntryPresentation
  onBack: () => void
  hideHeader: boolean
}

export function McpEntryDetail({ head, entry, onBack, hideHeader }: McpEntryDetailProps) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<McpDetailTab>('details')
  const detail = useMcpServer(head)
  const canManageGrants = useAuthStore((state) => (state.permissions & PERMISSION_GRANT_MANAGE) !== 0)
  const grants = useOrgGrants({ entryId: head.entryId }, canManageGrants)
  const agentCount = useMemo(() => new Set((grants.data?.items ?? [])
    .filter((grant) => grant.status === GRANT_STATUS_ACTIVE && grant.agentId)
    .map((grant) => grant.agentId)).size, [grants.data])
  const reload = () => {
    // A failed open can also mean that the local ciphertext is behind the server.
    useMemberSyncStore.getState().retry()
    void detail.refetch()
  }
  const tabs: { id: McpDetailTab; label: string }[] = [
    { id: 'details', label: t('vault.entry.detail.detailsTab') },
    { id: 'tools', label: t('mcp.detail.toolsTab') },
  ]
  return (
    <div>
      {hideHeader ? null : (
        <VaultDetailHeader title={entry.name} subtitle={t('vault.entry.detail.subtitleAgents', { count: agentCount })} onBack={onBack} />
      )}
      <DetailTabBar tabs={tabs} active={tab} onChange={setTab} ariaLabel={t('vault.entry.detail.tabsLabel')} wide={hideHeader} />
      {detail.data ? (
        tab === 'details' ? <McpDetailsTab server={detail.data} entry={entry} /> : <McpToolsTab server={detail.data} onReload={reload} />
      ) : detail.isError ? (
        <ErrorState message={t('vault.entry.detail.loadError')} onRetry={reload} />
      ) : (
        <div className="flex flex-col gap-3.5"><SkeletonBlock className="h-20" /><SkeletonBlock className="h-48" /></div>
      )}
    </div>
  )
}
