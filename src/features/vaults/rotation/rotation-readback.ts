import { z } from 'zod'
import {
  canonicalizeVaultJson, decodeBase64Url, encodeUtf8, type CanonicalEntryEnvelopes, type CanonicalJson, type MemberKeyAuthority,
  type MemberVaultKeyEnvelopeContract, type VaultEnvelopeContract,
} from '@palladin/crypto'
import { sha256Base64Url } from '../../../shared/crypto/digest'
import {
  preparedItemRecord, preparedSetDigest, rotationTrialOpen, type RotationAsset, type RotationKeyring, type RotationPlan,
} from '../../../shared/crypto/vault-rotation'
import { downloadAssetCiphertext } from '../assets/encrypted-asset-api'
import { agentWrappedVaultKeySchema, discoveryEnvelopeSchema } from '../signing-key-migration/migration-api'
import {
  agentDiscoveryEnvelopeSchema, memberIndexEnvelopeSchema, memberSecretEnvelopeSchema, vaultEntryKeyEnvelopeSchema,
} from '../sync/entry-envelope-schema'
import {
  memberVaultKeyEnvelopeSchema, memberVaultMetadataEnvelopeSchema, vaultDiscoveryKeyEnvelopeSchema, vaultPrivateKeyEnvelopeSchema,
} from '../sync/vault-key-material-schema'
import {
  getRotationPreparedItems, type RotationBatch, type RotationFence, type RotationPreparedItem, type RotationPreparedItemCursor,
} from './rotation-api'

const KIND = {
  vaultMetadata: 1, memberVaultKey: 2, entryKey: 3, entryDiscovery: 4, agentDiscovery: 5,
  vaultKeyMaterial: 6, trustAnchor: 7, agentWrappedVaultKey: 8, entryMemberHead: 9, asset: 10,
} as const
const KEY_MATERIAL = { discoveryKey: 1, agentMessagePrivateKey: 2, manifestSigningPrivateKey: 3 } as const
const TRUST_ANCHOR = { agentMessage: 1, manifestSigning: 2 } as const

// The stored payload names enum values and writes absent fields as null; these are the same wire schemas as the sources.
const storedPayload = {
  [KIND.vaultMetadata]: memberVaultMetadataEnvelopeSchema,
  [KIND.memberVaultKey]: memberVaultKeyEnvelopeSchema,
  [KIND.entryKey]: vaultEntryKeyEnvelopeSchema,
  [KIND.entryDiscovery]: agentDiscoveryEnvelopeSchema,
  [KIND.agentDiscovery]: z.object({
    agentId: z.string(), envelope: discoveryEnvelopeSchema, manifest: z.record(z.string(), z.unknown()),
  }),
  [KIND.vaultKeyMaterial]: z.union([vaultDiscoveryKeyEnvelopeSchema, vaultPrivateKeyEnvelopeSchema]),
  [KIND.trustAnchor]: z.record(z.string(), z.unknown()),
  [KIND.agentWrappedVaultKey]: agentWrappedVaultKeySchema,
  [KIND.entryMemberHead]: z.object({
    sourceRevision: z.string(), memberIndex: memberIndexEnvelopeSchema, memberSecret: memberSecretEnvelopeSchema,
  }),
  [KIND.asset]: z.object({ assetId: z.string(), ciphertextLength: z.number(), ciphertextSha256: z.string() }),
} as const

type Envelope = VaultEnvelopeContract<{ wrappingVaultKeyVersion: number }>

/** The stored set differs from what this client sent, or does not open with the target keys. */
export class PreparedSetMismatchError extends Error {
  constructor() {
    super('Prepared rotation set does not match the uploaded material')
    this.name = 'PreparedSetMismatchError'
  }
}

function withoutAbsent(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutAbsent)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== null && item !== undefined)
    .map(([key, item]) => [key, withoutAbsent(item)]))
}

const fingerprint = (value: unknown) => sha256Base64Url(encodeUtf8(canonicalizeVaultJson(withoutAbsent(value) as CanonicalJson)))
const itemKey = (kind: number, subjectId: string, version: number | string = 0) => `${kind}:${subjectId}:${version}`
const entryIdOf = (envelope: { descriptor: { scope: unknown } }) => (envelope.descriptor.scope as { entryId: string }).entryId

