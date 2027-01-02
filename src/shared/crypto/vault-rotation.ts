import {
  buildAgentWrappedVaultKey, createAgentDiscoveryMaterial, createVaultProtocolPayload, encodeMemberVaultMetadata,
  ENVELOPE_PURPOSE, fromBase64, fromBase64Url, generateHybridVaultSigningKey, KEY_WRAPPER_PURPOSE, openCurrentMemberSecret,
  openEntryKey, openMemberIndex, openMemberVaultKeyHandle, openMemberVaultMetadata, openVaultAgentMessagePrivateKeyHandle,
  openVaultDerivedKey, openVaultSigningKey, RECIPIENT_KEY_KIND, resealCurrentCanonicalEntry, resealUnsupportedEntryForRotation, sealEntryKey,
  concatBytes, decodeUuid, decryptPresentationAsset, encodeU16, encodeU64, encodeUtf8, encryptPresentationAsset, pinSigningKey,
  PresentationAssetError, sealVaultDerivedEnvelope, sealVaultDerivedKey, sha256Digest, toBase64Url, verifyVaultObjectWithSuite, signVaultSigningKeyContinuity, toBase64, vaultSigningPublication,
  vaultSigningPublicKeyContract, verifyAgentWrappedVaultKey, wrapKeyForRecipient,
  type CanonicalJson, type EncryptedAssetMediaType, type EncryptedAssetScope,
  type AgentDiscoveryMaterial, type AgentWrappedVaultKeyContract, type CanonicalEntryEnvelopes, type DiscoveryAgent,
  type MemberKeyAuthority, type MemberVaultKeyEnvelopeContract, type SecretKeyHandle, type VaultEnvelopeContract,
  type VaultPublicKeyContract, type VaultSigningKey, type VaultSigningPublicKeyContract,
} from '@palladin/crypto'
import { randomUuid } from './random-uuid'
import { openMemberVaultKey } from './vault-protocol'

/** Organization and Vault from the authenticated session and the user's selection, never from an envelope. */
export interface RotationScope {
  organizationId: string
  vaultId: string
}

export interface RotationEpoch {
  vaultKeyVersion: number
  vdkVersion: number
  agentMessageKeyVersion: number
  manifestSigningKeyVersion: number
}

/** Which key families the authoritative rotation plan replaces, and the generations it moves between. */
export interface RotationPlan {
  scope: RotationScope
  memberId: string
  rotatesVaultKey: boolean
  rotatesVdk: boolean
  rotatesAgentMessage: boolean
  rotatesManifestSigning: boolean
  baseMemberKeyGeneration: number
  targetMemberKeyGeneration: number
  baseEpoch: RotationEpoch
  targetEpoch: RotationEpoch
}

type KeyEnvelope = VaultEnvelopeContract<{ wrappingVaultKeyVersion: number }>

/** Current key material a claim returns for the claimant. */
export interface CurrentRotationMaterial {
  memberVaultKey: MemberVaultKeyEnvelopeContract
  discoveryKey: KeyEnvelope
  vaultPrivateKeys: KeyEnvelope[]
  manifestSigningPublicKey: VaultSigningPublicKeyContract
  agentMessageKeySuiteId: string
}

export interface RotationKeys {
  vaultKey: SecretKeyHandle
  vdk: SecretKeyHandle
  agentMessagePrivateKey: SecretKeyHandle
  agentMessageKeySuiteId: string
  signing: VaultSigningKey
}

/**
 * The current and target keys of one Vault rotation. A family outside the plan
 * keeps its current handle as the target. Every handle stays in the core and
 * is freed exactly once by {@link RotationKeyring.free}.
 */
export interface RotationKeyring {
  current: RotationKeys
  target: RotationKeys
  agentMessagePublicKey: VaultPublicKeyContract | null
  manifestSigningPublicKey: VaultSigningPublicKeyContract | null
  manifestSigningContinuitySignature: string | null
  free(): void
}

export class RotationBindingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RotationBindingError'
  }
}

function nextRevision(revision: string): string {
  return (BigInt(revision) + 1n).toString()
}

function bound(condition: boolean, message: string): void {
  if (!condition) throw new RotationBindingError(message)
}

