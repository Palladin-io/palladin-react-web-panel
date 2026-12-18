import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { hasApiErrorKey } from '../../../shared/api/error-response'
import { Button } from '../../../shared/components/button'
import { DangerZone } from '../../../shared/components/danger-zone'
import { DialogFooter } from '../../../shared/components/dialog-footer'
import { Icon } from '../../../shared/components/icon'
import { IconSelect } from '../../../shared/components/icon-select'
import { ModalShell } from '../../../shared/components/modal-shell'
import { ReadCard, ReadRow, ReadSecretRow } from '../../../shared/components/read-rows'
import { ToggleSwitch } from '../../../shared/components/toggle-switch'
import { submittedToolAccess, type McpSubmissionPayload } from '../../../shared/crypto/mcp-create'
import type { McpScopeKind } from '../../../shared/crypto/mcp-grant'
import { useWebsiteIcon } from '../../../shared/hooks/use-website-icon'
import { shortenKey } from '../../../shared/lib/shorten-key'
import { PERMISSION_VAULT_MANAGE } from '../../../shared/lib/permissions'
import { AGENT_STATUS_ACTIVE, getAgent } from '../../agents'
import { useAuthStore } from '../../auth'
import { GrantDurationSelect, grantDurationToPolicy, type GrantDurationChoice } from '../../grants'
import { mcpScopeLabelKey } from '../../grants/mcp-scope-presentation'
import { SectionHeader } from '../../vaults/components/section-header'
import { maskedMcpAddress, otherSignInHost } from '../../vaults/mcp/mcp-address'
import { canManageMcpAccess } from '../../vaults/mcp/mcp-grant-material'
import { McpUnmarkedNotice } from '../../vaults/mcp/components/mcp-unmarked-notice'
import { McpAddressRow, McpAgentRow, McpServerRows } from '../../vaults/mcp/components/mcp-review-rows'
import { McpToolBrowser } from '../../vaults/mcp/components/mcp-tool-browser'
import type { McpToolView } from '../../vaults/mcp/use-mcp-server'
import type { SubmissionListItem } from '../api/submissions-api'
import { useApproveMcpSubmission, useDenySubmission } from '../use-submissions'
import { useWritableVaultChoice } from './use-writable-vault-choice'
import { VaultSelect } from './vault-select'

// A quick review offers only whole-catalog scopes; a tool selection belongs in the full grant dialog.
const QUICK_SCOPES = ['readOnly', 'readWrite', 'all'] as const satisfies readonly McpScopeKind[]
const QUICK_SCOPE_ICONS: Record<(typeof QUICK_SCOPES)[number], string> = { readOnly: 'visibility', readWrite: 'edit', all: 'layers' }

export interface McpSubmissionReviewProps {
  item: SubmissionListItem
  /** The tokens stay in the review query: nothing here shows them. */
  payload: Pick<McpSubmissionPayload, 'label'> & { content: Omit<McpSubmissionPayload['content'], 'tokenState'> }
  suggestedVaultId?: string
  onClose: () => void
}

