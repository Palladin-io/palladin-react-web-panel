import { sha256Digest } from '@palladin/crypto'
import { concatBytes, decodeBase64Url, encodeBase64Url, encodeU16, encodeUtf8 } from './vault-v2-bytes'
import { VAULT_PROTOCOL_VERSION } from './vault-v2-protocol'
import { signVaultObject } from './vault-v2-signatures'
import { loadSodium, wipe } from './sodium'
import {
  derivePublicKeyFor,
  KEY_WRAPPER_PURPOSE,
  KEY_WRAPPER_SUITE,
  RECIPIENT_KEY_KIND,
  recipientFingerprint,
  wrapKeyForRecipient,
} from './key-wrapper'

export async function vaultKeyFingerprint(publicKey: Uint8Array, keyKind: 1 | 2 | 3 | 4 | 5): Promise<string> {
  if (publicKey.length !== 32) throw new Error('Vault public key must be 32 bytes')
  const input = concatBytes(encodeUtf8('PLDNV2FP'), encodeU16(2), encodeU16(keyKind), publicKey)
  const digest = sha256Digest(input)
  return encodeBase64Url(new Uint8Array(digest))
}

function canonicalInstant(now: Date): string {
  const iso = now.toISOString()
  return iso.endsWith('.000Z') ? `${iso.slice(0, -5)}Z` : iso.replace(/0+Z$/, 'Z')
}

/**
 * Discovery provisioning for one Agent. The VDK is sealed with the suite of the
 * Agent's published encryption key and the manifest names the Vault Agent
 * message key suite (recipient-key-publication successor schema) whenever that
 * key is not legacy. Both suites come from authenticated publications.
 */
export async function createAgentDiscoveryMaterial(agent: { agentId: string; encryptionPublicKey: string; encryptionKeySuiteId: string; ed25519PublicKey: string; recipientKeyVersion: number; manifestRevision: string | null }, scope: { organizationId: string; vaultId: string }, versions: { vdkVersion: number; agentMessageKeyVersion: number; manifestSigningKeyVersion: number }, keys: { vdk: Uint8Array; agentMessagePrivateKey: Uint8Array; agentMessageKeySuiteId: string; manifestSigningPrivateKey: Uint8Array }, now = new Date()) {
  const sodium = await loadSodium()
  const agentPublicKey = sodium.from_base64(agent.encryptionPublicKey, sodium.base64_variants.ORIGINAL)
  const agentEd = sodium.from_base64(agent.ed25519PublicKey, sodium.base64_variants.ORIGINAL)
  const messagePublic = await derivePublicKeyFor({ keySuiteId: keys.agentMessageKeySuiteId, privateKey: keys.agentMessagePrivateKey })
  const signing = sodium.crypto_sign_seed_keypair(keys.manifestSigningPrivateKey.subarray(0, 32))
  if (keys.manifestSigningPrivateKey.length === 64
    && !sodium.memcmp(signing.privateKey, keys.manifestSigningPrivateKey)) {
    wipe(signing.privateKey)
    throw new Error('Ed25519 private key does not match its embedded seed')
  }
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
      signatureSuiteId: 'palladin-ed25519-v1', ...scope, agentId: agent.agentId,
      agentX25519Fingerprint: wrappedVdk.descriptor.recipientFingerprint,
      agentEd25519Fingerprint: await vaultKeyFingerprint(agentEd, 2),
      vaultSigningPublicKey: encodeBase64Url(signing.publicKey),
      vaultSigningKeyFingerprint: await vaultKeyFingerprint(signing.publicKey, 3),
      manifestSigningKeyVersion: versions.manifestSigningKeyVersion,
      vaultAgentMessagePublicKey: encodeBase64Url(messagePublic),
      vaultAgentMessageKeyFingerprint: recipientFingerprint({
        keySuiteId: keys.agentMessageKeySuiteId, keyKind: RECIPIENT_KEY_KIND.vaultAgentMessage, publicKey: messagePublic,
      }),
      ...(legacyMessageKey ? {} : { vaultAgentMessageKeySuiteId: keys.agentMessageKeySuiteId }),
      agentMessageKeyVersion: versions.agentMessageKeyVersion, vdkVersion: versions.vdkVersion,
      agentWrappedVdkDigest: encodeBase64Url(wrappedDigest), manifestRevision,
      issuedAt: canonicalInstant(now), minimumAgentRuntimeProtocol: 2,
    }
    const signature = await signVaultObject('PLDNV2SIG:VAULT-MANIFEST:', unsigned, signing.privateKey)
    const envelope = {
      protocolVersion: 2, ...scope, agentId: agent.agentId, vdkVersion: versions.vdkVersion,
      wrappedVdk, manifestRevision, manifestSignature: signature,
    }
    return { agentId: agent.agentId, envelope, manifest: { ...unsigned, signature } }
  } finally {
    wipe(signing.privateKey)
    wipe(messagePublic)
  }
}

