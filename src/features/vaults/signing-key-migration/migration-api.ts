import { z } from 'zod'
import { api } from '../../../shared/api/client'
import { hasApiErrorKey } from '../../../shared/api/error-response'
import {
  KEY_WRAPPER_PURPOSE, RECIPIENT_KEY_KIND, type AgentWrappedVaultKeyContract,
  type KeyWrapperDescriptor as KeyWrapperDescriptorContract, type ScriptExecutionEncryptedPackageV1,
  type VaultEnvelopeContract, type VaultSigningPublicKeyContract, type AgentDiscoveryEnvelope,
} from '@palladin/crypto'
import { agentDiscoveryProvisioningItemSchema } from '../api/agent-discovery-api'
import { canonicalUuidSchema as uuid, u32Schema as u32 } from '../sync/vault-key-material-schema'

export const SIGNING_KEY_CHANGED_ERROR = 'errors.backend.manifest-signing-key-changed'

function registryValue(table: Readonly<Record<string, number>>) {
  return z.union([z.number().int(), z.string()]).transform((value, context) => {
    const resolved = typeof value === 'number' ? value : table[value]
    if (resolved === undefined || !Object.values(table).includes(resolved)) {
      context.addIssue({ code: 'custom', message: 'Unregistered key-wrapper value' })
      return z.NEVER
    }
    return resolved
  })
}

const definedEntries = (value: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(value).filter(([, item]) => item !== null && item !== undefined))

// Transport decoding only: the backend may name registry values and write absent fields as null, while the signed
// canonical form uses numbers and omits absent fields (key-wrapper v1 descriptor.absentFields).
const wrappedKeySchema = z.object({
  descriptor: z.object({
    protocolVersion: z.number().int(),
    wrapperSuiteId: z.string(),
    purpose: registryValue(KEY_WRAPPER_PURPOSE),
    scope: z.record(z.string(), z.string().nullable()).transform(definedEntries),
    resourceRevision: z.string(),
    wrappedKeyVersion: u32,
    memberKeyGeneration: u32.nullable().optional(),
    recipientKeyKind: registryValue(RECIPIENT_KEY_KIND),
    recipientKeyVersion: u32,
    recipientFingerprint: z.string(),
    parentDescriptorHash: z.string().nullable().optional(),
  }).transform((descriptor) => definedEntries(descriptor) as unknown as KeyWrapperDescriptorContract),
  encodedSealedKeyPackage: z.string().min(1),
})

export const agentWrappedVaultKeySchema = z.object({
  wrappedVaultKey: wrappedKeySchema,
  vaultSigningKeyVersion: u32,
  vaultSigningKeyFingerprint: z.string(),
  producerSignature: z.string(),
  signatureSuiteId: z.string().nullable().optional(),
}).transform((value) => definedEntries(value) as unknown as AgentWrappedVaultKeyContract)

export const discoveryEnvelopeSchema = z.object({
  protocolVersion: z.number().int(),
  organizationId: uuid,
  vaultId: uuid,
  agentId: uuid,
  vdkVersion: u32,
  wrappedVdk: wrappedKeySchema,
  manifestRevision: z.string(),
  manifestSignature: z.string(),
})

// The Agent's stored envelope and its signed manifest; the client re-signs them only after verifying both.
const discoveryAgentSchema = z.object({
  envelope: discoveryEnvelopeSchema,
  manifest: z.record(z.string(), z.unknown()),
}).passthrough().transform(({ envelope, manifest, ...item }) => ({
  ...agentDiscoveryProvisioningItemSchema.parse(item),
  envelope: envelope as AgentDiscoveryEnvelope,
  manifest,
}))

// The complete signed package, without additive or null transport fields that its producer signature does not cover.
const scriptExecutionPackageSchema = z.object({
  contractVersion: z.number().int(),
  organizationId: uuid,
  vaultId: uuid,
  grantId: uuid,
  agentId: uuid,
  agentAccessEpoch: u32,
  scriptEntryId: uuid,
  scriptRevision: z.string(),
  packageRevision: z.string(),
  recipientAgentKeyVersion: u32,
  recipientAgentKeyFingerprint: z.string(),
  wrapperSuiteId: z.string().nullable().optional(),
  vaultSigningKeyVersion: u32,
  vaultSigningKeyFingerprint: z.string(),
  signatureSuiteId: z.string().nullable().optional(),
  manifestDigest: z.string(),
  scopes: z.array(z.object({ entryId: uuid, entryRevision: z.string(), isScript: z.boolean() })),
  encodedPackageCiphertext: z.string().min(1),
  producerSignature: z.string().min(1),
}).transform((value) => definedEntries(value) as unknown as ScriptExecutionEncryptedPackageV1)

const migrationSourceSchema = z.object({
  manifestSigningKeyVersion: u32,
  signatureSuiteId: z.string(),
  discoveryAgents: z.array(discoveryAgentSchema).max(256),
  fullGrants: z.array(z.object({ grantId: uuid, agentId: uuid, agentWrappedVaultKey: agentWrappedVaultKeySchema })).max(256),
  scriptExecutionGrants: z.array(z.object({
    grantId: uuid,
    agentId: uuid,
    publicKey: z.string().min(1),
    keySuiteId: z.string().min(1),
    recipientKeyVersion: u32,
    scriptExecutionPackage: scriptExecutionPackageSchema,
  })).max(256),
})

export type VaultSigningKeyMigrationSource = z.infer<typeof migrationSourceSchema>

export interface VaultSigningKeyMigrationRequest {
  expectedManifestSigningKeyVersion: number
  vaultManifestSigningPublicKey: VaultSigningPublicKeyContract
  continuitySignature: string
  manifestSigningPrivateKey: VaultEnvelopeContract<{ wrappingVaultKeyVersion: number }>
  agentDiscoveryEnvelopes: { agentId: string; envelope: unknown; manifest: unknown }[]
  agentWrappedVaultKeys: { grantId: string; agentWrappedVaultKey: AgentWrappedVaultKeyContract }[]
  scriptExecutionPackages: { grantId: string; scriptExecutionPackage: ScriptExecutionEncryptedPackageV1 }[]
}

export async function getVaultSigningKeyMigrationSource(
  vaultId: string,
  signal?: AbortSignal,
): Promise<VaultSigningKeyMigrationSource> {
  const raw = await api.get(`api/vaults/${vaultId}/manifest-signing-key/migration-source`, { signal }).json()
  return migrationSourceSchema.parse(raw)
}

export async function migrateVaultSigningKey(
  vaultId: string,
  body: VaultSigningKeyMigrationRequest,
  signal?: AbortSignal,
): Promise<void> {
  await api.post(`api/vaults/${vaultId}/manifest-signing-key`, { json: body, signal, retry: 0 })
}

export function isSigningKeyChanged(error: unknown): Promise<boolean> {
  return hasApiErrorKey(error, SIGNING_KEY_CHANGED_ERROR)
}
