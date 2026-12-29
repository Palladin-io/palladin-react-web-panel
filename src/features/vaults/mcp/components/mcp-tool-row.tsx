import type { ReactNode } from 'react'
import { useClampedText, type ClampedText } from '../../../../shared/hooks/use-clamped-text'
import { Isolated } from '../../../../shared/components/isolated'
import { McpToolMarkdown } from './mcp-tool-markdown'
import { useTranslation } from 'react-i18next'
import { Icon } from '../../../../shared/components/icon'
import { MetadataBadge } from '../../../../shared/components/metadata-badge'
import { ReadRow } from '../../../../shared/components/read-rows'
import type { McpToolClassification } from '../../../../shared/crypto/mcp-server'
import { INTERACTIVE_BADGE_CLASSES, METADATA_BADGE_CLASSES } from '../../../../shared/lib/styles'
import { PopoverMenu, type MenuEntry } from '../../components/popover-menu'
import { MCP_ACCESS_COLOR, MCP_CHANGE_COLOR } from '../mcp-access-presentation'
import type { McpToolView } from '../use-mcp-server'

const CLASSIFICATIONS: McpToolClassification[] = ['read', 'write', 'destructive']
const CLASSIFICATION_ICONS: Record<McpToolClassification, string> = { read: 'visibility', write: 'edit', destructive: 'delete' }

export interface McpToolRowProps {
  tool: McpToolView
  /** Absent for a member who may not change the tool policy. */
  onClassify?: (tool: McpToolView, access: McpToolClassification | null) => void
  /** This tool's classification is being saved. */
  classifying: boolean
  /** Another classification is being saved; the next write needs its revision. */
  disabled: boolean
}

export function McpToolRow({ tool, onClassify, classifying, disabled }: McpToolRowProps) {
  const { t } = useTranslation()
  const description = useClampedText(tool.description, 2)
  const items: MenuEntry[] = CLASSIFICATIONS.map((kind) => ({
    icon: CLASSIFICATION_ICONS[kind],
    label: t(`mcp.access.${kind}`),
    disabled: kind === tool.access,
    danger: kind === 'destructive',
    onSelect: () => onClassify?.(tool, kind),
  }))
  if (tool.classified) {
    items.push('separator', {
      icon: 'restore',
      label: t('mcp.access.serverLabel', { access: t(`mcp.access.${tool.serverAccess}`) }),
      onSelect: () => onClassify?.(tool, null),
    })
  }
  return (
    <ReadRow label={tool.name} hideLabel actions={<McpToolActions toggle={description.toggle}>
      {tool.recentChange ? (
        <MetadataBadge color={MCP_CHANGE_COLOR[tool.recentChange]}>{t(`mcp.tools.recent.${tool.recentChange}`)}</MetadataBadge>
      ) : null}
      {onClassify ? (
        <PopoverMenu
          trigger={(
            <span className="inline-flex items-center gap-1" style={{ color: MCP_ACCESS_COLOR[tool.access] }}>
              {classifying ? <Icon name="progress_activity" size={12} className="animate-spin" /> : null}
              {t(`mcp.access.${tool.access}`)}
            </span>
          )}
          disabled={disabled}
          ariaLabel={t('mcp.access.change', { tool: tool.name })}
          items={items}
          triggerClassName={`${METADATA_BADGE_CLASSES} ${INTERACTIVE_BADGE_CLASSES}`}
        />
      ) : <MetadataBadge color={MCP_ACCESS_COLOR[tool.access]}>{t(`mcp.access.${tool.access}`)}</MetadataBadge>}
    </McpToolActions>}>
      <McpToolText tool={tool} description={description} />
    </ReadRow>
  )
}

/** The badges of a tool row, with the description's "Show all" under them in the same column. */
export function McpToolActions({ toggle, children }: { toggle: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col items-end">
      <div className="flex items-center gap-1">{children}</div>
      {toggle}
    </div>
  )
}

/**
 * With `labelFor` the name labels a checkbox; the description stays outside that label, and its toggle sits in the
 * actions column (`McpToolActions`). The description is the server's untrusted text, rendered as restricted Markdown.
 */
export function McpToolText({ tool, description: { attach, className: clampClassName }, labelFor }: {
  tool: McpToolView; description: ClampedText; labelFor?: string
}) {
  const { t } = useTranslation()
  const nameClasses = 'block truncate font-mono text-ui font-medium text-[var(--cv-t1)]'
  return <>
    {labelFor
      ? <label htmlFor={labelFor} className={`${nameClasses} cursor-pointer`} title={tool.name}><Isolated text={tool.name} /></label>
      : <span className={nameClasses} title={tool.name}><Isolated text={tool.name} /></span>}
    {tool.description ? (
      <div ref={attach} className={`mt-0.5 break-words text-meta text-[var(--cv-t3)] ${clampClassName}`}>
        <McpToolMarkdown text={tool.description} />
      </div>
    ) : null}
    {tool.shortened ? <span className="mt-0.5 block text-meta font-medium text-[var(--cv-t2)]">{t('mcp.tools.shortened')}</span> : null}
  </>
}
