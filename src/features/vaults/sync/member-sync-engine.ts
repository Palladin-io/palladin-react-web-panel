import { randomUuid } from '../../../shared/crypto/random-uuid'
import { openMemberIndex } from '../../../shared/crypto/entry-protocol'
import { openVaultProjection } from '../../../shared/crypto/vault-protocol'
import { type MemberVaultMetadataV1, type SecretKeyHandle } from '@palladin/crypto'
import { memberKeyFor } from '../../auth'
import {
  assertMemberSyncPageAuthority,
  getMemberDeltaPage,
  getMemberSnapshotPage,
  listEncryptedVaults,
  MemberSyncAccessDeniedError,
  MemberSyncResetRequiredError,
  authenticatedOrganizationId,
  type EncryptedVaultSummary,
  type CurrentMemberEntryAccessContext,
  type MemberDeltaPage,
  type MemberSnapshotPage,
  type MemberSyncItem,
} from './member-sync-api'
import { MemberSyncCacheQuotaError, type MemberSyncCache } from './member-sync-cache'
import { memberVaultStructure, useMemberSyncStore, type MemberIndexRecord } from './member-sync-store'
import { releaseKey } from '../../../shared/crypto/key-lifetime'
import { VaultKeyEpochRollbackError } from '../../../shared/crypto/vault-key-epoch-floor'

const CACHE_PAGE_ITEMS = 100
const PROJECTION_CHUNK_ITEMS = 25
const MAXIMUM_AEAD_CONCURRENCY = 4
const MAXIMUM_UNLOCKED_MEMBER_ENTRIES = 10_000

interface ProjectionBudget {
  count: number
}

class MemberSyncGenerationInvalidError extends Error {}

class MemberSyncProjectionLimitError extends Error {}

function isMemberSyncResourceLimitError(error: unknown): boolean {
  return error instanceof MemberSyncCacheQuotaError || error instanceof MemberSyncProjectionLimitError
}

class MemberVaultSyncFailure extends Error {
  readonly failureKind: 'metadata' | 'sync'
  readonly metadata?: MemberVaultMetadataV1

  constructor(failureKind: 'metadata' | 'sync', cause: unknown, metadata?: MemberVaultMetadataV1) {
    super(`Vault ${failureKind} synchronization failed`, { cause })
    this.failureKind = failureKind
    this.metadata = metadata
  }
}

export interface MemberSyncTransport {
  listVaults(signal?: AbortSignal): Promise<EncryptedVaultSummary[]>
  snapshot(vaultId: string, cursor: string | null, signal?: AbortSignal): ReturnType<typeof getMemberSnapshotPage>
  delta(vaultId: string, afterSequence: string | null, continuationCursor: string | null, signal?: AbortSignal): ReturnType<typeof getMemberDeltaPage>
}

const defaultTransport: MemberSyncTransport = {
  listVaults: listEncryptedVaults,
  snapshot: getMemberSnapshotPage,
  delta: getMemberDeltaPage,
}

function assertNotAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('Vault sync aborted', 'AbortError')
}

function compareSequence(left: string, right: string): number {
  const leftValue = BigInt(left)
  const rightValue = BigInt(right)
  return leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0
}

function isCacheCompatible(cached: EncryptedVaultSummary, current: EncryptedVaultSummary): boolean {
  return cached.memberVaultKey.wrappedVaultKey.descriptor.scope.organizationId
      === current.memberVaultKey.wrappedVaultKey.descriptor.scope.organizationId
    && cached.memberKeyGeneration === current.memberKeyGeneration
    && cached.currentKeyEpoch.vaultKeyVersion === current.currentKeyEpoch.vaultKeyVersion
}

