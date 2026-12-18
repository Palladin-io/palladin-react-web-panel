import { useTranslation } from 'react-i18next'
import { Button } from '../../../../shared/components/button'
import { DialogFooter } from '../../../../shared/components/dialog-footer'
import { ErrorState } from '../../../../shared/components/error-state'
import { ModalShell } from '../../../../shared/components/modal-shell'
import { ReadCard, ReadRow } from '../../../../shared/components/read-rows'
import { SkeletonBlock } from '../../../../shared/components/skeleton-block'
import { PERMISSION_GRANT_MANAGE } from '../../../../shared/lib/permissions'
import { useAuthStore } from '../../../auth'
import { formatGrantDate, formatRelativeTime } from '../../../grants'
import { useMemberSyncStore } from '../../sync/member-sync-store'
import type { McpEntryHead } from '../mcp-material'
import { useDecideMcpCatalog } from '../use-decide-mcp-catalog'
import { useMcpEntryHead } from '../use-mcp-entry-head'
import { useMcpServer, type McpCatalogChangeView, type McpServerDetail } from '../use-mcp-server'
import { McpCatalogChangeReview } from './mcp-catalog-change-review'
import { McpAgentRow, McpServerRows } from './mcp-review-rows'

interface McpCatalogReviewDialogProps { vaultId: string; entryId: string; onClose: () => void }

/** Reviews the tool change that waits now, which can be newer than the one the Inbox card was about. */
export function McpCatalogReviewDialog({ vaultId, entryId, onClose }: McpCatalogReviewDialogProps) {
  const head = useMcpEntryHead(vaultId, entryId)
  return head ? <LoadedReview head={head} onClose={onClose} />
    : <ReviewFrame onClose={onClose}><LoadError onRetry={() => useMemberSyncStore.getState().retry()} /></ReviewFrame>
}

function LoadedReview({ head, onClose }: { head: McpEntryHead; onClose: () => void }) {
  const { t } = useTranslation()
  const server = useMcpServer(head)
  const reload = () => { void server.refetch() }
  if (server.data?.catalogChange) return <ChangeReview server={server.data} change={server.data.catalogChange} onReload={reload} onClose={onClose} />
  return (
    <ReviewFrame onClose={onClose}>
      {server.data ? <p className="text-ui text-[var(--cv-t2)]">{t('mcp.review.alreadyDecided')}</p>
        : server.isError ? <LoadError onRetry={reload} /> : <SkeletonBlock className="h-64" />}
    </ReviewFrame>
  )
}

function ChangeReview({ server, change, onReload, onClose }: { server: McpServerDetail; change: McpCatalogChangeView; onReload: () => void; onClose: () => void }) {
  const { t } = useTranslation()
  const canDecide = useAuthStore((state) => (state.permissions & PERMISSION_GRANT_MANAGE) !== 0) && !server.olderThanSeen
  const vault = useMemberSyncStore((state) => state.vaults.get(server.head.vaultId))
  const entry = vault?.entries.get(server.head.entryId)?.payload
  const { busy, onDecide, replacement } = useDecideMcpCatalog(server, onClose)
  return (
    <ReviewFrame onClose={busy ? undefined : onClose} footer={canDecide && !replacement ? <>
      <Button variant="danger" size="sm" className="flex-1" disabled={busy} onClick={() => onDecide('reject')}>{t('mcp.catalog.reject')}</Button>
      <Button variant="positive" size="sm" className="flex-[2]" disabled={busy || !change.tools} onClick={() => onDecide('approve')}>{t('mcp.catalog.approve')}</Button>
    </> : undefined}>
      <div className="flex flex-col gap-4">
        <ReadCard>
          {change.detectedByAgentId ? <McpAgentRow agentId={change.detectedByAgentId} label={t('mcp.review.detectedBy')} /> : null}
          <McpServerRows name={entry?.memberLabel ?? ''} host={entry?.urlDomain ?? ''} entry={server.head} />
          <ReadRow label={t('mcp.review.detected')}>
            <time dateTime={change.detectedAt} title={formatGrantDate(change.detectedAt)}>{formatRelativeTime(change.detectedAt, t)}</time>
          </ReadRow>
          <ReadRow label={t('vault.vault')}>{vault?.metadata?.name ?? ''}</ReadRow>
        </ReadCard>
        <McpCatalogChangeReview server={server} change={change} onReload={onReload} replacement={canDecide ? replacement : undefined} />
      </div>
    </ReviewFrame>
  )
}

function LoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation()
  return <ErrorState message={t('vault.entry.detail.loadError')} onRetry={onRetry} />
}

function ReviewFrame({ onClose, footer, children }: { onClose?: () => void; footer?: React.ReactNode; children: React.ReactNode }) {
  const { t } = useTranslation()
  return (
    <ModalShell onClose={onClose} ariaLabel={t('mcp.review.catalogTitle')} title={t('mcp.review.catalogTitle')} width={560} footer={(
      <DialogFooter>{footer ?? <Button variant="subtle" size="sm" className="flex-1" onClick={onClose}>{t('common.close')}</Button>}</DialogFooter>
    )}>{children}</ModalShell>
  )
}