/** Digests of everything one attempt uploaded, keyed as the server keys its prepared items. */
export class SentItems {
  private readonly digests = new Map<string, string>()
  private readonly assets = new Map<string, RotationAsset>()
  private readonly vaultId: string
  constructor(vaultId: string) {
    this.vaultId = vaultId
  }

  get size() { return this.digests.size }
  digest(key: string) { return this.digests.get(key) }
  asset(assetId: string) { return this.assets.get(assetId) }

  recordAsset(asset: RotationAsset, ciphertextLength: number, ciphertextSha256: string): void {
    this.assets.set(asset.assetId, asset)
    this.set(KIND.asset, asset.assetId, 0, { assetId: asset.assetId, ciphertextLength, ciphertextSha256 })
  }

  record(batch: RotationBatch): void {
    const { vaultId } = this
    if (batch.memberVaultMetadata) this.set(KIND.vaultMetadata, vaultId, 0, batch.memberVaultMetadata)
    for (const item of (batch.memberVaultKeys ?? []) as MemberVaultKeyEnvelopeContract[]) {
      this.set(KIND.memberVaultKey, item.wrappedVaultKey.descriptor.scope.memberId!, 0, item)
    }
    for (const item of (batch.entryKeys ?? []) as Envelope[]) this.set(KIND.entryKey, entryIdOf(item), item.descriptor.keyVersion, item)
    for (const { envelope } of (batch.entryDiscoveries ?? []) as { envelope: Envelope }[]) {
      this.set(KIND.entryDiscovery, entryIdOf(envelope), 0, envelope)
    }
    for (const item of batch.agentDiscoveries ?? []) this.set(KIND.agentDiscovery, item.agentId, 0, item)
    if (batch.discoveryKey) this.set(KIND.vaultKeyMaterial, vaultId, KEY_MATERIAL.discoveryKey, batch.discoveryKey)
    for (const item of (batch.vaultPrivateKeys ?? []) as Envelope[]) {
      this.set(KIND.vaultKeyMaterial, vaultId,
        item.descriptor.purpose === 3 ? KEY_MATERIAL.agentMessagePrivateKey : KEY_MATERIAL.manifestSigningPrivateKey, item)
    }
    if (batch.vaultAgentMessagePublicKey) this.set(KIND.trustAnchor, vaultId, TRUST_ANCHOR.agentMessage, batch.vaultAgentMessagePublicKey)
    if (batch.vaultManifestSigningPublicKey) {
      this.set(KIND.trustAnchor, vaultId, TRUST_ANCHOR.manifestSigning, {
        publicKey: batch.vaultManifestSigningPublicKey, continuitySignature: batch.vaultManifestSigningKeyContinuitySignature,
      })
    }
    for (const item of (batch.agentWrappedVaultKeys ?? []) as { wrappedVaultKey: { descriptor: { scope: { grantOrRequestId?: string } } } }[]) {
      this.set(KIND.agentWrappedVaultKey, item.wrappedVaultKey.descriptor.scope.grantOrRequestId!, 0, item)
    }
    for (const item of batch.entryMemberHeads ?? []) {
      this.set(KIND.entryMemberHead, entryIdOf(item.memberIndex as Envelope), 0, item)
    }
  }

  private set(kind: number, subjectId: string, version: number, value: unknown): void {
    this.digests.set(itemKey(kind, subjectId, version), fingerprint(value))
  }
}

interface ReadBackInput {
  fence: () => RotationFence
  renewIfDue: () => Promise<void>
  sent: SentItems
  plan: RotationPlan
  keyring: RotationKeyring
  memberKey: MemberKeyAuthority
}

/**
 * Reads the whole stored set back, compares each item with what was sent, opens
 * it with the target keys and returns the digest the commit must carry. Items
 * this attempt did not send belong to subjects that left the authoritative
 * sources since an earlier attempt; the commit prunes them after the digest check.
 */
