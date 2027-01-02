import {
  ENVELOPE_PURPOSE, openVaultAgentMessagePrivateKeyHandle, KEY_WRAPPER_PURPOSE, KEY_WRAPPER_SUITE, signAgentWrappedVaultKey,
  verifyAgentWrappedVaultKey, type AgentWrappedVaultKeyContract, resignAgentDiscoveryMaterial,
  generateHybridVaultSigningKey, isHybridVaultSigningKey, openVaultSigningKey, sealVaultDerivedKey, signVaultSigningKeyContinuity,
  vaultSigningPublication, vaultSigningPublicKeyContract, wipeVaultSigningKey, type VaultSigningKey,
  fromBase64, recipientFingerprint, RECIPIENT_KEY_KIND, SCRIPT_EXECUTION_PACKAGE_SIGNATURE_DOMAIN, verifyProducerSignature,
} from '@palladin/crypto'
import { releaseKey } from '../../../shared/crypto/key-lifetime'
import { unlockSessionSignal } from '../../auth'
import { buildCompleteScriptExecutionPackage } from '../script-execution-package'
import { getEncryptedVault, type EncryptedVaultDetail } from '../sync/member-sync-api'
import {
  getVaultSigningKeyMigrationSource,
  isSigningKeyChanged,
  migrateVaultSigningKey,
  type VaultSigningKeyMigrationRequest,
  type VaultSigningKeyMigrationSource,
} from './migration-api'
import type { SecretKeyHandle } from '@palladin/crypto'

export class VaultSigningMaterialError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'VaultSigningMaterialError'
  }
}

/** A Script grant's Agent still has a read-only (X25519) key, so its package cannot be resealed for the new key. */
export class ScriptAgentKeyUpgradeRequiredError extends Error {
  constructor() {
    super('A Script grant Agent must publish an active-suite key before the Vault signing key can be upgraded')
    this.name = 'ScriptAgentKeyUpgradeRequiredError'
  }
}

/** A stored Script package is not signed for its grant and the Agent's current key, so nothing may be sealed from it. */
export class UnverifiedScriptGrantError extends Error {
  constructor(options?: ErrorOptions) {
    super('Script package does not match its grant', options)
    this.name = 'UnverifiedScriptGrantError'
  }
}

/** The message for a Vault whose signing key cannot be upgraded yet, or null for any other error. */
export function signingUpgradeErrorKey(error: unknown): string | null {
  if (error instanceof ScriptAgentKeyUpgradeRequiredError) return 'grants.vaultSigningUpgrade.agentUpdateRequired'
  if (error instanceof UnverifiedScriptGrantError) return 'grants.vaultSigningUpgrade.scriptGrantUnverified'
  return null
}

function currentSigningPublication(vault: EncryptedVaultDetail) {
  const publication = vaultSigningPublication(vault.vaultManifestSigningPublicKey)
  if (publication.keyVersion !== vault.currentKeyEpoch.manifestSigningKeyVersion) {
    throw new VaultSigningMaterialError('Vault signing publication does not match the current key epoch')
  }
  return publication
}

function vaultPrivateKeyEnvelope(vault: EncryptedVaultDetail, purpose: number, keyVersion: number) {
  const envelope = vault.vaultPrivateKeys.find((candidate) =>
    candidate.descriptor.purpose === purpose && candidate.descriptor.keyVersion === keyVersion)
  if (!envelope) throw new VaultSigningMaterialError('Current Vault key material is unavailable')
  return envelope
}

/**
 * Opens the Vault's current signing key. The suite is the one the Vault
 * publishes for that key version, and the key must reproduce that publication.
 */
export async function openCurrentVaultSigningKey(
  vault: EncryptedVaultDetail,
  vaultKey: SecretKeyHandle,
): Promise<VaultSigningKey> {
  const publication = currentSigningPublication(vault)
  const envelope = vaultPrivateKeyEnvelope(vault, ENVELOPE_PURPOSE.manifestPrivateByVk, publication.keyVersion)
  const privateKey = openVaultSigningKey(envelope, vaultKey,
    { organizationId: vault.organizationId, vaultId: vault.id, keyVersion: publication.keyVersion }, publication)
  return { publication, privateKey }
}