function privateKeyEnvelope(envelopes: KeyEnvelope[], purpose: number, keyVersion: number): KeyEnvelope {
  const envelope = envelopes.find((candidate) =>
    candidate.descriptor.purpose === purpose && candidate.descriptor.keyVersion === keyVersion)
  bound(envelope !== undefined, 'Vault key material is unavailable')
  return envelope!
}

function assertVaultScope(descriptor: { scope: { organizationId: string; vaultId: string } }, scope: RotationScope) {
  bound(descriptor.scope.organizationId === scope.organizationId && descriptor.scope.vaultId === scope.vaultId,
    'Envelope scope does not match the rotated Vault')
}

function freeAll(handles: Iterable<SecretKeyHandle | undefined>): void {
  for (const handle of new Set(handles)) handle?.free()
}

/**
 * Opens the claimant's current keys. The wrapper must bind the plan's Vault,
 * Member, base Vault-key version and base generation before it is opened.
 */
export async function openCurrentRotationKeys(
  plan: RotationPlan,
  material: CurrentRotationMaterial,
  memberKey: MemberKeyAuthority,
): Promise<RotationKeys> {
  const { scope, baseEpoch } = plan
  const wrapper = material.memberVaultKey.wrappedVaultKey.descriptor
  bound(wrapper.scope.organizationId === scope.organizationId && wrapper.scope.vaultId === scope.vaultId
    && wrapper.scope.memberId === plan.memberId && wrapper.wrappedKeyVersion === baseEpoch.vaultKeyVersion
    && wrapper.memberKeyGeneration === plan.baseMemberKeyGeneration, 'Member Vault key does not match the rotation base')
  const publication = vaultSigningPublication(material.manifestSigningPublicKey)
  bound(publication.keyVersion === baseEpoch.manifestSigningKeyVersion, 'Vault signing key does not match the rotation base')
  let vaultKey: SecretKeyHandle | undefined
  let vdk: SecretKeyHandle | undefined
  let agentMessagePrivateKey: SecretKeyHandle | undefined
  try {
    vaultKey = await openMemberVaultKey(material.memberVaultKey, memberKey)
    vdk = openVaultDerivedKey(material.discoveryKey, vaultKey, { ...scope, keyVersion: baseEpoch.vdkVersion }, 'vault-discovery-key')
    agentMessagePrivateKey = openVaultAgentMessagePrivateKeyHandle(
      privateKeyEnvelope(material.vaultPrivateKeys, ENVELOPE_PURPOSE.agentMessagePrivateByVk, baseEpoch.agentMessageKeyVersion),
      vaultKey, { ...scope, keyVersion: baseEpoch.agentMessageKeyVersion })
    const signingKey = openVaultSigningKey(
      privateKeyEnvelope(material.vaultPrivateKeys, ENVELOPE_PURPOSE.manifestPrivateByVk, baseEpoch.manifestSigningKeyVersion),
      vaultKey, { ...scope, keyVersion: baseEpoch.manifestSigningKeyVersion }, publication)
    return {
      vaultKey, vdk, agentMessagePrivateKey, agentMessageKeySuiteId: material.agentMessageKeySuiteId,
      signing: { publication, privateKey: signingKey },
    }
  } catch (error) {
    freeAll([vaultKey, vdk, agentMessagePrivateKey])
    throw error
  }
}

/**
 * Fresh target keys for the plan's families. The core generates a Vault,
 * Discovery and Agent Message key only through Vault creation, so a scratch
 * creation payload is opened locally and never leaves this function.
 */
