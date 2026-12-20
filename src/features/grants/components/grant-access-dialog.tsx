import type { GrantFieldSelection } from '../../../shared/types/grant-field-selection'
import { EntryGrantFieldSelection } from './entry-grant-field-selection'
import { useMemo, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '../../../shared/components/button'
import { DialogFooter } from '../../../shared/components/dialog-footer'
import { FeedbackSlot } from '../../../shared/components/form-field'
import { ModalShell } from '../../../shared/components/modal-shell'
import { WarningZone } from '../../../shared/components/warning-zone'
import { AGENT_STATUS_ACTIVE, getAgent, useAgents, useGuardianship, useVaultAgentVisibility } from '../../agents'
import { useVaults } from '../../vaults/use-vaults'
import { ScriptAgentKeyUpgradeRequiredError } from '../../vaults/signing-key-migration/vault-signing-key-migration'
import { ungrantableEntryType, useMemberSyncStore } from '../../../shared/stores/member-sync-store'
import {
  GRANT_TYPE_FULL,
  GRANT_TYPE_GRANULAR,
  GRANT_TYPE_MCP_ACCESS,
  GRANT_TYPE_SCRIPT_EXECUTION,
  type GrantType,
  type OrgGrant,
} from '../api/org-grants-api'
import { useLocalEntrySearch } from '../use-local-entry-search'
import {
  agentsCoveringEntry,
  agentsCoveringScriptExecution,
  agentsCoveringVault,
  entryCoverageByAgent,
  vaultsCoveredByAgent,
} from '../grant-eligibility'
import {
  DEFAULT_GRANT_POLICY_KIND,
  grantPolicyToBody,
  POLICY_ERROR_KEY,
  validateGrantPolicy,
  type GrantPolicyKind,
} from '../grant-policy'
import { McpEntryChangedError } from '../../vaults/mcp/mcp-grant-material'
import { useReviewedMcpRevision } from '../../vaults/mcp/use-reviewed-mcp-revision'
import { isMcpScopeComplete } from '../mcp-scope-presentation'
import { useCreateGrant } from '../use-create-grant'
import { useCreateMcpGrant } from '../use-mcp-grants'
import { useOrgGrants } from '../use-org-grants'
import { DEFAULT_GRANT_METHODS, GRANT_METHOD_EXEC, PASSKEY_GRANT_METHODS, type GrantMethod } from '../grant-methods'
import { EntityCombobox, type ComboboxOption } from './entity-combobox'
import { GrantPolicyFields } from './grant-policy-fields'
import { GrantMethodsSelect } from './grant-methods-select'
import { ENTRY_TYPE_CREDIT_CARD, ENTRY_TYPE_MCP, ENTRY_TYPE_PASSKEY, ENTRY_TYPE_SCRIPT, isGenericEntryType, normalizeEntryType } from '../../../shared/types/entry-type'
import type { McpScope } from '../../../shared/crypto/mcp-grant'
import { useAuthStore } from '../../auth'
import { canManageMcpAccess } from '../../vaults/mcp/mcp-grant-material'
import { McpServerScopeFields } from './mcp-server-scope-fields'
import { PasskeyAccount, PasskeyGrantWarning } from './passkey-grant'
import { ScriptGrantSummary } from './script-grant-summary'

/**
 * Where the dialog was opened from — drives which subject the user picks and
 * which side of the grant is fixed by context.
 */
export type GrantAccessMode =
  | { kind: 'agent-for-vault'; vaultId: string }
  | { kind: 'agent-for-entry'; vaultId: string; entryId: string }
  | { kind: 'target-for-agent'; agentId: string }

export interface GrantAccessDialogProps {
  mode: GrantAccessMode
  onClose: () => void
}

/** Resolved subject of the grant once the user has picked it. */
interface ResolvedSubject {
  vaultId: string
  agentId: string
  type: GrantType | typeof GRANT_TYPE_MCP_ACCESS
  entryId?: string
  constraintsUnavailable?: boolean
}

function targetReadiness(
  vaultId: string,
  entryId?: string,
  vaults = useMemberSyncStore.getState().vaults,
): Pick<ResolvedSubject, 'constraintsUnavailable'> {
  if (!entryId) return {}
  const vault = vaults.get(vaultId)
  if (!vault || vault.status !== 'ready') return { constraintsUnavailable: true }
  const entry = vault.entries.get(entryId)
  if (!entry || entry.corrupt || !entry.payload) {
    return { constraintsUnavailable: true }
  }
  return {}
}

function entryGrantType(vaultId: string, entryId: string): GrantType | null {
  const vaults = useMemberSyncStore.getState().vaults
  const entry = vaults.get(vaultId)?.entries.get(entryId)
  if (!entry?.payload || ungrantableEntryType(vaults, vaultId, entryId)
    || !isGenericEntryType(normalizeEntryType(entry.payload.entryType))) return null
  return entry.payload.entryType === 'script' ? GRANT_TYPE_SCRIPT_EXECUTION : GRANT_TYPE_GRANULAR
}

/**
 * One shared dialog for proactively granting access, reused from three entry
 * points (mode prop). A shared policy segment (Time/Uses/Lifetime) is common to
 * every mode; the swappable "subject" segment picks the agent / vault / entry
 * with backend-driven eligibility (agents/vaults/entries already covered by an
 * active grant are excluded). On confirm it delegates envelope production to
 * `useCreateGrant`; FULL grants resolve authoritative recipient key material
 * immediately before sealing the current Vault key.
 */
export function GrantAccessDialog({ mode, onClose }: GrantAccessDialogProps) {
  const { t } = useTranslation()
  const createGrant = useCreateGrant()
  const createMcpGrant = useCreateMcpGrant()
  const isPending = createGrant.isPending || createMcpGrant.isPending

  // Shared policy state.
  const [kind, setKind] = useState<GrantPolicyKind>(DEFAULT_GRANT_POLICY_KIND)
  const [expiresAt, setExpiresAt] = useState('')
  const [queryLimit, setQueryLimit] = useState('')
  const [policyError, setPolicyError] = useState<string | null>(null)
  const [subjectError, setSubjectError] = useState(false)

  // Methods the grant permits. Default to the privacy-preserving set; `get` is opt-in.
  const [methods, setMethods] = useState<GrantMethod[]>(DEFAULT_GRANT_METHODS)
  const [methodsError, setMethodsError] = useState<string | null>(null)
  const [reviewedScriptRevision, setReviewedScriptRevision] = useState<string | null>(null)

  // Subject selection (resolved on confirm).
  const [fieldChoice, setFieldChoice] = useState<{ target: string; value: GrantFieldSelection } | null>(null)
  const [subject, setSubject] = useState<ResolvedSubject | null>(null)
  const syncedVaults = useMemberSyncStore((state) => state.vaults)
  const currentSubject = subject && ({
    ...subject,
    ...targetReadiness(subject.vaultId, subject.entryId, syncedVaults),
  })
  const fieldTarget = currentSubject ? `${currentSubject.vaultId}:${currentSubject.entryId}:${currentSubject.agentId}` : ''
  const fieldSelection: GrantFieldSelection = fieldChoice?.target === fieldTarget ? fieldChoice.value : { mode: 'all' }
  const [mcpScope, setMcpScope] = useState<McpScope>({ kind: 'readOnly' })
  const isMcp = currentSubject?.type === GRANT_TYPE_MCP_ACCESS
  const { reviewedRevision: reviewedMcpRevision, renew: renewMcpRevision } = useReviewedMcpRevision(
    isMcp ? currentSubject.vaultId : '', isMcp ? currentSubject.entryId ?? '' : '')
  const fieldsValid = isMcp ? isMcpScopeComplete(mcpScope) : currentSubject?.type !== GRANT_TYPE_GRANULAR
    || fieldSelection.mode === 'all' || fieldSelection.fieldIds.length > 0
  const fullVaultId = currentSubject?.type === GRANT_TYPE_FULL
    ? currentSubject.vaultId
    : mode.kind === 'agent-for-vault'
      ? mode.vaultId
      : null
  const fullVault = fullVaultId ? syncedVaults.get(fullVaultId) : undefined
  const entryId = currentSubject ? currentSubject.entryId : mode.kind === 'agent-for-entry' ? mode.entryId : undefined
  const entryVaultId = currentSubject?.vaultId ?? (mode.kind === 'agent-for-entry' ? mode.vaultId : undefined)
  const isPasskey = entryId !== undefined && entryVaultId !== undefined
    && normalizeEntryType(syncedVaults.get(entryVaultId)?.entries.get(entryId)?.payload?.entryType) === ENTRY_TYPE_PASSKEY
  const effectiveMethods: GrantMethod[] = currentSubject?.type === GRANT_TYPE_SCRIPT_EXECUTION
    ? [GRANT_METHOD_EXEC]
    : isPasskey ? methods.filter((method) => PASSKEY_GRANT_METHODS.includes(method)) : methods

  function resetPolicyError() {
    setPolicyError(null)
  }

  async function handleConfirm() {
    if (!currentSubject) {
      setSubjectError(true)
      return
    }
    if (currentSubject.constraintsUnavailable || !fieldsValid) return
    if (currentSubject.type === GRANT_TYPE_SCRIPT_EXECUTION && !reviewedScriptRevision) return
    const policyInput = { kind, expiresAt, queryLimit }
    const validationError = validateGrantPolicy(policyInput)
    if (validationError) {
      setPolicyError(POLICY_ERROR_KEY[validationError])
      return
    }
    const onSuccess = () => {
      toast.success(t('grants.create.success'))
      onClose()
    }
    if (currentSubject.type === GRANT_TYPE_MCP_ACCESS) {
      const { vaultId, agentId, entryId } = currentSubject
      if (entryId) createMcpGrant.mutate({ vaultId, agentId, entryId, reviewedRevision: reviewedMcpRevision, scope: mcpScope, policy: grantPolicyToBody(policyInput) },
        { onSuccess, onError: (error) => {
          if (error instanceof McpEntryChangedError) renewMcpRevision()
          toast.error(t(error instanceof McpEntryChangedError ? 'mcp.review.serverChanged' : 'grants.create.error'))
        } })
      return
    }
    if (effectiveMethods.length === 0) {
      setMethodsError('grants.methods.errorNoneSelected')
      return
    }

    let agentPublicKey: string | null | undefined
    let agentKeySuiteId: string | null | undefined
    let recipientAgentKeyVersion: number | null | undefined
    let agentAccessEpoch: number | null | undefined
    try {
      const agent = await getAgent(currentSubject.agentId)
      agentPublicKey = agent.publicKey
      agentKeySuiteId = agent.keySuiteId
      recipientAgentKeyVersion = agent.recipientKeyVersion
      agentAccessEpoch = agent.accessEpoch
    } catch {
      toast.error(t('grants.create.error'))
      return
    }

    createGrant.mutate(
      {
        vaultId: currentSubject.vaultId,
        agentId: currentSubject.agentId,
        agentPublicKey,
        agentKeySuiteId,
        recipientAgentKeyVersion,
        agentAccessEpoch,
        type: currentSubject.type,
        entryId: currentSubject.entryId,
        reviewedScriptRevision: reviewedScriptRevision ?? undefined,
        ...(currentSubject.type === GRANT_TYPE_GRANULAR ? { fieldSelection } : {}),
        policy: grantPolicyToBody(policyInput),
        methods: effectiveMethods,
      },
      {
        onSuccess,
        onError: (error) => toast.error(t(error instanceof ScriptAgentKeyUpgradeRequiredError
          ? 'grants.vaultSigningUpgrade.agentUpdateRequired'
          : 'grants.create.error')),
      },
    )
  }

  return (
    <ModalShell
      onClose={isPending ? undefined : onClose}
      ariaLabel={t('grants.create.title')}
      title={t('grants.create.title')}
      width={460}
      footer={
        <DialogFooter warning={isPasskey ? <PasskeyGrantWarning /> : null}>
          <Button variant="subtle" size="sm" onClick={onClose} disabled={isPending} className="flex-1">
            {t('grants.cancel')}
          </Button>
          <Button variant="positive" size="sm" onClick={handleConfirm}
            disabled={isPending || !fieldsValid || currentSubject?.constraintsUnavailable
              || (currentSubject?.type === GRANT_TYPE_SCRIPT_EXECUTION && !reviewedScriptRevision)}
            className="flex-[2]">
            {isPending ? t('grants.create.granting') : t('grants.create.confirm')}
          </Button>
        </DialogFooter>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-meta leading-relaxed text-[var(--cv-t2)]">
          {fullVault?.metadata?.name ? (
            <Trans
              i18nKey="grants.create.fullVaultSubtitle"
              count={fullVault.structure.entryCount}
              values={{
                count: fullVault.structure.entryCount,
                vaultName: fullVault.metadata.name,
              }}
              components={{
                b: <strong className="font-semibold text-[var(--cv-t1)]" />,
              }}
            />
          ) : fullVaultId ? t('grants.create.fullVaultSubtitleFallback') : isPasskey ? <>
            {t('grants.passkey.createSubtitle')}{' '}
            <strong className="font-semibold text-[var(--cv-t1)]">
              {syncedVaults.get(entryVaultId)?.entries.get(entryId)?.payload?.memberLabel}
            </strong>{' '}
            <PasskeyAccount vaultId={entryVaultId} entryId={entryId} />.
          </> : t('grants.create.subtitle')}
        </p>

        {/* Swappable subject segment. Feedback collapses when there is no error. */}
        <div>
          <SubjectSegment
            mode={mode}
            disabled={isPending}
            onSubjectChange={(s) => {
              setSubject(s)
              setReviewedScriptRevision(null)
              setMcpScope({ kind: 'readOnly' })
              setSubjectError(false)
            }}
          />
          <FeedbackSlot visible={subjectError} color="red">
            {t('grants.create.subjectRequired')}
          </FeedbackSlot>
          <FeedbackSlot visible={currentSubject?.constraintsUnavailable === true} color="red">
            {t('grants.create.waitForVaultSync')}
          </FeedbackSlot>
        </div>

        {currentSubject?.type === GRANT_TYPE_FULL && (
          <WarningZone title={t('grants.create.fullTrustTitle')}>
            {t('grants.create.fullTrustBody')}
          </WarningZone>
        )}

        {currentSubject?.type === GRANT_TYPE_GRANULAR && currentSubject.entryId && !isPasskey ? (
          <EntryGrantFieldSelection key={fieldTarget} vaultId={currentSubject.vaultId} entryId={currentSubject.entryId}
            value={fieldSelection} onChange={(value) => setFieldChoice({ target: fieldTarget, value })}
            disabled={isPending} />
        ) : null}

        {isMcp && currentSubject.entryId ? (
          <McpServerScopeFields key={fieldTarget} vaultId={currentSubject.vaultId} entryId={currentSubject.entryId}
            value={mcpScope} onChange={setMcpScope} disabled={isPending} />
        ) : null}

        {currentSubject?.type === GRANT_TYPE_SCRIPT_EXECUTION && currentSubject.entryId ? (
          <ScriptGrantSummary vaultId={currentSubject.vaultId} scriptEntryId={currentSubject.entryId}
            onStatusChange={setReviewedScriptRevision} />
        ) : null}

        {/* Shared policy segment */}
        <GrantPolicyFields
          idPrefix="create-grant"
          kind={kind}
          expiresAt={expiresAt}
          queryLimit={queryLimit}
          error={policyError}
          disabled={isPending}
          onKindChange={(k) => {
            setKind(k)
            resetPolicyError()
          }}
          onExpiresAtChange={(v) => {
            setExpiresAt(v)
            resetPolicyError()
          }}
          onQueryLimitChange={(v) => {
            setQueryLimit(v)
            resetPolicyError()
          }}
        />

        {currentSubject?.type !== GRANT_TYPE_SCRIPT_EXECUTION && !isMcp ? <GrantMethodsSelect
          idPrefix="create-grant"
          passkey={isPasskey}
          value={effectiveMethods}
          disabled={isPending}
          error={methodsError}
          onChange={(m) => {
            setMethods(m)
            setMethodsError(null)
          }}
        /> : null}

      </div>
    </ModalShell>
  )
}

// ── subject segments ───────────────────────────────────────────────────────

function SubjectSegment({
  mode,
  disabled,
  onSubjectChange,
}: {
  mode: GrantAccessMode
  disabled: boolean
  onSubjectChange: (subject: ResolvedSubject | null) => void
}) {
  if (mode.kind === 'agent-for-vault') {
    return (
      <AgentPicker
        vaultId={mode.vaultId}
        disabled={disabled}
        onPick={(agentId) =>
          onSubjectChange(
            agentId
              ? { vaultId: mode.vaultId, agentId, type: GRANT_TYPE_FULL,
                  ...targetReadiness(mode.vaultId) }
              : null,
          )
        }
      />
    )
  }
  if (mode.kind === 'agent-for-entry') {
    const type = entryGrantType(mode.vaultId, mode.entryId)
    return (
      <AgentPicker
        vaultId={mode.vaultId}
        entryId={mode.entryId}
        disabled={disabled}
        onPick={(agentId) =>
          onSubjectChange(
            agentId && type
              ? {
                  vaultId: mode.vaultId,
                  agentId,
                  type,
                  entryId: mode.entryId,
                  ...targetReadiness(mode.vaultId, mode.entryId),
                }
              : null,
          )
        }
      />
    )
  }
  return (
    <TargetPicker
      agentId={mode.agentId}
      disabled={disabled}
      onPick={onSubjectChange}
    />
  )
}

/** Agent autocomplete excluding agents that already cover the vault/entry. */
function AgentPicker({
  vaultId,
  entryId,
  disabled,
  onPick,
}: {
  vaultId: string
  entryId?: string
  disabled: boolean
  onPick: (agentId: string | null) => void
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [selectedLabel, setSelectedLabel] = useState<string | null>(null)

  const agents = useAgents()
  const vaultGrants = useOrgGrants({ vaultId })
  // Only an owner or guardian grants up front, and only in a Vault the Agent sees; the backend enforces both.
  const visibility = useVaultAgentVisibility(vaultId)
  const visibleTo = useMemo(() => new Set((visibility.data ?? []).filter((item) => item.visible).map((item) => item.agentId)), [visibility.data])

  const covered = useMemo(() => {
    const items = vaultGrants.data?.items ?? []
    if (!entryId) return agentsCoveringVault(items)
    return entryGrantType(vaultId, entryId) === GRANT_TYPE_SCRIPT_EXECUTION
      ? agentsCoveringScriptExecution(items, entryId)
      : agentsCoveringEntry(items, entryId)
  }, [vaultGrants.data, entryId, vaultId])

  const entryType = entryId ? entryGrantType(vaultId, entryId) : undefined

  const options = useMemo<ComboboxOption[]>(() => {
    const q = query.trim().toLowerCase()
    if (entryId && entryType === null) return []
    return (agents.data ?? [])
      .filter((a) => a.status === AGENT_STATUS_ACTIVE && !covered.has(a.agentId) && visibleTo.has(a.agentId))
      .filter((a) => !q || (a.name ?? '').toLowerCase().includes(q))
      .map((a) => ({ id: a.agentId, label: a.name ?? a.agentId }))
  }, [agents.data, covered, entryId, entryType, query, visibleTo])

  return (
    <EntityCombobox
      label={t('grants.create.agentLabel')}
      placeholder={t('grants.create.agentPlaceholder')}
      query={query}
      onQueryChange={(text) => {
        setQuery(text)
        setSelectedLabel(null)
        onPick(null)
      }}
      options={options}
      selectedLabel={selectedLabel}
      emptyText={t('grants.create.noEligibleAgents')}
      disabled={disabled}
      onSelect={(opt) => {
        setSelectedLabel(opt.label)
        setQuery('')
        onPick(opt.id)
      }}
    />
  )
}

/** Agent→target picker: toggle between Vault (FULL) and Entry (GRANULAR). */
function TargetPicker({
  agentId,
  disabled,
  onPick,
}: {
  agentId: string
  disabled: boolean
  onPick: (subject: ResolvedSubject | null) => void
}) {
  const { t } = useTranslation()
  const [target, setTarget] = useState<'vault' | 'entry'>('vault')

  const agentGrants = useOrgGrants({ agentId })

  function switchTarget(next: 'vault' | 'entry') {
    setTarget(next)
    onPick(null)
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="inline-flex rounded-lg border border-[var(--cv-input-border)] p-0.5">
        <ToggleButton active={target === 'vault'} onClick={() => switchTarget('vault')}>
          {t('grants.create.targetVault')}
        </ToggleButton>
        <ToggleButton active={target === 'entry'} onClick={() => switchTarget('entry')}>
          {t('grants.create.targetEntry')}
        </ToggleButton>
      </div>

      {target === 'vault' ? (
        <VaultPicker
          agentGrants={agentGrants.data?.items ?? []}
          agentId={agentId}
          disabled={disabled}
          onPick={onPick}
        />
      ) : (
        <CrossVaultEntryPicker
          agentGrants={agentGrants.data?.items ?? []}
          agentId={agentId}
          disabled={disabled}
          onPick={onPick}
        />
      )}
    </div>
  )
}

function ToggleButton({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex-1 rounded-md px-3 py-1.5 text-ui font-semibold transition-colors ${
        active
          ? 'bg-[rgb(var(--cv-primary-rgb)/0.12)] text-[var(--cv-primary)]'
          : 'text-[var(--cv-t3)] hover:text-[var(--cv-t1)]'
      }`}
    >
      {children}
    </button>
  )
}

/** Vault autocomplete excluding vaults the agent already has any active grant in. */
function VaultPicker({
  agentGrants,
  agentId,
  disabled,
  onPick,
}: {
  agentGrants: OrgGrant[]
  agentId: string
  disabled: boolean
  onPick: (subject: ResolvedSubject | null) => void
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [selectedLabel, setSelectedLabel] = useState<string | null>(null)

  const vaults = useVaults()
  const covered = useMemo(() => vaultsCoveredByAgent(agentGrants), [agentGrants])
  const visible = useVisibleVaultIds(agentId)

  const options = useMemo<ComboboxOption[]>(() => {
    const q = query.trim().toLowerCase()
    return (vaults.data?.vaults ?? [])
      .filter((v) => !covered.has(v.id) && visible.has(v.id))
      .filter((v) => !q || v.name.toLowerCase().includes(q))
      .map((v) => ({ id: v.id, label: v.name }))
  }, [vaults.data, covered, query, visible])

  return (
    <EntityCombobox
      label={t('grants.create.vaultLabel')}
      placeholder={t('grants.create.vaultPlaceholder')}
      query={query}
      onQueryChange={(text) => {
        setQuery(text)
        setSelectedLabel(null)
        onPick(null)
      }}
      options={options}
      selectedLabel={selectedLabel}
      emptyText={t('grants.create.noEligibleVaults')}
      disabled={disabled}
      onSelect={(opt) => {
        setSelectedLabel(opt.label)
        setQuery('')
        onPick({ vaultId: opt.id, agentId, type: GRANT_TYPE_FULL,
          ...targetReadiness(opt.id) })
      }}
    />
  )
}

/** Cross-vault entry search excluding entries the agent already covers. */
function CrossVaultEntryPicker({
  agentGrants,
  agentId,
  disabled,
  onPick,
}: {
  agentGrants: OrgGrant[]
  agentId: string
  disabled: boolean
  onPick: (subject: ResolvedSubject | null) => void
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [selectedLabel, setSelectedLabel] = useState<string | null>(null)

  const trimmed = query.trim()
  const entries = useLocalEntrySearch(trimmed, 20, 'label', trimmed.length >= 2)

  const coverage = useMemo(() => entryCoverageByAgent(agentGrants), [agentGrants])
  const visible = useVisibleVaultIds(agentId)
  const canGrantMcp = useAuthStore((state) => canManageMcpAccess(state.permissions))

  const options = useMemo<ComboboxOption[]>(() => {
    return entries
      .filter(
        (e) =>
          visible.has(e.vaultId) &&
          e.type !== ENTRY_TYPE_CREDIT_CARD &&
          ((e.type === ENTRY_TYPE_MCP && canGrantMcp) || isGenericEntryType(e.type)) &&
          !coverage.coveredEntryIds.has(e.id) &&
          !(e.type === ENTRY_TYPE_SCRIPT
            ? coverage.fullExecCoveredVaultIds.has(e.vaultId)
            : e.type === ENTRY_TYPE_MCP
              ? coverage.fullMcpCoveredVaultIds.has(e.vaultId)
              : coverage.fullCoveredVaultIds.has(e.vaultId)),
      )
      .map((e) => ({ id: e.id, label: e.label, sublabel: e.vaultName }))
  }, [canGrantMcp, entries, coverage, visible])

  // Track vaultId for the selected entry so we can build the subject.
  const entryCoordinates = useMemo(() => {
    const map = new Map<string, { vaultId: string; type: number }>()
    for (const e of entries) {
      if (e.type !== ENTRY_TYPE_CREDIT_CARD) map.set(e.id, { vaultId: e.vaultId, type: e.type })
    }
    return map
  }, [entries])

  return (
    <EntityCombobox
      label={t('grants.create.entryLabel')}
      placeholder={t('grants.create.entryPlaceholder')}
      query={query}
      onQueryChange={(text) => {
        setQuery(text)
        setSelectedLabel(null)
        onPick(null)
      }}
      options={options}
      selectedLabel={selectedLabel}
      loading={false}
      emptyText={
        trimmed.length < 2
          ? t('grants.create.entryHint')
          : t('grants.create.noEligibleEntries')
      }
      disabled={disabled}
      onSelect={(opt) => {
        const coordinates = entryCoordinates.get(opt.id)
        if (!coordinates) return
        const { vaultId, type } = coordinates
        setSelectedLabel(opt.label)
        setQuery('')
        onPick({ vaultId, agentId, type: type === ENTRY_TYPE_SCRIPT
          ? GRANT_TYPE_SCRIPT_EXECUTION
          : type === ENTRY_TYPE_MCP ? GRANT_TYPE_MCP_ACCESS : GRANT_TYPE_GRANULAR, entryId: opt.id,
          ...targetReadiness(vaultId, opt.id) })
      }}
    />
  )
}

/** Vaults the Agent sees, among the caller's; an empty set while the guardianship loads. */
function useVisibleVaultIds(agentId: string): Set<string> {
  const guardianship = useGuardianship(agentId)
  return useMemo(() => new Set((guardianship.data?.myVaults ?? []).filter((vault) => vault.visible).map((vault) => vault.vaultId)), [guardianship.data])
}
