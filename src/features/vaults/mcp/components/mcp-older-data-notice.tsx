import { useTranslation } from 'react-i18next'
import { WarningZone } from '../../../../shared/components/warning-zone'

/** No action on purpose: accepting an older revision could bring back an address or key the member replaced. */
export function McpOlderDataNotice() {
  const { t } = useTranslation()
  return <WarningZone title={t('mcp.previousSession.title')}>{t('mcp.detail.olderData')}</WarningZone>
}
