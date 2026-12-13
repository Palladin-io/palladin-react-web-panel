import type { ReactNode } from 'react'
import { SubmissionCustomFields } from './submission-custom-fields'
import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { hasApiErrorKey } from '../../../shared/api/error-response'
import { Button } from '../../../shared/components/button'
import { InfoZone } from '../../../shared/components/info-zone'
import { CopyButton } from '../../../shared/components/copy-button'
import { DialogFooter } from '../../../shared/components/dialog-footer'
import { IconSelect } from '../../../shared/components/icon-select'
import { ModalShell } from '../../../shared/components/modal-shell'
import { READ_CARD_CLASSES, ReadCard, ReadRow, ReadSecretRow, ReadValueRow } from '../../../shared/components/read-rows'
import { ErrorState } from '../../../shared/components/error-state'
import { FeedbackSlot, FormInput } from '../../../shared/components/form-field'
import { Icon } from '../../../shared/components/icon'
import { SkeletonBlock } from '../../../shared/components/skeleton-block'
import { WarningZone } from '../../../shared/components/warning-zone'
import {
  AgentSubmissionCryptoError,
  submissionEntryTypeName,
  submissionCanCreateEntry,
  type AgentSubmissionPayload,
} from '../../../shared/crypto/agent-submission'
import { PERMISSION_VAULT_MANAGE } from '../../../shared/lib/permissions'
import { AGENT_STATUS_ACTIVE, AgentAvatar, getAgent } from '../../agents'
import { useAuthStore } from '../../auth'
import { formatGrantDate } from '../../grants'
import { EntryIcon } from '../../vaults/components/entry-icon'
import { VaultIconCircle } from '../../vaults/components/vault-icon-circle'
import { DEFAULT_VAULT_COLOR, DEFAULT_VAULT_ICON } from '../../vaults/components/vault-presentation'
import { buildMemberVaultList } from '../../vaults/sync/member-vault-list'
import { useWebsiteIcon } from '../../../shared/hooks/use-website-icon'
import { memberEntryPresentation } from '../../vaults/sync/member-entry-list'
import { ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_KEY } from '../../vaults/types'
import { useMemberSyncStore, type DecryptedMemberVault } from '../../vaults/sync/member-sync-store'
import type { SubmissionListItem } from '../api/submissions-api'
import { StaleSubmissionTargetError } from '../submission-approval'
import { submissionSummaryKeys } from '../submission-presentation'
import { useApproverKeyPresentation } from '../use-approver-keys'
import {
  SUBMISSIONS_QUERY_KEY,
  useApproveSubmission,
  useDenySubmission,
  useExistingAgentAccess,
  useSubmissionReview,
  type OpenedSubmission,
} from '../use-submissions'
import { ApproverKeyNotice } from './approver-key-notice'
import { urlCredentialHost } from '../../../shared/lib/credential-host'

export interface SubmissionReviewDialogProps {
  item: SubmissionListItem
  onClose: () => void
}

/** Review of one pending submission; deciding it removes it from the pending list. */
export function SubmissionReviewDialog({ item, onClose }: SubmissionReviewDialogProps) {
  const { t } = useTranslation()
  const keyPresentation = useApproverKeyPresentation()
  const review = useSubmissionReview(keyPresentation === 'ready' ? item : undefined)

  if (keyPresentation === 'ready' && review.isSuccess) {
    return <SubmissionReviewForm key={item.submissionId} item={item} opened={review.data} onClose={onClose} />
  }
  const code = review.error instanceof AgentSubmissionCryptoError ? review.error.code : null
  return (
    <ReviewShell
      onClose={onClose}
      footer={
        <DialogFooter>
          {keyPresentation === 'ready' && review.isError
            ? <DenyButton item={item} className="flex-1" />
            : (
              <Button variant="subtle" size="sm" className="flex-1" onClick={onClose}>
                {t('common.close')}
              </Button>
            )}
        </DialogFooter>
      }
    >
      {keyPresentation !== 'ready' ? <ApproverKeyNotice presentation={keyPresentation} />
        : review.isError ? (
          <ErrorState
            message={code ? t('submissions.review.unverified', { code }) : t('submissions.review.loadFailed')}
            retryLabel={t('submissions.review.retry')}
            onRetry={() => review.refetch()}
          />
        ) : <SkeletonBlock height="16rem" rounded="xl" />}
    </ReviewShell>
  )
}

