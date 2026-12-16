import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { FeedbackSlot } from '../../../shared/components/form-field'
import { Icon } from '../../../shared/components/icon'
import { IconSelect } from '../../../shared/components/icon-select'
import { McpToolBrowser } from '../../vaults/mcp/components/mcp-tool-browser'
import { McpUnmarkedNotice } from '../../vaults/mcp/components/mcp-unmarked-notice'
import { mcpScopeCovers, type McpScope, type McpScopeKind } from '../../../shared/crypto/mcp-grant'
import type { McpToolView } from '../../vaults/mcp/use-mcp-server'
import { MCP_SCOPE_KINDS, MCP_SCOPE_LABEL_KEYS } from '../mcp-scope-presentation'

export interface McpToolScopeFieldsProps {
  tools: McpToolView[]
  value: McpScope
  onChange: (next: McpScope) => void
  /** Kinds the member may choose, for example only narrower ones when reviewing a request. */
  allowedKinds?: readonly McpScopeKind[]
  disabled?: boolean
}

const SCOPE_ICONS: Record<McpScopeKind, string> = { all: 'layers', readOnly: 'visibility', readWrite: 'edit', selected: 'tune' }

export function McpToolScopeFields({ tools, value, onChange, allowedKinds = MCP_SCOPE_KINDS, disabled = false }: McpToolScopeFieldsProps) {
  const { t } = useTranslation()
  const id = useId()
  const included = tools.filter((tool) => mcpScopeCovers(value, tool)).length
  return <fieldset disabled={disabled} className="min-w-0 space-y-2">
    <IconSelect id={id} label={t('mcp.scope.label')} value={value.kind} disabled={disabled}
      options={allowedKinds.map((kind) => ({
        value: kind,
        label: t(MCP_SCOPE_LABEL_KEYS[kind]),
        icon: <Icon name={SCOPE_ICONS[kind]} size={16} className="text-[var(--cv-icon-muted)]" />,
      }))}
      onChange={(next) => {
        const kind = next as McpScopeKind
        onChange(kind === 'selected'
          ? { kind, tools: tools.filter((tool) => mcpScopeCovers(value, tool)).map((tool) => tool.name) }
          : { kind })
      }} />
    {value.kind === 'selected' ? <>
      <McpToolBrowser tools={tools} contained
        selection={{ selected: value.tools, onChange: (next) => onChange({ kind: 'selected', tools: next }), disabled }} />
      <FeedbackSlot visible={value.tools.length === 0} color="red">{t('mcp.scope.toolsRequired')}</FeedbackSlot>
    </> : <p className="text-meta text-[var(--cv-t3)]">{t('mcp.scope.toolCount', { count: included, total: tools.length })}</p>}
    <McpUnmarkedNotice scopeKind={value.kind} tools={tools} />
  </fieldset>
}