export async function createRotationKeyring(
  plan: RotationPlan,
  current: RotationKeys,
  memberKey: MemberKeyAuthority,
): Promise<RotationKeyring> {
  const { scope, targetEpoch } = plan
  const created: SecretKeyHandle[] = []
  let signing: VaultSigningKey | undefined
  try {
    const fresh = plan.rotatesVaultKey || plan.rotatesVdk || plan.rotatesAgentMessage
      ? await createVaultProtocolPayload({
          ...scope, vaultId: randomUuid(), memberId: plan.memberId, memberKeyVersion: memberKey.keyVersion, memberKey,
          metadata: { schema: 'palladin.member-vault-metadata.v1', name: '-', description: null, icon: null, color: null, grantMode: 'granular' },
        })
      : null
    let freshVaultKey: SecretKeyHandle | undefined
    if (fresh) {
      freshVaultKey = await openMemberVaultKeyHandle(fresh.creatorVaultKey, memberKey)
      created.push(freshVaultKey)
    }
    const freshScope = fresh ? { organizationId: scope.organizationId, vaultId: fresh.vaultId, keyVersion: 1 } : null
    const vaultKey = plan.rotatesVaultKey ? freshVaultKey! : current.vaultKey
    let vdk = current.vdk
    if (plan.rotatesVdk) {
      vdk = openVaultDerivedKey(fresh!.discoveryKey, freshVaultKey!, freshScope!, 'vault-discovery-key')
      created.push(vdk)
    }
    let agentMessagePrivateKey = current.agentMessagePrivateKey
    let agentMessageKeySuiteId = current.agentMessageKeySuiteId
    let agentMessagePublicKey: VaultPublicKeyContract | null = null
    if (plan.rotatesAgentMessage) {
      agentMessagePrivateKey = openVaultAgentMessagePrivateKeyHandle(
        privateKeyEnvelope(fresh!.vaultPrivateKeys, ENVELOPE_PURPOSE.agentMessagePrivateByVk, 1), freshVaultKey!, freshScope!)
      created.push(agentMessagePrivateKey)
      agentMessagePublicKey = { ...fresh!.vaultAgentMessagePublicKey, keyVersion: targetEpoch.agentMessageKeyVersion }
      agentMessageKeySuiteId = agentMessagePublicKey.schemeId
    }
    if (!plan.rotatesVaultKey && freshVaultKey) {
      created.splice(created.indexOf(freshVaultKey), 1)
      freshVaultKey.free()
    }
    let manifestSigningPublicKey: VaultSigningPublicKeyContract | null = null
    let manifestSigningContinuitySignature: string | null = null
    if (plan.rotatesManifestSigning) {
      signing = await generateHybridVaultSigningKey(targetEpoch.manifestSigningKeyVersion)
      manifestSigningContinuitySignature = await signVaultSigningKeyContinuity(scope, current.signing, signing.publication)
      manifestSigningPublicKey = vaultSigningPublicKeyContract(signing.publication)
    }
    const target: RotationKeys = {
      vaultKey, vdk, agentMessagePrivateKey, agentMessageKeySuiteId, signing: signing ?? current.signing,
    }
    return {
      current, target, agentMessagePublicKey, manifestSigningPublicKey, manifestSigningContinuitySignature,
      free: () => freeAll([
        current.vaultKey, current.vdk, current.agentMessagePrivateKey, current.signing.privateKey,
        target.vaultKey, target.vdk, target.agentMessagePrivateKey, target.signing.privateKey,
      ]),
    }
  } catch (error) {
    freeAll([...created, signing?.privateKey])
    throw error
  }
}

export interface RotationRecipient {
  memberId: string
  recipientKeyVersion: number
  keySuiteId: string
  /** Canonical unpadded base64url, as the authenticated Member key directory publishes it. */
  publicKey: string
}

/** The target Vault key sealed to one remaining Member's published recipient key. */
export async function sealRotatedMemberVaultKey(
  keyring: RotationKeyring,
  plan: RotationPlan,
  recipient: RotationRecipient,
): Promise<MemberVaultKeyEnvelopeContract> {
  const version = plan.targetEpoch.vaultKeyVersion
  const wrappedVaultKey = await wrapKeyForRecipient(keyring.target.vaultKey, {
    keySuiteId: recipient.keySuiteId, keyKind: RECIPIENT_KEY_KIND.memberEncryption,
    keyVersion: recipient.recipientKeyVersion, publicKey: fromBase64Url(recipient.publicKey),
  }, {
    purpose: KEY_WRAPPER_PURPOSE.memberVaultKey,
    scope: { ...plan.scope, memberId: recipient.memberId },
    resourceRevision: String(version),
    wrappedKeyVersion: version,
    memberKeyGeneration: plan.targetMemberKeyGeneration,
  })
  return { wrappedVaultKey }
}

function rotatedKeyDescriptor(source: KeyEnvelope, plan: RotationPlan, keyVersion: number): KeyEnvelope['descriptor'] {
  assertVaultScope(source.descriptor, plan.scope)
  return {
    ...source.descriptor,
    resourceRevision: nextRevision(source.descriptor.resourceRevision),
    keyVersion,
    memberKeyGeneration: plan.targetMemberKeyGeneration,
    binding: { wrappingVaultKeyVersion: plan.targetEpoch.vaultKeyVersion },
  }
}

