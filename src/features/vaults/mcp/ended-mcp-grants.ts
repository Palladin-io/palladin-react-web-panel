import { useAuthStore } from '../../auth'
import { memberSyncCache, type EndedMcpGrant } from '../sync/member-sync-cache'

export type { EndedMcpGrant }

// Without IndexedDB the list lives only as long as this page.
const inMemory = new Map<string, EndedMcpGrant[]>()

function account(): string | null {
  return useAuthStore.getState().userId
}

/** Grants this browser revoked while the server keys have not changed yet. Every reseal here leaves them out. */
export async function readEndedMcpGrants(): Promise<EndedMcpGrant[]> {
  const userId = account()
  if (!userId) return []
  return memberSyncCache ? memberSyncCache.readEndedMcpGrants(userId) : [...inMemory.get(userId) ?? []]
}

export async function recordEndedMcpGrant(grant: EndedMcpGrant): Promise<void> {
  const userId = account()
  if (!userId) return
  if (memberSyncCache) return memberSyncCache.addEndedMcpGrant(userId, grant)
  inMemory.set(userId, [...(inMemory.get(userId) ?? []).filter(({ grantId }) => grantId !== grant.grantId), grant])
}

/** Only after this browser's own rotation without these grants committed. */
export async function forgetEndedMcpGrants(grantIds: ReadonlySet<string>): Promise<void> {
  const userId = account()
  if (!userId || grantIds.size === 0) return
  if (memberSyncCache) return memberSyncCache.removeEndedMcpGrants(userId, grantIds)
  inMemory.set(userId, (inMemory.get(userId) ?? []).filter(({ grantId }) => !grantIds.has(grantId)))
}
