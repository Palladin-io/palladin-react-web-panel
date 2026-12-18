import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ErrorState } from '../../../shared/components/error-state'
import { MetadataBadge } from '../../../shared/components/metadata-badge'
import { SkeletonBlock } from '../../../shared/components/skeleton-block'
import { useOrganizationMemberDirectory } from '../../../shared/hooks/use-organization-member-directory'
import { organizationIdFromAccessToken } from '../../../shared/lib/organization-scope'
import { shortenKey } from '../../../shared/lib/shorten-key'
import { useAuthStore } from '../../auth'
import { VaultDetailHeader } from '../components/vault-detail-header'
import type { VaultRotation } from './rotation-api'
import { useKeyHistory, useRotationDate } from './use-key-rotation'
import { openKeyHistory } from './rotation-store'

const HISTORY_COLUMNS = [['version', 'w-[10%]'], ['date', 'w-[20%]'], ['reason', 'w-[34%]'], ['by', 'w-[20%]'], ['status', 'w-[16%]']] as const

export function KeyHistoryView({ vault }: { vault: { id: string; name: string } }) {
  const { t } = useTranslation()
  const date = useRotationDate()
  const history = useKeyHistory(vault.id)
  const accessToken = useAuthStore((state) => state.accessToken)
  const items = useMemo(() => history.data?.items ?? [], [history.data])
  const memberIds = useMemo(() => [
    ...(history.data ? [history.data.vaultCreatedBy] : []),
    ...items.flatMap((item) => [item.committedBy ?? '', ...item.reasons
      .filter((reason) => reason.principalType !== 'Agent').map((reason) => reason.principalId)]).filter(Boolean),
  ], [history.data, items])
  const directory = useOrganizationMemberDirectory(organizationIdFromAccessToken(accessToken), memberIds)
  const memberName = (id: string) => directory.nameById[id] ?? shortenKey(id)

  const reason = (item: VaultRotation) => {
    const names = (agent: boolean) => item.reasons.filter((entry) => (entry.principalType === 'Agent') === agent)
      .map((entry) => entry.principalName?.trim() || (agent ? shortenKey(entry.principalId) : memberName(entry.principalId)))
    const agents = names(true)
    const members = names(false)
    const parts = [
      agents.length ? t('rotation.history.reason.agent', { name: agents.join(', ') }) : '',
      members.length ? t('rotation.history.reason.member', { name: members.join(', ') }) : '',
    ].filter(Boolean)
    return parts.length ? parts.join('; ') : t('rotation.history.reason.manual')
  }
  const committed = items.filter((item) => item.committedAt)
  const pending = items.find((item) => !item.committedAt)
  const cell = (label: string, content: ReactNode, className = '') => (
    <td className={`block px-4 py-1.5 md:table-cell md:px-3 md:py-3 ${className}`}>
      <span className="mr-2 text-micro text-[var(--cv-t3)] md:hidden">{label}</span>{content}
    </td>
  )
  const row = (key: string, version: number, at: string | null, reasonText: string, by: string | null, status: ReactNode) => (
    <tr key={key} className="block border-b border-[var(--cv-divider)] py-2 align-middle last:border-b-0 md:table-row md:py-0">
      {cell(t('rotation.history.version'), <span className="font-semibold text-[var(--cv-t1)]">v{version}</span>)}
      {cell(t('rotation.history.date'), at ? date(at, true) : '—', 'text-[var(--cv-t2)]')}
      {cell(t('rotation.history.reason'), <span className="block truncate">{reasonText}</span>, 'min-w-0 text-[var(--cv-t1)]')}
      {cell(t('rotation.history.by'), <span className="block truncate">{by ?? '—'}</span>, 'min-w-0 text-[var(--cv-t2)]')}
      {cell(t('rotation.history.status'), status)}
    </tr>
  )
  const current = (isCurrent: boolean) => (
    <MetadataBadge color={isCurrent ? 'var(--cv-success)' : undefined}>
      {t(isCurrent ? 'rotation.history.current' : 'rotation.history.replaced')}
    </MetadataBadge>
  )

  return (
    <section className="flex h-full min-h-0 flex-col">
      <VaultDetailHeader title={t('rotation.history.titleWithVault', { name: vault.name })} onBack={() => openKeyHistory(null)} />
      {history.isPending ? <SkeletonBlock height="12rem" />
        : history.isError ? <ErrorState message={t('rotation.history.loadError')} onRetry={history.refetch} />
          : (
            <div className="mt-2 w-full overflow-hidden rounded-xl border border-[var(--cv-border)] bg-[var(--cv-card-bg)]">
              <table className="w-full table-fixed border-collapse text-left text-meta">
                <thead className="hidden border-b border-[var(--cv-divider)] text-[var(--cv-t3)] md:table-header-group">
                  <tr>{HISTORY_COLUMNS.map(([key, width], index) => (
                    <th key={key} scope="col" className={`${width} ${index === 0 ? 'px-4' : 'px-3'} py-3 font-medium`}>{t(`rotation.history.${key}`)}</th>
                  ))}</tr>
                </thead>
                <tbody>
                  {pending ? row('pending', committed.length + 2, null, reason(pending), null,
                    <MetadataBadge color="var(--cv-pending)">{t('rotation.status.pending')}</MetadataBadge>) : null}
                  {committed.map((item, index) => row(item.id, committed.length + 1 - index, item.committedAt,
                    reason(item), item.committedBy ? memberName(item.committedBy) : null, current(index === 0)))}
                  {row('created', 1, history.data.vaultCreatedAt, t('rotation.history.reason.created'),
                    memberName(history.data.vaultCreatedBy), current(committed.length === 0))}
                </tbody>
              </table>
            </div>
          )}
    </section>
  )
}