function securityBinding(context: CurrentMemberEntryAccessContext): string {
  return JSON.stringify({
    contextVersion: context.contextVersion,
    principalId: context.principalId,
    organizationId: context.organizationId,
    organizationMembershipGeneration: context.organizationMembershipGeneration,
    vaultId: context.vaultId,
    memberId: context.memberId,
    memberKeyGeneration: context.memberKeyGeneration,
    vaultKeyVersion: context.vaultKeyVersion,
    memberRecipientKeyVersion: context.memberRecipientKeyVersion,
    memberRecipientKeyFingerprint: context.memberRecipientKeyFingerprint,
    offlinePolicy: context.offlinePolicy,
    offlinePolicyVersion: context.offlinePolicyVersion,
  })
}

function assertSamePageSecurityBinding(
  previous: CurrentMemberEntryAccessContext | null,
  current: CurrentMemberEntryAccessContext,
): CurrentMemberEntryAccessContext {
  if (previous && securityBinding(previous) !== securityBinding(current)) {
    throw new MemberSyncGenerationInvalidError('Vault Member sync security binding changed')
  }
  if (previous && Date.parse(current.notAfter) < Date.parse(previous.notAfter)) {
    throw new MemberSyncGenerationInvalidError('Vault Member sync lease moved backwards')
  }
  return current
}

function assertPageAuthority(
  page: MemberSnapshotPage | MemberDeltaPage,
  vault: EncryptedVaultSummary,
  userId: string,
): void {
  try {
    assertMemberSyncPageAuthority(page, vault, userId)
  } catch (error) {
    throw new MemberSyncGenerationInvalidError('Vault Member sync authority changed', { cause: error })
  }
}

