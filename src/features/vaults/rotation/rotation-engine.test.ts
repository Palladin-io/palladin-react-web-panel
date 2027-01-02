import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import {
  createVaultProtocolPayload, defaultCredentialAgentFieldAccess, generateRecipientKeyPairHandle, openEntryKey,
  openCurrentMemberSecret, openHistoricalMemberSecret, openMemberVaultKeyHandle, resealCurrentCanonicalEntry, openVaultDerivedKey, sealCurrentCanonicalEntry, toBase64,
  toBase64Url, verifyAgentWrappedVaultKey, vaultSigningPublication, type MemberSecretV1, type SecretKeyHandle,
  decryptPresentationAsset, encryptPresentationAsset,
} from '@palladin/crypto'
import { generateAgentKeyPair } from '@palladin/crypto-testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fixture from '../../../shared/crypto/fixtures/client-signing-keys-v1/fixture.json'
import type { RotationBatch } from './rotation-api'

const api = vi.hoisted(() => ({
  claimRotation: vi.fn(), commitRotation: vi.fn(), prepareRotationBatch: vi.fn(),
  getRotationPublicKeys: vi.fn(), getRotationMembers: vi.fn(), getRotationFullGrants: vi.fn(),
  getRotationEntryKeys: vi.fn(), getRotationEntryHeads: vi.fn(), getRotationDiscoveries: vi.fn(),
  getRotationAssets: vi.fn(), putRotationAsset: vi.fn(), getRotationPreparedItems: vi.fn(), downloadAssetCiphertext: vi.fn(),
  getAgentDiscoveryProvisioning: vi.fn(), getEncryptedVault: vi.fn(), getMemberSnapshotPage: vi.fn(),
}))
vi.mock('./rotation-api', async (actual) => ({ ...await actual<typeof import('./rotation-api')>(), ...api }))
vi.mock('../assets/encrypted-asset-api', async (actual) => ({
  ...await actual<typeof import('../assets/encrypted-asset-api')>(), downloadAssetCiphertext: api.downloadAssetCiphertext,
}))
vi.mock('../api/agent-discovery-api', async (actual) => ({
  ...await actual<typeof import('../api/agent-discovery-api')>(), getAgentDiscoveryProvisioning: api.getAgentDiscoveryProvisioning,
}))
vi.mock('../sync/member-sync-api', () => ({
  getEncryptedVault: api.getEncryptedVault, getMemberSnapshotPage: api.getMemberSnapshotPage,
}))

import { RotationHttpError } from './rotation-api'
import { rotateVault, type RotationStep } from './rotation-engine'
import { RotationUncheckedError } from './rotation-unchecked-error'
import { createRotationStore, ICON } from './__fixtures__/prepared-store'

const organizationId = '11111111-1111-4111-8111-111111111111'
const vaultId = '22222222-2222-4222-8222-222222222222'
const rotationId = '33333333-3333-4333-8333-333333333333'
const claimantId = '44444444-4444-4444-8444-444444444444'
const remainingId = '55555555-5555-4555-8555-555555555555'
const entryId = '66666666-6666-4666-8666-666666666666'
// Edited on mobile: both revisions share key version 1 and its DEK.
const sharedEntryId = '99999999-9999-4999-8999-999999999999'
const vaultIconId = 'a1111111-1111-4111-8111-111111111111'
const entryIconId = 'a2222222-2222-4222-8222-222222222222'
const mobileIconId = 'a4444444-4444-4444-8444-444444444444'
const brokenIconId = 'a3333333-3333-4333-8333-333333333333'
const agentId = '77777777-7777-4777-8777-777777777777'
const grantId = '88888888-8888-4888-8888-888888888888'
const epoch = (version: number) => ({
  vaultKeyVersion: version, vdkVersion: version, agentMessageKeyVersion: version, manifestSigningKeyVersion: version,
})
const rotation = {
  id: rotationId, vaultId, status: 'PendingClient', cause: 'ManualSecurityRotation',
  scope: ['VaultKey', 'Vdk', 'AgentMessage', 'ManifestSigning'],
  baseMemberKeyGeneration: 1, targetMemberKeyGeneration: 2, baseKeyEpoch: epoch(1), targetKeyEpoch: epoch(2),
  leaseOwnerId: null, leaseExpiresAt: null, triggeredBy: claimantId, triggeredAt: '2026-12-15T10:00:00Z',
  committedBy: null, committedAt: null, lastFailureCode: null, reasons: [],
}
const secret = (password: string): MemberSecretV1 => ({
  schema: 'palladin.member-secret.v1', memberLabel: 'Login', agentLabel: 'Login', discoverable: true,
  description: null, icon: null, color: null, agentFieldAccess: defaultCredentialAgentFieldAccess(),
  entryType: 'credential', content: { username: 'alice', password, url: null, urlDomain: null, totp: null, notes: null, customFields: [] },
} as MemberSecretV1)

