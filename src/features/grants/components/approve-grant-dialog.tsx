import { GrantFieldSelectionFields } from './grant-field-selection'
import type { GrantFieldSelection, GrantFieldSelectionMode } from '../../../shared/types/grant-field-selection'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../shared/components/button'
import { DialogFooter } from '../../../shared/components/dialog-footer'
import { ModalShell } from '../../../shared/components/modal-shell'
import type { PendingGrant } from '../api/pending-grants-api'
import {
  DEFAULT_GRANT_POLICY_KIND,
  grantPolicyToBody,
  POLICY_ERROR_KEY,
  validateGrantPolicy,
  type GrantPolicyBody,
  type GrantPolicyKind,
} from '../grant-policy'
import { useMemberSyncStore } from '../../../shared/stores/member-sync-store'
import { GrantPolicyFields } from './grant-policy-fields'
import { GrantMethodsSelect } from './grant-methods-select'
import { PasskeyAccount, PasskeyGrantWarning } from './passkey-grant'
import {
  PASSKEY_GRANT_METHODS,
  grantMethodsFromMask,
  type GrantMethod,
} from '../grant-methods'
import type { GrantableField } from '@palladin/crypto'
import { ENTRY_TYPE_PASSKEY, type EntryType } from '../../../shared/types/entry-type'
import { GRANT_TYPE_SCRIPT_EXECUTION } from '../api/org-grants-api'
import {
  ScriptGrantContractSummary,
  type ScriptGrantContractReview,
} from './script-grant-summary'

export interface GrantApprovalReview {
  entryLabel: string
  reason: string
  entryRevision: string
  entryType: EntryType
  fields: GrantableField[]
  scriptContract?: ScriptGrantContractReview
}

export interface ApproveGrantDialogProps {
  grant: PendingGrant
  review: GrantApprovalReview
  isPending: boolean
  /**
   * Confirm with the resolved policy (time → expiresAt, uses → queryLimit, lifetime → {}) and the
   * final methods the agent may use.
   */
  onConfirm: (policy: GrantPolicyBody, methods: GrantMethod[], fieldIds: string[], fieldSelectionMode: GrantFieldSelectionMode) => void
  onCancel: () => void
}

/**
 * Approval dialog for a pending grant. The user chooses the lifetime and
 * requested methods and Entry field selection; all shareable fields is the default.
 * The parent hook performs the zero-knowledge re-encryption.
 */
