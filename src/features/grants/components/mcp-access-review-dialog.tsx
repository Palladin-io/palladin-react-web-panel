import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '../../../shared/components/button'
import { DialogFooter } from '../../../shared/components/dialog-footer'
import { ErrorState } from '../../../shared/components/error-state'
import { ModalShell } from '../../../shared/components/modal-shell'
import { ReadCard, ReadRow } from '../../../shared/components/read-rows'
import { SkeletonBlock } from '../../../shared/components/skeleton-block'
import { mcpScopeCovers, type McpScope } from '../../../shared/crypto/mcp-grant'
import { Isolated } from '../../../shared/components/isolated'
import { useAuthStore } from '../../auth'
import { canManageMcpAccess } from '../../vaults/mcp/mcp-grant-material'
import { McpAgentRow, McpServerRows } from '../../vaults/mcp/components/mcp-review-rows'
import { McpEntryChangedError } from '../../vaults/mcp/mcp-grant-material'
import { useReviewedMcpRevision } from '../../vaults/mcp/use-reviewed-mcp-revision'
import type { McpEntryHead } from '../../vaults/mcp/mcp-material'
import { useMcpEntryHead } from '../../vaults/mcp/use-mcp-entry-head'
import { useMcpServer, type McpToolView } from '../../vaults/mcp/use-mcp-server'
import { useMemberSyncStore } from '../../vaults/sync/member-sync-store'
import type { PendingGrant } from '../api/pending-grants-api'
import { DEFAULT_GRANT_POLICY_KIND, grantPolicyToBody, POLICY_ERROR_KEY, validateGrantPolicy, type GrantPolicyKind } from '../grant-policy'
import { isMcpScopeComplete, mcpScopeLabel, NARROWER_MCP_SCOPE_KINDS } from '../mcp-scope-presentation'
import { useApproveMcpRequest, useDenyMcpRequest, useMcpAccessRequest } from '../use-mcp-access-request'
import { GrantPolicyFields } from './grant-policy-fields'
import { McpToolScopeFields } from './mcp-tool-scope-fields'

interface McpAccessReviewDialogProps { grant: PendingGrant; onClose: () => void }

export function McpAccessReviewDialog({ grant, onClose }: McpAccessReviewDialogProps) {
  const head = useMcpEntryHead(grant.vaultId, grant.entryId ?? '')
  return head ? <LoadedReview head={head} grant={grant} onClose={onClose} /> : <ReviewFrame grant={grant} onClose={onClose} failed onRetry={() => useMemberSyncStore.getState().retry()} />
}

function LoadedReview({ head, grant, onClose }: McpAccessReviewDialogProps & { head: McpEntryHead }) {
  const server = useMcpServer(head)
  const request = useMcpAccessRequest(grant)
  const { agentId } = grant
  if (agentId && server.data?.tools && request.data) {
    return <ReviewForm grant={{ id: grant.id, vaultId: head.vaultId, entryId: head.entryId, agentId }} tools={server.data.tools}
      reason={request.data.reason} requested={request.data.mcpScope} onClose={onClose} />
  }
  return <ReviewFrame grant={grant} onClose={onClose} failed={server.isError || request.isError || server.data?.tools === null}
    onRetry={() => { void server.refetch(); void request.refetch() }} />
}

/** A request that cannot be verified can still be denied. */
function ReviewFrame({ grant, onClose, failed, onRetry }: McpAccessReviewDialogProps & { failed: boolean; onRetry: () => void }) {
  const { t } = useTranslation()
  const { deny, isPending } = useDecision(grant, onClose)
  return (
    <ModalShell onClose={isPending ? undefined : onClose} ariaLabel={t('mcp.review.accessTitle')} title={t('mcp.review.accessTitle')} width={560} footer={(
      <DialogFooter>
        <Button variant="danger" size="sm" className="flex-1" disabled={isPending} onClick={deny}>{t('grants.deny.action')}</Button>
        <Button variant="positive" size="sm" className="flex-[2]" disabled>{t('grants.approve.action')}</Button>
      </DialogFooter>
    )}>
      {failed ? <ErrorState message={t('grants.approve.reviewUnavailable')} onRetry={onRetry} /> : <SkeletonBlock className="h-64" />}
    </ModalShell>
  )
}