function assertSourceMatchesVault(vault: EncryptedVaultDetail, source: VaultSigningKeyMigrationSource): void {
  const publication = currentSigningPublication(vault)
  if (source.manifestSigningKeyVersion !== publication.keyVersion
    || source.signatureSuiteId !== publication.signatureSuiteId) {
    throw new VaultSigningMaterialError('Vault signing key changed while preparing the migration')
  }
}

/** The stored wrapper must belong to this Vault, grant and Agent and carry the current VK version. */
function assertFullGrantWrapper(
  vault: EncryptedVaultDetail,
  grant: VaultSigningKeyMigrationSource['fullGrants'][number],
): void {
  const descriptor = grant.agentWrappedVaultKey.wrappedVaultKey.descriptor
  if (descriptor.purpose !== KEY_WRAPPER_PURPOSE.agentVaultKey
    || descriptor.scope.organizationId !== vault.organizationId
    || descriptor.scope.vaultId !== vault.id
    || descriptor.scope.grantOrRequestId !== grant.grantId
    || descriptor.scope.agentId !== grant.agentId
    || descriptor.wrappedKeyVersion !== vault.currentKeyEpoch.vaultKeyVersion) {
    throw new VaultSigningMaterialError('FULL grant wrapper does not match its grant')
  }
}

async function resignFullGrant(
  vault: EncryptedVaultDetail,
  current: VaultSigningKey,
  next: VaultSigningKey,
  grant: VaultSigningKeyMigrationSource['fullGrants'][number],
): Promise<AgentWrappedVaultKeyContract> {
  assertFullGrantWrapper(vault, grant)
  // Only a wrapper this Vault's current key signed is carried over to the new key.
  await verifyAgentWrappedVaultKey(current.publication, grant.agentWrappedVaultKey)
  return signAgentWrappedVaultKey(grant.agentWrappedVaultKey.wrappedVaultKey, next)
}

/**
 * The Vault's current signing key is the authority for who may receive a Script: rebuilding seals decrypted Entries to
 * `grant.publicKey`, so a grant or recipient key that only the server names must never reach it.
 */
async function assertSignedScriptGrant(
  vault: EncryptedVaultDetail,
  current: VaultSigningKey,
  grant: VaultSigningKeyMigrationSource['scriptExecutionGrants'][number],
): Promise<void> {
  const stored = grant.scriptExecutionPackage
  try {
    await verifyProducerSignature(current.publication, SCRIPT_EXECUTION_PACKAGE_SIGNATURE_DOMAIN, stored)
  } catch (error) {
    throw new UnverifiedScriptGrantError({ cause: error })
  }
  if (stored.organizationId !== vault.organizationId
    || stored.vaultId !== vault.id
    || stored.grantId !== grant.grantId
    || stored.agentId !== grant.agentId
    || stored.recipientAgentKeyVersion !== grant.recipientKeyVersion
    || stored.recipientAgentKeyFingerprint !== recipientFingerprint({
      keySuiteId: grant.keySuiteId, keyKind: RECIPIENT_KEY_KIND.agentEncryption, publicKey: fromBase64(grant.publicKey),
    })) {
    throw new UnverifiedScriptGrantError()
  }
}

function sameScopes(
  left: readonly { entryId: string; entryRevision: string }[],
  right: readonly { entryId: string; entryRevision: string }[],
): boolean {
  const key = (scopes: readonly { entryId: string; entryRevision: string }[]) =>
    scopes.map((scope) => `${scope.entryId}:${scope.entryRevision}`).sort().join(',')
  return key(left) === key(right)
}

/**
 * Builds the complete MigrateVaultManifestSigningKey request (client-signing-keys
 * v1, decision D1): a fresh hybrid key as keyVersion + 1, the continuity proof
 * by the current Ed25519 key, the new private-key envelope under the current VK
 * and every object the backend requires re-signed with the new key.
 */
