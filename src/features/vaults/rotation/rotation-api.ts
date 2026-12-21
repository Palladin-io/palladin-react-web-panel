import { z } from 'zod'
import { api } from '../../../shared/api/client'
import { encryptedAssetMetadataSchema, LARGE_TRANSFER_TIMEOUT_MS } from '../assets/encrypted-asset-api'
import { readBoundedJson } from '../sync/member-sync-api'
import {
  agentDiscoveryEnvelopeSchema,
  memberIndexEnvelopeSchema,
  memberSecretEnvelopeSchema,
  vaultEntryKeyEnvelopeSchema,
} from '../sync/entry-envelope-schema'
import {
  canonicalU64Schema as u64,
  canonicalUuidSchema as uuid,
  memberVaultKeyEnvelopeSchema,
  u32Schema as u32,
  vaultDiscoveryKeyEnvelopeSchema,
  vaultPrivateKeyEnvelopeSchema,
} from '../sync/vault-key-material-schema'

const epochSchema = z.object({
  vaultKeyVersion: u32, vdkVersion: u32, agentMessageKeyVersion: u32, manifestSigningKeyVersion: u32,
})
const reasonSchema = z.object({
  principalType: z.string(), principalId: uuid, principalName: z.string().nullable(), occurredAt: z.string(),
})
// The plan's scope and epochs drive key transformation; status and reasons are server-owned presentation.
export const rotationSchema = z.object({
  id: uuid, vaultId: uuid, status: z.string(), cause: z.string(), scope: z.array(z.string()),
  baseMemberKeyGeneration: u32, targetMemberKeyGeneration: u32,
  baseKeyEpoch: epochSchema, targetKeyEpoch: epochSchema,
  leaseOwnerId: uuid.nullable(), leaseExpiresAt: z.string().nullable(),
  triggeredBy: uuid, triggeredAt: z.string(), committedBy: uuid.nullable(), committedAt: z.string().nullable(),
  lastFailureCode: z.string().nullable(), reasons: z.array(reasonSchema),
})
const claimSchema = z.object({
  organizationId: uuid, rotation: rotationSchema, fencingToken: uuid,
  currentMemberVaultKey: memberVaultKeyEnvelopeSchema,
  currentDiscoveryKey: vaultDiscoveryKeyEnvelopeSchema,
  currentVaultPrivateKeys: z.array(vaultPrivateKeyEnvelopeSchema).max(2),
  pendingDiscoveryKey: vaultDiscoveryKeyEnvelopeSchema.nullable(),
  preparedMaterialReset: z.boolean(),
})
const vaultPublicKeySchema = z.object({
  protocolVersion: z.number(), schemeId: z.string(), keyKind: z.literal('manifestSigning'),
  keyVersion: u32, encodedPublicKey: z.string().min(1), fingerprint: z.string().min(1),
})
const publicKeySourceSchema = z.object({
  vaultAgentMessageKeySuiteId: z.string().min(1),
  vaultManifestSigningPublicKey: vaultPublicKeySchema,
})
const memberSourceSchema = z.object({
  items: z.array(z.object({
    memberId: uuid, recipientKeyVersion: u32, keySuiteId: z.string().min(1), publicKey: z.string().min(1),
  })).max(100),
  nextAfterId: uuid.nullable(),
})
const fullGrantSourceSchema = z.object({
  items: z.array(z.object({
    grantId: uuid, agentId: uuid, agentAccessEpoch: u32, recipientKeyVersion: u32,
    keySuiteId: z.string().min(1), publicKey: z.string().min(1),
  })).max(100),
  nextAfterId: uuid.nullable(),
})
const entryKeySourceSchema = z.object({
  items: z.array(vaultEntryKeyEnvelopeSchema).max(100), nextAfterId: uuid.nullable(), nextAfterVersion: u32.nullable(),
})
const entryHeadSourceSchema = z.object({
  items: z.array(z.object({
    entryId: uuid, currentRevision: u64, currentKeyVersion: u32,
    memberIndex: memberIndexEnvelopeSchema, memberSecret: memberSecretEnvelopeSchema,
  })).max(10),
  nextAfterId: uuid.nullable(),
})
const discoverySourceSchema = z.object({
  items: z.array(z.object({ sourceRevision: u64, envelope: agentDiscoveryEnvelopeSchema })).max(100),
  nextAfterId: uuid.nullable(),
})

const assetSourceSchema = z.object({
  items: z.array(encryptedAssetMetadataSchema.extend({ downloadUrl: z.string().url() })).max(100),
  nextAfterId: uuid.nullable(),
})
const preparedItemSchema = z.object({
  kindCode: z.number().int().min(1).max(0xffff), subjectId: uuid, subjectVersion: u64,
  payload: z.string().min(1), assetDownloadUrl: z.string().url().nullable(),
})
const preparedItemCursorSchema = preparedItemSchema.pick({ kindCode: true, subjectId: true, subjectVersion: true })
const preparedItemPageSchema = z.object({
  items: z.array(preparedItemSchema).max(100), next: preparedItemCursorSchema.nullable(),
})

