import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../../shared/components/button'
import { ErrorState } from '../../../../shared/components/error-state'
import { Icon } from '../../../../shared/components/icon'
import { MetadataBadge } from '../../../../shared/components/metadata-badge'
import { ReadCard, ReadRow } from '../../../../shared/components/read-rows'
import { shortenKey } from '../../../../shared/lib/shorten-key'
import { useAgents } from '../../../agents'
import { SectionHeader } from '../../components/section-header'
import { MCP_CHANGE_COLOR } from '../mcp-access-presentation'
import type { McpCatalogChangeView, McpChangedTool, McpServerDetail, McpToolVersion } from '../use-mcp-server'
import { useMcpToolCallers } from '../use-mcp-tool-callers'

export interface McpCatalogChangeReviewProps {
  server: McpServerDetail
  change: McpCatalogChangeView
  onReload: () => void
  /** Present where the decision belongs to the list; a dialog has its own buttons. */
  decision?: { busy: boolean; onDecide: (decision: 'approve' | 'reject') => void }
}

export function McpCatalogChangeReview({ server, change, onReload, decision }: McpCatalogChangeReviewProps) {
  const { t } = useTranslation()
  const { tools } = change
  const callers = useMcpToolCallers(server, tools ? [...tools.changed.map(({ before }) => before.name), ...tools.removed.map(({ name }) => name)] : [])
  return (
    <section className="flex flex-col gap-2">
      <SectionHeader>{t('mcp.catalog.pendingTitle')}</SectionHeader>
      {tools ? null : <ErrorState message={t('vault.entry.detail.loadError')} onRetry={onReload} />}
      <ReadCard>
        {tools?.added.map((tool) => <ChangeRow key={`added:${tool.name}`} kind="added" name={tool.name} shortened={tool.shortened} after={<ToolVersion tool={tool} />} />)}
        {tools?.changed.map((changed) => (
          <ChangeRow key={`changed:${changed.after.name}`} kind="changed" name={changed.after.name} shortened={changed.after.shortened}
            before={<ToolVersion tool={changed.before} usedBy={callers?.[changed.before.name]} />} after={<ToolVersion tool={changed.after} change={changed} />} />
        ))}
        {tools?.removed.map((tool) => (
          <ChangeRow key={`removed:${tool.name}`} kind="removed" name={tool.name} shortened={tool.shortened} before={<ToolVersion tool={tool} usedBy={callers?.[tool.name]} />} />
        ))}
        {tools && tools.skippedToolCount > 0 ? (
          <ReadRow label={t('mcp.catalog.pendingTitle')} hideLabel>
            <p className="text-meta text-[var(--cv-t3)]">{t('mcp.tools.skipped', { count: tools.skippedToolCount })}</p>
          </ReadRow>
        ) : null}
        {decision ? (
          <ReadRow label={t('mcp.catalog.pendingTitle')} hideLabel>
            <div className="flex gap-2">
              <Button variant="danger" size="sm" className="flex-1" disabled={decision.busy} onClick={() => decision.onDecide('reject')}>{t('mcp.catalog.reject')}</Button>
              <Button variant="positive" size="sm" className="flex-[2]" disabled={decision.busy || !tools} onClick={() => decision.onDecide('approve')}>{t('mcp.catalog.approve')}</Button>
            </div>
          </ReadRow>
        ) : null}
      </ReadCard>
    </section>
  )
}

function ChangeRow({ kind, name, shortened, before, after }: {
  kind: 'added' | 'changed' | 'removed'
  name: string
  shortened: boolean
  before?: ReactNode
  after?: ReactNode
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <ReadRow label={name} hideLabel footer={open ? (
      <div className={`mt-2 grid gap-3 ${before && after ? 'grid-cols-2' : ''}`}>
        {before ? <VersionColumn heading={t('mcp.catalog.before')}>{before}</VersionColumn> : null}
        {after ? <VersionColumn heading={t('mcp.catalog.after')}>{after}</VersionColumn> : null}
      </div>
    ) : undefined} actions={<>
      <MetadataBadge color={MCP_CHANGE_COLOR[kind]}>{t(`mcp.catalog.${kind}`)}</MetadataBadge>
      <button type="button" aria-expanded={open} aria-label={t('mcp.catalog.details', { tool: name })} onClick={() => setOpen((current) => !current)}
        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--cv-t3)] transition-colors hover:text-[var(--cv-t1)]">
        <Icon name={open ? 'expand_less' : 'expand_more'} size={16} />
      </button>
    </>}>
      <p className={`truncate font-mono text-ui font-medium text-[var(--cv-t1)] ${kind === 'removed' ? 'line-through' : ''}`} title={name}>{name}</p>
      {/* Expanded, the notice moves to the description it is about. */}
      {shortened && !open ? <ShortenedNotice /> : null}
    </ReadRow>
  )
}

function VersionColumn({ heading, children }: { heading: string; children: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-2"><p className="text-meta font-semibold text-[var(--cv-t2)]">{heading}</p>{children}</div>
}

function ShortenedNotice() {
  const { t } = useTranslation()
  return <span className="mt-0.5 block text-meta font-medium text-[var(--cv-t2)]">{t('mcp.tools.shortened')}</span>
}

/** One side of a change; values that differ from the approved version use the change colour. */
function ToolVersion({ tool, change, usedBy }: { tool: McpToolVersion; change?: McpChangedTool; usedBy?: string[] }) {
  const { t } = useTranslation()
  const agents = useAgents()
  const before = change?.before
  const rows: { key: string; label: string; value: string; changed?: boolean; mono?: boolean; notice?: boolean }[] = [
    ...(tool.title || before?.title ? [{ key: 'title', label: t('mcp.catalog.toolTitle'), value: tool.title ?? '', changed: before && before.title !== tool.title }] : []),
    { key: 'description', label: t('mcp.catalog.description'), value: tool.description, changed: before && before.description !== tool.description, notice: tool.shortened },
    { key: 'parameters', label: t('mcp.catalog.parameters'), value: tool.parameters.join(', '), mono: true, changed: change?.differs.parameters },
    ...(change?.differs.output ? [{ key: 'output', label: t('mcp.catalog.output'), value: tool.output.join(', '), mono: true, changed: true }] : []),
    { key: 'access', label: t('mcp.catalog.classification'), value: t(`mcp.access.${tool.access}`), changed: change?.differs.access },
    ...(usedBy ? [{ key: 'usedBy', label: t('mcp.catalog.usedBy'),
      value: usedBy.map((id) => agents.data?.find((agent) => agent.agentId === id)?.name ?? shortenKey(id)).join(', ') }] : []),
  ]
  return (
    <ReadCard>
      {rows.map((row) => (
        <ReadRow key={row.key} label={row.label}>
          <span data-changed={row.changed || undefined}
            className={`block break-words ${row.mono ? 'font-mono' : ''} ${row.changed ? 'font-medium text-[var(--cv-change)]' : ''}`}>{row.value || '—'}</span>
          {row.notice ? <ShortenedNotice /> : null}
        </ReadRow>
      ))}
    </ReadCard>
  )
}
