import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Isolated } from '../../../../shared/components/isolated'
import { ReadRow } from '../../../../shared/components/read-rows'
import { ScrollArea } from '../../../../shared/components/scroll-area'
import { SearchBar } from '../../../../shared/components/search-bar'

const PREVIEW = 3
// A few scopes read best as a plain list; search appears once scanning gets slow, as in the tool browser.
const SEARCH_THRESHOLD = 8

/** Up to three scopes and "+N"; all of them, searchable and scrolling, once expanded. */
export function McpScopesRow({ scopes }: { scopes: readonly string[] }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const [query, setQuery] = useState('')
  const hidden = scopes.length - PREVIEW
  const shown = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return needle ? scopes.filter((scope) => scope.toLocaleLowerCase().includes(needle)) : scopes
  }, [scopes, query])
  return (
    <ReadRow label={t('mcp.create.grantedScopes')} meta={hidden > 0 ? String(scopes.length) : undefined} footer={expanded ? (
      <div className="mt-1 flex flex-col gap-2">
        {scopes.length > SEARCH_THRESHOLD ? <SearchBar value={query} onChange={setQuery} placeholder={t('mcp.detail.searchScopes')} className="" /> : null}
        <ScrollArea className="max-h-64 pb-0">
          <ul className="flex flex-col gap-1 font-mono text-meta text-[var(--cv-t1)]">
            {shown.map((scope) => <li key={scope} className="break-all"><Isolated text={scope} /></li>)}
          </ul>
          {shown.length === 0 ? <p className="text-meta text-[var(--cv-t3)]">{t('mcp.detail.noScopeMatches')}</p> : null}
        </ScrollArea>
      </div>
    ) : null}>
      {expanded ? null : <span className="break-all"><Isolated text={scopes.slice(0, PREVIEW).join(', ')} /></span>}
      {hidden > 0 ? (
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}
          className={`${expanded ? 'mt-1' : 'ml-2'} whitespace-nowrap text-meta font-medium text-[var(--cv-t1)] underline-offset-2 hover:underline`}>
          {expanded ? t('common.showLess') : t('mcp.detail.moreScopes', { count: hidden })}
        </button>
      ) : null}
    </ReadRow>
  )
}