export type VaultRotation = z.infer<typeof rotationSchema>
export type RotationClaim = z.infer<typeof claimSchema>
export type RotationPublicKeySource = z.infer<typeof publicKeySourceSchema>
export type RotationMemberSource = z.infer<typeof memberSourceSchema>['items'][number]
export type RotationFullGrantSource = z.infer<typeof fullGrantSourceSchema>['items'][number]
export type RotationAssetSource = z.infer<typeof assetSourceSchema>['items'][number]
export type RotationPreparedItem = z.infer<typeof preparedItemSchema>
export type RotationPreparedItemCursor = z.infer<typeof preparedItemCursorSchema>
export type RotationEntryKey = z.infer<typeof vaultEntryKeyEnvelopeSchema>
export type RotationEntryHeadSource = z.infer<typeof entryHeadSourceSchema>['items'][number]
export type RotationDiscoverySource = z.infer<typeof discoverySourceSchema>['items'][number]

/** The same removal elsewhere: opaque counts and who can rotate, never which Vaults. */
export interface OtherVaultRotations {
  principalType: string
  principalId: string
  principalName: string | null
  pendingVaultCount: number
  rotatorMemberIds: string[]
  vaultsWithoutRotatorCount: number
}

export interface AgentOwnerReassignment {
  agentId: string
  newOwnerId: string
}

export interface MemberRemovalOwnedAgent {
  agentId: string
  name: string | null
  status: string
  /** Accesses this Agent loses with the chosen reassignments (contract v1.1). */
  revokedGrantCount?: number
}

/** What removing a member does; the backend computes it with the same rules as the removal itself. */
export interface MemberRemovalPreflight {
  vaultCount: number
  /** Vaults where the person is the only member; they are deleted with the person. */
  deletedVaultCount: number
  ownedAgents: MemberRemovalOwnedAgent[]
  /** Accesses revoked with the chosen reassignments, in all Vaults (contract v1.1). */
  revokedGrantCount?: number
  /** The revoked accesses in the caller's Vaults, for their Entry names. */
  revokedGrants?: { grantId: string; vaultId: string; entryId: string | null }[]
  foreignVaultCount?: number
  /** Current members with an Agents permission who can take over the person's Agents. */
  ownerCandidates?: { userId: string; displayName: string }[]
}

export interface VaultRotationHistory {
  vaultCreatedBy: string
  vaultCreatedAt: string
  items: VaultRotation[]
  hasMore: boolean
}

export class RotationHttpError extends Error {
  readonly status: number
  constructor(status: number) {
    super(`Vault rotation request failed with status ${status}`)
    this.name = 'RotationHttpError'
    this.status = status
  }
}

async function parse<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  if (!response.ok) throw new RotationHttpError(response.status)
  return schema.parse(await readBoundedJson(response))
}

const base = (vaultId: string, rotationId: string) => `api/vaults/${vaultId}/key-rotations/${rotationId}`

export async function listPendingRotations(signal?: AbortSignal): Promise<VaultRotation[]> {
  const response = await api.get('api/vault-key-rotations/pending', { signal, throwHttpErrors: false })
  return (await parse(response, z.object({ items: z.array(rotationSchema).max(1_000) }))).items
}

export async function listOtherVaultRotations(signal?: AbortSignal): Promise<OtherVaultRotations[]> {
  return (await api.get('api/vault-key-rotations/pending/other-vaults', { signal }).json<{ items: OtherVaultRotations[] }>()).items
}

export async function listRecentRotations(signal?: AbortSignal): Promise<VaultRotation[]> {
  return (await api.get('api/vault-key-rotations/recent', { signal }).json<{ items: VaultRotation[] }>()).items
}

export function getMemberRemovalPreflight(
  memberId: string,
  agentOwnerReassignments: readonly AgentOwnerReassignment[] = [],
  signal?: AbortSignal,
): Promise<MemberRemovalPreflight> {
  return api.post(`api/vault-memberships/${memberId}/removal-preflight`, { json: { agentOwnerReassignments }, signal })
    .json<MemberRemovalPreflight>()
}

export async function startRotation(vaultId: string, signal?: AbortSignal): Promise<VaultRotation> {
  const response = await api.post(`api/vaults/${vaultId}/key-rotations`, { json: { vaultId }, signal, throwHttpErrors: false })
  return parse(response, rotationSchema)
}

export async function listRotationHistory(vaultId: string, signal?: AbortSignal): Promise<VaultRotationHistory> {
  const response = await api.get(`api/vaults/${vaultId}/key-rotations`, {
    searchParams: { pageSize: 100 }, signal, throwHttpErrors: false,
  })
  return parse(response, z.object({
    vaultCreatedBy: uuid, vaultCreatedAt: z.string(), items: z.array(rotationSchema).max(100), hasMore: z.boolean(),
  }))
}