export interface RotatedKeyMaterial {
  discoveryKey: KeyEnvelope | null
  vaultPrivateKeys: KeyEnvelope[]
}

/**
 * Specialized key envelopes under the target Vault key. A Vault-key rotation
 * re-seals every family; otherwise only the rotated families are replaced.
 */
export function sealRotatedKeyMaterial(
  keyring: RotationKeyring,
  plan: RotationPlan,
  current: Pick<CurrentRotationMaterial, 'discoveryKey' | 'vaultPrivateKeys'>,
): RotatedKeyMaterial {
  const { targetEpoch, baseEpoch } = plan
  const all = plan.rotatesVaultKey
  const discoveryKey = all || plan.rotatesVdk
    ? sealVaultDerivedKey(keyring.target.vaultKey,
        rotatedKeyDescriptor(current.discoveryKey, plan, targetEpoch.vdkVersion), keyring.target.vdk)
    : null
  const vaultPrivateKeys: KeyEnvelope[] = []
  if (all || plan.rotatesAgentMessage) {
    const source = privateKeyEnvelope(current.vaultPrivateKeys, ENVELOPE_PURPOSE.agentMessagePrivateByVk, baseEpoch.agentMessageKeyVersion)
    vaultPrivateKeys.push(sealVaultDerivedKey(keyring.target.vaultKey,
      rotatedKeyDescriptor(source, plan, targetEpoch.agentMessageKeyVersion), keyring.target.agentMessagePrivateKey))
  }
  if (all || plan.rotatesManifestSigning) {
    const source = privateKeyEnvelope(current.vaultPrivateKeys, ENVELOPE_PURPOSE.manifestPrivateByVk, baseEpoch.manifestSigningKeyVersion)
    vaultPrivateKeys.push(sealVaultDerivedKey(keyring.target.vaultKey,
      rotatedKeyDescriptor(source, plan, targetEpoch.manifestSigningKeyVersion), keyring.target.signing.privateKey))
  }
  return { discoveryKey, vaultPrivateKeys }
}

/** The current Vault the claimant reads, as the authenticated Vault detail returns it. */
export interface RotationVaultProjection {
  id: string
  organizationId: string
  metadataRevision: string
  memberKeyGeneration: number
  currentKeyEpoch: { vaultKeyVersion: number }
  memberVaultMetadata: VaultEnvelopeContract<Record<string, never>>
  memberVaultKey: MemberVaultKeyEnvelopeContract
}

/** Member Vault metadata re-encrypted for the target generation at the next metadata revision. */
export async function sealRotatedVaultMetadata(
  keyring: RotationKeyring,
  plan: RotationPlan,
  vault: RotationVaultProjection,
): Promise<VaultEnvelopeContract<Record<string, never>>> {
  bound(vault.id === plan.scope.vaultId && vault.organizationId === plan.scope.organizationId
    && vault.memberKeyGeneration === plan.baseMemberKeyGeneration
    && vault.currentKeyEpoch.vaultKeyVersion === plan.baseEpoch.vaultKeyVersion, 'Vault does not match the rotation base')
  const metadata = await openMemberVaultMetadata(vault, keyring.current.vaultKey)
  return sealVaultDerivedEnvelope(keyring.target.vaultKey, {
    ...vault.memberVaultMetadata.descriptor,
    resourceRevision: nextRevision(vault.memberVaultMetadata.descriptor.resourceRevision),
    keyVersion: plan.targetEpoch.vaultKeyVersion,
    memberKeyGeneration: plan.targetMemberKeyGeneration,
  }, encodeMemberVaultMetadata(metadata))
}

type EntryKeyEnvelope = VaultEnvelopeContract<{ wrappingVaultKeyVersion: number }>

function entryCoordinates(plan: RotationPlan, envelope: EntryKeyEnvelope) {
  assertVaultScope(envelope.descriptor, plan.scope)
  const entryId = (envelope.descriptor.scope as { entryId?: string | null }).entryId
  bound(typeof entryId === 'string', 'Entry key has no Entry scope')
  return { ...plan.scope, entryId: entryId! }
}