export async function readBackPreparedSet(input: ReadBackInput): Promise<string> {
  const { sent, plan } = input
  const records: Uint8Array[] = []
  const entryKeys = new Map<string, Envelope>()
  let matched = 0
  let ownWrapper: MemberVaultKeyEnvelopeContract | null = null

  const open = async (item: RotationPreparedItem, parsed: unknown): Promise<void> => {
    const { keyring } = input
    switch (item.kindCode) {
      case KIND.vaultMetadata:
        return rotationTrialOpen.vaultMetadata(keyring, plan, parsed as VaultEnvelopeContract<Record<string, never>>)
      case KIND.memberVaultKey:
        if (item.subjectId !== plan.memberId) return
        ownWrapper = parsed as MemberVaultKeyEnvelopeContract
        return rotationTrialOpen.ownMemberVaultKey(keyring, ownWrapper, input.memberKey)
      case KIND.entryKey:
        entryKeys.set(itemKey(KIND.entryKey, item.subjectId, item.subjectVersion), parsed as Envelope)
        return rotationTrialOpen.entryKey(keyring, plan, parsed as Envelope)
      case KIND.agentDiscovery:
        return rotationTrialOpen.agentManifest(keyring, (parsed as { manifest: Record<string, unknown> }).manifest)
      case KIND.vaultKeyMaterial:
        return rotationTrialOpen.keyMaterial(keyring, plan, parsed as Envelope)
      case KIND.agentWrappedVaultKey:
        return rotationTrialOpen.fullGrant(keyring, parsed as Parameters<typeof rotationTrialOpen.fullGrant>[1])
      case KIND.entryMemberHead: {
        const head = parsed as Pick<CanonicalEntryEnvelopes, 'memberIndex' | 'memberSecret'> & { sourceRevision: string }
        const entryKey = entryKeys.get(itemKey(KIND.entryKey, item.subjectId, head.memberIndex.descriptor.keyVersion))
        if (!entryKey) throw new PreparedSetMismatchError()
        return rotationTrialOpen.entryHead(keyring, plan, { entryId: item.subjectId, revision: head.sourceRevision }, { ...head, entryKey })
      }
      case KIND.asset: {
        const stored = parsed as z.infer<(typeof storedPayload)[typeof KIND.asset]>
        if (!item.assetDownloadUrl) throw new PreparedSetMismatchError()
        const ciphertext = await downloadAssetCiphertext({ ...stored, downloadUrl: item.assetDownloadUrl }, input.fence().signal)
        const asset = sent.asset(item.subjectId)!
        rotationTrialOpen.asset(keyring, plan, asset, ciphertext,
          entryKeys.get(itemKey(KIND.entryKey, asset.entryId ?? '', asset.entryKeyVersion ?? '')))
      }
    }
  }

  let after: RotationPreparedItemCursor | null = null
  let pageSize = 100
  let more = true
  while (more) {
    await input.renewIfDue()
    const page = await getRotationPreparedItems(input.fence(), after, pageSize)
    // Icons come last. Their download links live for a minute, so each one gets its own page and lease renewal.
    const firstAsset = pageSize === 1 ? -1 : page.items.findIndex((item) => item.kindCode === KIND.asset)
    for (const item of firstAsset < 0 ? page.items : page.items.slice(0, firstAsset)) {
      const payload = decodeBase64Url(item.payload, 2 * 1024 * 1024)
      records.push(preparedItemRecord({ ...item, payload }))
      const expected = sent.digest(itemKey(item.kindCode, item.subjectId, item.subjectVersion))
      if (expected === undefined) continue
      const schema = storedPayload[item.kindCode as keyof typeof storedPayload]
      const parsed = schema.safeParse(JSON.parse(new TextDecoder().decode(payload)))
      if (!parsed.success || fingerprint(parsed.data) !== expected) throw new PreparedSetMismatchError()
      await open(item, parsed.data)
      matched += 1
    }
    if (firstAsset < 0) {
      after = page.next
      more = after !== null
    } else {
      pageSize = 1
      const last = page.items[firstAsset - 1]
      if (last) after = { kindCode: last.kindCode, subjectId: last.subjectId, subjectVersion: last.subjectVersion }
    }
  }
  if (matched !== sent.size || (plan.rotatesVaultKey && !ownWrapper)) throw new PreparedSetMismatchError()
  return preparedSetDigest(records)
}
