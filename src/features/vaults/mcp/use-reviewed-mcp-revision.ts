import { useState } from 'react'
import { currentEntryRevision } from '../sync/member-sync-store'
import { useMcpEntryHead } from './use-mcp-entry-head'

/**
 * The server revision a member decides about: the one from when the decision opened. After a refusal `renew`
 * takes the server that is on the screen now, so the next confirmation is about that one.
 */
export function useReviewedMcpRevision(vaultId: string, entryId: string): { reviewedRevision: string | null; renew: () => void } {
  const target = `${vaultId}:${entryId}`
  const revision = useMcpEntryHead(vaultId, entryId)?.currentRevision ?? null
  const [reviewed, setReviewed] = useState({ target, revision })
  if (reviewed.target !== target || (reviewed.revision === null && revision !== null)) setReviewed({ target, revision })
  return { reviewedRevision: reviewed.revision, renew: () => setReviewed({ target, revision: currentEntryRevision(vaultId, entryId) }) }
}
