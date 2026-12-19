import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../../shared/components/empty-state'
import { ScrollArea } from '../../../shared/components/scroll-area'
import { SearchBar } from '../../../shared/components/search-bar'
import { TypeFilterDropdown } from '../../../shared/components/type-filter-dropdown'
import { HOVERABLE_CARD_CLASSES } from '../../../shared/lib/styles'
import { AGENT_STATUS_ACTIVE, AGENT_STATUS_DEACTIVATED, AGENT_STATUS_PENDING } from '../api/agents-api'
import { AgentAvatar } from '../components/agent-avatar'
import { AgentStatusBadge } from '../components/agent-status-badge'
import { typeLabel } from '../components/agent-type-combobox'
import { useAgents } from '../use-agents'


/** Agents a team member owns or looks after, for administrators, in the Vault entry row geometry with that person's role. */
export function MemberAgentsTab({ memberId }: { memberId: string }) {
  const { t } = useTranslation()
  const agents = useAgents('all')
  const [search, setSearch] = useState('')
  const [statuses, setStatuses] = useState<Set<string>>(new Set())
  if (agents.isPending) return (
    <div className="flex flex-col gap-2">
      {[0, 1, 2].map((i) => <div key={i} className="h-[3.875rem] animate-pulse rounded-2xl bg-[var(--cv-card-bg)]" />)}
    </div>
  )
  const theirs = (agents.data ?? []).filter((agent) => agent.ownerId === memberId || agent.guardians?.some((g) => g.userId === memberId))
  if (theirs.length === 0) return <EmptyState icon="smart_toy" title={t('agents.empty')} />
  const query = search.trim().toLocaleLowerCase()
  const shown = theirs.filter((agent) => (agent.name ?? '').toLocaleLowerCase().includes(query) && (statuses.size === 0 || statuses.has(agent.status)))
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-3 flex shrink-0 flex-wrap items-stretch gap-2">
        <SearchBar value={search} onChange={setSearch} placeholder={t('agents.searchPlaceholder')} className="min-w-0 flex-1 basis-24" />
        <TypeFilterDropdown triggerClassName="h-control" selected={statuses} onChange={setStatuses}
          placeholder={t('guardians.statusFilter')} ariaLabel={t('guardians.statusFilter')}
          options={[
            { value: AGENT_STATUS_ACTIVE, label: t('agents.statusActive') },
            { value: AGENT_STATUS_PENDING, label: t('agents.statusPending') },
            { value: AGENT_STATUS_DEACTIVATED, label: t('agents.statusDeactivated') },
          ]} />
      </div>
      <ScrollArea>
        {shown.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-[var(--cv-empty-border)] bg-[var(--cv-empty-bg)] p-8 text-center text-ui text-[var(--cv-t3)]">{t('agents.empty')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {shown.map((agent) => (
              <li key={agent.agentId}>
                <Link to="/agents/$agentId" params={{ agentId: agent.agentId }} className={`flex items-center gap-3 px-4 py-2.5 ${HOVERABLE_CARD_CLASSES}`}>
                  <AgentAvatar agent={agent} size={32} />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-heading-sm font-semibold text-[var(--cv-t1)]">{agent.name ?? t('agents.unnamed')}</span>
                    <span className="truncate text-meta text-[var(--cv-t3)]">
                      {agent.type ? `${typeLabel(agent.type, t)} · ` : ''}{t(agent.ownerId === memberId ? 'guardians.owner' : 'guardians.guardian')}
                    </span>
                  </div>
                  <AgentStatusBadge status={agent.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </ScrollArea>
    </div>
  )
}