function ReviewShell({ onClose, footer, children }: {
  onClose?: () => void
  footer: ReactNode
  children: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <ModalShell
      ariaLabel={t('submissions.detailLabel')}
      title={t('submissions.detailLabel')}
      onClose={onClose}
      trapFocus
      width={560}
      surfaceClassName="dialog-brand-chrome"
      footer={footer}
    >
      {children}
    </ModalShell>
  )
}

function DenyButton({ item, className }: { item: SubmissionListItem; className: string }) {
  const { t } = useTranslation()
  const deny = useDenySubmission()
  return (
    <Button variant="danger" size="sm" className={className} disabled={deny.isPending}
      onClick={() => deny.mutate(item.submissionId, {
        onSuccess: () => toast.success(t('submissions.decision.denied')),
        onError: () => toast.error(t('submissions.decision.denyFailed')),
      })}>
      {t('submissions.decision.deny')}
    </Button>
  )
}

interface DuplicateHint {
  label: string
  vaultName: string
}

function findDuplicate(vaults: ReadonlyMap<string, DecryptedMemberVault>, payload: AgentSubmissionPayload): DuplicateHint | null {
  const host = urlCredentialHost(payload.content.url)
  const username = payload.content.username
  if (!host || !username) return null
  for (const vault of vaults.values()) {
    for (const entry of vault.entries.values()) {
      const index = entry.payload
      if (entry.state === 'active' && !entry.corrupt && index?.entryType === 'credential'
        && index.urlDomain === host && index.username === username) {
        return { label: index.memberLabel, vaultName: vault.metadata?.name ?? '' }
      }
    }
  }
  return null
}

type Conflict = 'stale' | 'typeMismatch' | null

