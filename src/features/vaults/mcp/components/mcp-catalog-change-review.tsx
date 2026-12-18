import { useState, type ReactNode } from 'react'
import { withoutBidiControls } from '../../../../shared/lib/isolated-text'
import { Isolated } from '../../../../shared/components/isolated'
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
import type { McpToolParameter } from '../mcp-tool-schema'
import type { McpCatalogChangeView, McpServerDetail, McpToolVersion } from '../use-mcp-server'
import { RECENT_MCP_CALLS, useMcpToolCallers } from '../use-mcp-tool-callers'

export interface McpCatalogChangeReviewProps {
  server: McpServerDetail
  change: McpCatalogChangeView
  onReload: () => void
  /** Set when another change replaced the one the member was reading. */
  replacement?: { onShow: () => void }
  /** Present where the decision belongs to the list; a dialog has its own buttons. */
  decision?: { busy: boolean; onDecide: (decision: 'approve' | 'reject') => void }
}

export function McpCatalogChangeReview({ server, change, onReload, replacement, decision }: McpCatalogChangeReviewProps) {
  const { t } = useTranslation()
  const { tools } = change
  const callers = useMcpToolCallers(server, tools ? [...tools.changed.map(({ before }) => before.name), ...tools.removed.map(({ name }) => name)] : [])
  if (replacement) return (
    <section className="flex flex-col gap-2">
      <SectionHeader>{t('mcp.catalog.pendingTitle')}</SectionHeader>
      <ErrorState message={t('mcp.catalog.replaced')} retryLabel={t('mcp.catalog.reviewReplacement')} onRetry={replacement.onShow} />
    </section>
  )
  return (
    <section className="flex flex-col gap-2">
      <SectionHeader>{t('mcp.catalog.pendingTitle')}</SectionHeader>
      {tools ? null : <ErrorState message={t('vault.entry.detail.loadError')} onRetry={onReload} />}
      <ReadCard>
        {tools?.added.map((tool) => <ChangeRow key={`added:${tool.name}`} kind="added" name={tool.name} shortened={isShortened(tool)} after={<ToolVersion tool={tool} added />} />)}
        {tools?.changed.map((changed) => (
          <ChangeRow key={`changed:${changed.after.name}`} kind="changed" name={changed.after.name} shortened={isShortened(changed.after)}
            before={<ToolVersion tool={changed.before} next={changed.after} usedBy={callers?.[changed.before.name]} />} after={<ToolVersion tool={changed.after} previous={changed.before} />} />
        ))}
        {tools?.removed.map((tool) => (
          <ChangeRow key={`removed:${tool.name}`} kind="removed" name={tool.name} shortened={isShortened(tool)} before={<ToolVersion tool={tool} usedBy={callers?.[tool.name]} />} />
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
      <p className={`truncate font-mono text-ui font-medium text-[var(--cv-t1)] ${kind === 'removed' ? 'line-through' : ''}`} title={name}><Isolated text={name} /></p>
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

function isShortened(tool: McpToolVersion): boolean {
  return tool.reduced.description !== undefined
}

/** One side of a change; what differs from the other side uses the change colour. */
function ToolVersion({ tool, previous, next, added = false, usedBy }: { tool: McpToolVersion; previous?: McpToolVersion; next?: McpToolVersion; added?: boolean; usedBy?: string[] }) {
  const { t } = useTranslation()
  const agents = useAgents()
  const other = previous ?? next
  const changed = (key: 'title' | 'description' | 'access' | 'serverAccess' | 'hints') => previous !== undefined && previous[key] !== tool[key]
  // A cut text can read the same while its full version changed.
  const reducedChanged = (key: keyof McpToolVersion['reduced']) => previous !== undefined && previous.reduced[key] !== tool.reduced[key]
  const outputDiffers = other !== undefined && (other.reduced.outputSchema !== tool.reduced.outputSchema || JSON.stringify(other.output) !== JSON.stringify(tool.output))
  const hasOutput = tool.output.length > 0 || tool.reduced.outputSchema !== undefined
  // Annotations beyond the standard hints only count: their values are free text of the server.
  const hintsDiffer = other !== undefined && (other.hints !== tool.hints || other.otherHints !== tool.otherHints)
  return (
    <ReadCard>
      {tool.title || other?.title ? (
        <ReadRow label={t('mcp.catalog.toolTitle')}>
          <Value changed={changed('title') || reducedChanged('title')}>{tool.title || '—'}</Value>
          {tool.reduced.title !== undefined ? <ShortenedNotice /> : null}
        </ReadRow>
      ) : null}
      <ReadRow label={t('mcp.catalog.description')}>
        <Value changed={changed('description') || reducedChanged('description')}>{tool.description || '—'}</Value>
        {isShortened(tool) ? <ShortenedNotice /> : null}
      </ReadRow>
      <ReadRow label={t('mcp.catalog.parameters')}><Parameters part="inputSchema" tool={tool} previous={previous} next={next} /></ReadRow>
      {outputDiffers || (added && hasOutput) ? (
        <ReadRow label={t('mcp.catalog.output')}><Parameters part="outputSchema" tool={tool} previous={previous} next={next} /></ReadRow>
      ) : null}
      <ReadRow label={t('mcp.catalog.classification')}>
        <Value changed={changed('access')}>{t(`mcp.access.${tool.access}`)}</Value>
        {tool.classified ? <Value changed={changed('serverAccess')}>{t('mcp.access.serverLabel', { access: t(`mcp.access.${tool.serverAccess}`) })}</Value> : null}
        {hintsDiffer ? <Value mono changed={changed('hints') || (previous !== undefined && previous.otherHints !== tool.otherHints)}>
          {[tool.hints, tool.otherHints > 0 ? t('mcp.catalog.otherHints', { count: tool.otherHints }) : ''].filter(Boolean).join(', ') || '—'}
        </Value> : null}
      </ReadRow>
      {usedBy ? (
        <ReadRow label={t('mcp.catalog.usedByRecently', { count: RECENT_MCP_CALLS })}>
          <Value>{usedBy.map((id) => agents.data?.find((agent) => agent.agentId === id)?.name ?? shortenKey(id)).join(', ') || t('mcp.catalog.noRecentCalls')}</Value>
        </ReadRow>
      ) : null}
    </ReadCard>
  )
}

function Parameters({ part, tool, previous, next }: { part: 'inputSchema' | 'outputSchema'; tool: McpToolVersion; previous?: McpToolVersion; next?: McpToolVersion }) {
  const { t } = useTranslation()
  const fields = (version: McpToolVersion) => part === 'inputSchema' ? version.input : version.output
  const omitted = tool.reduced[part]
  if (omitted !== undefined) {
    return <Value changed={previous !== undefined && previous.reduced[part] !== omitted}>{t('mcp.catalog.parametersUnavailable')}</Value>
  }
  const other = previous ?? next
  const comparable = other !== undefined && other.reduced[part] === undefined
  if (fields(tool).length === 0) return <Value changed={previous !== undefined && comparable && fields(previous).length > 0}>—</Value>
  return fields(tool).map((field) => {
    const match = other ? fields(other).find(({ name }) => name === field.name) : undefined
    const missing = comparable && !match
    return (
      <div key={field.name}>
        {field.name ? <Value mono changed={missing || (previous !== undefined && match !== undefined && signatureOf(match) !== signatureOf(field))}>{signatureOf(field)}</Value> : null}
        {field.detail ? <Value changed={missing || (previous !== undefined && match !== undefined && match.detail !== field.detail)}>{field.detail}</Value> : null}
      </div>
    )
  })
}

function signatureOf({ name, optional, type }: McpToolParameter): string {
  return `${name}${optional ? '?' : ''}${type ? `: ${type}` : ''}`
}

/** Server text, isolated and without direction controls. */
function Value({ changed = false, mono = false, children }: { changed?: boolean; mono?: boolean; children: ReactNode }) {
  return (
    <bdi data-changed={changed || undefined}
      className={`block break-words ${mono ? 'font-mono' : ''} ${changed ? 'font-medium text-[var(--cv-change)]' : ''}`}>
      {typeof children === 'string' ? withoutBidiControls(children) : children}
    </bdi>
  )
}
