import { useTranslation } from 'react-i18next'
import { MetadataBadge } from '../../../../shared/components/metadata-badge'
import { useMcpServerState } from '../use-mcp-server-states'

/** List rows stay quiet while healthy; a required reconnect goes before a waiting tool change. */
export function McpAttentionBadge({ entryId }: { entryId: string }) {
  const { t } = useTranslation()
  const state = useMcpServerState(entryId)
  const badge = state?.connectionState === 'reconnectRequired'
    ? <MetadataBadge color="var(--cv-primary)">{t('mcp.detail.reconnect')}</MetadataBadge>
    : state?.pendingCatalogChange ? <MetadataBadge color="var(--cv-pending)">{t('mcp.catalog.changeBadge')}</MetadataBadge> : null
  return badge ? <div className="shrink-0">{badge}</div> : null
}