export async function buildVaultSigningKeyMigration(
  vault: EncryptedVaultDetail,
  source: VaultSigningKeyMigrationSource,
  vaultKey: SecretKeyHandle,
): Promise<VaultSigningKeyMigrationRequest> {
  assertSourceMatchesVault(vault, source)
  if (source.scriptExecutionGrants.some((grant) => grant.keySuiteId !== KEY_WRAPPER_SUITE.active)) {
    throw new ScriptAgentKeyUpgradeRequiredError()
  }
  const scope = { organizationId: vault.organizationId, vaultId: vault.id }
  const epoch = vault.currentKeyEpoch
  let current: VaultSigningKey | undefined
  let next: Awaited<ReturnType<typeof generateHybridVaultSigningKey>> | undefined
  let agentMessagePrivateKey: SecretKeyHandle | undefined
  try {
    current = await openCurrentVaultSigningKey(vault, vaultKey)
    next = await generateHybridVaultSigningKey(current.publication.keyVersion + 1)
    const continuitySignature = await signVaultSigningKeyContinuity(scope, current, next.publication)
    const currentEnvelope = vaultPrivateKeyEnvelope(vault, ENVELOPE_PURPOSE.manifestPrivateByVk, current.publication.keyVersion)
    const manifestSigningPrivateKey = sealVaultDerivedKey(vaultKey, {
      protocolVersion: currentEnvelope.descriptor.protocolVersion,
      cryptoSuiteId: currentEnvelope.descriptor.cryptoSuiteId,
      purpose: ENVELOPE_PURPOSE.manifestPrivateByVk,
      scope,
      resourceRevision: (BigInt(currentEnvelope.descriptor.resourceRevision) + 1n).toString(),
      keyVersion: next.publication.keyVersion,
      memberKeyGeneration: vault.memberKeyGeneration,
      binding: { wrappingVaultKeyVersion: epoch.vaultKeyVersion },
    }, next.privateKey)

    const agentDiscoveryEnvelopes: VaultSigningKeyMigrationRequest['agentDiscoveryEnvelopes'] = []
    if (source.discoveryAgents.length > 0) {
      agentMessagePrivateKey = openVaultAgentMessagePrivateKeyHandle(
        vaultPrivateKeyEnvelope(vault, ENVELOPE_PURPOSE.agentMessagePrivateByVk, epoch.agentMessageKeyVersion), vaultKey,
        { organizationId: vault.organizationId, vaultId: vault.id, keyVersion: epoch.agentMessageKeyVersion })
      for (const agent of source.discoveryAgents) {
        agentDiscoveryEnvelopes.push(await resignAgentDiscoveryMaterial(agent, scope, {
          vdkVersion: epoch.vdkVersion,
          agentMessageKeyVersion: epoch.agentMessageKeyVersion,
        }, {
          agentMessagePrivateKey,
          agentMessageKeySuiteId: vault.vaultAgentMessageKeySuiteId,
          manifestSigning: next,
        }, { envelope: agent.envelope, manifest: agent.manifest, signing: current }))
      }
    }

    const agentWrappedVaultKeys: VaultSigningKeyMigrationRequest['agentWrappedVaultKeys'] = []
    for (const grant of source.fullGrants) {
      agentWrappedVaultKeys.push({
        grantId: grant.grantId,
        agentWrappedVaultKey: await resignFullGrant(vault, current, next, grant),
      })
    }

    const scriptExecutionPackages: VaultSigningKeyMigrationRequest['scriptExecutionPackages'] = []
    for (const grant of source.scriptExecutionGrants) {
      await assertSignedScriptGrant(vault, current, grant)
      const previous = grant.scriptExecutionPackage
      const scriptExecutionPackage = await buildCompleteScriptExecutionPackage({
        organizationId: vault.organizationId,
        vaultId: vault.id,
        scriptEntryId: previous.scriptEntryId,
        agentId: grant.agentId,
        agentAccessEpoch: previous.agentAccessEpoch,
        grantId: grant.grantId,
        packageRevision: (BigInt(previous.packageRevision) + 1n).toString(),
        recipientAgentKeyVersion: grant.recipientKeyVersion,
        agentPublicKey: grant.publicKey,
        agentKeySuiteId: grant.keySuiteId,
        vaultKey,
        vaultSigning: next,
      })
      // The backend accepts only an in-place refresh of the same Script revision and scopes.
      if (scriptExecutionPackage.scriptRevision !== previous.scriptRevision
        || !sameScopes(scriptExecutionPackage.scopes, previous.scopes)) {
        throw new VaultSigningMaterialError('Script package changed while preparing the migration')
      }
      scriptExecutionPackages.push({ grantId: grant.grantId, scriptExecutionPackage })
    }

    return {
      expectedManifestSigningKeyVersion: current.publication.keyVersion,
      vaultManifestSigningPublicKey: vaultSigningPublicKeyContract(next.publication),
      continuitySignature,
      manifestSigningPrivateKey,
      agentDiscoveryEnvelopes,
      agentWrappedVaultKeys,
      scriptExecutionPackages,
    }
  } finally {
    wipeVaultSigningKey(current)
    wipeVaultSigningKey(next)
    releaseKey(agentMessagePrivateKey)
  }
}