/** A retained historical Entry key re-wrapped under the target Vault key; the Entry DEK is unchanged. */
export function rewrapEntryKey(keyring: RotationKeyring, plan: RotationPlan, source: EntryKeyEnvelope): EntryKeyEnvelope {
  const dek = openEntryKey(source, keyring.current.vaultKey, entryCoordinates(plan, source))
  try {
    return sealEntryKey(keyring.target.vaultKey, {
      ...source.descriptor,
      resourceRevision: nextRevision(source.descriptor.resourceRevision),
      memberKeyGeneration: plan.targetMemberKeyGeneration,
      binding: { wrappingVaultKeyVersion: plan.targetEpoch.vaultKeyVersion },
    }, dek)
  } finally {
    dek.free()
  }
}

export interface RotationEntryHead {
  entryId: string
  currentRevision: string
  currentKeyVersion: number
  memberIndex: VaultEnvelopeContract<Record<string, never>>
  memberSecret: VaultEnvelopeContract<{ operation: 1 | 2 | 3 | 4 | 5 }>
}

/** The current AgentDiscovery of an Entry, as the rotation source returns it. */
export interface RotationEntryDiscovery {
  sourceRevision: string
  envelope: VaultEnvelopeContract<Record<string, never>>
}

/**
 * Re-encrypts one current Entry head for the target generation at its unchanged
 * revision and key version under its existing Entry DEK, so earlier revisions that
 * share that key version stay readable. The returned Entry key is that DEK
 * re-wrapped under the target Vault key. An Entry of a type this client does not
 * know is resealed byte for byte by the core without being read.
 */
export async function reencryptEntryHead(
  keyring: RotationKeyring,
  plan: RotationPlan,
  head: RotationEntryHead,
  currentEntryKey: EntryKeyEnvelope,
  discovery: RotationEntryDiscovery | null,
): Promise<CanonicalEntryEnvelopes> {
  const coordinates = entryCoordinates(plan, currentEntryKey)
  bound(coordinates.entryId === head.entryId && currentEntryKey.descriptor.keyVersion === head.currentKeyVersion,
    'Entry key does not match the current Entry head')
  const expected = { ...coordinates, revision: head.currentRevision }
  const target = {
    ...coordinates,
    revision: head.currentRevision,
    entryKeyRevision: nextRevision(currentEntryKey.descriptor.resourceRevision),
    entryKeyVersion: head.currentKeyVersion,
    // The backend keeps the MemberIndex of a head at the Entry's current revision.
    memberIndexRevision: head.currentRevision,
    agentDiscoveryRevision: discovery?.sourceRevision ?? head.currentRevision,
    vaultKeyVersion: plan.targetEpoch.vaultKeyVersion,
    vdkVersion: plan.targetEpoch.vdkVersion,
    memberKeyGeneration: plan.targetMemberKeyGeneration,
  }
  const index = await openMemberIndex(currentEntryKey, head.memberIndex, keyring.current.vaultKey, expected)
  if (index.entryType === 'unsupported') {
    return resealUnsupportedEntryForRotation(target, {
      entryKey: currentEntryKey, memberIndex: head.memberIndex, memberSecret: head.memberSecret,
      revision: head.currentRevision, memberIndexRevision: head.currentRevision,
      agentDiscovery: discovery?.envelope ?? null, agentDiscoveryRevision: discovery?.sourceRevision,
    }, {
      current: { vaultKey: keyring.current.vaultKey, vaultDiscoveryKey: keyring.current.vdk },
      target: { vaultKey: keyring.target.vaultKey, vaultDiscoveryKey: keyring.target.vdk },
    })
  }
  const secret = await openCurrentMemberSecret(currentEntryKey, head.memberSecret, keyring.current.vaultKey, expected)
  const dek = openEntryKey(currentEntryKey, keyring.current.vaultKey, coordinates)
  try {
    return await resealCurrentCanonicalEntry(target, secret, dek, keyring.target.vaultKey, keyring.target.vdk,
      head.memberSecret.descriptor.binding.operation)
  } finally {
    dek.free()
  }
}

/** Discovery provisioning for one active Agent under the target VDK, Agent Message and signing keys. */
export function createRotatedAgentDiscovery(
  keyring: RotationKeyring,
  plan: RotationPlan,
  agent: DiscoveryAgent,
): Promise<AgentDiscoveryMaterial> {
  return createAgentDiscoveryMaterial(agent, plan.scope, {
    vdkVersion: plan.targetEpoch.vdkVersion,
    agentMessageKeyVersion: plan.targetEpoch.agentMessageKeyVersion,
  }, {
    vdk: keyring.target.vdk,
    agentMessagePrivateKey: keyring.target.agentMessagePrivateKey,
    agentMessageKeySuiteId: keyring.target.agentMessageKeySuiteId,
    manifestSigning: keyring.target.signing,
  })
}

