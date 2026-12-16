import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ReadCard, ReadRow } from '../../../../shared/components/read-rows'
import { SearchBar } from '../../../../shared/components/search-bar'
import { TypeFilterDropdown } from '../../../../shared/components/type-filter-dropdown'
import type { McpToolAccess, McpToolClassification } from '../../../../shared/crypto/mcp-server'
import type { McpToolView } from '../use-mcp-server'
import { McpToolRow } from './mcp-tool-row'

const ACCESS_KINDS: McpToolAccess[] = ['read', 'write', 'destructive', 'unknown']
// Short catalogs read better as a plain list; search and filter appear once scanning gets slow.
const BROWSE_THRESHOLD = 8

export interface McpToolBrowserProps {
  tools: McpToolView[]
  /** Count only: the names of skipped tools are unverified text from the server. */
  skippedToolCount: number
  onClassify?: (tool: McpToolView, access: McpToolClassification | null) => void
  /** Name of the tool whose classification is being saved. */
  classifyingTool: string | null
}

export function McpToolBrowser({ tools, skippedToolCount, onClassify, classifyingTool }: McpToolBrowserProps) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [access, setAccess] = useState<Set<string>>(new Set())
  const browsing = tools.length > BROWSE_THRESHOLD
  const shown = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return tools.filter((tool) => (access.size === 0 || access.has(tool.access))
      && (!needle || tool.name.toLocaleLowerCase().includes(needle) || tool.description.toLocaleLowerCase().includes(needle)))
  }, [tools, query, access])

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {browsing ? (
        <>
          <div className="flex items-stretch gap-2">
            <SearchBar value={query} onChange={setQuery} placeholder={t('mcp.tools.search')} className="flex-1" />
            <TypeFilterDropdown portal options={ACCESS_KINDS.map((kind) => ({ value: kind, label: t(`mcp.access.${kind}`) }))}
              selected={access} onChange={setAccess} placeholder={t('mcp.tools.accessFilter')} ariaLabel={t('mcp.tools.accessFilter')} />
          </div>
          <p className="text-meta text-[var(--cv-t3)]" aria-live="polite">
            {t('mcp.tools.shownCount', { shown: shown.length, total: tools.length })}
          </p>
        </>
      ) : null}
      <ReadCard>
        {shown.map((tool) => (
          <McpToolRow key={tool.name} tool={tool} onClassify={onClassify}
            classifying={classifyingTool === tool.name} disabled={classifyingTool !== null} />
        ))}
        {shown.length === 0 ? (
          <ReadRow label={t('mcp.tools.noMatches')} hideLabel><span className="text-[var(--cv-t3)]">{t('mcp.tools.noMatches')}</span></ReadRow>
        ) : null}
      </ReadCard>
      {skippedToolCount > 0 ? <p className="text-meta text-[var(--cv-t3)]">{t('mcp.tools.skipped', { count: skippedToolCount })}</p> : null}
    </div>
  )
}
