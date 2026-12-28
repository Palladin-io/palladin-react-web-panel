import { DangerZone } from '../../../shared/components/danger-zone'
import { KeyProtectionValue } from './agent-key-protection'
import { DETAIL_SURFACE_CLASSES } from '../../../shared/lib/styles'
import { useState, type ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '../../../shared/components/button'
import { AddButton } from '../../../shared/components/add-button'
import { DetailTabBar } from '../../../shared/components/detail-tab-bar'
import { Icon } from '../../../shared/components/icon'
import { ModalShell } from '../../../shared/components/modal-shell'
import { ScrollArea } from '../../../shared/components/scroll-area'
import { analytics } from '../../../shared/lib/analytics'
import {
  AGENT_STATUS_ACTIVE,
  AGENT_STATUS_DEACTIVATED,
  AGENT_STATUS_PENDING,
  type Agent,
  type AgentType,
} from '../api/agents-api'
import { GrantAccessDialog } from '../../grants'
import { GuardiansActions, GuardiansTab } from '../guardians/guardians-tab'
import { PeopleDialog } from '../guardians/people-dialog'
import { useAgentRole } from '../guardians/use-guardian-data'
import { useGuardianship } from '../guardians/use-guardianship'
import { AgentVaultsTab, ShowVaultsButton } from '../guardians/visible-vaults'
import { AgentApprovalRequiresUnlockError, useApproveAgent } from '../use-approve-agent'
import { useDeactivateAgent } from '../use-deactivate-agent'
import { useReactivateAgent } from '../use-reactivate-agent'
import { useDeleteAgent } from '../use-delete-agent'
import { useAccessRemovedPrompt } from '../../vaults/rotation/use-key-rotation'
import { OrgGrantsPanel } from '../../grants'
import { DialogFooter } from '../../../shared/components/dialog-footer'
import { AgentAvatar } from './agent-avatar'
import { AgentEditForm } from './agent-edit-form'
import {
  agentDisplayName,
  formatAgentDateTime,
  formatPublicKey,
} from './agent-presentation'
import { AgentStatusBadge } from './agent-list-panel'
import { ApproveAgentDialog } from './approve-agent-dialog'

// ---------------------------------------------------------------------------
// Tab types
// ---------------------------------------------------------------------------

type AgentDetailTab = 'details' | 'guardians' | 'grants' | 'vaults' | 'logs'

const AGENT_TABS: { id: AgentDetailTab; labelKey: string; requiresActive?: boolean; requiresEnrolled?: boolean }[] = [
  { id: 'details', labelKey: 'agents.tabDetails' },
  { id: 'guardians', labelKey: 'guardians.tab', requiresEnrolled: true },
  { id: 'grants', labelKey: 'agents.tabGrants', requiresActive: true },
  { id: 'vaults', labelKey: 'guardians.visibleVaults', requiresActive: true },
  { id: 'logs', labelKey: 'agents.tabLogs' },
]

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export interface AgentDetailProps {
  agent: Agent
  renderLogs?: (agentId: string) => ReactNode
}

/**
 * Right-side detail panel of the Agents split view. Mirrors the vault-entry
 * detail pattern: flat identity header → tab bar → per-tab content card.
 */
export function AgentDetail({ agent, renderLogs }: AgentDetailProps) {
  const { t } = useTranslation()
  const guardianship = useGuardianship(agent.agentId, agent.status !== AGENT_STATUS_PENDING)
  const role = useAgentRole(agent, guardianship.data)
  const approve = useApproveAgent()
  const deactivate = useDeactivateAgent()
  const reactivate = useReactivateAgent()
  const del = useDeleteAgent()
  const promptRotation = useAccessRemovedPrompt()
  const navigate = useNavigate()

  const [activeTab, setActiveTab] = useState<AgentDetailTab>('details')
  const [approveOpen, setApproveOpen] = useState(false)
  const [deactivateOpen, setDeactivateOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [assignOwnerOpen, setAssignOwnerOpen] = useState(false)
  const [addAccessOpen, setAddAccessOpen] = useState(false)

  const name = agentDisplayName(agent, t('agents.unnamed'))
  const isAgentActive = agent.status === AGENT_STATUS_ACTIVE
  const canEdit = role.administers && isAgentActive
  const tabs = AGENT_TABS.map(({ id, labelKey, requiresActive, requiresEnrolled }) => ({
    id,
    label: t(labelKey),
    disabled: Boolean((requiresActive && !isAgentActive) || (requiresEnrolled && agent.status === AGENT_STATUS_PENDING)),
  }))

  const handleConfirmApprove = (input: {
    name?: string
    type?: AgentType
    iconKey?: string
    iconColor?: string
  }) => {
    approve.mutate(
      { agentId: agent.agentId, input },
      {
        onSuccess: ({ discoveryReady }) => {
          analytics.capture('agents', 'agent-approved')
          setApproveOpen(false)
          if (discoveryReady) toast.success(t('agents.approveSuccess'))
          else toast.warning(t('agents.discoveryProvisioningPending'))
        },
        onError: (error) => {
          toast.error(t(error instanceof AgentApprovalRequiresUnlockError
            ? 'agents.approveRequiresUnlock'
            : 'agents.errorApprove'))
        },
      },
    )
  }

  const handleConfirmDeactivate = () => {
    deactivate.mutate(agent.agentId, {
      onSuccess: () => {
        analytics.capture('agents', 'agent-deactivated')
        setDeactivateOpen(false)
        void promptRotation('deactivated', agent.agentId, name)
      },
      onError: () => {
        setDeactivateOpen(false)
        toast.error(t('agents.errorDeactivate'))
      },
    })
  }

  const handleReactivate = () => {
    reactivate.mutate(agent.agentId, {
      onSuccess: () => {
        analytics.capture('agents', 'agent-reactivated')
      },
      onError: () => {
        toast.error(t('agents.errorReactivate'))
      },
    })
  }

  const handleConfirmDelete = () => {
    del.mutate(agent.agentId, {
      onSuccess: () => {
        analytics.capture('agents', 'agent-deleted')
        setDeleteOpen(false)
        void promptRotation('deleted', agent.agentId, name)
        // The agent no longer exists — leave the (now-dangling) detail panel.
        navigate({ to: '/agents' })
      },
      onError: () => toast.error(t('agents.errorDelete')),
    })
  }

  return (
    <>
      <div className="flex h-full min-h-0 flex-col">
        <DetailTabBar
          tabs={tabs}
          active={activeTab}
          onChange={setActiveTab}
          ariaLabel={t('agents.tabsLabel')}
          wide
          actions={activeTab === 'guardians' ? <GuardiansActions agent={agent} />
            : activeTab === 'vaults' ? <ShowVaultsButton agent={agent} />
            : activeTab === 'grants' && role.guards ? (
              <AddButton onClick={() => setAddAccessOpen(true)} label={t('agents.addAccess')} />
            ) : undefined}
        />

        {/* ── Details tab ─────────────────────────────────────────────────── */}
        {activeTab === 'details' ? (
          <ScrollArea>
          <div
            className={`${DETAIL_SURFACE_CLASSES} p-4`}
          >
            {/* Identity header */}
            <div className="mb-4 flex items-start gap-3 border-b border-[var(--cv-divider)] pb-4">
              <AgentAvatar agent={agent} size={40} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h2 className="truncate text-heading font-bold text-[var(--cv-t1)]">{name}</h2>
                  <span className="ml-auto"><AgentStatusBadge status={agent.status} /></span>
                </div>
              </div>
            </div>

            {/* Read-only metadata */}
            <dl className="flex flex-col gap-3">
              <DetailRow
                label={t('agents.publicKey')}
                value={formatPublicKey(agent)}
                mono
              />
              {agent.keyProtection ? (
                <DetailRow label={t('agents.keyProtection.label')} value={<KeyProtectionValue value={agent.keyProtection} />} />
              ) : null}
              {agent.deactivatedAt ? (
                <DetailRow
                  label={t('agents.deactivatedOn')}
                  value={`${formatAgentDateTime(agent.deactivatedAt)}${
                    agent.deactivatedByName ? ` · ${agent.deactivatedByName}` : ''
                  }`}
                />
              ) : null}
              {agent.lastIp ? (
                <DetailRow
                  label={t('agents.lastIp')}
                  value={agent.lastIp}
                  mono
                />
              ) : null}
              {agent.lastHostname ? (
                <DetailRow
                  label={t('agents.lastHostname')}
                  value={agent.lastHostname}
                />
              ) : null}
              <DetailRow
                label={t('agents.connectedOn')}
                value={formatAgentDateTime(agent.createdAt)}
              />
              {agent.enrolledAt ? (
                <DetailRow
                  label={t('agents.enrolled')}
                  value={`${formatAgentDateTime(agent.enrolledAt)}${
                    agent.enrolledByName ? ` · ${agent.enrolledByName}` : ''
                  }`}
                />
              ) : null}
            </dl>

            {/* Editable fields — hidden for pending agents (nothing to configure before approval) */}
            {agent.status !== AGENT_STATUS_PENDING ? (
              <div className="mt-4 border-t border-[var(--cv-divider)] pt-4">
                <AgentEditForm agent={agent} canEdit={canEdit} />
              </div>
            ) : null}
          </div>

          {/* Action zones */}
          <div className="mt-3.5 flex flex-col gap-3">
            {agent.status === AGENT_STATUS_PENDING && role.admin ? (
              <ActionZone
                tone="positive"
                title={t('agents.approveZone')}
                hint={t('agents.approveHint')}
                action={
                  <Button
                    variant="positive"
                    size="sm"
                    icon="check_circle"
                    onClick={() => setApproveOpen(true)}
                    disabled={approve.isPending}
                  >
                    {t('agents.approve')}
                  </Button>
                }
              />
            ) : null}

            {agent.status === AGENT_STATUS_ACTIVE && (role.guards || role.admin) ? (
              <ActionZone
                tone="danger"
                title={t('agents.deactivate')}
                hint={t('agents.deactivateHint')}
                action={
                  <Button
                    variant="accent"
                    size="sm"
                    onClick={() => setDeactivateOpen(true)}
                    disabled={deactivate.isPending}
                  >
                    {t('agents.deactivate')}
                  </Button>
                }
              />
            ) : null}

            {agent.status === AGENT_STATUS_DEACTIVATED && role.administers ? (
              <ActionZone
                tone="positive"
                title={t('agents.reactivateZone')}
                hint={t(role.ownerless ? 'guardians.ownerless' : 'agents.reactivateHint')}
                action={role.ownerless ? (
                  <Button variant="positive" size="sm" icon="person_add" onClick={() => setAssignOwnerOpen(true)} disabled={!guardianship.data}>
                    {t('guardians.assignOwner')}
                  </Button>
                ) : (
                  <Button
                    variant="positive"
                    size="sm"
                    icon="replay"
                    onClick={handleReactivate}
                    disabled={reactivate.isPending}
                  >
                    {reactivate.isPending ? t('agents.reactivating') : t('agents.reactivate')}
                  </Button>
                )}
              />
            ) : null}

            {agent.status === AGENT_STATUS_DEACTIVATED && role.administers ? (
              <ActionZone
                tone="danger"
                title={t('agents.delete')}
                hint={t('agents.deleteHint')}
                action={
                  <Button
                    variant="accent"
                    size="sm"
                    icon="delete"
                    onClick={() => setDeleteOpen(true)}
                    disabled={del.isPending}
                  >
                    {t('agents.delete')}
                  </Button>
                }
              />
            ) : null}
          </div>
          </ScrollArea>
        ) : null}

      {/* ── Grants tab ──────────────────────────────────────────────────────
          Reuses the exact Approvals org-grants panel, filtered to this agent —
          one component, two locations. */}
        {activeTab === 'guardians' ? <ScrollArea><GuardiansTab agent={agent} /></ScrollArea> : null}
        {activeTab === 'vaults' ? <ScrollArea><AgentVaultsTab agent={agent} /></ScrollArea> : null}
        {activeTab === 'grants' ? (
          <ScrollArea>
            <OrgGrantsPanel agentId={agent.agentId} />
          </ScrollArea>
        ) : null}

        {/* ── Logs tab ────────────────────────────────────────────────────── */}
        {activeTab === 'logs' ? (
          renderLogs?.(agent.agentId)
        ) : null}
      </div>

      <ApproveAgentDialog
        key={agent.agentId}
        agentId={agent.agentId}
        open={approveOpen}
        initialName={agent.name ?? ''}
        initialType={agent.type ?? ''}
        isPending={approve.isPending}
        isProvisioning={approve.phase === 'provisioning'}
        onConfirm={handleConfirmApprove}
        onCancel={() => setApproveOpen(false)}
      />

      <DeactivateAgentDialog
        open={deactivateOpen}
        agentName={name}
        isPending={deactivate.isPending}
        onConfirm={handleConfirmDeactivate}
        onCancel={() => setDeactivateOpen(false)}
      />

      <DeleteAgentDialog
        open={deleteOpen}
        agentName={name}
        isPending={del.isPending}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteOpen(false)}
      />

      {assignOwnerOpen && guardianship.data ? (
        <PeopleDialog agent={agent} guardianship={guardianship.data} kind="transfer" onClose={() => setAssignOwnerOpen(false)} />
      ) : null}

      {addAccessOpen && (
        <GrantAccessDialog
          mode={{ kind: 'target-for-agent', agentId: agent.agentId }}
          onClose={() => setAddAccessOpen(false)}
        />
      )}
    </>
  )
}

// ---------------------------------------------------------------------------
// Shared sub-components
// ---------------------------------------------------------------------------

interface ActionZoneProps {
  tone: 'positive' | 'danger'
  title: string
  hint: string
  action: React.ReactNode
}

function ActionZone({ tone, title, hint, action }: ActionZoneProps) {
  if (tone === 'danger') return <DangerZone title={title} description={hint}>{action}</DangerZone>
  return (
    <section className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-card-bg)] p-4">
      <h2 className="text-ui font-semibold text-[var(--cv-success)]">{title}</h2>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-meta text-[var(--cv-t3)]">{hint}</p>
        {action}
      </div>
    </section>
  )
}

