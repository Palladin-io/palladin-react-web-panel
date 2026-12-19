import {
  openMcpAccessReason, type EncryptedReasonContract, type McpScope, type SecretKeyHandle, type SigningKeyPublication, type VaultPrivateKeyEnvelopeContract,
} from '@palladin/crypto'

interface McpAccessRequestSource {
  encryptedReason: EncryptedReasonContract | null
  agentSigningPublicKey: string | null
  agentSigningKeyVersion: number | null
  agentSigningKeyFingerprint: string | null
  agentSigningKey: SigningKeyPublication | null
}

/**
 * Opens a request for a decision. Unlike the read-only cards it refuses a reason signed before the
 * Agent rotated its signing key.
 */
export function openMcpAccessRequest(
  source: McpAccessRequestSource,
  vault: { vaultPrivateKeys: VaultPrivateKeyEnvelopeContract[]; vaultAgentMessageKeySuiteId: string },
  vaultKey: SecretKeyHandle,
  expected: { organizationId: string; vaultId: string; entryId: string; grantId: string; agentId: string },
): { reason: string; mcpScope: McpScope } {
  const { encryptedReason, agentSigningPublicKey, agentSigningKeyVersion, agentSigningKeyFingerprint, agentSigningKey } = source
  if (!encryptedReason || !agentSigningPublicKey || !agentSigningKeyVersion || !agentSigningKeyFingerprint || !agentSigningKey) {
    throw new Error('MCP access request has no signed reason')
  }
  return openMcpAccessReason(encryptedReason, vault.vaultPrivateKeys, vaultKey, {
    publicKey: agentSigningPublicKey, keyVersion: agentSigningKeyVersion, keyFingerprint: agentSigningKeyFingerprint, current: agentSigningKey,
  }, { ...expected, vaultAgentMessageKeySuiteId: vault.vaultAgentMessageKeySuiteId })
}