export interface RotationFullGrantRecipient {
  grantId: string
  agentId: string
  agentAccessEpoch: number
  recipientKeyVersion: number
  keySuiteId: string
  /** Canonical unpadded base64url from the fenced rotation source. */
  publicKey: string
}

/** The target Vault key wrapped for one active FULL grant and signed with the target signing key. */
export function sealRotatedFullGrant(
  keyring: RotationKeyring,
  plan: RotationPlan,
  grant: RotationFullGrantRecipient,
): Promise<AgentWrappedVaultKeyContract> {
  return buildAgentWrappedVaultKey({
    vaultKey: keyring.target.vaultKey,
    ...plan.scope,
    grantId: grant.grantId,
    agentId: grant.agentId,
    agentAccessEpoch: grant.agentAccessEpoch,
    vaultKeyVersion: plan.targetEpoch.vaultKeyVersion,
    recipientAgentKeyVersion: grant.recipientKeyVersion,
    agentPublicKey: toBase64(fromBase64Url(grant.publicKey)),
    agentKeySuiteId: grant.keySuiteId,
    vaultSigning: keyring.target.signing,
  })
}

export type RotationAsset = Pick<EncryptedAssetScope, 'assetId' | 'target' | 'entryId'> & {
  mediaType: EncryptedAssetMediaType
  /** Set when the icon is keyed by this version of its Entry key instead of the Vault key. */
  entryKeyVersion?: number
}

function assetScope(plan: RotationPlan, asset: RotationAsset, epoch: 'base' | 'target'): EncryptedAssetScope {
  return {
    ...plan.scope, assetId: asset.assetId, target: asset.target, ...(asset.entryId ? { entryId: asset.entryId } : {}),
    keyVersion: asset.entryKeyVersion ?? plan[`${epoch}Epoch`].vaultKeyVersion,
    memberKeyGeneration: plan[`${epoch}MemberKeyGeneration`],
  }
}

const EMPTY_ICON = fromBase64('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNgAAIAAAUAAen63NgAAAAASUVORK5CYII=')

/** Opens the icon, or returns `null` when this key is not the one it was sealed with. */
function openAsset(scope: EncryptedAssetScope, ciphertext: Uint8Array, key: SecretKeyHandle): Uint8Array | null {
  try {
    return decryptPresentationAsset(ciphertext, scope, key).bytes
  } catch (error) {
    if (error instanceof PresentationAssetError) return null
    throw error
  }
}

/**
 * One icon re-encrypted for the target generation under its stable id and with
 * the kind of key it already used: web seals every icon with the Vault key,
 * mobile an Entry icon with the Entry DEK. The commit needs every icon, so one
 * that no retained key opens is replaced by an empty image; the backend keeps
 * the superseded ciphertext in its rotation backup.
 */
export function reencryptRotationAsset(
  keyring: RotationKeyring,
  plan: RotationPlan,
  source: RotationAsset,
  ciphertext: Uint8Array,
  entryKeys: readonly EntryKeyEnvelope[],
): { asset: RotationAsset; ciphertext: Uint8Array } {
  const seal = (asset: RotationAsset, plaintext: Uint8Array, key: SecretKeyHandle) => {
    try {
      return { asset, ciphertext: encryptPresentationAsset(plaintext, asset.mediaType, assetScope(plan, asset, 'target'), key).ciphertext }
    } finally {
      plaintext.fill(0)
    }
  }
  const byVaultKey = openAsset(assetScope(plan, source, 'base'), ciphertext, keyring.current.vaultKey)
  if (byVaultKey) return seal(source, byVaultKey, keyring.target.vaultKey)
  for (const envelope of entryKeys) {
    const asset = { ...source, entryKeyVersion: envelope.descriptor.keyVersion }
    const dek = openEntryKey(envelope, keyring.current.vaultKey, entryCoordinates(plan, envelope))
    try {
      const plaintext = openAsset(assetScope(plan, asset, 'base'), ciphertext, dek)
      if (plaintext) return seal(asset, plaintext, dek)
    } finally {
      dek.free()
    }
  }
  return seal({ ...source, mediaType: 'image/png' }, EMPTY_ICON.slice(), keyring.target.vaultKey)
}

