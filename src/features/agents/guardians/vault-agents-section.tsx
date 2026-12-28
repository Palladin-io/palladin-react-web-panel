import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { FilterList } from '../../../shared/components/filter-list'
import { FormSection } from '../../../shared/components/form-section'
import { READ_CARD_CLASSES } from '../../../shared/components/read-rows'
import { SearchBar } from '../../../shared/components/search-bar'
import { Tooltip } from '../../../shared/components/tooltip'
import { shortList } from '../../../shared/lib/short-list'
import { useAuthStore } from '../../auth/stores/auth-store'
import { AGENT_STATUS_ACTIVE } from '../api/agents-api'
import { AgentAvatar } from '../components/agent-avatar'
import { agentDisplayName } from '../components/agent-presentation'
import { useAgents } from '../use-agents'
import { CHECK_CLASSES, EMPTY_SEARCH_CLASSES, ROW_CLASSES } from './guardian-ui'
import { matchesQuery } from './guardian-format'
import { useShowVault, useVaultAgentVisibility } from './use-guardianship'
import { useMyVaults, usePersonNames } from './use-guardian-data'
import { useVaultHiding } from './use-vault-hiding'

/** Vault settings: the caller's own and guarded Agents in one list, so a new Vault is shown to many Agents at once. */
export function VaultAgentsSection({ vaultId }: { vaultId: string }) {
  const { t } = useTranslation()
  const viewerId = useAuthStore((state) => state.userId)
  const agents = useAgents()
  const visibility = useVaultAgentVisibility(vaultId)
  const { byId: vaults } = useMyVaults()
  const names = usePersonNames([...new Set((visibility.data ?? []).flatMap((item) => item.shownBy))])
  const show = useShowVault()
  const hiding = useVaultHiding()
  const [query, setQuery] = useState('')
  const states = useMemo(() => new Map((visibility.data ?? []).map((item) => [item.agentId, item])), [visibility.data])
  const vault = vaults.get(vaultId)
  const listed = (agents.data ?? []).filter((agent) => agent.status === AGENT_STATUS_ACTIVE && states.has(agent.agentId))
  if (!vault || listed.length === 0) return null
  const isShown = (agentId: string) => Boolean(states.get(agentId)?.shownByMe)
  // Hidden ones first: those are the Agents that still need a decision.
  const sorted = [...listed]
    .sort((a, b) => Number(isShown(a.agentId)) - Number(isShown(b.agentId)))
    .map((agent) => ({ ...agent, id: agent.agentId, label: agentDisplayName(agent, t('agents.unnamed')) }))
  const count = listed.filter((agent) => isShown(agent.agentId)).length
  const summary = t(count === listed.length ? 'guardians.visible.all' : count ? 'guardians.visible.some' : 'guardians.visible.none', { count, total: listed.length })
  const matches = (agent: (typeof sorted)[number]) => matchesQuery(agent.label, query)
  return (
    <section className={`mt-4 ${READ_CARD_CLASSES} px-4`}>
      <FormSection label={t('guardians.visibleTo')} summary={summary}>
        <SearchBar value={query} onChange={setQuery} placeholder={t('agents.searchPlaceholder')} className="" />
        {sorted.some(matches) ? null : <p className={EMPTY_SEARCH_CLASSES}>{t('agents.empty')}</p>}
        <FilterList items={sorted} matches={matches} className="subtle-scrollbar max-h-[20rem] overflow-y-auto">
          {(agent) => {
            const others = (states.get(agent.agentId)?.shownBy ?? []).filter((id) => id !== viewerId)
              .map((id) => names(id).name).filter(Boolean)
            const shown = isShown(agent.agentId)
            return (
              <label className={`${ROW_CLASSES} cursor-pointer transition-colors hover:bg-[var(--cv-list-item-hover)]`}>
                <input type="checkbox" aria-label={t('guardians.toggleAgent', { name: agent.label })} checked={shown} className={CHECK_CLASSES}
                  disabled={show.isPending || hiding.pending}
                  onChange={(event) => event.target.checked
                    ? show.mutate({ agentId: agent.agentId, vaultId }, { onError: () => toast.error(t('guardians.error')) })
                    : void hiding.request(agent, vault)} />
                <AgentAvatar agent={agent} size={32} />
                <div className="min-w-0 flex-1 basis-28">
                  <Tooltip content={agent.label} className="block truncate text-ui font-medium text-[var(--cv-t1)]">{agent.label}</Tooltip>
                  {others.length ? (
                    <p className="truncate text-meta text-[var(--cv-t3)]">{t(shown ? 'guardians.alsoShownBy' : 'guardians.shownBy', { names: shortList(others) })}</p>
                  ) : null}
                </div>
              </label>
            )
          }}
        </FilterList>
      </FormSection>
      {hiding.dialog}
    </section>
  )
}