async function migrateOnce(vault: EncryptedVaultDetail, vaultKey: SecretKeyHandle, signal?: AbortSignal): Promise<void> {
  const source = await getVaultSigningKeyMigrationSource(vault.id, signal)
  const request = await buildVaultSigningKeyMigration(vault, source, vaultKey)
  signal?.throwIfAborted()
  await migrateVaultSigningKey(vault.id, request, signal)
}

const activeMigrations = new Map<string, Promise<EncryptedVaultDetail>>()

async function ensureHybridVaultSigningKey(
  vaultId: string,
  vaultKey: SecretKeyHandle,
  signal?: AbortSignal,
): Promise<EncryptedVaultDetail> {
  let vault = await getEncryptedVault(vaultId, signal)
  for (let attempt = 0; !isHybridVaultSigningKey(currentSigningPublication(vault)); attempt += 1) {
    try {
      await migrateOnce(vault, vaultKey, signal)
    } catch (error) {
      // Another client won the compare-and-swap: reload once and use its key.
      if (attempt > 0 || !await isSigningKeyChanged(error)) throw error
    }
    vault = await getEncryptedVault(vaultId, signal)
    if (attempt > 0 && !isHybridVaultSigningKey(currentSigningPublication(vault))) {
      throw new VaultSigningMaterialError('Vault signing key migration did not complete')
    }
  }
  return vault
}

/**
 * Returns the Vault with a hybrid signing key. A Vault still on the frozen
 * Ed25519 key is migrated first (decision D1), so no Vault-key signature is
 * ever produced in the frozen format again. Concurrent callers in this tab
 * share one migration per Vault.
 */
export async function prepareVaultForSigning(
  vaultId: string,
  vaultKey: SecretKeyHandle,
  signal?: AbortSignal,
): Promise<EncryptedVaultDetail> {
  const running = activeMigrations.get(vaultId)
  if (running) {
    await running.catch(() => undefined)
    return ensureHybridVaultSigningKey(vaultId, vaultKey, signal)
  }
  const migration = ensureHybridVaultSigningKey(vaultId, vaultKey, signal)
  activeMigrations.set(vaultId, migration)
  try {
    return await migration
  } finally {
    if (activeMigrations.get(vaultId) === migration) activeMigrations.delete(vaultId)
  }
}

/** The Vault's current hybrid signing key, after migrating a frozen Ed25519 key. The caller wipes it. */
export async function loadVaultSigningKey(
  vaultId: string,
  vaultKey: SecretKeyHandle,
  signal?: AbortSignal,
): Promise<{ vault: EncryptedVaultDetail; signing: VaultSigningKey }> {
  const vault = await prepareVaultForSigning(vaultId, vaultKey, signal)
  return { vault, signing: await openCurrentVaultSigningKey(vault, vaultKey) }
}

/**
 * `loadVaultSigningKey` owned by the unlocked session of `privateKey`: lock, expiry, logout or a
 * replacing unlock aborts it, so a pending migration is never published after that boundary.
 */
export async function loadOwnedVaultSigningKey(
  vaultId: string,
  vaultKey: SecretKeyHandle,
  privateKey: SecretKeyHandle,
): Promise<{ vault: EncryptedVaultDetail; signing: VaultSigningKey }> {
  const owner = unlockSessionSignal(privateKey)
  try {
    return await loadVaultSigningKey(vaultId, vaultKey, owner.signal)
  } finally {
    owner.release()
  }
}
