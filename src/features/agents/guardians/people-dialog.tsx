import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { DangerZone } from '../../../shared/components/danger-zone'
import { EmptyState } from '../../../shared/components/empty-state'
import { FilterList } from '../../../shared/components/filter-list'
import { SearchBar } from '../../../shared/components/search-bar'
import { shortList } from '../../../shared/lib/short-list'
import { SectionHeader } from '../../vaults/components/section-header'
import type { Agent } from '../api/agents-api'
import type { AgentGuardianship, ReassignPreview } from './guardianship-api'
import {
  CHECK_CLASSES,
  EMPTY_SEARCH_CLASSES,
  FILL_LIST_CLASSES,
  GuardianDialog,
  LIST_CLASSES,
  PersonRow,
  RevokedZone,
  SUMMARY_CARD_CLASSES,
  SummaryRow,
  VaultRow,
} from './guardian-ui'
import { matchesQuery, withCount } from './guardian-format'
import {
  addGuardiansPreview,
  handOverPreview,
  reassignPreview,
  useAddGuardians,
  useHandOver,
  useReassignOwner,
  useRevocationPreview,
} from './use-guardianship'
import { useRevocationFeedback } from './use-revocation-feedback'
import { useAgentRole, useGuardianCandidates, useMyVaults, usePersonNames, type GuardianPerson, type VaultPresentation } from './use-guardian-data'

