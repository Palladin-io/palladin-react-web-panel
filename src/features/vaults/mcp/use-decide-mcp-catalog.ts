import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { McpServerDetail } from './use-mcp-server'
import { McpCatalogChangeOutdatedError, useMcpCatalogDecision } from './use-mcp-catalog-decision'

/** Names one change with its content: neither an Agent nor the server can put another one behind an open review. */
function changeKey({ shown: { proposal, catalogRevision } }: McpServerDetail): string | null {
  return proposal ? JSON.stringify([proposal.changeId, proposal.baseCatalogRevision, catalogRevision, proposal.proposal.encodedSuitePayload]) : null
}

/** The same decision and messages in the Tools tab and in the Inbox. A decision is only about the change that was opened. */
export function useDecideMcpCatalog(server: McpServerDetail, onDone?: () => void) {
  const { t } = useTranslation()
  const mutation = useMcpCatalogDecision(server)
  const current = changeKey(server)
  const [reviewed, setReviewed] = useState(current)
  if (reviewed !== current && (reviewed === null || current === null)) setReviewed(current)
  return {
    busy: mutation.isPending,
    /** Set when the change on the screen was replaced; the new one is shown and can be decided after `onShow`. */
    replacement: reviewed !== null && current !== null && reviewed !== current ? { onShow: () => setReviewed(current) } : undefined,
    onDecide: (decision: 'approve' | 'reject') => mutation.mutate(decision, {
      onSuccess: () => { toast.success(t(decision === 'approve' ? 'mcp.catalog.approved' : 'mcp.catalog.rejected')); onDone?.() },
      onError: (error) => {
        if (error instanceof McpCatalogChangeOutdatedError) toast.info(t('mcp.catalog.outdated'))
        else toast.error(t('mcp.catalog.decisionFailed'))
      },
    }),
  }
}
