import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../shared/components/button'
import { DangerZone } from '../../../shared/components/danger-zone'
import { FilterList } from '../../../shared/components/filter-list'
import { ErrorState } from '../../../shared/components/error-state'
import { FormSection } from '../../../shared/components/form-section'
import { FormSelect } from '../../../shared/components/form-select'
import { READ_CARD_CLASSES } from '../../../shared/components/read-rows'
import { SearchBar } from '../../../shared/components/search-bar'
import { Tooltip } from '../../../shared/components/tooltip'
import { shortList } from '../../../shared/lib/short-list'
import { SectionHeader } from '../../vaults/components/section-header'
import {
  getMemberRemovalPreflight,
  type AgentOwnerReassignment,
  type MemberRemovalOwnedAgent,
  type MemberRemovalPreflight,
} from '../../vaults/rotation/rotation-api'
import { AGENT_STATUS_DEACTIVATED } from '../api/agents-api'
import { AgentAvatar } from '../components/agent-avatar'
import { useAgentPermissions, useAgents } from '../use-agents'
import {
  EMPTY_SEARCH_CLASSES,
  GuardianDialog,
  HintBlocks,
  PersonRow,
  ROW_CLASSES,
  SUMMARY_CARD_CLASSES,
  SummaryRow,
} from './guardian-ui'
import { matchesQuery } from './guardian-format'
import { useMyVaults, type GuardianPerson } from './use-guardian-data'

/** With more Agents, one choice covers all of them and the individual choices open on demand. */
const FEW_AGENTS = 3

export interface RemoveMemberDialogProps {
  memberId: string
  name: string
  isPending: boolean
  /** Also receives the revoked accesses of the confirmed preview, for the confirmation after the removal. */
  onConfirm: (agentOwnerReassignments: AgentOwnerReassignment[], revokedGrantCount: number) => void
  onCancel: () => void
}

export function RemoveMemberDialog({ memberId, name, isPending, onConfirm, onCancel }: RemoveMemberDialogProps) {
  const { t } = useTranslation()
  const [owners, setOwners] = useState<Record<string, string>>({})
  const reassignments = useMemo(() => Object.entries(owners)
    .filter(([, newOwnerId]) => newOwnerId)
    .map(([agentId, newOwnerId]) => ({ agentId, newOwnerId })), [owners])
  const preflight = useQuery({
    queryKey: ['vault-memberships', memberId, 'removal-preflight', reassignments],
    queryFn: ({ signal }) => getMemberRemovalPreflight(memberId, reassignments, signal),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    placeholderData: (previous) => previous,
  })
  // Already deactivated Agents are deleted with their owner, so only the others need a decision.
  const decidable = (preflight.data?.ownedAgents ?? []).filter((agent) => agent.status !== AGENT_STATUS_DEACTIVATED)
  return (
    <GuardianDialog danger width={560} title={t('guardians.member.title', { name })} confirm={t('guardians.member.zone')}
      pending={isPending} disabled={!preflight.data} onClose={onCancel} onConfirm={() => onConfirm(reassignments, preflight.data?.revokedGrantCount ?? 0)}>
      <div className={READ_CARD_CLASSES}>
        <PersonRow person={{ id: memberId, name }}
          meta={decidable.length ? t('guardians.member.ownerOf', { count: decidable.length }) : null} />
      </div>
      {decidable.length ? (
        <OwnedAgents owned={decidable} candidates={(preflight.data?.ownerCandidates ?? []).map((c) => ({ id: c.userId, name: c.displayName }))}
          owners={owners} onChange={setOwners} />
      ) : null}
      {preflight.data ? <RemovalVaults preflight={preflight.data} /> : null}
      {preflight.isError && !preflight.data ? <ErrorState message={t('guardians.error')} onRetry={() => { void preflight.refetch() }} /> : null}
    </GuardianDialog>
  )
}

/** Vault consequences of a removal: revoked accesses and the Vaults that are deleted with the person. */
function RemovalVaults({ preflight }: { preflight: MemberRemovalPreflight }) {
  const { t } = useTranslation()
  const { entryName } = useMyVaults()
  const revoked = preflight.revokedGrants ?? []
  const count = preflight.revokedGrantCount ?? revoked.length
  if (count === 0 && preflight.deletedVaultCount === 0) return null
  const names = [...new Set(revoked.map((grant) => entryName(grant.vaultId, grant.entryId)))]
  return (
    <section className="flex flex-col gap-2">
      <SectionHeader hint={<HintBlocks text={t('guardians.member.vaultsHint')} />} hintLabel={t('guardians.vaultsTab')} clickable>
        {t('guardians.vaultsTab')}
      </SectionHeader>
      <div className={SUMMARY_CARD_CLASSES}>
        {count ? (
          <SummaryRow label={t('guardians.revokedLabel')}>
            {/* The red count is the danger emphasis of the product (DangerZone). */}
            <Tooltip always content={shortList(names, 10)} className="font-medium text-[var(--cv-primary)]">{count}</Tooltip>
          </SummaryRow>
        ) : null}
        {preflight.deletedVaultCount ? <SummaryRow label={t('guardians.member.aloneLabel')}>{preflight.deletedVaultCount}</SummaryRow> : null}
      </div>
    </section>
  )
}

