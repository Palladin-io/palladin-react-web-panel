import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AddButton } from '../../../shared/components/add-button'
import { EmptyState } from '../../../shared/components/empty-state'
import { FilterList } from '../../../shared/components/filter-list'
import { SearchBar } from '../../../shared/components/search-bar'
import { Tooltip } from '../../../shared/components/tooltip'
import { SingleSelectDropdown } from '../../../shared/components/type-filter-dropdown'
import { shortList } from '../../../shared/lib/short-list'
import { useAuthStore } from '../../auth/stores/auth-store'
import type { Agent } from '../api/agents-api'
import {
  CHECK_CLASSES,
  EMPTY_SEARCH_CLASSES,
  FILL_LIST_CLASSES,
  GuardianDialog,
  ROW_CLASSES,
  RowAction,
  STATIC_CARD_CLASSES,
  VaultIdentity,
} from './guardian-ui'
import { withCount } from './guardian-format'
import { useGuardianship, useShowVaults } from './use-guardianship'
import { useVaultHiding } from './use-vault-hiding'
import { useAgentRole, useMyVaults, usePersonNames, type VaultPresentation } from './use-guardian-data'

/** Opens the picker of the caller's Vaults the Agent does not see yet. */
export function ShowVaultsButton({ agent }: { agent: Agent }) {
  const { t } = useTranslation()
  const guardianship = useGuardianship(agent.agentId)
  const role = useAgentRole(agent, guardianship.data)
  const [open, setOpen] = useState(false)
  if (!role.guards || !guardianship.data) return null
  return (
    <>
      <AddButton label={t('guardians.showVaults')} onClick={() => setOpen(true)} />
      {open ? <ShowVaultsDialog agentId={agent.agentId} hiddenIds={guardianship.data.myVaults.filter((v) => !v.visible).map((v) => v.vaultId)} onClose={() => setOpen(false)} /> : null}
    </>
  )
}

function ShowVaultsDialog({ agentId, hiddenIds, onClose }: { agentId: string; hiddenIds: string[]; onClose: () => void }) {
  const { t } = useTranslation()
  const { byId } = useMyVaults()
  const show = useShowVaults(agentId)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const hidden = hiddenIds.flatMap((id) => byId.get(id) ?? [])
  const needle = query.trim().toLocaleLowerCase()
  const matches = (vault: VaultPresentation) => vault.name.toLocaleLowerCase().includes(needle)
  return (
    <GuardianDialog fill title={t('guardians.showVaults')} confirm={withCount(t('guardians.show'), picked.length)} disabled={picked.length === 0}
      pending={show.isPending} onClose={onClose}
      onConfirm={() => show.mutate(picked, { onSuccess: onClose, onError: () => toast.error(t('guardians.error')) })}>
      <SearchBar value={query} onChange={setQuery} placeholder={t('guardians.vaultSearch')} className="" />
      {hidden.some(matches) ? null : <EmptyState icon="vault" title={t(hidden.length ? 'guardians.vaultSearchEmpty' : 'guardians.noVaultsToShow')} className="p-5" />}
      <FilterList items={hidden} matches={matches} className={FILL_LIST_CLASSES}>
        {(vault) => (
          <label className={`${ROW_CLASSES} cursor-pointer transition-colors hover:bg-[var(--cv-list-item-hover)]`}>
            <input type="checkbox" aria-label={vault.name} checked={picked.includes(vault.id)} className={CHECK_CLASSES}
              onChange={(event) => setPicked(event.target.checked ? [...picked, vault.id] : picked.filter((id) => id !== vault.id))} />
            <VaultIdentity vault={vault} />
            <div className="min-w-0 flex-1 basis-28">
              <Tooltip content={vault.name} className="block truncate text-ui font-medium text-[var(--cv-t1)]">{vault.name}</Tooltip>
              <p className="truncate text-meta text-[var(--cv-t3)]">{t('vault.entries', { count: vault.entryCount })}</p>
            </div>
          </label>
        )}
      </FilterList>
    </GuardianDialog>
  )
}

/** The caller's Vaults the Agent sees; a Vault shown only by someone else has no action. */
export function AgentVaultsTab({ agent }: { agent: Agent }) {
  const { t } = useTranslation()
  const viewerId = useAuthStore((state) => state.userId)
  const guardianship = useGuardianship(agent.agentId)
  const role = useAgentRole(agent, guardianship.data)
  const { byId: vaults } = useMyVaults()
  const names = usePersonNames([...new Set((guardianship.data?.myVaults ?? []).flatMap((item) => item.shownBy))])
  const hiding = useVaultHiding()
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('name-asc')
  if (guardianship.isPending) return (
    <div className="flex flex-col gap-2">
      {[0, 1, 2].map((i) => <div key={i} className="h-[3.875rem] animate-pulse rounded-2xl bg-[var(--cv-card-bg)]" />)}
    </div>
  )
  const visible = (guardianship.data?.myVaults ?? []).filter((item) => item.visible && vaults.has(item.vaultId))
  if (visible.length === 0) return <>{hiding.dialog}<EmptyState icon="vault" title={t('guardians.noVaults')} /></>
  const query = search.trim().toLocaleLowerCase()
  const rows = visible
    .map((item) => ({ item, vault: vaults.get(item.vaultId)! }))
    .filter(({ vault }) => vault.name.toLocaleLowerCase().includes(query))
    .sort((a, b) => a.vault.name.localeCompare(b.vault.name) * (sort === 'name-asc' ? 1 : -1))
  return (
    <div className="flex flex-col">
      <div className="mb-3 flex shrink-0 items-center gap-2">
        <SearchBar value={search} onChange={setSearch} placeholder={t('guardians.vaultSearch')} className="min-w-0 flex-1" />
        <SingleSelectDropdown triggerClassName="h-control" value={sort} onChange={setSort} ariaLabel={t('guardians.vaultSort')}
          options={[{ value: 'name-asc', label: t('vault.entries.sort.nameAsc') }, { value: 'name-desc', label: t('vault.entries.sort.nameDesc') }]} />
      </div>
      <div className="flex flex-col gap-2">
        {rows.map(({ item, vault }) => {
          const others = item.shownBy.filter((id) => id !== viewerId).map((id) => names(id).name).filter(Boolean)
          const entries = t('vault.entries', { count: vault.entryCount })
          const meta = others.length
            ? `${entries} · ${t(item.shownByMe ? 'guardians.alsoShownBy' : 'guardians.shownBy', { names: shortList(others) })}`
            : entries
          return (
            <div key={vault.id} className={STATIC_CARD_CLASSES}>
              <VaultIdentity vault={vault} />
              <div className="min-w-0 flex-1">
                <Tooltip content={vault.name} className="block truncate text-ui font-medium text-[var(--cv-t1)]">{vault.name}</Tooltip>
                <p className="truncate text-meta text-[var(--cv-t3)]">{meta}</p>
              </div>
              {role.guards && item.shownByMe ? (
                <RowAction icon="visibility_off" label={t('guardians.hide')} ariaLabel={`${t('guardians.hide')}: ${vault.name}`}
                  onClick={() => void hiding.request(agent, vault)} />
              ) : null}
            </div>
          )
        })}
        {rows.length === 0 ? <p className={EMPTY_SEARCH_CLASSES}>{t('guardians.vaultSearchEmpty')}</p> : null}
      </div>
      {hiding.dialog}
    </div>
  )
}