export function ApproveGrantDialog({
  grant,
  review,
  isPending,
  onConfirm,
  onCancel,
}: ApproveGrantDialogProps) {
  const { t } = useTranslation()
  const [kind, setKind] = useState<GrantPolicyKind>(DEFAULT_GRANT_POLICY_KIND)
  const [expiresAt, setExpiresAt] = useState('')
  const [queryLimit, setQueryLimit] = useState('')
  const [fieldSelection, setFieldSelection] = useState<GrantFieldSelection>({ mode: 'all' })
  const fieldsValid = fieldSelection.mode === 'all' || fieldSelection.fieldIds.length > 0
  const [error, setError] = useState<string | null>(null)

  // What the agent asked for — used as the default selection and highlighted in the field.
  const requestedMethods = grantMethodsFromMask(grant.encryptedReason?.descriptor.binding.requestedMethods ?? 0)
  const isPasskey = review.entryType === ENTRY_TYPE_PASSKEY
  const [methods, setMethods] = useState<GrantMethod[]>(isPasskey
    ? requestedMethods.filter((method) => PASSKEY_GRANT_METHODS.includes(method)) : requestedMethods)
  const [methodsError, setMethodsError] = useState<string | null>(null)

  const entryLabel = review.entryLabel
  const agentName = grant.agentName ?? t('grants.approve.fallbackAgent')
  const vaultName = useMemberSyncStore((state) => state.vaults.get(grant.vaultId)?.metadata?.name)

  function handleConfirm() {
    const input = { kind, expiresAt, queryLimit }
    const validationError = validateGrantPolicy(input)
    if (validationError) {
      setError(POLICY_ERROR_KEY[validationError])
      return
    }
    if (methods.length === 0) {
      setMethodsError('grants.methods.errorNoneSelected')
      return
    }
    if (!fieldsValid) return
    onConfirm(grantPolicyToBody(input), methods,
      fieldSelection.mode === 'all' ? review.fields.map((field) => field.id) : fieldSelection.fieldIds,
      fieldSelection.mode)
  }

  return (
    <ModalShell
      onClose={isPending ? undefined : onCancel}
      ariaLabel={t('grants.approve.title')}
      title={t('grants.approve.title')}
      width={440}
      footer={
        <DialogFooter warning={isPasskey ? <PasskeyGrantWarning /> : null}>
          <Button variant="subtle" size="sm" onClick={onCancel} disabled={isPending} className="flex-1">
            {t('grants.cancel')}
          </Button>
          <Button variant="positive" size="sm" onClick={handleConfirm} disabled={isPending || !fieldsValid} className="flex-[2]">
            {isPending ? t('grants.approve.approving') : t('grants.approve.approve')}
          </Button>
        </DialogFooter>
      }
    >
      <div className="flex flex-col gap-4">
        {/* "Grant {agent} access to {entry} in {vault}." — agent + vault are
            emphasised; entry shows its actual name, not "this credential". */}
        <p className="text-ui leading-relaxed text-[var(--cv-t2)]">
          {t('grants.approve.subtitlePrefix')}{' '}
          <span className="font-semibold text-[var(--cv-t1)]">{agentName}</span>{' '}
          {t('grants.approve.subtitleAccessTo')}{' '}
          <span className="font-semibold text-[var(--cv-t1)]">{entryLabel}</span>{' '}
          {isPasskey && grant.entryId ? <><PasskeyAccount vaultId={grant.vaultId} entryId={grant.entryId} />{' '}</> : null}
          {vaultName ? <>
            {t('grants.approve.subtitleIn')}{' '}
            <span className="font-semibold text-[var(--cv-t1)]">{vaultName}</span>
          </> : t('grants.approve.inThisVault')}.
        </p>

        <GrantPolicyFields
          idPrefix="approve"
          kind={kind}
          expiresAt={expiresAt}
          queryLimit={queryLimit}
          error={error}
          disabled={isPending}
          onKindChange={(k) => {
            setKind(k)
            setError(null)
          }}
          onExpiresAtChange={(v) => {
            setExpiresAt(v)
            setError(null)
          }}
          onQueryLimitChange={(v) => {
            setQueryLimit(v)
            setError(null)
          }}
        />

        {grant.type === GRANT_TYPE_SCRIPT_EXECUTION && review.scriptContract ? (
          <ScriptGrantContractSummary {...review.scriptContract} />
        ) : null}

        {grant.type !== GRANT_TYPE_SCRIPT_EXECUTION && !isPasskey ? <GrantFieldSelectionFields
          fields={review.fields} value={fieldSelection} onChange={setFieldSelection} disabled={isPending} /> : null}

        <GrantMethodsSelect
          idPrefix="approve"
          passkey={isPasskey}
          value={methods}
          requested={requestedMethods}
          allowed={requestedMethods}
          disabled={isPending}
          error={methodsError}
          onChange={(m) => {
            setMethods(m)
            setMethodsError(null)
          }}
        />
        <div className="rounded-lg border border-[var(--cv-border)] bg-[var(--cv-card-bg)] p-3">
          <p className="mb-1 text-meta font-semibold text-[var(--cv-t3)]">{t('grants.pending.rowReason')}</p>
          <p className="whitespace-pre-wrap break-words text-ui text-[var(--cv-t2)]">{review.reason}</p>
        </div>

      </div>
    </ModalShell>
  )
}
