import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AddButton } from '../../../shared/components/add-button'
import { SearchBar } from '../../../shared/components/search-bar'
import { SingleSelectDropdown, TypeFilterDropdown } from '../../../shared/components/type-filter-dropdown'
import { READ_CARD_CLASSES } from '../../../shared/components/read-rows'
import { useAuthStore } from '../../auth/stores/auth-store'
import type { Agent } from '../api/agents-api'
import { AgentAvatar } from '../components/agent-avatar'
import { agentDisplayName } from '../components/agent-presentation'
import {
  EMPTY_SEARCH_CLASSES,
  GuardianDialog,
  InfoHint,
  MemberAvatar,
  PersonRow,
  ROW_CLASSES,
  RevokedZone,
  RowAction,
  STATIC_CARD_CLASSES,
} from './guardian-ui'
import { PeopleDialog } from './people-dialog'
import { removeGuardianPreview, useGuardianship, useRemoveGuardian, useRevocationPreview } from './use-guardianship'
import { useRevocationFeedback } from './use-revocation-feedback'
import { useAgentRole, useMyVaults, usePersonNames, type GuardianPerson } from './use-guardian-data'

export function GuardiansActions({ agent, initiallyAdding = false }: { agent: Agent; initiallyAdding?: boolean }) {
  const { t } = useTranslation()
  const guardianship = useGuardianship(agent.agentId)
  const role = useAgentRole(agent, guardianship.data)
  const [adding, setAdding] = useState(initiallyAdding)
  return (
    <>
      <InfoHint text={t('guardians.rolesHint')} label={t('guardians.rolesLabel')} />
      {role.owns ? <AddButton label={t('guardians.add')} onClick={() => setAdding(true)} /> : null}
      {adding && guardianship.data ? <PeopleDialog agent={agent} guardianship={guardianship.data} kind="add" onClose={() => setAdding(false)} /> : null}
    </>
  )
}