export interface PreparedItemDigestInput {
  kindCode: number
  subjectId: string
  subjectVersion: string
  payload: Uint8Array
}

const PREPARED_SET_DOMAIN = 'PLDNV2DG:ROTATION-PREPARED-SET:'

/** One record of the prepared-set digest, with its canonical (kind, subject, version) sort position. */
export function preparedItemRecord({ kindCode, subjectId, subjectVersion, payload }: PreparedItemDigestInput): Uint8Array {
  return concatBytes(encodeU16(kindCode), decodeUuid(subjectId), encodeU64(subjectVersion), sha256Digest(payload))
}

/**
 * `preparedSetDigest` of the commit: the records are fixed-width big-endian, so byte order is the
 * backend's canonical item order. An integrity check of what was read back, not a proof of origin.
 */
export function preparedSetDigest(records: readonly Uint8Array[]): string {
  const ordered = [...records].sort((left, right) => {
    const at = left.findIndex((byte, index) => byte !== right[index])
    return at < 0 ? 0 : left[at] - right[at]
  })
  return toBase64Url(sha256Digest(concatBytes(encodeUtf8(PREPARED_SET_DOMAIN), ...ordered, encodeU64(BigInt(ordered.length)))))
}

/**
 * Trial-opens the prepared set the server stored, before commit: each target
 * envelope must open with the target keys for the plan's coordinates. It
 * detects client and transport faults; it is not a proof for anyone else.
 */
export const rotationTrialOpen = {
  async ownMemberVaultKey(keyring: RotationKeyring, envelope: MemberVaultKeyEnvelopeContract, memberKey: MemberKeyAuthority) {
    const opened = await openMemberVaultKeyHandle(envelope, memberKey)
    try {
      bound(opened.matches(keyring.target.vaultKey), 'Target Member Vault key does not open the target key')
    } finally {
      opened.free()
    }
  },

  keyMaterial(keyring: RotationKeyring, plan: RotationPlan, envelope: KeyEnvelope) {
    const { scope, targetEpoch } = plan
    const { vaultKey, vdk, agentMessagePrivateKey, signing } = keyring.target
    const open = (): [SecretKeyHandle, SecretKeyHandle] => {
      switch (envelope.descriptor.purpose) {
        case ENVELOPE_PURPOSE.vaultDiscoveryKeyByVk:
          return [openVaultDerivedKey(envelope, vaultKey, { ...scope, keyVersion: targetEpoch.vdkVersion }, 'vault-discovery-key'), vdk]
        case ENVELOPE_PURPOSE.agentMessagePrivateByVk:
          return [openVaultAgentMessagePrivateKeyHandle(envelope, vaultKey,
            { ...scope, keyVersion: targetEpoch.agentMessageKeyVersion }), agentMessagePrivateKey]
        default:
          return [openVaultSigningKey(envelope, vaultKey,
            { ...scope, keyVersion: targetEpoch.manifestSigningKeyVersion }, signing.publication), signing.privateKey]
      }
    }
    const [opened, expected] = open()
    try {
      bound(opened.matches(expected), 'Target Vault key material does not open the target key')
    } finally {
      opened.free()
    }
  },

  async vaultMetadata(
    keyring: RotationKeyring,
    plan: RotationPlan,
    envelope: VaultEnvelopeContract<Record<string, never>>,
  ) {
    await openMemberVaultMetadata({
      id: plan.scope.vaultId, organizationId: plan.scope.organizationId,
      metadataRevision: envelope.descriptor.resourceRevision, memberKeyGeneration: plan.targetMemberKeyGeneration,
      currentKeyEpoch: { vaultKeyVersion: plan.targetEpoch.vaultKeyVersion }, memberVaultMetadata: envelope,
      // Metadata opens with the key handle alone; the projection type only carries the wrapper along.
      memberVaultKey: undefined as never,
    }, keyring.target.vaultKey)
  },

  entryKey(keyring: RotationKeyring, plan: RotationPlan, envelope: EntryKeyEnvelope) {
    openEntryKey(envelope, keyring.target.vaultKey, entryCoordinates(plan, envelope)).free()
  },

  async entryHead(
    keyring: RotationKeyring,
    plan: RotationPlan,
    head: { entryId: string; revision: string },
    envelopes: Omit<CanonicalEntryEnvelopes, 'agentDiscovery'>,
  ) {
    const expected = { ...plan.scope, ...head }
    const index = await openMemberIndex(envelopes.entryKey, envelopes.memberIndex, keyring.target.vaultKey, expected)
    // This client cannot parse the MemberSecret of an unknown type; the read-back digest already binds it.
    if (index.entryType !== 'unsupported') {
      await openCurrentMemberSecret(envelopes.entryKey, envelopes.memberSecret, keyring.target.vaultKey, expected)
    }
  },

  fullGrant(keyring: RotationKeyring, wrapper: AgentWrappedVaultKeyContract) {
    return verifyAgentWrappedVaultKey(keyring.target.signing.publication, wrapper)
  },

  agentManifest(keyring: RotationKeyring, manifest: Record<string, unknown>) {
    const { signature, ...unsigned } = manifest
    const publication = keyring.target.signing.publication
    return verifyVaultObjectWithSuite({
      pinned: pinSigningKey(publication), publication, signatureSuiteId: String(manifest.signatureSuiteId),
      domainPrefix: 'PLDNV2SIG:VAULT-MANIFEST:', unsignedObject: unsigned as CanonicalJson, signature: String(signature),
    })
  },

  asset(keyring: RotationKeyring, plan: RotationPlan, asset: RotationAsset, ciphertext: Uint8Array, entryKey: EntryKeyEnvelope | undefined) {
    const dek = asset.entryKeyVersion === undefined ? null
      : openEntryKey(entryKey!, keyring.target.vaultKey, entryCoordinates(plan, entryKey!))
    try {
      decryptPresentationAsset(ciphertext, assetScope(plan, asset, 'target'), dek ?? keyring.target.vaultKey).bytes.fill(0)
    } finally {
      dek?.free()
    }
  },
}