function OwnedAgents({ owned, candidates, owners, onChange }: {
  owned: MemberRemovalOwnedAgent[]
  candidates: GuardianPerson[]
  owners: Record<string, string>
  onChange: (owners: Record<string, string>) => void
}) {
  const { t } = useTranslation()
  const { canManage } = useAgentPermissions()
  const agents = useAgents('all', canManage)
  const icons = useMemo(() => new Map((agents.data ?? []).map((agent) => [agent.agentId, agent])), [agents.data])
  const [query, setQuery] = useState('')
  const rows = owned.map((agent) => ({ ...agent, id: agent.agentId, label: agent.name ?? t('agents.unnamed') }))
  const matches = (agent: (typeof rows)[number]) => matchesQuery(agent.label, query)
  const heading = (
    <SectionHeader hint={<HintBlocks text={t('guardians.member.agentsHint')} />} hintLabel={t('guardians.member.agents')} clickable>
      {t('guardians.member.agents')}
    </SectionHeader>
  )
  const options = (
    <>
      <option value="">{t('guardians.member.deactivate')}</option>
      {candidates.map((person) => <option key={person.id} value={person.id}>{t('guardians.member.newOwner', { name: person.name })}</option>)}
    </>
  )
  const list = (
    <div className="flex flex-col gap-2">
      <SearchBar value={query} onChange={setQuery} placeholder={t('agents.searchPlaceholder')} className="" />
      {rows.some(matches) ? null : <p className={EMPTY_SEARCH_CLASSES}>{t('agents.empty')}</p>}
      <FilterList items={rows} matches={matches} className="subtle-scrollbar max-h-[20rem] overflow-y-auto">
        {(agent) => (
          <div className={`${ROW_CLASSES} sm:flex-nowrap`}>
            <AgentAvatar agent={icons.get(agent.agentId) ?? { agentId: agent.agentId, name: agent.name, iconKey: null }} size={32} />
            <div className="min-w-0 flex-1 basis-28">
              <Tooltip content={agent.label} className="block truncate text-ui font-medium text-[var(--cv-t1)]">{agent.label}</Tooltip>
              {agent.revokedGrantCount ? (
                <p className="truncate text-meta text-[var(--cv-t3)]">{t('guardians.revoked', { count: agent.revokedGrantCount })}</p>
              ) : null}
            </div>
            <div className="w-full shrink-0 sm:w-60">
              <FormSelect id={`owner-${agent.agentId}`} aria-label={t('guardians.member.choice', { name: agent.label })}
                value={owners[agent.agentId] ?? ''} onChange={(event) => onChange({ ...owners, [agent.agentId]: event.target.value })}>
                {options}
              </FormSelect>
            </div>
          </div>
        )}
      </FilterList>
    </div>
  )
  if (owned.length <= FEW_AGENTS) return <section className="flex flex-col gap-2">{heading}{list}</section>
  const values = new Set(owned.map((agent) => owners[agent.agentId] ?? ''))
  const common = values.size === 1 ? [...values][0] : null
  const counts = new Map<string, number>()
  for (const agent of owned) counts.set(owners[agent.agentId] ?? '', (counts.get(owners[agent.agentId] ?? '') ?? 0) + 1)
  const parts = [...counts].map(([id, count]) => `${id ? candidates.find((person) => person.id === id)?.name ?? '' : t('guardians.member.deactivate')}: ${count}`)
  const summary = parts.length > 3 ? `${parts.slice(0, 3).join(' · ')}\u00A0+${parts.length - 3}` : parts.join(' · ')
  return (
    <section className="flex flex-col gap-2">
      {heading}
      <div className={READ_CARD_CLASSES}>
        <div className="p-3">
          <FormSelect id="owner-all" label={t('guardians.member.all')} value={common ?? 'mixed'}
            onChange={(event) => onChange(Object.fromEntries(owned.map((agent) => [agent.agentId, event.target.value])))}>
            {common === null ? <option value="mixed" disabled>{t('guardians.member.mixed')}</option> : null}
            {options}
          </FormSelect>
        </div>
        <div className="border-t border-[var(--cv-divider)] px-3">
          <FormSection label={t('guardians.member.each')} summary={summary}>{list}</FormSection>
        </div>
      </div>
    </section>
  )
}

export interface RemoveMemberZoneProps {
  memberId: string
  name: string
  isPending: boolean
  onConfirm: (agentOwnerReassignments: AgentOwnerReassignment[], revokedGrantCount: number) => Promise<void>
}

export function RemoveMemberZone({ memberId, name, isPending, onConfirm }: RemoveMemberZoneProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { canManage } = useAgentPermissions()
  const agents = useAgents('all', canManage)
  const owned = (agents.data ?? []).filter((agent) => agent.ownerId === memberId).length
  return (
    <>
      <DangerZone title={t('guardians.member.zone')} description={canManage ? t('guardians.member.owned', { count: owned }) : t('rotation.member.hint')}>
        <Button variant="accent" size="sm" onClick={() => setOpen(true)}>{t('guardians.remove')}</Button>
      </DangerZone>
      {open ? (
        <RemoveMemberDialog memberId={memberId} name={name} isPending={isPending} onCancel={() => setOpen(false)}
          onConfirm={(reassignments, revoked) => void onConfirm(reassignments, revoked).then(() => setOpen(false), () => setOpen(false))} />
      ) : null}
    </>
  )
}
