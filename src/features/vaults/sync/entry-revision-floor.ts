import { currentEntryRevision } from '../../../shared/stores/member-sync-store'
import { useAuthStore } from '../../auth'
import { memberSyncCache } from './member-sync-cache'

/**
 * The revision of an Entry in the verified member index, or null when it is lower than one this device has seen, also
 * before a reload. A device that cannot read what it has seen refuses as well.
 */
export async function verifiedEntryRevision(vaultId: string, entryId: string): Promise<string | null> {
  const revision = currentEntryRevision(vaultId, entryId)
  const { userId } = useAuthStore.getState()
  if (revision === null || !userId || !memberSyncCache) return revision
  const floor = await memberSyncCache.readRevisionFloor(userId, vaultId, entryId)
  return floor !== null && BigInt(revision) < BigInt(floor) ? null : revision
}

/** After this device opened or saved a revision. */
export async function raiseEntryRevisionFloor(vaultId: string, entryId: string, revision: string): Promise<void> {
  const { userId } = useAuthStore.getState()
  if (userId && memberSyncCache) await memberSyncCache.raiseRevisionFloor(userId, vaultId, entryId, revision)
}
