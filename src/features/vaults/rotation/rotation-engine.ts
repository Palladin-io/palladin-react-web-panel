import { AgentSigningKeyUnavailableError, encodeBase64Url, KeyWrapperError, type MemberKeyAuthority, type MemberVaultKeyEnvelopeContract } from '@palladin/crypto'
import { sha256Base64Url } from '../../../shared/crypto/digest'
import {
  checkCommittedRotation, createRotatedAgentDiscovery, createRotationKeyring, openCurrentRotationKeys,
  ownsRotationSeed, reencryptEntryHead, reencryptRotationAsset, rewrapEntryKey, sealRotatedFullGrant, sealRotatedKeyMaterial,
  sealRotatedMemberVaultKey, sealRotatedVaultMetadata, RotationBindingError,
  type RotationKeyring, type RotationPlan,
} from '../../../shared/crypto/vault-rotation'
import { downloadAssetCiphertext } from '../assets/encrypted-asset-api'
import { getAgentDiscoveryProvisioning } from '../api/agent-discovery-api'
import { getEncryptedVault, getMemberSnapshotPage } from '../sync/member-sync-api'
import {
  claimRotation, commitRotation, getRotationAssets, getRotationDiscoveries, getRotationEntryHeads, getRotationEntryKeys,
  getRotationFullGrants, getRotationMembers, getRotationPublicKeys, prepareRotationBatch, putRotationAsset, RotationHttpError,
  type RotationBatch, type RotationClaim, type RotationEntryKey, type RotationMemberSource, type VaultRotation,
} from './rotation-api'
import { PreparedSetMismatchError, readBackPreparedSet, SentItems } from './rotation-readback'
import { RotationUncheckedError, type RotationCheck } from './rotation-unchecked-error'

export { RotationUncheckedError } from './rotation-unchecked-error'

export type RotationStep = 'prepare' | 'verify' | 'commit' | 'check'

export interface RotateVaultInput {
  organizationId: string
  memberId: string
  memberKey: MemberKeyAuthority
  vaultId: string
  rotationId: string
  signal: AbortSignal
  onStep: (step: RotationStep) => void
}

// The backend checks the 120 s lease when an upload ends, so a 60 s request must not start late in it.
const LEASE_RENEW_AFTER_MS = 30_000
const MAXIMUM_ATTEMPTS = 3
const MAXIMUM_BATCH_ITEMS = 100
// Complete Member heads carry MemberSecret ciphertext; the backend pages them by ten.
const ENTRY_HEAD_BATCH_WEIGHT = 10

/** The rotation changed under this client (fence, plan, seed or coverage); a fresh claim restarts it. */
class RotationRestart extends Error {
  constructor() {
    super('Vault rotation must restart from a fresh claim')
    this.name = 'RotationRestart'
  }
}

function planOf(rotation: VaultRotation, input: RotateVaultInput): RotationPlan {
  const scope = new Set(rotation.scope)
  return {
    scope: { organizationId: input.organizationId, vaultId: input.vaultId },
    memberId: input.memberId,
    rotatesVaultKey: scope.has('VaultKey'),
    rotatesVdk: scope.has('Vdk'),
    rotatesAgentMessage: scope.has('AgentMessage'),
    rotatesManifestSigning: scope.has('ManifestSigning'),
    baseMemberKeyGeneration: rotation.baseMemberKeyGeneration,
    targetMemberKeyGeneration: rotation.targetMemberKeyGeneration,
    baseEpoch: rotation.baseKeyEpoch,
    targetEpoch: rotation.targetKeyEpoch,
  }
}

function samePlan(left: RotationPlan, right: RotationPlan): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

/** The claim must belong to the authenticated organization and the Vault and rotation the user chose. */
function assertClaim(claim: RotationClaim, input: RotateVaultInput): void {
  if (claim.organizationId !== input.organizationId || claim.rotation.vaultId !== input.vaultId
    || claim.rotation.id !== input.rotationId) {
    throw new RotationBindingError('Rotation claim does not match the requested Vault')
  }
}

