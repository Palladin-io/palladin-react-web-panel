import { memo } from 'react'
import { Link } from '@tanstack/react-router'
import { NAVIGATION_ROW_CLASSES, SELECTED_NAVIGATION_CARD_CLASSES } from '../../../shared/lib/styles'
import { ENTRY_TYPE_MCP } from '../../../shared/types/entry-type'
import { McpAttentionBadge } from '../mcp/components/mcp-attention-badge'
import type { ReadEntryType } from '../types'
import { VaultPresentationIcon } from './vault-presentation-icon'

interface EntryNavigationRowProps {
  vaultId: string
  entryId: string
  label: string
  type: ReadEntryType
  icon: string | null
  subtitle: string
  isSelected: boolean
  fromEntries?: boolean
  disabled?: boolean
}

export const EntryNavigationRow = memo(function EntryNavigationRow({
  vaultId, entryId, label, type, icon, subtitle, isSelected, fromEntries = false, disabled = false,
}: EntryNavigationRowProps) {
  const content = <>
    <VaultPresentationIcon vaultId={vaultId} entryId={entryId} icon={icon} type={type} />
    <div className="min-w-0 flex-1">
      <p className="truncate text-ui font-medium text-[var(--cv-t1)]">{label}</p>
      {subtitle && <p className="truncate text-meta text-[var(--cv-t3)]">{subtitle}</p>}
    </div>
    {type === ENTRY_TYPE_MCP ? <McpAttentionBadge entryId={entryId} /> : null}
  </>
  if (disabled) return <div className="flex items-center gap-3 rounded-lg border border-transparent px-3 py-3">{content}</div>
  return <Link
    to="/vaults/$vaultId/entries/$entryId"
    params={{ vaultId, entryId }}
    search={fromEntries ? { from: 'entries' } : {}}
    aria-current={isSelected ? 'page' : undefined}
    className={`flex items-center gap-3 px-3 py-3 ${NAVIGATION_ROW_CLASSES}${isSelected ? ` ${SELECTED_NAVIGATION_CARD_CLASSES}` : ''}`}
  >{content}</Link>
})