function SubmissionReviewForm({ item, opened, onClose }: {
  item: SubmissionListItem
  opened: OpenedSubmission
  onClose: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { payload, submission } = opened
  const target = submission.target
  const vaults = useMemberSyncStore((state) => state.vaults)
  const canManageVaults = useAuthStore((state) => (state.permissions & PERMISSION_VAULT_MANAGE) !== 0)
  const writableVaults = useMemo(
    () => [...vaults.values()].filter((vault) => vault.status === 'ready' && vault.metadata),
    [vaults],
  )
  const [mode, setMode] = useState<'new' | 'update'>(target.kind === 'update' ? 'update' : 'new')
  const targetVault = target.vaultId ? vaults.get(target.vaultId) : undefined
  const targetIndex = target.entryId ? targetVault?.entries.get(target.entryId)?.payload : undefined
  const [label, setLabel] = useState(payload.label ?? targetIndex?.memberLabel ?? '')
  // An update applies the Agent-proposed name too, so it must be visible before approval.
  const proposedRename = target.kind === 'update' && payload.label?.trim()
    && payload.label.trim() !== targetIndex?.memberLabel ? payload.label.trim() : null
  const websiteIcon = useWebsiteIcon(payload.content.url)
  const targetEntry = target.entryId ? targetVault?.entries.get(target.entryId) : undefined
  const entryIcon = mode === 'update' && targetEntry
    ? memberEntryPresentation(targetEntry)
    : { type: submissionEntryTypeName(submission.entryType) === 'key' ? ENTRY_TYPE_KEY : ENTRY_TYPE_CREDENTIAL, icon: websiteIcon }
  // Derived, not initialised once: after a deep-link unlock the Vaults arrive later. An explicit
  // choice wins while that Vault stays writable; otherwise the suggestion, then the first Vault.
  const [chosenVaultId, setVaultId] = useState<string | null>(null)
  const isWritable = (id: string | null | undefined) => Boolean(id) && writableVaults.some((vault) => vault.vaultId === id)
  const vaultId = isWritable(chosenVaultId) ? chosenVaultId!
    : isWritable(target.suggestedVaultId) ? target.suggestedVaultId! : writableVaults[0]?.vaultId ?? ''
  const [labelTouched, setLabelTouched] = useState(false)
  const [conflict, setConflict] = useState<Conflict>(null)
  const approve = useApproveSubmission()
  const deny = useDenySubmission()
  const summary = submissionSummaryKeys(item)
  const entryType = submissionEntryTypeName(submission.entryType)
  const accessVaultId = mode === 'update' ? target.vaultId : vaultId
  const vaultItems = useMemo(() => buildMemberVaultList(vaults), [vaults])
  const shownVault = vaultItems.find((vault) => vault.id === (mode === 'update' ? target.vaultId : vaultId))

  const coverage = useExistingAgentAccess(item.agentId, accessVaultId, mode === 'update' ? target.entryId : undefined)
  const agent = useQuery({
    queryKey: ['submissions', 'agent', item.agentId],
    queryFn: () => getAgent(item.agentId),
    staleTime: 0,
  })
  const agentActive = agent.data?.status === AGENT_STATUS_ACTIVE && Boolean(agent.data.publicKey)
  const covered = coverage.data === 'full' || coverage.data === 'entry'
  // The default grant needs the authoritative Agent key; never fall back to approving without it.
  const awaitingAgent = !covered && !agent.isSuccess
  const duplicate = mode === 'new' && entryType === 'credential' ? findDuplicate(vaults, payload) : null
  const labelValid = mode === 'update' || label.trim().length > 0
  const busy = approve.isPending || deny.isPending
  const canCreate = submissionCanCreateEntry(payload)
  const canApprove = (mode !== 'new' || canCreate) && canManageVaults && labelValid && !busy && conflict !== 'stale' && conflict !== 'typeMismatch'
    && (mode === 'update' || Boolean(vaultId)) && !coverage.isPending && !awaitingAgent

  function handleApprove() {
    const grantRecipient = !covered && agentActive
      ? { agentId: item.agentId, publicKey: agent.data!.publicKey!, publicKeySuiteId: agent.data!.keySuiteId,
        recipientKeyVersion: agent.data!.recipientKeyVersion }
      : undefined
    const input = mode === 'new'
      ? {
          kind: 'new' as const, submissionId: item.submissionId, vaultId, payload, label: label.trim(), agent: grantRecipient,
          ...(websiteIcon ? { iconReference: websiteIcon } : {}),
        }
      : {
          kind: 'update' as const, submissionId: item.submissionId, vaultId: target.vaultId!, entryId: target.entryId!,
          expectedEntryRevision: target.expectedEntryRevision!, payload, agent: grantRecipient,
          ...(label.trim() && label.trim() !== targetIndex?.memberLabel ? { label: label.trim() } : {}),
        }
    approve.mutate(input, {
      onSuccess: (result) => {
        toast.success(t('submissions.decision.approved'), {
          action: {
            label: t('submissions.decision.openEntry'),
            onClick: () => navigate({
              to: '/vaults/$vaultId/entries/$entryId',
              params: { vaultId: result.vaultId, entryId: result.entryId },
            }),
          },
        })
        onClose()
      },
      onError: async (error) => {
        if (error instanceof StaleSubmissionTargetError || await hasApiErrorKey(error, 'stale-target-revision')) {
          setConflict('stale')
          useMemberSyncStore.getState().retry()
          return
        }
        if (error instanceof AgentSubmissionCryptoError && error.code === 'secret-not-nfc') {
          toast.error(t('submissions.decision.secretNotNfc'))
          return
        }
        if (error instanceof AgentSubmissionCryptoError && error.code === 'entry-type-mismatch') {
          setConflict('typeMismatch')
          return
        }
        if (await hasApiErrorKey(error, 'submission-already-decided')
          || await hasApiErrorKey(error, 'approver-key-rotated')) {
          toast.error(t('submissions.decision.changedElsewhere'))
          void queryClient.invalidateQueries({ queryKey: SUBMISSIONS_QUERY_KEY })
          return
        }
        if (await hasApiErrorKey(error, 'agent-already-has-access')) {
          toast.error(t('submissions.decision.agentAlreadyHasAccess'))
          void coverage.refetch()
          return
        }
        toast.error(t('submissions.decision.approveFailed'))
      },
    })
  }

  function handleDeny() {
    deny.mutate(item.submissionId, {
      onSuccess: () => toast.success(t('submissions.decision.denied')),
      onError: () => toast.error(t('submissions.decision.denyFailed')),
    })
  }

  function switchToNewEntry() {
    if (!canCreate) return
    setConflict(null)
    setMode('new')
    if (!label.trim() && targetIndex?.memberLabel) setLabel(targetIndex.memberLabel)
  }

  const content = payload.content

  return (
    <ReviewShell
      onClose={busy ? undefined : onClose}
      footer={
        <DialogFooter>
          <Button variant="danger" size="sm" className="flex-1" disabled={busy} onClick={handleDeny}>
            {t('submissions.decision.deny')}
          </Button>
          <Button variant="positive" size="sm" className="flex-[2]" disabled={!canApprove} onClick={handleApprove}>
            {approve.isPending ? t('submissions.decision.approving') : t('submissions.decision.approve')}
          </Button>
        </DialogFooter>
      }
    >
      <div className="flex flex-col gap-4">
        <div className={`${READ_CARD_CLASSES} flex items-start gap-2.5 px-[0.875rem] py-2.5`}>
          <AgentAvatar
            agent={{ name: item.agentName, agentId: item.agentId, iconKey: agent.data?.iconKey ?? null, iconColor: agent.data?.iconColor ?? null }}
            size={36}
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-heading-sm font-semibold text-[var(--cv-t1)]">{item.agentName}</p>
            <p className="mt-1 truncate text-meta text-[var(--cv-t3)]">
              {t(mode === 'update' ? 'submissions.review.headlineUpdate' : 'submissions.review.headlineNew')}
            </p>
          </div>
        </div>

        {duplicate && (
          <p className="flex items-start gap-2 text-meta text-[var(--cv-t3)]" role="status">
            <Icon name="info" size={16} className="mt-0.5 shrink-0" />
            <span>{t('submissions.review.duplicate', { label: duplicate.label, vault: duplicate.vaultName })}</span>
          </p>
        )}

        {conflict === 'stale' && (
          <WarningZone title={t('submissions.review.staleTitle')}>{t('submissions.review.stale')}</WarningZone>
        )}
        {conflict === 'typeMismatch' && (
          <WarningZone title={t('submissions.review.typeMismatchTitle')}>{t('submissions.review.typeMismatch')}</WarningZone>
        )}
        {conflict && (
          <div className="flex flex-col items-end gap-2">
            {!canCreate && <p className="text-meta text-[var(--cv-t3)]">{t('submissions.review.incompleteNew')}</p>}
            <Button variant="subtle" size="sm" icon="add" disabled={!canCreate} onClick={switchToNewEntry}>
              {t('submissions.review.saveAsNew')}
            </Button>
          </div>
        )}

        <ReadCard>
          {mode === 'new' ? (
            <div className="card-brand-header rounded-t-xl px-4 py-3">
              <div className="flex items-end gap-2">
                <div className="flex h-control shrink-0 items-center">
                  <EntryIcon icon={entryIcon.icon ?? undefined} type={entryIcon.type} size={36} />
                </div>
                <div className="min-w-0 flex-1">
                  <FormInput
                    id="submission-label"
                    label={t('submissions.review.label')}
                    value={label}
                    maxLength={256}
                    onChange={(event) => setLabel(event.target.value)}
                    onBlur={() => setLabelTouched(true)}
                    error={labelTouched && !labelValid}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <IconSelect
                    id="submission-vault"
                    label={t('submissions.review.vault')}
                    value={vaultId}
                    disabled={writableVaults.length === 0}
                    onChange={setVaultId}
                    searchPlaceholder={t('submissions.review.searchVaults')}
                    emptyText={t('submissions.review.noVaults')}
                    options={writableVaults.flatMap((vault) => {
                      const item = vaultItems.find((candidate) => candidate.id === vault.vaultId)
                      return item ? [{
                        value: item.id,
                        label: item.name ?? '',
                        icon: (
                          <VaultIconCircle
                            vaultId={item.id}
                            icon={item.icon ?? DEFAULT_VAULT_ICON}
                            color={item.color ?? DEFAULT_VAULT_COLOR}
                            size={26}
                            bare
                          />
                        ),
                      }] : []
                    })}
                  />
                </div>
              </div>
              <FeedbackSlot visible={labelTouched && !labelValid} color="red">
                {t('submissions.review.labelRequired')}
              </FeedbackSlot>
            </div>
          ) : (
            <>
              <ReadRow
                label={t('submissions.review.entry')}
                actions={<EntryIcon icon={entryIcon.icon ?? undefined} type={entryIcon.type} size={36} />}
              >
                <span className="block truncate font-semibold">
                  {targetIndex?.memberLabel ?? t('submissions.review.unknownEntry')}
                </span>
              </ReadRow>
              {proposedRename && (
                <ReadRow label={t('submissions.review.newName')}>
                  <span className="block truncate font-semibold">{proposedRename}</span>
                </ReadRow>
              )}
              <ReadRow
                label={t('submissions.review.vault')}
                actions={shownVault ? (
                  <VaultIconCircle
                    vaultId={shownVault.id}
                    icon={shownVault.icon ?? DEFAULT_VAULT_ICON}
                    color={shownVault.color ?? DEFAULT_VAULT_COLOR}
                    size={36}
                  />
                ) : undefined}
              >
                <span className="block truncate">{shownVault?.name ?? t('submissions.review.unknownEntry')}</span>
              </ReadRow>
            </>
          )}
          {payload.description !== undefined && (
            <ReadValueRow label={t('submissions.review.description')} value={payload.description} multiline />
          )}
          {content.username !== undefined && (
            <ReadValueRow label={t('submissions.review.username')} value={content.username} copyLabel={t('vault.entry.copyUsername')} />
          )}
          {content.password !== undefined && (
            <ReadSecretRow
              label={t(target.kind === 'update' ? 'submissions.review.newPassword' : 'submissions.review.password')}
              value={content.password}
              copyLabel={t('vault.entry.copyPassword')}
            />
          )}
          {content.value !== undefined && (
            <ReadSecretRow label={t('submissions.review.value')} value={content.value} monospace />
          )}
          {content.url !== undefined && (
            <ReadRow label={t('submissions.review.url')} actions={<CopyButton value={content.url} label={t('vault.entry.copyUrl')} />}>
              <span className="block truncate" title={content.url}>{content.url}</span>
            </ReadRow>
          )}
          {content.notes !== undefined && (
            <ReadValueRow label={t('submissions.review.notes')} value={content.notes} multiline />
          )}
          <ReadRow label={t('submissions.review.entryType')}>{t(summary.typeKey)}</ReadRow>
          <ReadRow label={t('submissions.review.submitted')}>{formatGrantDate(item.createdAt)}</ReadRow>
        </ReadCard>

        {content.customFields && content.customFields.length > 0 && <SubmissionCustomFields fields={content.customFields} />}

        {!covered && agent.isError && (
          <ErrorState
            message={t('submissions.access.agentLoadFailed')}
            retryLabel={t('submissions.access.retry')}
            onRetry={() => agent.refetch()}
          />
        )}

        {!canManageVaults && (
          <p className="text-meta text-[var(--cv-t3)]" role="status">{t('submissions.decision.vaultManageRequired')}</p>
        )}

        {target.kind === 'update' && (payload.schema !== 'palladin.agent-submission-payload.v2' || content.password !== undefined) && (
          <InfoZone title={t('submissions.review.updateWarningTitle')}>
            {t('submissions.review.updateWarning')}
          </InfoZone>
        )}
      </div>
    </ReviewShell>
  )
}