class RotationLease {
  private claimedAt = Date.now()
  private claim: RotationClaim
  private readonly input: RotateVaultInput
  private readonly plan: RotationPlan
  private readonly keyring: RotationKeyring
  seedUploaded = false
  /** This Member's wrapper that becomes current with the commit. */
  ownWrapper: MemberVaultKeyEnvelopeContract
  readonly sent: SentItems
  constructor(claim: RotationClaim, input: RotateVaultInput, plan: RotationPlan, keyring: RotationKeyring) {
    this.claim = claim
    this.input = input
    this.plan = plan
    this.keyring = keyring
    this.sent = new SentItems(input.vaultId)
    this.ownWrapper = claim.currentMemberVaultKey
  }

  get fence() {
    return {
      vaultId: this.input.vaultId, rotationId: this.input.rotationId,
      fencingToken: this.claim.fencingToken, signal: this.input.signal,
    }
  }

  /** Re-claims before the 120 s lease ends; a changed plan or a seed this client did not upload restarts. */
  async renewIfDue(): Promise<void> {
    this.input.signal.throwIfAborted()
    if (Date.now() - this.claimedAt < LEASE_RENEW_AFTER_MS) return
    const renewed = await claimRotation(this.input.vaultId, this.input.rotationId, this.input.signal)
    assertClaim(renewed, this.input)
    if (!samePlan(planOf(renewed.rotation, this.input), this.plan)) throw new RotationRestart()
    if (this.seedUploaded && (renewed.preparedMaterialReset
      || !ownsRotationSeed(this.keyring, this.plan, renewed.pendingDiscoveryKey))) {
      throw new RotationRestart()
    }
    this.claim = renewed
    this.claimedAt = Date.now()
  }
}

type ListKey = 'memberVaultKeys' | 'entryKeys' | 'entryMemberHeads' | 'entryDiscoveries' | 'agentDiscoveries'
  | 'agentWrappedVaultKeys'

/** Buffers prepared items and uploads bounded batches under a renewed fence. */
class BatchUploader {
  private pending: Partial<Record<ListKey, unknown[]>> = {}
  private count = 0
  private readonly lease: RotationLease
  constructor(lease: RotationLease) {
    this.lease = lease
  }

  async add<K extends ListKey>(key: K, item: NonNullable<RotationBatch[K]>[number]): Promise<void> {
    const list: unknown[] = this.pending[key] ?? []
    list.push(item)
    this.pending[key] = list
    this.count += key === 'entryMemberHeads' ? ENTRY_HEAD_BATCH_WEIGHT : 1
    if (this.count >= MAXIMUM_BATCH_ITEMS - ENTRY_HEAD_BATCH_WEIGHT) await this.flush()
  }

  async flush(): Promise<void> {
    if (this.count === 0) return
    const batch = this.pending as RotationBatch
    this.pending = {}
    this.count = 0
    await upload(this.lease, batch)
  }
}

async function upload(lease: RotationLease, batch: RotationBatch): Promise<void> {
  await lease.renewIfDue()
  await prepareRotationBatch(lease.fence, batch)
  lease.sent.record(batch)
}

async function collectPages<T, C>(
  read: (cursor: C | null) => Promise<{ items: T[]; next: C | null }>,
): Promise<T[]> {
  const items: T[] = []
  let cursor: C | null = null
  do {
    const page = await read(cursor)
    items.push(...page.items)
    cursor = page.next
  } while (cursor !== null)
  return items
}

const entryKeyId = (entryId: string, keyVersion: number) => `${entryId}:${keyVersion}`
const scopedEntryId = (key: RotationEntryKey) => key.descriptor.scope.entryId ?? ''