type Store = ReturnType<typeof createRotationStore>
interface Fixture {
  store: Store
  claimant: { keySuiteId: string; keyVersion: number; privateKey: SecretKeyHandle }
  remaining: { keySuiteId: string; keyVersion: number; privateKey: SecretKeyHandle }
  oldDek: SecretKeyHandle
  headDek: SecretKeyHandle
  sharedHistory: { memberSecret: never }
  history: { memberSecret: never }
  batches: RotationBatch[]
  free(): void
}

async function backend(): Promise<Fixture> {
  const claimantPair = await generateRecipientKeyPairHandle()
  const remainingPair = await generateRecipientKeyPairHandle()
  const claimant = { keySuiteId: claimantPair.keySuiteId, keyVersion: 1, privateKey: claimantPair.privateKey }
  const remaining = { keySuiteId: remainingPair.keySuiteId, keyVersion: 1, privateKey: remainingPair.privateKey }
  const created = await createVaultProtocolPayload({
    organizationId, vaultId, memberId: claimantId, memberKeyVersion: 1, memberKey: claimant,
    metadata: { schema: 'palladin.member-vault-metadata.v1', name: 'Team', description: null, icon: null, color: null, grantMode: 'full' },
  })
  const vaultKey = await openMemberVaultKeyHandle(created.creatorVaultKey, claimant)
  const vdk = openVaultDerivedKey(created.discoveryKey, vaultKey, { organizationId, vaultId, keyVersion: 1 }, 'vault-discovery-key')
  const coordinates = { organizationId, vaultId, entryId, vaultKeyVersion: 1, vdkVersion: 1, memberKeyGeneration: 1 }
  const history = await sealCurrentCanonicalEntry({ ...coordinates, revision: '1' }, secret('old'), vaultKey, vdk, 1)
  const head = await sealCurrentCanonicalEntry({
    ...coordinates, revision: '2', entryKeyRevision: '1', entryKeyVersion: 2, memberIndexRevision: '2', agentDiscoveryRevision: '2',
  }, secret('new'), vaultKey, vdk, 2)
  const oldDek = openEntryKey(history.entryKey, vaultKey, { organizationId, vaultId, entryId })
  const headDek = openEntryKey(head.entryKey, vaultKey, { organizationId, vaultId, entryId })
  const sharedCoordinates = { ...coordinates, entryId: sharedEntryId }
  const sharedHistory = await sealCurrentCanonicalEntry({ ...sharedCoordinates, revision: '1' }, secret('mobile-old'), vaultKey, vdk, 1)
  const sharedDek = openEntryKey(sharedHistory.entryKey, vaultKey, { organizationId, vaultId, entryId: sharedEntryId })
  const sharedHead = await resealCurrentCanonicalEntry({
    ...sharedCoordinates, revision: '2', entryKeyRevision: '1', entryKeyVersion: 1, memberIndexRevision: '2', agentDiscoveryRevision: '2',
  }, secret('mobile-new'), sharedDek, vaultKey, vdk, 2)
  sharedDek.free()
  const asset = (assetId: string, keyVersion: number, target: 1 | 2) => encryptPresentationAsset(ICON, 'image/png', {
    organizationId, vaultId, assetId, target, ...(target === 2 ? { entryId } : {}), keyVersion, memberKeyGeneration: keyVersion,
  }, vaultKey).ciphertext
  const store = createRotationStore(vaultId)
  store.addAsset({ assetId: vaultIconId, target: 1, entryId: null }, asset(vaultIconId, 1, 1))
  store.addAsset({ assetId: entryIconId, target: 2, entryId }, asset(entryIconId, 1, 2))
  // Mobile keys an Entry icon with the Entry DEK of the version it was uploaded under.
  store.addAsset({ assetId: mobileIconId, target: 2, entryId }, encryptPresentationAsset(ICON, 'image/png', {
    organizationId, vaultId, assetId: mobileIconId, target: 2, entryId, keyVersion: 1, memberKeyGeneration: 1,
  }, oldDek).ciphertext)
  // Sealed for another generation: already unreadable before this rotation.
  store.addAsset({ assetId: brokenIconId, target: 1, entryId: null }, asset(brokenIconId, 7, 1))
  vdk.free()
  vaultKey.free()
  const agent = generateAgentKeyPair()
  const batches: RotationBatch[] = []
  const page = <T>(items: T[]) => ({ items, nextAfterId: null, nextAfterVersion: null })

  let claims = 0
  api.claimRotation.mockImplementation(async () => {
    claims += 1
    return {
      organizationId, rotation, fencingToken: `9999999${claims}-9999-4999-8999-999999999999`,
      currentMemberVaultKey: created.creatorVaultKey, currentDiscoveryKey: created.discoveryKey,
      currentVaultPrivateKeys: created.vaultPrivateKeys, pendingDiscoveryKey: null, preparedMaterialReset: true,
    }
  })
  api.getRotationPublicKeys.mockResolvedValue({
    vaultAgentMessageKeySuiteId: created.vaultAgentMessagePublicKey.schemeId,
    vaultManifestSigningPublicKey: created.vaultManifestSigningPublicKey,
  })
  // The removed Member is absent from the authoritative remaining-Member source.
  api.getRotationMembers.mockResolvedValue(page([
    { memberId: claimantId, recipientKeyVersion: 1, keySuiteId: claimantPair.keySuiteId, publicKey: toBase64Url(claimantPair.publicKey) },
    { memberId: remainingId, recipientKeyVersion: 1, keySuiteId: remainingPair.keySuiteId, publicKey: toBase64Url(remainingPair.publicKey) },
  ]))
  api.getRotationFullGrants.mockResolvedValue(page([{
    grantId, agentId, agentAccessEpoch: 1, recipientKeyVersion: 1, keySuiteId: agent.keySuiteId, publicKey: toBase64Url(agent.publicKey),
  }]))
  api.getRotationEntryKeys.mockResolvedValue(page([history.entryKey, head.entryKey, sharedHead.entryKey]))
  api.getRotationEntryHeads.mockResolvedValue(page([
    { entryId, currentRevision: '2', currentKeyVersion: 2, memberIndex: head.memberIndex, memberSecret: head.memberSecret },
    { entryId: sharedEntryId, currentRevision: '2', currentKeyVersion: 1, memberIndex: sharedHead.memberIndex, memberSecret: sharedHead.memberSecret },
  ]))
  api.getRotationDiscoveries.mockResolvedValue(page([
    { sourceRevision: '2', envelope: head.agentDiscovery },
    { sourceRevision: '2', envelope: sharedHead.agentDiscovery },
  ]))
  api.getAgentDiscoveryProvisioning.mockResolvedValue({ items: [{
    agentId, agentName: 'Build bot', encryptionPublicKey: toBase64(agent.publicKey), encryptionKeySuiteId: agent.keySuiteId,
    recipientKeyVersion: 1, status: 'current', manifestRevision: '3', agentSigningKey: fixture.agentKeySets.hybridCurrent.current,
  }], nextAfterId: null })
  api.prepareRotationBatch.mockImplementation(async (_fence: unknown, batch: RotationBatch) => { batches.push(batch); store.prepare(batch) })
  api.getRotationAssets.mockImplementation(async () => page(store.assets()))
  api.downloadAssetCiphertext.mockImplementation(async ({ downloadUrl }: { downloadUrl: string }) => store.download(downloadUrl))
  api.putRotationAsset.mockImplementation(async (_fence: unknown, id: string, ciphertext: string, sha: string) => store.putAsset(id, ciphertext, sha))
  api.getRotationPreparedItems.mockImplementation(async (_fence: unknown, after: never, size: number) => store.readBack(after, size))
  let committed = false
  api.commitRotation.mockImplementation(async (_fence: unknown, digest: string) => {
    committed = digest === store.digest()
    return committed
  })
  const prepared = <K extends keyof RotationBatch>(key: K) => batches.flatMap((batch) => {
    const value = batch[key]
    return value === undefined ? [] : Array.isArray(value) ? value : [value]
  })
  api.getEncryptedVault.mockImplementation(async () => {
    if (!committed) {
      return {
        id: vaultId, organizationId, memberKeyGeneration: 1, currentKeyEpoch: epoch(1), metadataRevision: '1',
        memberVaultMetadata: created.memberVaultMetadata, memberVaultKey: created.creatorVaultKey,
      }
    }
    const metadata = prepared('memberVaultMetadata').at(-1) as typeof created.memberVaultMetadata
    const wrappers = prepared('memberVaultKeys') as (typeof created.creatorVaultKey)[]
    return {
      id: vaultId, organizationId, memberKeyGeneration: 2, currentKeyEpoch: epoch(2),
      metadataRevision: metadata.descriptor.resourceRevision, memberVaultMetadata: metadata,
      memberVaultKey: wrappers.filter((wrapper) => wrapper.wrappedVaultKey.descriptor.scope.memberId === claimantId).at(-1)!,
    }
  })
  api.getMemberSnapshotPage.mockImplementation(async () => {
    const heads = prepared('entryMemberHeads') as { memberIndex: typeof head.memberIndex }[]
    const keys = prepared('entryKeys') as (typeof head.entryKey)[]
    return { items: [{
      kind: 'head', entryId, memberIndexRevision: '2',
      memberIndex: heads.filter((item) => item.memberIndex.descriptor.scope.entryId === entryId).at(-1)!.memberIndex,
      entryKey: keys.filter((key) => key.descriptor.scope.entryId === entryId && key.descriptor.keyVersion === 2).at(-1)!,
    }] }
  })

  return {
    store, claimant, remaining, oldDek, headDek, sharedHistory: sharedHistory as never, history: history as never, batches,
    free: () => { claimantPair.privateKey.free(); remainingPair.privateKey.free(); oldDek.free(); headDek.free() },
  }
}