function defaultYield(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function publishedEntryCount(): number {
  let count = 0
  for (const vault of useMemberSyncStore.getState().vaults.values()) count += vault.entries.size
  return count
}

export class MemberSyncEngine {
  private readonly cache: MemberSyncCache
  private readonly transport: MemberSyncTransport
  private readonly yieldControl: () => Promise<void>

  constructor(
    cache: MemberSyncCache,
    transport: MemberSyncTransport = defaultTransport,
    yieldControl: () => Promise<void> = defaultYield,
  ) {
    this.cache = cache
    this.transport = transport
    this.yieldControl = yieldControl
  }

  async synchronize(userId: string, memberPrivateKey: SecretKeyHandle, signal: AbortSignal): Promise<void> {
    const store = useMemberSyncStore.getState()
    store.begin()
    try {
      const vaults = await this.transport.listVaults(signal)
      assertNotAborted(signal)
      const declaredEntries = vaults.reduce((total, vault) => total + vault.entryCount, 0)
      if (!Number.isSafeInteger(declaredEntries) || declaredEntries > MAXIMUM_UNLOCKED_MEMBER_ENTRIES) {
        throw new MemberSyncProjectionLimitError('Vault Member index exceeds the supported unlocked entry budget')
      }
      const retainedVaultIds = new Set(vaults.map((vault) => vault.id))
      await this.cache.removeMissingVaults(userId, retainedVaultIds)
      useMemberSyncStore.getState().retainVaults(retainedVaultIds)
      let failures = 0
      const projectionBudget: ProjectionBudget = { count: publishedEntryCount() }
      for (const vault of vaults) {
        assertNotAborted(signal)
        projectionBudget.count -= useMemberSyncStore.getState().vaults.get(vault.id)?.entries.size ?? 0
        try {
          await this.synchronizeVault(userId, memberPrivateKey, vault, projectionBudget, signal)
        } catch (error) {
          if (signal.aborted) throw error
          if (isMemberSyncResourceLimitError(error)) throw error
          if (error instanceof MemberSyncAccessDeniedError) {
            await this.invalidateVaultGeneration(userId, vault.id)
            failures += 1
            projectionBudget.count = publishedEntryCount()
            continue
          }
          failures += 1
          if (error instanceof MemberVaultSyncFailure) {
            useMemberSyncStore.getState().failVault(vault, error.failureKind, error.metadata)
          } else {
            useMemberSyncStore.getState().failVault(vault, 'sync')
          }
          projectionBudget.count = publishedEntryCount()
        }
      }
      if (failures > 0) useMemberSyncStore.getState().fail()
      else useMemberSyncStore.getState().complete()
    } catch (error) {
      if (isMemberSyncResourceLimitError(error)) {
        try {
          await this.cache.removeUser(userId)
        } finally {
          useMemberSyncStore.getState().clear()
          useMemberSyncStore.getState().fail()
        }
      }
      if (error instanceof MemberSyncAccessDeniedError) {
        try {
          await this.cache.removeUser(userId)
        } finally {
          useMemberSyncStore.getState().clear()
          useMemberSyncStore.getState().fail()
        }
      }
      if (!signal.aborted) useMemberSyncStore.getState().fail()
      throw error
    }
  }

  private async synchronizeVault(
    userId: string,
    memberPrivateKey: SecretKeyHandle,
    vault: EncryptedVaultSummary,
    projectionBudget: ProjectionBudget,
    signal: AbortSignal,
  ): Promise<void> {
    const budgetBeforeVault = projectionBudget.count
    const organizationId = authenticatedOrganizationId()
    let vaultKey: SecretKeyHandle
    let metadata: MemberVaultMetadataV1
    try {
      const opened = await openVaultProjection({
        id: vault.id,
        organizationId,
        memberKeyGeneration: vault.memberKeyGeneration,
        metadataRevision: vault.metadataRevision,
        currentKeyEpoch: vault.currentKeyEpoch,
        memberVaultMetadata: vault.memberVaultMetadata,
        memberVaultKey: vault.memberVaultKey,
      }, memberKeyFor(memberPrivateKey), userId)
      vaultKey = opened.vaultKey
      metadata = opened.metadata
    } catch (error) {
      // A list read just before a rotation is only late: keep showing the Entries and let the next pass recover.
      throw new MemberVaultSyncFailure(error instanceof VaultKeyEpochRollbackError ? 'sync' : 'metadata', error)
    }
    try {
      assertNotAborted(signal)
      const cached = await this.cache.getActiveState(userId, vault.id)
      let cacheAuthorityMatches = false
      if (cached) {
        try {
          assertMemberSyncPageAuthority(cached.authority, vault, userId)
          cacheAuthorityMatches = true
        } catch {
          cacheAuthorityMatches = false
        }
      }
      const cacheIncompatible = cached && (!cacheAuthorityMatches || !isCacheCompatible(cached.vault, vault)
        || compareSequence(cached.appliedThroughSequence, vault.memberSequence) > 0)
      if (!cached || cacheIncompatible) {
        if (cacheIncompatible) await this.invalidateVaultGeneration(userId, vault.id)
        await this.rebuildSnapshot(userId, vault, vaultKey, metadata, projectionBudget, signal)
        return
      }
      const published = useMemberSyncStore.getState().vaults.get(vault.id)
      let entries: Map<string, MemberIndexRecord>
      if (published?.appliedThroughSequence === cached.appliedThroughSequence) {
        entries = new Map(published.entries)
        projectionBudget.count += entries.size
        if (projectionBudget.count > MAXIMUM_UNLOCKED_MEMBER_ENTRIES) {
          throw new MemberSyncProjectionLimitError('Vault Member index exceeds the supported unlocked entry budget')
        }
      } else {
        entries = await this.decryptCachedIndex(userId, vault, vaultKey, projectionBudget, signal)
      }
      try {
        await this.applyActiveDelta(
          userId,
          vault,
          vaultKey,
          metadata,
          entries,
          cached.appliedThroughSequence,
          cached.authority.accessContext,
          projectionBudget,
          signal,
        )
      } catch (error) {
        if (!(error instanceof MemberSyncResetRequiredError)
          && !(error instanceof MemberSyncGenerationInvalidError)) throw error
        projectionBudget.count = budgetBeforeVault
        await this.invalidateVaultGeneration(userId, vault.id)
        await this.rebuildSnapshot(userId, vault, vaultKey, metadata, projectionBudget, signal)
      }
    } catch (error) {
      projectionBudget.count = budgetBeforeVault
      if (error instanceof MemberSyncAccessDeniedError) throw error
      if (isMemberSyncResourceLimitError(error)) throw error
      if (error instanceof MemberVaultSyncFailure || signal.aborted) throw error
      throw new MemberVaultSyncFailure('sync', error, metadata)
    } finally {
      releaseKey(vaultKey)
    }
  }

  private async decryptCachedIndex(
    userId: string,
    vault: EncryptedVaultSummary,
    vaultKey: SecretKeyHandle,
    projectionBudget: ProjectionBudget,
    signal: AbortSignal,
  ): Promise<Map<string, MemberIndexRecord>> {
    const entries = new Map<string, MemberIndexRecord>()
    let afterEntryId: string | null = null
    do {
      assertNotAborted(signal)
      const page = await this.cache.readActiveItemPage(userId, vault.id, afterEntryId, CACHE_PAGE_ITEMS)
      await this.decryptAndApply(userId, page.items, entries, vault, vaultKey, projectionBudget, signal)
      afterEntryId = page.nextEntryId
    } while (afterEntryId)
    return entries
  }

  private async rebuildSnapshot(
    userId: string,
    vault: EncryptedVaultSummary,
    vaultKey: SecretKeyHandle,
    metadata: MemberVaultMetadataV1,
    projectionBudget: ProjectionBudget,
    signal: AbortSignal,
  ): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const budgetBeforeAttempt = projectionBudget.count
      try {
        await this.rebuildSnapshotAttempt(userId, vault, vaultKey, metadata, projectionBudget, signal)
        return
      } catch (error) {
        projectionBudget.count = budgetBeforeAttempt
        if (!(error instanceof MemberSyncResetRequiredError)
          && !(error instanceof MemberSyncGenerationInvalidError)) throw error
        await this.invalidateVaultGeneration(userId, vault.id)
        if (attempt === 1) throw error
      }
    }
  }

  private async rebuildSnapshotAttempt(
    userId: string,
    vault: EncryptedVaultSummary,
    vaultKey: SecretKeyHandle,
    metadata: MemberVaultMetadataV1,
    projectionBudget: ProjectionBudget,
    signal: AbortSignal,
  ): Promise<void> {
    const entries = new Map<string, MemberIndexRecord>()
    const namespace = randomUuid()
    let cursor: string | null = null
    let baseSequence: string | null = null
    const seenCursors = new Set<string>()
    let pageAuthority: CurrentMemberEntryAccessContext | null = null
    do {
      assertNotAborted(signal)
      const page = await this.transport.snapshot(vault.id, cursor, signal)
      assertPageAuthority(page, vault, userId)
      pageAuthority = assertSamePageSecurityBinding(pageAuthority, page.accessContext)
      if (baseSequence === null) {
        baseSequence = page.snapshotBaseSequence
        await this.cache.beginSnapshot(userId, vault, namespace, baseSequence)
      } else if (page.snapshotBaseSequence !== baseSequence) {
        throw new Error('Vault snapshot boundary changed between pages')
      }
      await this.cache.applySnapshotPage(userId, vault.id, namespace, page)
      await this.decryptAndApply(userId, page.items, entries, vault, vaultKey, projectionBudget, signal)
      if (page.nextCursor) {
        if (seenCursors.has(page.nextCursor)) throw new Error('Vault snapshot cursor did not make progress')
        seenCursors.add(page.nextCursor)
      }
      cursor = page.nextCursor
    } while (cursor)
    if (baseSequence === null) throw new Error('Vault snapshot returned no boundary')
    const appliedThrough = await this.applyPendingDelta(userId, vault, namespace, vaultKey, entries, baseSequence, projectionBudget, signal)
    await this.cache.completeSnapshot(userId, vault, namespace, appliedThrough)
    assertNotAborted(signal)
    this.publish(vault, metadata, entries, appliedThrough, 'ready')
  }

  private async applyPendingDelta(
    userId: string,
    vault: EncryptedVaultSummary,
    namespace: string,
    vaultKey: SecretKeyHandle,
    entries: Map<string, MemberIndexRecord>,
    afterSequence: string,
    projectionBudget: ProjectionBudget,
    signal: AbortSignal,
  ): Promise<string> {
    let appliedThrough = afterSequence
    let continuation: string | null = null
    let deltaUpperBound: string | null = null
    let pageAuthority: CurrentMemberEntryAccessContext | null = null
    do {
      assertNotAborted(signal)
      const page = await this.transport.delta(vault.id, continuation ? null : afterSequence, continuation, signal)
      assertPageAuthority(page, vault, userId)
      pageAuthority = assertSamePageSecurityBinding(pageAuthority, page.accessContext)
      deltaUpperBound = this.assertDeltaProgress(appliedThrough, deltaUpperBound, page)
      await this.cache.applyPendingDeltaPage(userId, vault.id, namespace, appliedThrough, page)
      await this.decryptAndApply(userId, page.items, entries, vault, vaultKey, projectionBudget, signal)
      appliedThrough = page.appliedThroughSequence
      continuation = page.continuationCursor
    } while (continuation)
    return appliedThrough
  }

  private async applyActiveDelta(
    userId: string,
    vault: EncryptedVaultSummary,
    vaultKey: SecretKeyHandle,
    metadata: MemberVaultMetadataV1,
    entries: Map<string, MemberIndexRecord>,
    afterSequence: string,
    expectedAuthority: CurrentMemberEntryAccessContext,
    projectionBudget: ProjectionBudget,
    signal: AbortSignal,
  ): Promise<void> {
    let appliedThrough = afterSequence
    let continuation: string | null = null
    let deltaUpperBound: string | null = null
    let pageAuthority: CurrentMemberEntryAccessContext | null = expectedAuthority
    do {
      assertNotAborted(signal)
      const page = await this.transport.delta(vault.id, continuation ? null : afterSequence, continuation, signal)
      assertPageAuthority(page, vault, userId)
      pageAuthority = assertSamePageSecurityBinding(pageAuthority, page.accessContext)
      deltaUpperBound = this.assertDeltaProgress(appliedThrough, deltaUpperBound, page)
      await this.cache.applyActiveDeltaPage(userId, vault, appliedThrough, page)
      await this.decryptAndApply(userId, page.items, entries, vault, vaultKey, projectionBudget, signal)
      appliedThrough = page.appliedThroughSequence
      continuation = page.continuationCursor
      assertNotAborted(signal)
      this.publish(vault, metadata, entries, appliedThrough, continuation ? 'syncing' : 'ready')
    } while (continuation)
  }

  private assertDeltaProgress(previousSequence: string, expectedUpperBound: string | null, page: MemberDeltaPage): string {
    if (expectedUpperBound !== null && page.deltaUpperBound !== expectedUpperBound) {
      throw new Error('Vault delta boundary changed between pages')
    }
    if (compareSequence(page.appliedThroughSequence, previousSequence) < 0
      || compareSequence(page.appliedThroughSequence, page.deltaUpperBound) > 0) {
      throw new Error('Vault delta sequence moved outside its stable boundary')
    }
    if (page.continuationCursor && page.appliedThroughSequence === previousSequence) {
      throw new Error('Vault delta continuation made no progress')
    }
    if (!page.continuationCursor && page.appliedThroughSequence !== page.deltaUpperBound) {
      throw new Error('Vault delta ended before its stable boundary')
    }
    return page.deltaUpperBound
  }

  private async invalidateVaultGeneration(userId: string, vaultId: string): Promise<void> {
    useMemberSyncStore.getState().resetVault(vaultId)
    try {
      await this.cache.removeVault(userId, vaultId)
    } finally {
      useMemberSyncStore.getState().removeVault(vaultId)
    }
  }

  private async decryptAndApply(
    userId: string,
    items: MemberSyncItem[],
    entries: Map<string, MemberIndexRecord>,
    vault: EncryptedVaultSummary,
    vaultKey: SecretKeyHandle,
    projectionBudget: ProjectionBudget,
    signal: AbortSignal,
  ): Promise<void> {
    for (let offset = 0; offset < items.length; offset += PROJECTION_CHUNK_ITEMS) {
      const chunk = items.slice(offset, offset + PROJECTION_CHUNK_ITEMS)
      const results = new Array<MemberIndexRecord | null>(chunk.length)
      let next = 0
      const workers = Array.from({ length: Math.min(MAXIMUM_AEAD_CONCURRENCY, chunk.length) }, async () => {
        while (next < chunk.length) {
          const index = next
          next += 1
          const item = chunk[index]
          if (item.kind === 'tombstone') {
            results[index] = null
            continue
          }
          try {
            const payload = await openMemberIndex(item.entryKey, item.memberIndex, vaultKey, {
              organizationId: authenticatedOrganizationId(),
              vaultId: vault.id,
              entryId: item.entryId,
              revision: item.memberIndexRevision,
            })
            results[index] = {
              entryId: item.entryId,
              state: item.state,
              updatedAt: item.updatedAt,
              currentRevision: item.currentRevision,
              memberIndexRevision: item.memberIndexRevision,
              currentKeyVersion: item.currentKeyVersion,
              payload,
              corrupt: false,
            }
          } catch (error) {
            if (signal.aborted) throw error
            results[index] = {
              entryId: item.entryId,
              state: item.state,
              updatedAt: item.updatedAt,
              currentRevision: item.currentRevision,
              memberIndexRevision: item.memberIndexRevision,
              currentKeyVersion: item.currentKeyVersion,
              payload: null,
              corrupt: true,
            }
          }
        }
      })
      await Promise.all(workers)
      assertNotAborted(signal)
      // An opened index proves the revision; a lower one later is an old copy that must not be sealed from.
      for (const result of results) {
        const type = result?.payload?.entryType
        if (result && (type === 'mcp' || type === 'key')) await this.cache.raiseRevisionFloor(userId, vault.id, result.entryId, result.currentRevision)
      }
      const sizeBeforeChunk = entries.size
      for (let index = 0; index < chunk.length; index += 1) {
        const item = chunk[index]
        const result = results[index]
        if (item.kind === 'tombstone') {
          entries.delete(item.entryId)
          continue
        }
        const current = entries.get(item.entryId)
        if (!current || compareSequence(current.memberIndexRevision, item.memberIndexRevision) <= 0) entries.set(item.entryId, result!)
      }
      const nextCount = projectionBudget.count + entries.size - sizeBeforeChunk
      if (nextCount > MAXIMUM_UNLOCKED_MEMBER_ENTRIES) {
        throw new MemberSyncProjectionLimitError('Vault Member index exceeds the supported unlocked entry budget')
      }
      projectionBudget.count = nextCount
      await this.yieldControl()
    }
  }

  private publish(
    vault: EncryptedVaultSummary,
    metadata: MemberVaultMetadataV1,
    entries: Map<string, MemberIndexRecord>,
    appliedThroughSequence: string,
    status: 'syncing' | 'ready',
  ): void {
    useMemberSyncStore.getState().publishVault({
      vaultId: vault.id,
      metadata,
      structure: memberVaultStructure(vault),
      entries: new Map(entries),
      appliedThroughSequence,
      status,
      failureKind: null,
    })
  }
}