/** Whether the pending seed a renewed claim returned is the one this keyring produced. */
export function ownsRotationSeed(keyring: RotationKeyring, plan: RotationPlan, pendingDiscoveryKey: KeyEnvelope | null): boolean {
  if (!pendingDiscoveryKey) return false
  try {
    openVaultDerivedKey(pendingDiscoveryKey, keyring.target.vaultKey,
      { ...plan.scope, keyVersion: plan.targetEpoch.vdkVersion }, 'vault-discovery-key').free()
    return true
  } catch {
    return false
  }
}

/**
 * After commit, the Vault's current Member wrapper must open to the target key
 * and its metadata and (when present) one Entry index must open through the
 * ordinary read path.
 */
export async function checkCommittedRotation(
  plan: RotationPlan,
  preparedMemberVaultKey: MemberVaultKeyEnvelopeContract,
  vault: RotationVaultProjection & { currentKeyEpoch: RotationEpoch },
  memberKey: MemberKeyAuthority,
  entry: { entryId: string; memberIndexRevision: string; entryKey: EntryKeyEnvelope; memberIndex: VaultEnvelopeContract<Record<string, never>> } | null,
): Promise<void> {
  const epoch = vault.currentKeyEpoch
  bound(vault.memberKeyGeneration === plan.targetMemberKeyGeneration
    && epoch.vaultKeyVersion === plan.targetEpoch.vaultKeyVersion && epoch.vdkVersion === plan.targetEpoch.vdkVersion
    && epoch.agentMessageKeyVersion === plan.targetEpoch.agentMessageKeyVersion
    && epoch.manifestSigningKeyVersion === plan.targetEpoch.manifestSigningKeyVersion, 'Vault did not switch to the target keys')
  // The prepared wrapper was opened and matched to the target key before commit.
  bound(vault.memberVaultKey.wrappedVaultKey.encodedSealedKeyPackage === preparedMemberVaultKey.wrappedVaultKey.encodedSealedKeyPackage,
    'Committed Member Vault key is not the one this client prepared')
  const vaultKey = await openMemberVaultKey(vault.memberVaultKey, memberKey)
  try {
    await openMemberVaultMetadata(vault, vaultKey)
    if (entry) {
      await openMemberIndex(entry.entryKey, entry.memberIndex, vaultKey,
        { ...plan.scope, entryId: entry.entryId, revision: entry.memberIndexRevision })
    }
  } finally {
    vaultKey.free()
  }
}
