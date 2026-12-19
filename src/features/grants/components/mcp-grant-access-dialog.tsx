import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '../../../shared/components/button'
import { DialogFooter } from '../../../shared/components/dialog-footer'
import { FeedbackSlot } from '../../../shared/components/form-field'
import { ModalShell } from '../../../shared/components/modal-shell'
import type { McpScope } from '../../../shared/crypto/mcp-grant'
import { AGENT_STATUS_ACTIVE, AgentAvatar, useAgents } from '../../agents'
import { McpEntryChangedError } from '../../vaults/mcp/mcp-grant-material'
import { useReviewedMcpRevision } from '../../vaults/mcp/use-reviewed-mcp-revision'
import { agentsCoveringMcpServer } from '../grant-eligibility'
import {
  DEFAULT_GRANT_POLICY_KIND,
  grantPolicyToBody,
  POLICY_ERROR_KEY,
  validateGrantPolicy,
  type GrantPolicyKind,
} from '../grant-policy'
import { isMcpScopeComplete } from '../mcp-scope-presentation'
import { useCreateMcpGrant } from '../use-mcp-grants'
import { useOrgGrants } from '../use-org-grants'
import { EntityCombobox } from './entity-combobox'
import { GrantPolicyFields } from './grant-policy-fields'
import { McpServerHost, McpServerScopeFields } from './mcp-server-scope-fields'

export interface McpGrantAccessDialogProps {
  vaultId: string
  entryId: string
  /** Preselected when access is granted again. */
  agent?: { id: string; label: string }
  onClose: () => void
}

/** McpAccess grant: one MCP server Entry, a tool scope and the shared access policy. Method is always `call`. */
export function McpGrantAccessDialog({ vaultId, entryId, agent: initialAgent, onClose }: McpGrantAccessDialogProps) {
  const { t } = useTranslation()
  const createGrant = useCreateMcpGrant()
  const { reviewedRevision, renew } = useReviewedMcpRevision(vaultId, entryId)
  const agents = useAgents()
  const vaultGrants = useOrgGrants({ vaultId })
  const [query, setQuery] = useState('')
  const [agent, setAgent] = useState(initialAgent ?? null)
  const [agentError, setAgentError] = useState(false)
  const [scope, setScope] = useState<McpScope>({ kind: 'readOnly' })
  const [kind, setKind] = useState<GrantPolicyKind>(DEFAULT_GRANT_POLICY_KIND)
  const [expiresAt, setExpiresAt] = useState('')
  const [queryLimit, setQueryLimit] = useState('')
  const [policyError, setPolicyError] = useState<string | null>(null)
  const selectedAgent = agent ? agents.data?.find((item) => item.agentId === agent.id) : undefined
  const scopeValid = isMcpScopeComplete(scope)

  const options = useMemo(() => {
    const covered = agentsCoveringMcpServer(vaultGrants.data?.items ?? [], entryId)
    const needle = query.trim().toLowerCase()
    return (agents.data ?? [])
      .filter((item) => item.status === AGENT_STATUS_ACTIVE && !covered.has(item.agentId))
      .filter((item) => !needle || (item.name ?? '').toLowerCase().includes(needle))
      .map((item) => ({ id: item.agentId, label: item.name ?? item.agentId }))
  }, [agents.data, vaultGrants.data, entryId, query])

  function handleConfirm() {
    if (!agent) {
      setAgentError(true)
      return
    }
    const policyInput = { kind, expiresAt, queryLimit }
    const validationError = validateGrantPolicy(policyInput)
    if (validationError) {
      setPolicyError(POLICY_ERROR_KEY[validationError])
      return
    }
    if (!scopeValid) return
    createGrant.mutate(
      { vaultId, entryId, agentId: agent.id, reviewedRevision, scope, policy: grantPolicyToBody(policyInput) },
      {
        onSuccess: () => {
          toast.success(t('grants.create.success'))
          onClose()
        },
        onError: (error) => {
          if (error instanceof McpEntryChangedError) renew()
          toast.error(t(error instanceof McpEntryChangedError ? 'mcp.review.serverChanged' : 'grants.create.error'))
        },
      },
    )
  }

  return (
    <ModalShell
      onClose={createGrant.isPending ? undefined : onClose}
      ariaLabel={t('grants.create.title')}
      title={t('grants.create.title')}
      width={460}
      footer={
        <DialogFooter>
          <Button variant="subtle" size="sm" onClick={onClose} disabled={createGrant.isPending} className="flex-1">
            {t('grants.cancel')}
          </Button>
          <Button variant="positive" size="sm" onClick={handleConfirm} disabled={createGrant.isPending || !scopeValid} className="flex-[2]">
            {createGrant.isPending ? t('grants.create.granting') : t('grants.create.confirm')}
          </Button>
        </DialogFooter>
      }
    >
      <div className="flex flex-col gap-4">
        <McpServerHost vaultId={vaultId} entryId={entryId} />
        <div>
          <div className="flex items-end gap-3">
            <div className="min-w-0 flex-1">
              <EntityCombobox
                label={t('grants.create.agentLabel')}
                placeholder={t('grants.create.agentPlaceholder')}
                query={query}
                onQueryChange={(text) => {
                  setQuery(text)
                  setAgent(null)
                }}
                options={options}
                selectedLabel={agent?.label ?? null}
                emptyText={t('grants.create.noEligibleAgents')}
                disabled={createGrant.isPending}
                onSelect={(option) => {
                  setAgent({ id: option.id, label: option.label })
                  setQuery('')
                  setAgentError(false)
                }}
              />
            </div>
            {selectedAgent ? (
              // Centred on the input row; the negative margin keeps the field row at control height.
              <span className="-my-1 flex h-control items-center">
                <AgentAvatar agent={{ name: selectedAgent.name, agentId: selectedAgent.agentId, iconKey: selectedAgent.iconKey, iconColor: selectedAgent.iconColor ?? null }} size={40} />
              </span>
            ) : null}
          </div>
          <FeedbackSlot visible={agentError} color="red">{t('grants.create.subjectRequired')}</FeedbackSlot>
        </div>
        <McpServerScopeFields vaultId={vaultId} entryId={entryId} value={scope} onChange={setScope} disabled={createGrant.isPending} hideHost />
        <GrantPolicyFields
          idPrefix="mcp-grant"
          kind={kind}
          expiresAt={expiresAt}
          queryLimit={queryLimit}
          error={policyError}
          disabled={createGrant.isPending}
          onKindChange={(next) => { setKind(next); setPolicyError(null) }}
          onExpiresAtChange={(next) => { setExpiresAt(next); setPolicyError(null) }}
          onQueryLimitChange={(next) => { setQueryLimit(next); setPolicyError(null) }}
        />
      </div>
    </ModalShell>
  )
}
