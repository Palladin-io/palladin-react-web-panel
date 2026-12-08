import { sha256Digest, type SigningKeyPublication } from '@palladin/crypto'
import { concatBytes, decodeBase64Url, encodeBase64Url, encodeU16, encodeUtf8 } from './vault-v2-bytes'
import { VAULT_PROTOCOL_VERSION } from './vault-v2-protocol'
import { wipe } from './sodium'
import { fromBase64 } from './encoding'
import {
  AGENT_SIGNING_KEY_KIND,
  isHybridVaultSigningKey,
  signingPublicationFingerprint,
  signVaultObjectWithKey,
  VaultSigningKeyMismatchError,
  type VaultSigningKey,
} from './vault-signing-key'
import {
  derivePublicKeyFor,
  KEY_WRAPPER_PURPOSE,
  KEY_WRAPPER_SUITE,
  RECIPIENT_KEY_KIND,
  recipientFingerprint,
  wrapKeyForRecipient,
} from './key-wrapper'

function canonicalInstant(now: Date): string {
  const iso = now.toISOString()
  return iso.endsWith('.000Z') ? `${iso.slice(0, -5)}Z` : iso.replace(/0+Z$/, 'Z')
}

export class AgentSigningKeyUnavailableError extends Error {
  constructor() {
    super('Agent signing key publication is unavailable')
    this.name = 'AgentSigningKeyUnavailableError'
  }
}

export interface DiscoveryAgent {
  agentId: string
  encryptionPublicKey: string
  encryptionKeySuiteId: string
  recipientKeyVersion: number
  manifestRevision: string | null
  /** The Agent's current signing key publication from the authenticated provisioning response. */
  agentSigningKey: SigningKeyPublication | null
}

/**
 * Discovery provisioning for one Agent with the hybrid VaultManifest
 * (client-signing-keys v1). The VDK is sealed with the suite of the Agent's
 * published encryption key, the manifest names the Agent's current signing key
 * and is signed in the suite of the Vault's signing key publication. A frozen
 * Ed25519 Vault key is migrated before this is called; it is never used here.
 */
export async function createAgentDiscoveryMaterial(agent: DiscoveryAgent, scope: { organizationId: string; vaultId: string }, versions: { vdkVersion: number; agentMessageKeyVersion: number }, keys: { vdk: Uint8Array; agentMessagePrivateKey: Uint8Array; agentMessageKeySuiteId: string; manifestSigning: VaultSigningKey }, now = new Date()) {
  if (!isHybridVaultSigningKey(keys.manifestSigning.publication)) throw new VaultSigningKeyMismatchError()
  const agentSigningKey = agent.agentSigningKey
  if (!agentSigningKey || agentSigningKey.keyKind !== AGENT_SIGNING_KEY_KIND) throw new AgentSigningKeyUnavailableError()
  const agentSigningKeyFingerprint = signingPublicationFingerprint(agentSigningKey)
  const agentPublicKey = fromBase64(agent.encryptionPublicKey)
  const messagePublic = await derivePublicKeyFor({ keySuiteId: keys.agentMessageKeySuiteId, privateKey: keys.agentMessagePrivateKey })
  const signingPublication = keys.manifestSigning.publication
  try {
    const wrappedVdk = await wrapKeyForRecipient(keys.vdk, {
      keySuiteId: agent.encryptionKeySuiteId,
      keyKind: RECIPIENT_KEY_KIND.agentEncryption,
      keyVersion: agent.recipientKeyVersion,
      publicKey: agentPublicKey,
    }, {
      purpose: KEY_WRAPPER_PURPOSE.agentVaultDiscoveryKey,
      scope: { ...scope, agentId: agent.agentId },
      resourceRevision: String(versions.vdkVersion),
      wrappedKeyVersion: versions.vdkVersion,
    })
    const wrapped = decodeBase64Url(wrappedVdk.encodedSealedKeyPackage, 4096)
    const digestInput = concatBytes(encodeUtf8('PLDNV2DG:AGENT-WRAPPED-VDK:'), encodeU16(2), wrapped)
    const wrappedDigest = sha256Digest(digestInput)
    const manifestRevision = (BigInt(agent.manifestRevision ?? '0') + 1n).toString()
    const legacyMessageKey = keys.agentMessageKeySuiteId === KEY_WRAPPER_SUITE.legacy
    const unsigned = {
      protocolVersion: VAULT_PROTOCOL_VERSION,
      cryptoSuiteId: 'palladin-vault-xchacha-v1', wrapperSuiteId: wrappedVdk.descriptor.wrapperSuiteId,
      signatureSuiteId: signingPublication.signatureSuiteId, ...scope, agentId: agent.agentId,
      agentX25519Fingerprint: wrappedVdk.descriptor.recipientFingerprint,
      agentSigningKeySuiteId: agentSigningKey.signatureSuiteId,
      agentSigningKeyVersion: agentSigningKey.keyVersion,
      agentSigningKeyFingerprint,
      vaultSigningPublicKey: signingPublication.publicKey,
      vaultSigningKeyFingerprint: signingPublicationFingerprint(signingPublication),
      manifestSigningKeyVersion: signingPublication.keyVersion,
      vaultAgentMessagePublicKey: encodeBase64Url(messagePublic),
      vaultAgentMessageKeyFingerprint: recipientFingerprint({
        keySuiteId: keys.agentMessageKeySuiteId, keyKind: RECIPIENT_KEY_KIND.vaultAgentMessage, publicKey: messagePublic,
      }),
      ...(legacyMessageKey ? {} : { vaultAgentMessageKeySuiteId: keys.agentMessageKeySuiteId }),
      agentMessageKeyVersion: versions.agentMessageKeyVersion, vdkVersion: versions.vdkVersion,
      agentWrappedVdkDigest: encodeBase64Url(wrappedDigest), manifestRevision,
      issuedAt: canonicalInstant(now), minimumAgentRuntimeProtocol: 2,
    }
    const signature = await signVaultObjectWithKey(keys.manifestSigning, 'PLDNV2SIG:VAULT-MANIFEST:', unsigned)
    const envelope = {
      protocolVersion: 2, ...scope, agentId: agent.agentId, vdkVersion: versions.vdkVersion,
      wrappedVdk, manifestRevision, manifestSignature: signature,
    }
    return { agentId: agent.agentId, envelope, manifest: { ...unsigned, signature } }
  } finally {
    wipe(agentPublicKey)
    wipe(messagePublic)
  }
}
