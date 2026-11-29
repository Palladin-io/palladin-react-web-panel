import { useCallback, useMemo } from 'react'
import {
  grantHistoryCoordinateKey,
  useGrantHistoryMetadata,
  type GrantHistoryCoordinate,
} from '../grants'
import type { AuditLogItem } from './api/audit-api'

// Events whose grant carries the agent's encrypted request reason.
const REASON_EVENTS = new Set([
  'credential.accessed',
  'grant.requested',
  'grant.approved',
  'grant.denied',
])

/**
 * Resolves the agent's request reason for audit rows through the same
 * client-side grant decryption as the Inbox; the backend never sees plaintext.
 */
export function useAuditGrantReasons(
  items: readonly AuditLogItem[],
): (item: AuditLogItem) => string | undefined {
  const coordinates = useMemo(() => {
    const seen = new Map<string, GrantHistoryCoordinate>()
    for (const item of items) {
      const coordinate = coordinateFor(item)
      if (coordinate) seen.set(grantHistoryCoordinateKey(coordinate), coordinate)
    }
    return [...seen.values()]
  }, [items])
  const metadata = useGrantHistoryMetadata(coordinates)

  return useCallback(
    (item: AuditLogItem) => {
      const coordinate = coordinateFor(item)
      return coordinate ? metadata.get(grantHistoryCoordinateKey(coordinate))?.reason : undefined
    },
    [metadata],
  )
}

function coordinateFor(item: AuditLogItem): GrantHistoryCoordinate | null {
  const grantId = item.metadata.grantId
  if (!grantId || !item.vaultId || !REASON_EVENTS.has(item.eventType)) return null
  return {
    type: 'grant_approved',
    grantId,
    vaultId: item.vaultId,
    // A FULL grant covers the whole Vault, so its reason is bound to no Entry.
    entryId: item.metadata.grantType?.toLowerCase() === 'full' ? null : item.entryId ?? null,
    agentId: item.agentId ?? null,
  }
}