async function prepareRotation(
  lease: RotationLease,
  plan: RotationPlan,
  keyring: RotationKeyring,
  claim: RotationClaim,
  input: RotateVaultInput,
): Promise<void> {
  const fence = () => lease.fence
  const members = await collectPages<RotationMemberSource, string>(async (after) => {
    await lease.renewIfDue()
    const page = await getRotationMembers(fence(), after)
    return { items: page.items, next: page.nextAfterId }
  })
  const self = members.find((member) => member.memberId === input.memberId)
  if (plan.rotatesVaultKey && !self) throw new RotationBindingError('Claimant is not a remaining Vault Member')

  const material = sealRotatedKeyMaterial(keyring, plan, {
    discoveryKey: claim.currentDiscoveryKey, vaultPrivateKeys: claim.currentVaultPrivateKeys,
  })
  const ownWrapper = plan.rotatesVaultKey ? await sealRotatedMemberVaultKey(keyring, plan, self!) : null
  await upload(lease, {
    ...(ownWrapper ? { memberVaultKeys: [ownWrapper] } : {}),
    ...(material.discoveryKey ? { discoveryKey: material.discoveryKey } : {}),
    vaultPrivateKeys: material.vaultPrivateKeys,
    ...(keyring.agentMessagePublicKey ? { vaultAgentMessagePublicKey: keyring.agentMessagePublicKey } : {}),
    ...(keyring.manifestSigningPublicKey ? {
      vaultManifestSigningPublicKey: keyring.manifestSigningPublicKey,
      vaultManifestSigningKeyContinuitySignature: keyring.manifestSigningContinuitySignature!,
    } : {}),
  })
  if (ownWrapper) lease.ownWrapper = ownWrapper
  lease.seedUploaded = true

  const batches = new BatchUploader(lease)
  if (plan.rotatesVaultKey) {
    for (const member of members) {
      if (member.memberId !== input.memberId) await batches.add('memberVaultKeys', await sealRotatedMemberVaultKey(keyring, plan, member))
    }
    await batches.flush()
    const vault = await getEncryptedVault(input.vaultId, input.signal)
    await upload(lease, { memberVaultMetadata: await sealRotatedVaultMetadata(keyring, plan, vault) })
  }

  if (plan.rotatesVaultKey || plan.rotatesVdk) await prepareEntries(lease, plan, keyring, batches)

  if (plan.rotatesVdk || plan.rotatesAgentMessage || plan.rotatesManifestSigning) {
    let after: string | undefined
    do {
      await lease.renewIfDue()
      const page = await getAgentDiscoveryProvisioning(input.vaultId, after, input.signal)
      for (const agent of page.items) {
        try {
          const prepared = await createRotatedAgentDiscovery(keyring, plan, agent)
          await batches.add('agentDiscoveries', { agentId: agent.agentId, envelope: prepared.envelope, manifest: prepared.manifest })
        } catch (error) {
          // An Agent without an active-suite or signing key cannot receive Discovery; commit coverage decides.
          if (!(error instanceof KeyWrapperError && error.code === 'key-migration-pending')
            && !(error instanceof AgentSigningKeyUnavailableError)) throw error
        }
      }
      after = page.nextAfterId ?? undefined
    } while (after)
  }

  if (plan.rotatesVaultKey || plan.rotatesManifestSigning) {
    let after: string | null = null
    do {
      await lease.renewIfDue()
      const page = await getRotationFullGrants(fence(), after)
      for (const grant of page.items) {
        await batches.add('agentWrappedVaultKeys', await sealRotatedFullGrant(keyring, plan, grant))
      }
      after = page.nextAfterId
    } while (after)
  }
  await batches.flush()
}

/** Custom icons keep their ids; only the ciphertext behind them is replaced. */
async function prepareAssets(
  lease: RotationLease,
  plan: RotationPlan,
  keyring: RotationKeyring,
  entryKeys: readonly RotationEntryKey[],
): Promise<void> {
  let after: string | null = null
  do {
    await lease.renewIfDue()
    const page = await getRotationAssets(lease.fence, after)
    for (const { entryId, ...source } of page.items) {
      const { asset, ciphertext } = reencryptRotationAsset(keyring, plan, {
        assetId: source.assetId, target: source.target, mediaType: source.mediaType, ...(entryId ? { entryId } : {}),
      }, await downloadAssetCiphertext(source, lease.fence.signal), entryId ? entryKeys.filter((key) => scopedEntryId(key) === entryId) : [])
      const digest = sha256Base64Url(ciphertext)
      await lease.renewIfDue()
      try {
        await putRotationAsset(lease.fence, asset.assetId, encodeBase64Url(ciphertext), digest)
      } catch (error) {
        // The icon was deleted during the upload; commit still refuses if a live one is missing.
        if (error instanceof RotationHttpError && error.status === 404) continue
        throw error
      }
      lease.sent.recordAsset(asset, ciphertext.length, digest)
    }
    after = page.nextAfterId
  } while (after)
}

