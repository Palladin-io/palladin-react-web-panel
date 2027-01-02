import { openMemberSecret } from '../../../shared/crypto/entry-protocol'
import { type MemberSecretV1, type SecretKeyHandle } from '@palladin/crypto'
import { memberKeyFor } from '../../auth'
import { openCachedMemberVaultKey } from '../../../shared/crypto/vault-protocol'
import {
  memberSyncItemSchema,
} from './member-sync-api'
import {
  memberSyncCache,
  type MemberSyncCache,
} from './member-sync-cache'
import {
  assertCurrentMemberLeaseValid,
  invalidateMemberSyncGeneration,
  repairMemberSyncGeneration,
} from './member-sync-lifecycle'
import { releaseKey } from '../../../shared/crypto/key-lifetime'
import { isUnsupportedEntry, useMemberSyncStore } from '../../../shared/stores/member-sync-store'

export interface OpenCurrentMemberEntryInput {
  userId: string
  vaultId: string
  entryId: string
  expectedRevision: string
  expectedKeyVersion: number
  memberPrivateKey: SecretKeyHandle
  now?: Date
  connected?: boolean
  monotonicTime?: number
}

export class CurrentMemberEntryStructuralHeadMismatchError extends Error {
  constructor() {
    super('Current Member Entry does not match the selected structural head')
    this.name = 'CurrentMemberEntryStructuralHeadMismatchError'
  }
}

export function isCurrentMemberEntryStructuralHeadMismatchError(
  error: unknown,
): error is CurrentMemberEntryStructuralHeadMismatchError {
  return error instanceof CurrentMemberEntryStructuralHeadMismatchError
}

export async function openCurrentMemberEntrySecret(
  input: OpenCurrentMemberEntryInput,
  cache: MemberSyncCache | null = memberSyncCache,
): Promise<MemberSecretV1> {
  // Its secret never opens here, and a failed open would discard the healthy ciphertext cache as corrupt.
  if (isUnsupportedEntry(useMemberSyncStore.getState().vaults, input.vaultId, input.entryId)) {
    throw new Error('Entry type is not supported by this version')
  }
  if (!cache) throw new Error('Vault ciphertext cache is unavailable')
  const cached = await cache.readActiveItem(input.userId, input.vaultId, input.entryId)
  if (!cached) throw new Error('Current Member Entry is not available locally')

  try {
    await assertCurrentMemberLeaseValid(
      cache,
      cached,
      input.userId,
      input.now ?? new Date(),
      input.connected,
      input.monotonicTime,
    )
  } catch (error) {
    await invalidateMemberSyncGeneration(cache, input.userId, input.vaultId, cached)
    throw error
  }

  let item: ReturnType<typeof memberSyncItemSchema.parse>
  try {
    item = memberSyncItemSchema.parse(cached.item)
  } catch (error) {
    await repairMemberSyncGeneration(input.userId, input.vaultId, cached, cache)
      .catch(() => undefined)
    throw error
  }
  if (item.kind !== 'head'
    || item.currentRevision !== input.expectedRevision
    || item.currentKeyVersion !== input.expectedKeyVersion) {
    throw new CurrentMemberEntryStructuralHeadMismatchError()
  }

  let vaultKey: SecretKeyHandle
  try {
    vaultKey = await openCachedMemberVaultKey(cached.authority.memberVaultKey, memberKeyFor(input.memberPrivateKey))
  } catch (error) {
    await invalidateMemberSyncGeneration(cache, input.userId, input.vaultId, cached)
    throw error
  }
  try {
    try {
      return await openMemberSecret(item.entryKey, item.memberSecret, vaultKey, {
        organizationId: cached.authority.accessContext.organizationId,
        vaultId: input.vaultId,
        entryId: input.entryId,
        revision: item.currentRevision,
      })
    } catch (error) {
      await repairMemberSyncGeneration(input.userId, input.vaultId, cached, cache)
        .catch(() => undefined)
      throw error
    }
  } finally {
    releaseKey(vaultKey)
  }
}