function useDecision(grant: Pick<PendingGrant, 'id' | 'vaultId'>, onClose: () => void, renew?: () => void) {
  const { t } = useTranslation()
  const approval = useApproveMcpRequest()
  const denial = useDenyMcpRequest()
  const handlers = (message: string) => ({
    onSuccess: ({ alreadyDecided }: { alreadyDecided: boolean }) => {
      if (alreadyDecided) toast.info(t('mcp.review.alreadyDecided'))
      else toast.success(t(message))
      onClose()
    },
    onError: (error: unknown) => {
      const serverChanged = error instanceof McpEntryChangedError
      if (serverChanged) renew?.()
      toast.error(t(serverChanged ? 'mcp.review.serverChanged' : 'mcp.review.failed'))
    },
  })
  return {
    isPending: approval.isPending || denial.isPending,
    approve: (input: Parameters<typeof approval.mutate>[0]) => approval.mutate(input, handlers('grants.approve.success')),
    deny: () => denial.mutate({ vaultId: grant.vaultId, grantId: grant.id }, handlers('mcp.review.denied')),
  }
}

function ReviewForm({ grant, tools, reason, requested, onClose }: {
  grant: { id: string; vaultId: string; entryId: string; agentId: string }
  tools: McpToolView[]
  reason: string
  requested: McpScope
  onClose: () => void
}) {
  const { t } = useTranslation()
  const vault = useMemberSyncStore((state) => state.vaults.get(grant.vaultId))
  const entry = vault?.entries.get(grant.entryId)?.payload
  const offered = tools.filter((tool) => mcpScopeCovers(requested, tool))
  // A requested name that the server does not offer is shown, but never becomes part of the grant.
  const missing = requested.kind === 'selected' ? requested.tools.filter((name) => !offered.some((tool) => tool.name === name)) : []
  const [scope, setScope] = useState<McpScope>(requested.kind === 'selected' ? { kind: 'selected', tools: offered.map(({ name }) => name) } : requested)
  const [kind, setKind] = useState<GrantPolicyKind>(DEFAULT_GRANT_POLICY_KIND)
  const [expiresAt, setExpiresAt] = useState('')
  const [queryLimit, setQueryLimit] = useState('')
  const [policyError, setPolicyError] = useState<string | null>(null)
  const canApprove = useAuthStore((state) => canManageMcpAccess(state.permissions))
  const { reviewedRevision, renew } = useReviewedMcpRevision(grant.vaultId, grant.entryId)
  const { approve, deny, isPending } = useDecision(grant, onClose, renew)

  function handleApprove() {
    const input = { kind, expiresAt, queryLimit }
    const error = validateGrantPolicy(input)
    if (error) setPolicyError(POLICY_ERROR_KEY[error])
    else approve({ grant, reviewedRevision, scope, policy: grantPolicyToBody(input) })
  }

  return (
    <ModalShell onClose={isPending ? undefined : onClose} ariaLabel={t('mcp.review.accessTitle')} title={t('mcp.review.accessTitle')} width={560} footer={(
      <DialogFooter>
        <Button variant="danger" size="sm" className="flex-1" disabled={isPending} onClick={deny}>{t('grants.deny.action')}</Button>
        <Button variant="positive" size="sm" className="flex-[2]" disabled={isPending || !canApprove || !isMcpScopeComplete(scope)} onClick={handleApprove}>
          {t('grants.approve.action')}
        </Button>
      </DialogFooter>
    )}>
      <div className="flex flex-col gap-4">
        <ReadCard>
          <McpAgentRow agentId={grant.agentId} label={t('mcp.review.agent')} />
          <McpServerRows name={entry?.memberLabel ?? ''} host={entry?.urlDomain ?? ''} entry={grant} />
          <ReadRow label={t('notifications.card.rowReason')}><span className="whitespace-pre-wrap break-words"><Isolated text={reason} /></span></ReadRow>
          <ReadRow label={t('mcp.review.requestedScope')}>{mcpScopeLabel(requested, t, tools)}</ReadRow>
          {missing.length > 0 ? (
            <ReadRow label={t('mcp.review.missingTools')}><span className="break-all font-mono"><Isolated text={missing.join(', ')} /></span></ReadRow>
          ) : null}
          <ReadRow label={t('vault.vault')}>{vault?.metadata?.name ?? ''}</ReadRow>
        </ReadCard>
        <McpToolScopeFields tools={offered} value={scope} onChange={setScope} disabled={isPending} allowedKinds={NARROWER_MCP_SCOPE_KINDS[requested.kind]} />
        <GrantPolicyFields idPrefix="mcp-review" kind={kind} expiresAt={expiresAt} queryLimit={queryLimit} error={policyError} disabled={isPending}
          onKindChange={(next) => { setKind(next); setPolicyError(null) }}
          onExpiresAtChange={(next) => { setExpiresAt(next); setPolicyError(null) }}
          onQueryLimitChange={(next) => { setQueryLimit(next); setPolicyError(null) }} />
      </div>
    </ModalShell>
  )
}