export function GuardiansTab({ agent }: { agent: Agent }) {
  const { t } = useTranslation()
  const viewerId = useAuthStore((state) => state.userId)
  const guardianship = useGuardianship(agent.agentId)
  const role = useAgentRole(agent, guardianship.data)
  const [removing, setRemoving] = useState<GuardianPerson | null>(null)
  const [transferring, setTransferring] = useState(false)
  const [search, setSearch] = useState('')
  const [roles, setRoles] = useState<Set<string>>(new Set())
  const [sort, setSort] = useState('name-asc')
  const data = guardianship.data
  const names = usePersonNames(data ? [...(data.ownerId ? [data.ownerId] : []), ...data.guardianIds] : [])
  if (!data) return null
  // The Agent also carries the names, for a person the directory does not know yet.
  const personOf = (id: string): GuardianPerson => {
    const known = names(id)
    return known.name ? known : { id, name: (agent.ownerId === id ? agent.ownerName : agent.guardians?.find((g) => g.userId === id)?.displayName) ?? '' }
  }
  const people = [
    ...(data.ownerId ? [{ person: personOf(data.ownerId), role: 'owner' as const }] : []),
    ...data.guardianIds.map((id) => ({ person: personOf(id), role: 'guardian' as const })),
  ]
  const query = search.trim().toLocaleLowerCase()
  const shown = people
    .filter((item) => (roles.size === 0 || roles.has(item.role)) && item.person.name.toLocaleLowerCase().includes(query))
    .sort((a, b) => a.person.name.localeCompare(b.person.name) * (sort === 'name-asc' ? 1 : -1))
  return (
    <div className="flex flex-col">
      <div className="mb-3 flex shrink-0 items-center gap-2">
        <SearchBar value={search} onChange={setSearch} placeholder={t('guardians.searchPeople')} className="min-w-0 flex-1" />
        <TypeFilterDropdown triggerClassName="h-control" selected={roles} onChange={setRoles}
          placeholder={t('guardians.roleFilter')} ariaLabel={t('guardians.roleFilter')}
          options={[{ value: 'owner', label: t('guardians.owner') }, { value: 'guardian', label: t('guardians.guardian') }]} />
        <SingleSelectDropdown triggerClassName="h-control" value={sort} onChange={setSort} ariaLabel={t('guardians.sort')}
          options={[{ value: 'name-asc', label: t('vault.entries.sort.nameAsc') }, { value: 'name-desc', label: t('vault.entries.sort.nameDesc') }]} />
      </div>
      <div className="flex flex-col gap-2">
        {!data.ownerId && roles.size === 0 && !query ? (
          <div className={STATIC_CARD_CLASSES}>
            <MemberAvatar name="" />
            <span className="min-w-0 flex-1 truncate text-heading-sm font-semibold text-[var(--cv-t1)]">{t('guardians.noOwner')}</span>
            {role.admin ? <RowAction icon="person_add" label={t('guardians.assignOwner')} onClick={() => setTransferring(true)} /> : null}
          </div>
        ) : null}
        {shown.map(({ person, role: personRole }) => {
          const self = person.id === viewerId
          return (
            <div key={person.id} className={STATIC_CARD_CLASSES}>
              <MemberAvatar name={person.name} />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-heading-sm font-semibold text-[var(--cv-t1)]">{person.name}</span>
                <span className="truncate text-meta text-[var(--cv-t3)]">{t(personRole === 'owner' ? 'guardians.owner' : 'guardians.guardian')}</span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {personRole === 'owner' && role.administers ? (
                  <RowAction icon="swap_horiz" label={t('guardians.transfer')} onClick={() => setTransferring(true)} />
                ) : null}
                {personRole === 'guardian' && (self || role.administers) ? (
                  <RowAction icon={self ? 'logout' : 'person_remove'} label={t(self ? 'guardians.resign' : 'guardians.remove')} onClick={() => setRemoving(person)} />
                ) : null}
              </div>
            </div>
          )
        })}
        {shown.length === 0 && (data.ownerId || roles.size || query) ? (
          <p className={EMPTY_SEARCH_CLASSES}>{t('guardians.noMatch')}</p>
        ) : null}
      </div>
      {removing ? <RemoveGuardianDialog agent={agent} guardian={removing} self={removing.id === viewerId} admin={role.admin} onClose={() => setRemoving(null)} /> : null}
      {transferring ? <PeopleDialog agent={agent} guardianship={data} kind="transfer" onClose={() => setTransferring(false)} /> : null}
    </div>
  )
}

function RemoveGuardianDialog({ agent, guardian, self, admin, onClose }: {
  agent: Agent
  guardian: GuardianPerson
  self: boolean
  admin: boolean
  onClose: () => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { entryName } = useMyVaults()
  const preview = useRevocationPreview(['remove-guardian', agent.agentId, guardian.id], removeGuardianPreview(agent.agentId, guardian.id))
  const remove = useRemoveGuardian(agent.agentId)
  const feedback = useRevocationFeedback()
  const confirm = async () => {
    const baseline = await feedback.baseline(agent.agentId)
    remove.mutate(guardian.id, {
      onSuccess: ({ revokedGrantCount }) => {
        onClose()
        void feedback.report(revokedGrantCount, { principalId: agent.agentId, baseline })
        // Someone who stepped down no longer sees the Agent unless they administer Agents.
        if (self && !admin) void navigate({ to: '/agents' })
      },
      onError: () => toast.error(t('guardians.error')),
    })
  }
  return (
    <GuardianDialog danger title={t(self ? 'guardians.resignTitle' : 'guardians.removeTitle')} confirm={t(self ? 'guardians.resign' : 'guardians.remove')}
      pending={remove.isPending} disabled={preview.isPending} onClose={onClose} onConfirm={() => void confirm()}>
      <div className={READ_CARD_CLASSES}>
        {self ? (
          <div className={ROW_CLASSES}>
            <AgentAvatar agent={agent} size={32} />
            <p className="min-w-0 flex-1 truncate text-ui font-medium text-[var(--cv-t1)]">{agentDisplayName(agent, t('agents.unnamed'))}</p>
          </div>
        ) : <PersonRow person={guardian} />}
      </div>
      <RevokedZone preview={preview.data} entryName={entryName} />
    </GuardianDialog>
  )
}
