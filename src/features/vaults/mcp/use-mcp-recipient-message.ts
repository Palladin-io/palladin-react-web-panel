import { useTranslation } from 'react-i18next'
import { shortenKey } from '../../../shared/lib/shorten-key'
import { useAgents } from '../../agents'
import { McpRecipientChangedError } from './mcp-grant-material'

/** The message for access whose Agent key changed: only revoking and granting again changes it. */
export function useMcpRecipientMessage(): (error: unknown) => string | null {
  const { t } = useTranslation()
  const agents = useAgents()
  return (error) => error instanceof McpRecipientChangedError
    ? t('mcp.access.recipientChanged', { agent: agents.data?.find(({ agentId }) => agentId === error.agentId)?.name ?? shortenKey(error.agentId) })
    : null
}