/**
 * Entry heads are re-encrypted at their unchanged revision; Discovery
 * projections ride along with their head. Every other retained Entry key is
 * re-wrapped under the target Vault key.
 */
async function prepareEntries(
  lease: RotationLease,
  plan: RotationPlan,
  keyring: RotationKeyring,
  batches: BatchUploader,
): Promise<void> {
  const fence = () => lease.fence
  const discoveryRevisions = new Map<string, string>()
  if (plan.rotatesVdk) {
    let after: string | null = null
    do {
      await lease.renewIfDue()
      const page = await getRotationDiscoveries(fence(), after)
      for (const item of page.items) discoveryRevisions.set(item.envelope.descriptor.scope.entryId ?? '', item.sourceRevision)
      after = page.nextAfterId
    } while (after)
  }
  const entryKeys = new Map<string, RotationEntryKey>()
  let afterId: string | null = null
  let afterVersion: number | null = null
  do {
    await lease.renewIfDue()
    const page = await getRotationEntryKeys(fence(), afterId, afterVersion)
    for (const key of page.items) entryKeys.set(entryKeyId(scopedEntryId(key), key.descriptor.keyVersion), key)
    afterId = page.nextAfterId
    afterVersion = page.nextAfterVersion
  } while (afterId)
  if (plan.rotatesVaultKey) await prepareAssets(lease, plan, keyring, [...entryKeys.values()])

  let after: string | null = null
  do {
    await lease.renewIfDue()
    const page = await getRotationEntryHeads(fence(), after)
    for (const head of page.items) {
      const discoveryRevision = discoveryRevisions.get(head.entryId) ?? null
      if (!plan.rotatesVaultKey && discoveryRevision === null) continue
      const currentKey = entryKeys.get(entryKeyId(head.entryId, head.currentKeyVersion))
      if (!currentKey) throw new RotationRestart()
      const sealed = await reencryptEntryHead(keyring, plan, head, currentKey, discoveryRevision)
      if (plan.rotatesVaultKey) {
        entryKeys.delete(entryKeyId(head.entryId, head.currentKeyVersion))
        await batches.add('entryKeys', sealed.entryKey)
        await batches.add('entryMemberHeads', {
          sourceRevision: head.currentRevision, memberIndex: sealed.memberIndex, memberSecret: sealed.memberSecret,
        })
      }
      if (discoveryRevision !== null) {
        if (!sealed.agentDiscovery) throw new RotationRestart()
        await batches.add('entryDiscoveries', { sourceRevision: discoveryRevision, envelope: sealed.agentDiscovery })
      }
    }
    after = page.nextAfterId
  } while (after)

  if (!plan.rotatesVaultKey) return
  for (const source of entryKeys.values()) {
    await batches.add('entryKeys', rewrapEntryKey(keyring, plan, source))
  }
}

async function checkCommitted(
  plan: RotationPlan, ownWrapper: MemberVaultKeyEnvelopeContract, memberKey: MemberKeyAuthority, signal: AbortSignal,
): Promise<void> {
  const { vaultId } = plan.scope
  const vault = await getEncryptedVault(vaultId, signal)
  const page = await getMemberSnapshotPage(vaultId, null, signal)
  const head = page.items.find((item) => item.kind === 'head')
  await checkCommittedRotation(plan, ownWrapper, vault, memberKey, head?.kind === 'head' ? {
    entryId: head.entryId, memberIndexRevision: head.memberIndexRevision, entryKey: head.entryKey, memberIndex: head.memberIndex,
  } : null)
}