function DetailRow({ label, value, mono }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="shrink-0 text-ui text-[var(--cv-t3)]">{label}</dt>
      <dd className={`text-right text-ui font-medium text-[var(--cv-t1)]${mono ? ' font-mono' : ''}`}>
        {value}
      </dd>
    </div>
  )
}

/** Empty-state shown in the right panel when no agent is selected (wide mode). */
export function AgentDetailEmpty() {
  const { t } = useTranslation()
  return (
    <div className="flex h-full min-h-[17.5rem] flex-col items-center justify-center gap-3 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--cv-empty-bg)]">
        <Icon name="smart_toy" size={26} color="var(--cv-t3)" />
      </span>
      <p className="text-heading-sm text-[var(--cv-t3)]">{t('agents.selectAgent')}</p>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Deactivate confirmation dialog
// ---------------------------------------------------------------------------

interface DeactivateAgentDialogProps {
  open: boolean
  agentName: string
  isPending: boolean
  onConfirm: () => void
  onCancel: () => void
}

function DeactivateAgentDialog({ open, agentName, isPending, onConfirm, onCancel }: DeactivateAgentDialogProps) {
  const { t } = useTranslation()
  if (!open) return null
  return (
    <ModalShell
      onClose={isPending ? undefined : onCancel}
      ariaLabel={t('agents.deactivateConfirmTitle')}
      title={t('agents.deactivateConfirmTitle')}
      width={420}
      footer={
        <DialogFooter>
          <Button variant="subtle" size="sm" onClick={onCancel} disabled={isPending} className="flex-1">
            {t('agents.cancel')}
          </Button>
          <Button variant="danger" size="sm" onClick={onConfirm} disabled={isPending} className="flex-[2]">
            {isPending ? t('agents.deactivating') : t('agents.deactivate')}
          </Button>
        </DialogFooter>
      }
    >
      <p className="text-ui text-[var(--cv-t2)]">
        {t('agents.deactivateConfirmBody', { name: agentName })}
      </p>
    </ModalShell>
  )
}

interface DeleteAgentDialogProps {
  open: boolean
  agentName: string
  isPending: boolean
  onConfirm: () => void
  onCancel: () => void
}

function DeleteAgentDialog({ open, agentName, isPending, onConfirm, onCancel }: DeleteAgentDialogProps) {
  const { t } = useTranslation()
  if (!open) return null
  return (
    <ModalShell
      onClose={isPending ? undefined : onCancel}
      ariaLabel={t('agents.deleteConfirmTitle')}
      title={t('agents.deleteConfirmTitle')}
      width={420}
      footer={
        <DialogFooter>
          <Button variant="subtle" size="sm" onClick={onCancel} disabled={isPending} className="flex-1">
            {t('agents.cancel')}
          </Button>
          <Button variant="danger" size="sm" onClick={onConfirm} disabled={isPending} className="flex-[2]">
            {isPending ? t('agents.deleting') : t('agents.delete')}
          </Button>
        </DialogFooter>
      }
    >
      <p className="text-ui text-[var(--cv-t2)]">
        {t('agents.deleteConfirmBody', { name: agentName })}
      </p>
    </ModalShell>
  )
}