/** Checkbox list for a choice that is confirmed later: first guardian, handover to someone new, pairing. */
export function VaultChoice({ vaults, hidden, onChange, fill = false }: {
  vaults: readonly VaultPresentation[]
  hidden: readonly string[]
  onChange: (hidden: string[]) => void
  fill?: boolean
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const matches = (vault: VaultPresentation) => matchesQuery(vault.name, query)
  return (
    <div className={fill ? 'flex min-h-0 !shrink flex-col gap-2 [&>*]:shrink-0' : 'flex flex-col gap-2'}>
      <SearchBar value={query} onChange={setQuery} placeholder={t('guardians.vaultSearch')} className="" />
      {vaults.some(matches) ? null : <p className={EMPTY_SEARCH_CLASSES}>{t('guardians.vaultSearchEmpty')}</p>}
      <FilterList items={vaults} matches={matches} className={fill ? FILL_LIST_CLASSES : 'subtle-scrollbar max-h-[20rem] overflow-y-auto'}>
        {(vault) => (
          <label className="block cursor-pointer transition-colors hover:bg-[var(--cv-list-item-hover)]">
            <VaultRow vault={vault} leading={
              <input type="checkbox" aria-label={t('guardians.toggle', { name: vault.name })} checked={!hidden.includes(vault.id)} className={CHECK_CLASSES}
                onChange={(event) => onChange(event.target.checked ? hidden.filter((id) => id !== vault.id) : [...hidden, vault.id])} />
            } />
          </label>
        )}
      </FilterList>
    </div>
  )
}

/** Vaults the caller is not in: only their number and who shows them. */
function OtherVaults({ guardianship }: { guardianship: AgentGuardianship }) {
  const { t } = useTranslation()
  const others = guardianship.otherVaults.filter((item) => item.vaultCount > 0)
  const names = usePersonNames(others.map((item) => item.shownBy))
  if (others.length === 0) return null
  return (
    <section className="flex flex-col gap-2">
      <SectionHeader>{t('guardians.otherVaults')}</SectionHeader>
      <div className={`${LIST_CLASSES} subtle-scrollbar max-h-[20rem] overflow-y-auto`}>
        {others.map((item) => (
          <PersonRow key={item.shownBy} person={names(item.shownBy)} meta={t('guardians.vaultCount', { count: item.vaultCount })} />
        ))}
      </div>
    </section>
  )
}

/**
 * Adds guardians or changes the owner. Before the first guardian, or an owner who was not a guardian, the owner confirms
 * the visible Vaults, because the next person can learn Entry names through the Agent.
 */
export function PeopleDialog({ agent, guardianship, kind, onClose }: {
  agent: Agent
  guardianship: AgentGuardianship
  kind: 'add' | 'transfer'
  onClose: () => void
}) {
  const { t } = useTranslation()
  const { people: candidates, isPending: candidatesPending } = useGuardianCandidates(agent.agentId, kind === 'add' ? 'guardian' : 'owner')
  const names = usePersonNames(guardianship.ownerId ? [guardianship.ownerId] : [])
  const myVaults = useMyVaults()
  const role = useAgentRole(agent, guardianship)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [hidden, setHidden] = useState<string[]>([])
  const [confirming, setConfirming] = useState(false)
  const add = useAddGuardians(agent.agentId)
  const handOver = useHandOver(agent.agentId)
  const reassign = useReassignOwner(agent.agentId)
  const feedback = useRevocationFeedback()

  const team = [...(guardianship.ownerId ? [guardianship.ownerId] : []), ...guardianship.guardianIds]
  const matches = (person: GuardianPerson) => matchesQuery(person.name, query)
  const shownByMe = guardianship.myVaults.filter((vault) => vault.shownByMe)
    .flatMap((vault) => myVaults.byId.get(vault.vaultId) ?? [])
  const anyVisible = guardianship.myVaults.some((vault) => vault.visible) || guardianship.otherVaults.some((item) => item.vaultCount > 0)
  const mine = role.owns
  const needsConfirmation = mine && anyVisible
    && (kind === 'add' ? team.length === 1 : picked.length > 0 && !team.includes(picked[0]))
  const pending = add.isPending || handOver.isPending || reassign.isPending
  const count = kind === 'add' ? picked.length : 0
  const title = t(kind === 'add' ? 'guardians.add' : guardianship.ownerId ? 'guardians.transferTitle' : 'guardians.assignOwner')
  const confirm = t(kind === 'add' ? 'guardians.addConfirm' : guardianship.ownerId ? 'guardians.transfer' : 'guardians.assignOwner')

  const confirmPreview = useRevocationPreview(
    ['people', kind, agent.agentId, picked.join(','), hidden.join(',')],
    kind === 'add' ? addGuardiansPreview(agent.agentId, picked, hidden) : handOverPreview(agent.agentId, picked[0] ?? '', hidden),
    confirming,
  )
  const transferPreview = useRevocationPreview(
    ['people', 'transfer', agent.agentId, picked[0] ?? ''],
    mine ? handOverPreview(agent.agentId, picked[0] ?? '', []) : reassignPreview(agent.agentId, picked[0] ?? ''),
    kind === 'transfer' && picked.length > 0 && guardianship.ownerId !== null && !confirming,
  )

  const finish = async () => {
    // Adding and handing over report no counts; the preview the user confirmed has them.
    const confirmed = (confirming ? confirmPreview : transferPreview).data?.revokedGrantCount ?? 0
    const baseline = await feedback.baseline(agent.agentId)
    const done = (revokedGrantCount: number) => {
      onClose()
      void feedback.report(revokedGrantCount, { principalId: agent.agentId, baseline })
    }
    const onError = () => toast.error(t('guardians.error'))
    if (kind === 'add') add.mutate({ userIds: picked, hiddenVaultIds: hidden }, { onSuccess: () => done(confirmed), onError })
    else if (mine) handOver.mutate({ newOwnerId: picked[0], hiddenVaultIds: hidden }, { onSuccess: () => done(confirmed), onError })
    else reassign.mutate(picked[0], { onSuccess: ({ revokedGrantCount }) => done(revokedGrantCount), onError })
  }

  if (confirming) {
    const pickedNames = shortList(picked.map((id) => candidates.find((person) => person.id === id)?.name ?? ''))
    return (
      <GuardianDialog fill title={title} confirm={withCount(confirm, count)} cancel={t('guardians.back')} pending={pending}
        onCancel={() => setConfirming(false)} onClose={onClose} onConfirm={() => void finish()}>
        <section className="flex min-h-0 !shrink flex-col gap-2 [&>*]:shrink-0">
          <SectionHeader>{t('guardians.visibleVaults')}</SectionHeader>
          {shownByMe.length ? <VaultChoice fill vaults={shownByMe} hidden={hidden} onChange={setHidden} /> : null}
        </section>
        <OtherVaults guardianship={guardianship} />
        <RevokedZone preview={confirmPreview.data} entryName={myVaults.entryName} />
        <DangerZone title={t('guardians.namesRiskTitle')} description={t(picked.length > 1 ? 'guardians.namesRiskMany' : 'guardians.namesRisk', { names: pickedNames })}>{null}</DangerZone>
      </GuardianDialog>
    )
  }

  const previousOwner = guardianship.ownerId ? names(guardianship.ownerId).name || agent.ownerName || '' : ''
  const preview = transferPreview.data as ReassignPreview | undefined
  return (
    <GuardianDialog fill title={title} confirm={withCount(needsConfirmation ? t('guardians.next') : confirm, count)}
      disabled={picked.length === 0} pending={pending} onClose={onClose}
      onConfirm={() => (needsConfirmation ? setConfirming(true) : void finish())}>
      <SearchBar value={query} onChange={setQuery} placeholder={t('guardians.searchPeople')} className="" />
      {candidatesPending || candidates.some(matches) ? null : <EmptyState icon="group" title={t('guardians.noPeople')} className="p-5" />}
      <FilterList items={candidates} matches={matches} className={FILL_LIST_CLASSES}>
        {(candidate) => (
          <label className="block cursor-pointer transition-colors hover:bg-[var(--cv-list-item-hover)]">
            <PersonRow person={candidate} leading={
              <input type={kind === 'add' ? 'checkbox' : 'radio'} name="guardian" aria-label={candidate.name} checked={picked.includes(candidate.id)}
                onChange={(event) => setPicked(kind === 'transfer'
                  ? [candidate.id]
                  : event.target.checked ? [...picked, candidate.id] : picked.filter((id) => id !== candidate.id))}
                className={CHECK_CLASSES} />
            } />
          </label>
        )}
      </FilterList>
      {preview ? (
        <>
          <div className={SUMMARY_CARD_CLASSES}>
            {mine
              ? <SummaryRow label={t('guardians.previousOwner')}>{previousOwner} · {t('guardians.guardian')}</SummaryRow>
              : <SummaryRow label={t('guardians.losesCare')}>{previousOwner}</SummaryRow>}
            {preview.newOwnerVaultCount !== undefined ? (
              <SummaryRow label={t('guardians.newOwnerVaults')}>
                {preview.newOwnerVaultCount ? t('guardians.vaultCount', { count: preview.newOwnerVaultCount }) : t('guardians.vaultsHidden')}
              </SummaryRow>
            ) : null}
          </div>
          <RevokedZone preview={preview} entryName={myVaults.entryName} />
        </>
      ) : null}
    </GuardianDialog>
  )
}
