import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { McpServerDetail } from './use-mcp-server'
import { McpCatalogChangeOutdatedError, useMcpCatalogDecision } from './use-mcp-catalog-decision'

/** The same decision and messages in the Tools tab and in the Inbox. */
export function useDecideMcpCatalog(server: McpServerDetail, onDone?: () => void) {
  const { t } = useTranslation()
  const mutation = useMcpCatalogDecision(server)
  return {
    busy: mutation.isPending,
    onDecide: (decision: 'approve' | 'reject') => mutation.mutate(decision, {
      onSuccess: () => { toast.success(t(decision === 'approve' ? 'mcp.catalog.approved' : 'mcp.catalog.rejected')); onDone?.() },
      onError: (error) => {
        if (error instanceof McpCatalogChangeOutdatedError) toast.info(t('mcp.catalog.outdated'))
        else toast.error(t('mcp.catalog.decisionFailed'))
      },
    }),
  }
}