export async function claimRotation(vaultId: string, rotationId: string, signal: AbortSignal): Promise<RotationClaim> {
  const response = await api.post(`${base(vaultId, rotationId)}/claim`, {
    json: { vaultId, rotationId }, signal, throwHttpErrors: false,
  })
  return parse(response, claimSchema)
}

export interface RotationFence {
  vaultId: string
  rotationId: string
  fencingToken: string
  signal: AbortSignal
}

function source<T>(path: string, schema: z.ZodType<T>, pageSize = 100) {
  return async (fence: RotationFence, afterId: string | null = null, afterVersion: number | null = null): Promise<T> => {
    const response = await api.get(`${base(fence.vaultId, fence.rotationId)}/source/${path}`, {
      searchParams: {
        fencingToken: fence.fencingToken, pageSize,
        ...(afterId ? { afterId } : {}), ...(afterVersion !== null ? { afterVersion } : {}),
      },
      signal: fence.signal, throwHttpErrors: false, timeout: LARGE_TRANSFER_TIMEOUT_MS,
    })
    return parse(response, schema)
  }
}

export const getRotationPublicKeys = source('public-keys', publicKeySourceSchema)
export const getRotationMembers = source('members', memberSourceSchema)
export const getRotationFullGrants = source('full-grants', fullGrantSourceSchema)
export const getRotationEntryKeys = source('entry-keys', entryKeySourceSchema)
export const getRotationEntryHeads = source('entry-member-heads', entryHeadSourceSchema, 10)
export const getRotationDiscoveries = source('discoveries', discoverySourceSchema)
// One at a time: a download link lives for a minute, and each icon is uploaded before the next is read.
export const getRotationAssets = source('assets', assetSourceSchema, 1)

export async function getRotationPreparedItems(fence: RotationFence, after: RotationPreparedItemCursor | null, pageSize: number) {
  const response = await api.get(`${base(fence.vaultId, fence.rotationId)}/prepared-items`, {
    searchParams: {
      fencingToken: fence.fencingToken, pageSize,
      ...(after ? { afterKindCode: after.kindCode, afterSubjectId: after.subjectId, afterSubjectVersion: after.subjectVersion } : {}),
    },
    signal: fence.signal, throwHttpErrors: false, timeout: LARGE_TRANSFER_TIMEOUT_MS,
  })
  return parse(response, preparedItemPageSchema)
}

export async function putRotationAsset(fence: RotationFence, assetId: string, ciphertext: string, ciphertextSha256: string): Promise<void> {
  const { vaultId, rotationId, fencingToken } = fence
  const response = await api.put(`${base(vaultId, rotationId)}/assets/${assetId}`, {
    json: { vaultId, rotationId, assetId, fencingToken, ciphertext, ciphertextSha256 },
    signal: fence.signal, throwHttpErrors: false, timeout: LARGE_TRANSFER_TIMEOUT_MS,
  })
  if (!response.ok) throw new RotationHttpError(response.status)
  await response.body?.cancel().catch(() => undefined)
}

export interface RotationBatch {
  memberVaultMetadata?: unknown
  memberVaultKeys?: unknown[]
  entryKeys?: unknown[]
  entryMemberHeads?: { sourceRevision: string; memberIndex: unknown; memberSecret: unknown }[]
  entryDiscoveries?: { sourceRevision: string; envelope: unknown }[]
  agentDiscoveries?: { agentId: string; envelope: unknown; manifest: unknown }[]
  agentWrappedVaultKeys?: unknown[]
  discoveryKey?: unknown
  vaultPrivateKeys?: unknown[]
  vaultAgentMessagePublicKey?: unknown
  vaultManifestSigningPublicKey?: unknown
  vaultManifestSigningKeyContinuitySignature?: string
}

export async function prepareRotationBatch(fence: RotationFence, batch: RotationBatch): Promise<void> {
  const response = await api.put(`${base(fence.vaultId, fence.rotationId)}/batch`, {
    json: { vaultId: fence.vaultId, rotationId: fence.rotationId, fencingToken: fence.fencingToken, ...batch },
    signal: fence.signal, throwHttpErrors: false, timeout: LARGE_TRANSFER_TIMEOUT_MS,
  })
  if (!response.ok) throw new RotationHttpError(response.status)
  await response.body?.cancel().catch(() => undefined)
}

/** `true` once committed; `false` on a 409: the set is incomplete or stale, or differs from the one read back. */
export async function commitRotation(fence: RotationFence, preparedSetDigest: string): Promise<boolean> {
  const response = await api.post(`${base(fence.vaultId, fence.rotationId)}/commit`, {
    json: { vaultId: fence.vaultId, rotationId: fence.rotationId, fencingToken: fence.fencingToken, preparedSetDigest },
    signal: fence.signal, throwHttpErrors: false, timeout: LARGE_TRANSFER_TIMEOUT_MS,
  })
  await response.body?.cancel().catch(() => undefined)
  if (response.status === 409) return false
  if (!response.ok) throw new RotationHttpError(response.status)
  return true
}
