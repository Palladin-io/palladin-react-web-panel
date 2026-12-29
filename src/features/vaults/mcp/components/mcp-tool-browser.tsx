import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MetadataBadge } from '../../../../shared/components/metadata-badge'
import { ReadCard, ReadRow } from '../../../../shared/components/read-rows'
import { ScrollArea } from '../../../../shared/components/scroll-area'
import { SearchBar } from '../../../../shared/components/search-bar'
import { TypeFilterDropdown } from '../../../../shared/components/type-filter-dropdown'
import type { McpToolAccess, McpToolClassification } from '../../../../shared/crypto/mcp-server'
import { MCP_ACCESS_COLOR } from '../mcp-access-presentation'
import type { McpToolView } from '../use-mcp-server'
import { useClampedText } from '../../../../shared/hooks/use-clamped-text'
import { McpToolActions, McpToolRow, McpToolText } from './mcp-tool-row'

const ACCESS_KINDS: McpToolAccess[] = ['read', 'write', 'destructive', 'unknown']
// Short catalogs read better as a plain list; search and filter appear once scanning gets slow.
const BROWSE_THRESHOLD = 8

export interface McpToolBrowserProps {
  tools: McpToolView[]
  /** Count only: the names of skipped tools are unverified text from the server. */
  skippedToolCount?: number
  /** Caps the list height, so a long catalog scrolls inside a dialog. */
  contained?: boolean
  /** Turns the rows into a checklist (scope of selected tools). */
  selection?: { selected: readonly string[]; onChange: (next: string[]) => void; disabled?: boolean }
  onClassify?: (tool: McpToolView, access: McpToolClassification | null) => void
  /** Name of the tool whose classification is being saved. */
  classifyingTool?: string | null
}

export function McpToolBrowser({
  tools, skippedToolCount = 0, contained = false, selection, onClassify, classifyingTool = null,
}: McpToolBrowserProps) {
  const { t } = useTranslation()
  const checkboxId = useId()
  const [query, setQuery] = useState('')
  const [access, setAccess] = useState<Set<string>>(new Set())
  const browsing = tools.length > BROWSE_THRESHOLD
  const shown = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return tools.filter((tool) => (access.size === 0 || access.has(tool.access))
      && (!needle || tool.name.toLocaleLowerCase().includes(needle) || tool.description.toLocaleLowerCase().includes(needle)))
  }, [tools, query, access])

  const selected = new Set(selection?.selected)

  function toggle(names: readonly string[], checked: boolean) {
    const next = new Set(selected)
    for (const name of names) {
      if (checked) next.add(name)
      else next.delete(name)
    }
    selection?.onChange(tools.map((tool) => tool.name).filter((name) => next.has(name)))
  }

  const rows = (
    <ReadCard>
      {selection && shown.length > 0 ? (
        <ReadRow label={t('mcp.tools.selectAll')} hideLabel>
          <label className="flex items-center gap-2 text-ui text-[var(--cv-t2)]">
            <input type="checkbox" className="accent-[var(--cv-primary)]" disabled={selection.disabled}
              checked={shown.every((tool) => selected.has(tool.name))}
              onChange={(event) => toggle(shown.map((tool) => tool.name), event.target.checked)} />
            {t('mcp.tools.selectAll')}
          </label>
        </ReadRow>
      ) : null}
      {shown.map((tool, index) => selection ? (
        <McpToolCheckRow key={tool.name} tool={tool} id={`${checkboxId}-${index}`} checked={selected.has(tool.name)}
          disabled={selection.disabled} onChange={(checked) => toggle([tool.name], checked)} />
      ) : (
        <McpToolRow key={tool.name} tool={tool} onClassify={onClassify}
          classifying={classifyingTool === tool.name} disabled={classifyingTool !== null} />
      ))}
      {shown.length === 0 ? (
        <ReadRow label={t('mcp.tools.noMatches')} hideLabel><span className="text-[var(--cv-t3)]">{t('mcp.tools.noMatches')}</span></ReadRow>
      ) : null}
    </ReadCard>
  )

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {browsing ? (
        <div className="flex items-stretch gap-2">
          <SearchBar value={query} onChange={setQuery} placeholder={t('mcp.tools.search')} className="flex-1" trailing={<>
            <span aria-hidden className="shrink-0 text-meta tabular-nums text-[var(--cv-t3)]">
              {shown.length === tools.length ? tools.length : `${shown.length} / ${tools.length}`}
            </span>
            <span className="sr-only" aria-live="polite">{t('mcp.tools.shownCount', { shown: shown.length, total: tools.length })}</span>
          </>} />
          <TypeFilterDropdown portal options={ACCESS_KINDS.map((kind) => ({ value: kind, label: t(`mcp.access.${kind}`) }))}
            selected={access} onChange={setAccess} placeholder={t('mcp.tools.accessFilter')} ariaLabel={t('mcp.tools.accessFilter')} />
        </div>
      ) : null}
      {selection ? (
        <p className="text-meta text-[var(--cv-t3)]" aria-live="polite">{t('mcp.tools.selectedCount', { count: selected.size, total: tools.length })}</p>
      ) : null}
      {contained && browsing ? <ScrollArea className="max-h-[22rem]">{rows}</ScrollArea> : rows}
      {skippedToolCount > 0 ? <p className="text-meta text-[var(--cv-t3)]">{t('mcp.tools.skipped', { count: skippedToolCount })}</p> : null}
    </div>
  )
}

interface McpToolCheckRowProps {
  tool: McpToolView
  id: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}

/** Only the name labels the checkbox: "Show all" in the actions column never selects the tool. */
function McpToolCheckRow({ tool, id, checked, disabled, onChange }: McpToolCheckRowProps) {
  const { t } = useTranslation()
  const description = useClampedText(tool.description, 2)
  return (
    <ReadRow label={tool.name} hideLabel actions={(
      <McpToolActions toggle={description.toggle}>
        <MetadataBadge color={MCP_ACCESS_COLOR[tool.access]}>{t(`mcp.access.${tool.access}`)}</MetadataBadge>
      </McpToolActions>
    )}>
      <div className="flex min-w-0 items-start gap-2">
        <input id={id} type="checkbox" className="mt-1 accent-[var(--cv-primary)]" checked={checked} disabled={disabled}
          onChange={(event) => onChange(event.target.checked)} />
        <div className="min-w-0"><McpToolText tool={tool} description={description} labelFor={id} /></div>
      </div>
    </ReadRow>
  )
}