// The server may still be committing when the client gives up: 1,000 Entries took 4 s.
const UNKNOWN_COMMIT_RECHECK_DELAYS_MS = [2_000, 4_000, 8_000]

/**
 * `commitError` is set when the commit's outcome is unknown. Only a Vault that
 * stays on its old keys through every re-read counts as not rotated.
 */
function committedCheck(plan: RotationPlan, ownWrapper: MemberVaultKeyEnvelopeContract, commitError: unknown): RotationCheck {
  const check: RotationCheck = async (memberKey, signal) => {
    for (const delay of commitError === null ? [null] : [...UNKNOWN_COMMIT_RECHECK_DELAYS_MS, null]) {
      try {
        return await checkCommitted(plan, ownWrapper, memberKey, signal)
      } catch (error) {
        if (commitError === null || !(error instanceof RotationBindingError)) throw new RotationUncheckedError(check, error)
      }
      if (delay !== null) await new Promise((resolve) => setTimeout(resolve, delay))
    }
    throw commitError
  }
  return check
}

/** Commits and returns `null`, or the error that left the outcome unknown; a definite refusal is thrown. */
async function commit(lease: RotationLease, digest: string): Promise<unknown> {
  let committed: boolean
  try {
    committed = await commitRotation(lease.fence, digest)
  } catch (error) {
    if (error instanceof RotationHttpError && error.status < 500) throw error
    return error
  }
  if (!committed) throw new RotationRestart()
  return null
}

async function attempt(input: RotateVaultInput): Promise<void> {
  const claim = await claimRotation(input.vaultId, input.rotationId, input.signal)
  assertClaim(claim, input)
  const plan = planOf(claim.rotation, input)
  const publicKeys = await getRotationPublicKeys({
    vaultId: input.vaultId, rotationId: input.rotationId, fencingToken: claim.fencingToken, signal: input.signal,
  })
  const current = await openCurrentRotationKeys(plan, {
    memberVaultKey: claim.currentMemberVaultKey,
    discoveryKey: claim.currentDiscoveryKey,
    vaultPrivateKeys: claim.currentVaultPrivateKeys,
    manifestSigningPublicKey: publicKeys.vaultManifestSigningPublicKey,
    agentMessageKeySuiteId: publicKeys.vaultAgentMessageKeySuiteId,
  }, input.memberKey)
  let keyring: RotationKeyring
  try {
    keyring = await createRotationKeyring(plan, current, input.memberKey)
  } catch (error) {
    for (const handle of new Set([current.vaultKey, current.vdk, current.agentMessagePrivateKey, current.signing.privateKey])) handle.free()
    throw error
  }
  try {
    const lease = new RotationLease(claim, input, plan, keyring)
    input.onStep('prepare')
    await prepareRotation(lease, plan, keyring, claim, input)
    input.onStep('verify')
    const digest = await readBackPreparedSet({
      fence: () => lease.fence, renewIfDue: () => lease.renewIfDue(), sent: lease.sent, plan, keyring, memberKey: input.memberKey,
    })
    input.onStep('commit')
    await lease.renewIfDue()
    const commitError = await commit(lease, digest)
    input.onStep('check')
    await committedCheck(plan, lease.ownWrapper, commitError)(input.memberKey, input.signal)
  } finally {
    keyring.free()
  }
}

/**
 * Runs one Vault's staged rotation to commit. A fence loss, a stored set that
 * differs from what was sent or a commit conflict restarts from a fresh claim with freshly generated target keys,
 * which replace every prepared item; after three attempts the Vault fails and
 * keeps its current keys. Once the commit may have happened it only rejects with
 * `RotationUncheckedError`, so nobody rotates again because of a failed read.
 */
export async function rotateVault(input: RotateVaultInput): Promise<void> {
  for (let attemptNumber = 1; ; attemptNumber += 1) {
    try {
      await attempt(input)
      return
    } catch (error) {
      const restart = error instanceof RotationRestart || error instanceof PreparedSetMismatchError
        || (error instanceof RotationHttpError && error.status === 409)
      if (!restart || attemptNumber >= MAXIMUM_ATTEMPTS) throw error
    }
  }
}