/** One decision about a submitted MCP server: where to save it and whether its Agent may use it. */
export function McpSubmissionReview({ item, payload, suggestedVaultId, onClose }: McpSubmissionReviewProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const approve = useApproveMcpSubmission()
  const deny = useDenySubmission()
  const canManageVaults = useAuthStore((state) => (state.permissions & PERMISSION_VAULT_MANAGE) !== 0)
  const { vaultId, setVaultId } = useWritableVaultChoice(suggestedVaultId)
  const [grantChosen, setGrantChosen] = useState(true)
  const [scope, setScope] = useState<(typeof QUICK_SCOPES)[number]>('all')
  const [duration, setDuration] = useState<GrantDurationChoice>('lifetime')
  const agent = useQuery({ queryKey: ['submissions', 'agent', item.agentId], queryFn: () => getAgent(item.agentId), staleTime: 0 })
  // Access needs the Agent's current key, so an Agent that cannot receive one gets only the server.
  const canManageAccess = useAuthStore((state) => canManageMcpAccess(state.permissions))
  const canGrant = canManageAccess && agent.data?.status === AGENT_STATUS_ACTIVE && Boolean(agent.data.publicKey)
  const grantToAgent = grantChosen && canGrant
  const { server, auth, apiKey, catalog, extraHeaders } = payload.content
  const signInHost = otherSignInHost(auth, server.host)
  const iconReference = useWebsiteIcon(server.host) ?? undefined
  const busy = approve.isPending || deny.isPending
  const tools: McpToolView[] = catalog.tools.map((tool) => {
    const access = submittedToolAccess(tool)
    return { name: tool.name, description: tool.description, access, serverAccess: access, classified: false, recentChange: null,
      shortened: tool.reduced?.description !== undefined }
  })

  async function handleError(error: unknown) {
    const key = await hasApiErrorKey(error, 'submission-already-decided') || await hasApiErrorKey(error, 'approver-key-rotated')
      ? 'submissions.decision.changedElsewhere'
      : await hasApiErrorKey(error, 'agent-already-has-access') ? 'submissions.decision.agentAlreadyHasAccess' : 'submissions.decision.approveFailed'
    toast.error(t(key))
  }

  const handleApprove = () => approve.mutate({
    item, vaultId, iconReference,
    grant: grantToAgent ? { scope: { kind: scope }, policy: grantDurationToPolicy(duration) } : null,
  }, {
    onSuccess: (result) => {
      toast.success(t('mcp.review.submissionApproved'), { action: {
        label: t('submissions.decision.openEntry'),
        onClick: () => navigate({ to: '/vaults/$vaultId/entries/$entryId', params: { vaultId: result.vaultId, entryId: result.entryId } }),
      } })
      onClose()
    },
    onError: handleError,
  })

  const handleDeny = () => deny.mutate(item.submissionId, {
    onSuccess: () => { toast.success(t('submissions.decision.denied')); onClose() },
    onError: () => toast.error(t('submissions.decision.denyFailed')),
  })

  return (
    <ModalShell onClose={busy ? undefined : onClose} ariaLabel={t('mcp.review.submissionTitle')} title={t('mcp.review.submissionTitle')} width={560}
      footer={(
        // Pinned with the decision: below a long tool list the member could approve without seeing it.
        <div className="flex flex-col gap-3">
          {apiKey ? <DangerZone title={t('mcp.detail.apiKey')} description={t('mcp.review.keySeenByAgent', { agent: item.agentName })} /> : null}
          <DialogFooter>
            <Button variant="danger" size="sm" className="flex-1" disabled={busy} onClick={handleDeny}>{t('submissions.decision.deny')}</Button>
            <Button variant="positive" size="sm" className="flex-[2]" disabled={busy || !canManageVaults || !vaultId || agent.isPending} onClick={handleApprove}>
              {approve.isPending ? t('submissions.decision.approving') : t('submissions.decision.approve')}
            </Button>
          </DialogFooter>
        </div>
      )}>
      <div className="flex flex-col gap-4">
        <ReadCard>
          <McpAgentRow agentId={item.agentId} label={t('mcp.review.agent')} />
          <McpServerRows name={payload.label} host={server.host} />
          <McpAddressRow label={t('mcp.detail.url')} value={maskedMcpAddress(server.url)} />
          <ReadRow label={t('mcp.detail.auth')}>{t(`mcp.auth.${auth.kind}`)}</ReadRow>
          {signInHost ? <McpAddressRow label={t('mcp.review.signInHost')} value={signInHost} /> : null}
          {auth.kind === 'oauth' ? (
            <McpAddressRow label={t('mcp.review.account')}
              value={auth.accountLabel ?? (auth.subject ? shortenKey(auth.subject) : t('mcp.review.unknownAccount'))} />
          ) : null}
          {auth.kind === 'header' ? <McpAddressRow label={t('mcp.create.keyHeader')} value={auth.headerName} /> : null}
          {extraHeaders.length > 0 ? <McpAddressRow label={t('mcp.create.extraHeaders')} value={extraHeaders.map(({ name }) => name).join(', ')} /> : null}
          {apiKey ? <ReadSecretRow label={t('mcp.detail.apiKey')} value={apiKey.value} monospace /> : null}
          <ReadRow label={t('mcp.review.access')} actionsAlign="center" actions={(
            <ToggleSwitch checked={grantToAgent} label={t('mcp.review.grantToAgent', { agent: item.agentName })} onChange={setGrantChosen} disabled={busy || !canGrant} />
          )}>
            <span className="block truncate">{t('mcp.review.grantToAgent', { agent: item.agentName })}</span>
          </ReadRow>
        </ReadCard>
        <VaultSelect id="mcp-submission-vault" value={vaultId} onChange={setVaultId} disabled={busy} />
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-2 gap-3">
            <IconSelect id="mcp-submission-scope" label={t('mcp.review.scope')} value={scope} disabled={busy || !grantToAgent}
              options={QUICK_SCOPES.map((kind) => ({
                value: kind, label: t(mcpScopeLabelKey(kind, tools)), icon: <Icon name={QUICK_SCOPE_ICONS[kind]} size={16} className="text-[var(--cv-icon-muted)]" />,
              }))}
              onChange={(next) => setScope(next as (typeof QUICK_SCOPES)[number])} />
            <GrantDurationSelect label={t('mcp.review.duration')} value={duration} onChange={setDuration} disabled={busy || !grantToAgent} />
          </div>
          {grantToAgent ? <McpUnmarkedNotice scopeKind={scope} tools={tools} /> : null}
        </div>
        {!canManageVaults ? <p className="text-meta text-[var(--cv-t3)]" role="status">{t('submissions.decision.vaultManageRequired')}</p> : null}
        <section className="flex flex-col gap-2">
          <SectionHeader>{t('mcp.create.toolsTitle', { count: tools.length })}</SectionHeader>
          <McpToolBrowser tools={tools} skippedToolCount={catalog.skippedToolCount} contained />
        </section>
      </div>
    </ModalShell>
  )
}