function run(world: Fixture, onStep: (step: RotationStep) => void = () => undefined) {
  return rotateVault({
    organizationId, memberId: claimantId, memberKey: world.claimant, vaultId, rotationId,
    signal: new AbortController().signal, onStep,
  })
}

function preparedList<K extends keyof RotationBatch>(world: Fixture, key: K): NonNullable<RotationBatch[K]> {
  return world.batches.flatMap((batch) => (batch[key] as unknown[] | undefined) ?? []) as NonNullable<RotationBatch[K]>
}

describe('rotateVault', () => {
  let world: Fixture
  beforeEach(async () => {
    // Every test creates the same Vault ID anew at its first key epoch.
    globalThis.indexedDB = new IDBFactory()
    vi.clearAllMocks()
    world = await backend()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.spyOn(Date, 'now').mockRestore()
    world.free()
  })

  it('rotates every key family so the remaining Member opens the new Vault key and the removed principals get nothing', async () => {
    const steps: RotationStep[] = []
    await run(world, (step) => steps.push(step))

    expect(steps).toEqual(['prepare', 'verify', 'commit', 'check'])
    const wrappers = preparedList(world, 'memberVaultKeys') as { wrappedVaultKey: { descriptor: { scope: { memberId: string } } } }[]
    expect(wrappers.map((wrapper) => wrapper.wrappedVaultKey.descriptor.scope.memberId).sort()).toEqual([claimantId, remainingId])
    const own = await openMemberVaultKeyHandle(wrappers.find((w) => w.wrappedVaultKey.descriptor.scope.memberId === claimantId) as never, world.claimant)
    const other = await openMemberVaultKeyHandle(wrappers.find((w) => w.wrappedVaultKey.descriptor.scope.memberId === remainingId) as never, world.remaining)
    expect(other.matches(own)).toBe(true)

    const entryKeys = preparedList(world, 'entryKeys') as Parameters<typeof openEntryKey>[0][]
    const keyOf = (id: string, version: number) => entryKeys.find((key) =>
      key.descriptor.scope.entryId === id && key.descriptor.keyVersion === version)!
    const dek = openEntryKey(keyOf(entryId, 1), other, { organizationId, vaultId, entryId })
    expect(dek.matches(world.oldDek)).toBe(true)
    const currentDek = openEntryKey(keyOf(entryId, 2), other, { organizationId, vaultId, entryId })
    expect(currentDek.matches(world.headDek)).toBe(true)
    const head = (preparedList(world, 'entryMemberHeads') as { memberSecret: never }[])[0]
    await expect(openCurrentMemberSecret(keyOf(entryId, 2), head.memberSecret, other, { organizationId, vaultId, entryId, revision: '2' }))
      .resolves.toMatchObject({ content: { password: 'new' } })
    await expect(openHistoricalMemberSecret(keyOf(entryId, 1), world.history.memberSecret, other,
      { organizationId, vaultId, entryId, revision: '1' })).resolves.toMatchObject({ content: { password: 'old' } })
    expect(preparedList(world, 'entryDiscoveries')).toHaveLength(2)
    currentDek.free()

    const agents = preparedList(world, 'agentDiscoveries') as { envelope: { vdkVersion: number } }[]
    expect(agents.map((agent) => agent.envelope.vdkVersion)).toEqual([2])
    const signingAnchor = world.batches.find((batch) => batch.vaultManifestSigningPublicKey)!
    expect(signingAnchor.vaultManifestSigningKeyContinuitySignature).toEqual(expect.any(String))
    const [fullGrant] = preparedList(world, 'agentWrappedVaultKeys') as Parameters<typeof verifyAgentWrappedVaultKey>[1][]
    await expect(verifyAgentWrappedVaultKey(
      vaultSigningPublication(signingAnchor.vaultManifestSigningPublicKey as never), fullGrant)).resolves.toBeUndefined()
    dek.free(); own.free(); other.free()
  })

  it('re-claims and prepares again after a structural 409 reconciliation', async () => {
    api.commitRotation.mockResolvedValueOnce(false)

    await run(world)

    expect(api.claimRotation).toHaveBeenCalledTimes(2)
    expect(api.commitRotation).toHaveBeenCalledTimes(2)
  })

  it('restarts from a fresh claim when the lease fence is lost during preparation', async () => {
    api.prepareRotationBatch.mockRejectedValueOnce(new RotationHttpError(409))

    await run(world)

    expect(api.claimRotation).toHaveBeenCalledTimes(2)
    expect(api.commitRotation).toHaveBeenCalledTimes(1)
  })

  it('fails after bounded reconciliation attempts without committing', async () => {
    api.commitRotation.mockResolvedValue(false)

    await expect(run(world)).rejects.toThrow()
    expect(api.claimRotation).toHaveBeenCalledTimes(3)
  })

  const unchecked = async () => {
    const error = await run(world).then(() => null, (reason: unknown) => reason)
    expect(error).toBeInstanceOf(RotationUncheckedError)
    return (error as RotationUncheckedError).check
  }
  const check = (again: RotationUncheckedError['check']) => again(world.claimant, new AbortController().signal)

  it('reports a committed rotation it could not read back as unchecked and repeats only the check', async () => {
    api.getMemberSnapshotPage.mockRejectedValueOnce(new TypeError('offline'))

    const again = await unchecked()
    await check(again)

    expect(api.claimRotation).toHaveBeenCalledTimes(1)
    expect(api.commitRotation).toHaveBeenCalledTimes(1)
  })

  it('recognizes a commit whose response was lost', async () => {
    const commit = api.commitRotation.getMockImplementation()!
    api.commitRotation.mockImplementationOnce(async (...args: unknown[]) => { await commit(...args); throw new TypeError('connection reset') })

    await run(world)

    expect(api.commitRotation).toHaveBeenCalledTimes(1)
  })

  /** Runs the waits between re-reads without their real duration. */
  const settle = async <T,>(work: Promise<T>): Promise<T> => {
    let settled = false
    const done = work.finally(() => { settled = true })
    done.catch(() => undefined)
    while (!settled) await vi.advanceTimersByTimeAsync(500)
    return done
  }

  it('waits for a commit the server finishes after the client gave up', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const commit = api.commitRotation.getMockImplementation()!
    api.commitRotation.mockImplementationOnce(async (...args: unknown[]) => {
      setTimeout(() => { void commit(...args) }, 5_000)
      throw new TypeError('timed out')
    })

    await settle(run(world))

    expect(api.commitRotation).toHaveBeenCalledTimes(1)
    expect(api.claimRotation).toHaveBeenCalledTimes(1)
  })

  it('reports a commit that never reached the server as not rotated', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    api.commitRotation.mockRejectedValueOnce(new TypeError('offline'))

    await expect(settle(run(world))).rejects.toThrow('offline')
    expect(api.commitRotation).toHaveBeenCalledTimes(1)
  })

  it('renews the lease between slow icons and reads each one through its own fresh link', async () => {
    let now = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    let claimedAt = now
    const claim = api.claimRotation.getMockImplementation()!
    api.claimRotation.mockImplementation(async () => {
      const first = await claim()
      claimedAt = now
      const pendingDiscoveryKey = world.batches.find((batch) => batch.discoveryKey)?.discoveryKey
      return pendingDiscoveryKey ? { ...first, preparedMaterialReset: false, pendingDiscoveryKey } : first
    })
    const ages: number[] = []
    const put = api.putRotationAsset.getMockImplementation()!
    api.putRotationAsset.mockImplementation(async (...args: unknown[]) => { now += 59_000; ages.push(now - claimedAt); return put(...args) })
    const download = api.downloadAssetCiphertext.getMockImplementation()!
    api.downloadAssetCiphertext.mockImplementation(async (...args: unknown[]) => { now += 59_000; return download(...args) })

    await run(world)

    expect(ages).toHaveLength(4)
    expect(Math.max(...ages)).toBeLessThan(100_000)
    expect(api.commitRotation).toHaveBeenCalledExactlyOnceWith(expect.anything(), world.store.digest())
    const sizes = api.getRotationPreparedItems.mock.calls.map((call) => call[2] as number)
    expect(sizes.filter((size) => size === 1)).toHaveLength(5)
  })

  it('never accepts another Vault key in the repeated check', async () => {
    api.getMemberSnapshotPage.mockRejectedValueOnce(new TypeError('offline'))
    const again = await unchecked()
    const read = api.getEncryptedVault.getMockImplementation()!
    api.getEncryptedVault.mockImplementationOnce(async () => {
      const vault = await read()
      return { ...vault, memberVaultKey: (preparedList(world, 'memberVaultKeys') as unknown[]).at(-1) }
    })

    await expect(check(again)).rejects.toMatchObject({
      name: 'RotationUncheckedError', cause: { message: 'Committed Member Vault key is not the one this client prepared' },
    })
  })

  it('refuses a claim for another organization before opening any key', async () => {
    api.claimRotation.mockResolvedValueOnce({ ...await api.claimRotation(), organizationId: '99999999-9999-4999-8999-999999999999' })
    api.claimRotation.mockClear()

    await expect(run(world)).rejects.toThrow('Rotation claim does not match the requested Vault')
    expect(api.prepareRotationBatch).not.toHaveBeenCalled()
  })

  it('refuses to open a Member wrapper that does not bind the claimed base generation', async () => {
    const claim = await api.claimRotation()
    api.claimRotation.mockClear()
    api.claimRotation.mockResolvedValue({ ...claim, rotation: { ...rotation, baseMemberKeyGeneration: 2, targetMemberKeyGeneration: 3 } })

    await expect(run(world)).rejects.toThrow('Member Vault key does not match the rotation base')
    expect(api.prepareRotationBatch).not.toHaveBeenCalled()
  })

  it('keeps a revision that shares the current key version readable (mobile edits reuse the Entry key)', async () => {
    await run(world)

    const wrappers = preparedList(world, 'memberVaultKeys') as { wrappedVaultKey: { descriptor: { scope: { memberId: string } } } }[]
    const vaultKey = await openMemberVaultKeyHandle(
      wrappers.find((w) => w.wrappedVaultKey.descriptor.scope.memberId === claimantId) as never, world.claimant)
    const entryKeys = preparedList(world, 'entryKeys') as Parameters<typeof openEntryKey>[0][]
    const shared = entryKeys.filter((key) => key.descriptor.scope.entryId === sharedEntryId)
    expect(shared.map((key) => key.descriptor.keyVersion)).toEqual([1])
    const heads = preparedList(world, 'entryMemberHeads') as { memberSecret: never; memberIndex: { descriptor: { scope: { entryId: string } } } }[]
    const sharedHead = heads.find((item) => item.memberIndex.descriptor.scope.entryId === sharedEntryId)!
    const expected = { organizationId, vaultId, entryId: sharedEntryId }
    await expect(openCurrentMemberSecret(shared[0], sharedHead.memberSecret, vaultKey, { ...expected, revision: '2' }))
      .resolves.toMatchObject({ content: { password: 'mobile-new' } })
    await expect(openHistoricalMemberSecret(shared[0], world.sharedHistory.memberSecret, vaultKey, { ...expected, revision: '1' }))
      .resolves.toMatchObject({ content: { password: 'mobile-old' } })
    vaultKey.free()
  })

  async function rotatedVaultKey() {
    const wrappers = preparedList(world, 'memberVaultKeys') as { wrappedVaultKey: { descriptor: { scope: { memberId: string } } } }[]
    return openMemberVaultKeyHandle(wrappers.find((w) => w.wrappedVaultKey.descriptor.scope.memberId === claimantId) as never, world.claimant)
  }

  it('re-encrypts custom icons under their stable ids with the kind of key each already used', async () => {
    await run(world)

    const vaultKey = await rotatedVaultKey()
    const scope = { organizationId, vaultId, keyVersion: 2, memberKeyGeneration: 2 }
    expect(decryptPresentationAsset(world.store.pendingAsset(vaultIconId), { ...scope, assetId: vaultIconId, target: 1 }, vaultKey).bytes).toEqual(ICON)
    expect(decryptPresentationAsset(world.store.pendingAsset(entryIconId), { ...scope, assetId: entryIconId, target: 2, entryId }, vaultKey).bytes).toEqual(ICON)
    expect(decryptPresentationAsset(world.store.pendingAsset(mobileIconId),
      { ...scope, assetId: mobileIconId, target: 2, entryId, keyVersion: 1 }, world.oldDek).bytes).toEqual(ICON)
    vaultKey.free()
  })

  it('replaces an icon no key opens with an empty one, so it cannot block the rotation', async () => {
    await run(world)

    const vaultKey = await rotatedVaultKey()
    const placeholder = decryptPresentationAsset(world.store.pendingAsset(brokenIconId),
      { organizationId, vaultId, assetId: brokenIconId, target: 1, keyVersion: 2, memberKeyGeneration: 2 }, vaultKey)
    expect(placeholder.mediaType).toBe('image/png')
    vaultKey.free()
  })

  it('rotates without an icon that was deleted while its replacement was uploading', async () => {
    const put = api.putRotationAsset.getMockImplementation()!
    api.putRotationAsset.mockImplementation(async (...args: unknown[]) => {
      if (args[1] === entryIconId) throw new RotationHttpError(404)
      return put(...args)
    })

    await run(world)

    expect(api.commitRotation).toHaveBeenCalledExactlyOnceWith(expect.anything(), world.store.digest())
    expect(world.store.pendingAsset(vaultIconId)).toBeDefined()
  })

  it('reads the stored set back in pages and commits exactly its digest', async () => {
    world.store.pageSize = 3
    await run(world)

    expect(api.getRotationPreparedItems.mock.calls.length).toBeGreaterThan(3)
    expect(api.commitRotation).toHaveBeenCalledExactlyOnceWith(expect.anything(), world.store.digest())
  })

  it.each([
    ['an item differs from what was sent', (store: Store) => store.corrupt(3)],
    ['an uploaded item is missing', (store: Store) => store.drop(9)],
    ['a stored icon was altered', (store: Store) => store.corrupt(10)],
  ])('prepares again instead of committing when %s', async (_name, damage) => {
    api.getRotationPreparedItems.mockImplementationOnce(async () => { damage(world.store); return world.store.readBack(null, 100) })

    await run(world)

    expect(api.claimRotation).toHaveBeenCalledTimes(2)
    expect(api.commitRotation).toHaveBeenCalledTimes(1)
  })

  it('keeps the current keys when the stored set never matches', async () => {
    api.getRotationPreparedItems.mockImplementation(async (_fence: unknown, after: never, size: number) => { world.store.corrupt(1); return world.store.readBack(after, size) })

    await expect(run(world)).rejects.toThrow('Prepared rotation set does not match the uploaded material')
    expect(api.claimRotation).toHaveBeenCalledTimes(3)
    expect(api.commitRotation).not.toHaveBeenCalled()
  })

  it('binds leftovers of vanished subjects into the digest without opening them', async () => {
    world.store.leaveBehind(3, 'b1111111-1111-4111-8111-111111111111', '1')

    await run(world)

    expect(api.claimRotation).toHaveBeenCalledTimes(1)
    expect(api.commitRotation).toHaveBeenCalledTimes(1)
  })
})
