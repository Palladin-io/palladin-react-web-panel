import {
  openMcpCallDetails, type ExpectedMcpCallDetails, type McpCallDetails, type McpCallDetailsEnvelope, type MemberKeyAuthority,
  type MemberVaultKeyEnvelopeContract, type SigningKeyPublication, type VaultPrivateKeyEnvelopeContract,
} from '@palladin/crypto'
import { releaseKey } from './key-lifetime'
import { openMemberVaultKey } from './vault-protocol'

export type { McpCallDetails, McpCallDetailsEnvelope } from '@palladin/crypto'

export interface McpCallDetailsSource {
  id: string
  envelope: McpCallDetailsEnvelope
  /** The Agent's current signing key from the authenticated grant response. */
  agentSigningKey: SigningKeyPublication
  /** Coordinates of the audit row the details are shown in, never taken from the envelope. */
  expected: Omit<ExpectedMcpCallDetails, 'organizationId' | 'vaultId' | 'vaultAgentMessageKeySuiteId'>
}

interface McpCallDetailsVault {
  organizationId: string
  memberVaultKey: MemberVaultKeyEnvelopeContract
  vaultPrivateKeys: VaultPrivateKeyEnvelopeContract[]
  vaultAgentMessageKeySuiteId: string
}

/** Opens the MCP call details of one Vault's audit rows; a row that fails any check maps to `null`. */
export async function openVaultMcpCallDetails(
  vaultId: string,
  vault: McpCallDetailsVault,
  memberKey: MemberKeyAuthority,
  sources: readonly McpCallDetailsSource[],
): Promise<Map<string, McpCallDetails | null>> {
  const vaultKey = await openMemberVaultKey(vault.memberVaultKey, memberKey)
  try {
    return new Map(sources.map((source) => {
      try {
        return [source.id, openMcpCallDetails(source.envelope, vault.vaultPrivateKeys, vaultKey, source.agentSigningKey, {
          ...source.expected,
          organizationId: vault.organizationId,
          vaultId,
          vaultAgentMessageKeySuiteId: vault.vaultAgentMessageKeySuiteId,
        })]
      } catch {
        // Fail closed per row; the envelope and crypto error carry attacker-controlled data, so neither is logged.
        return [source.id, null]
      }
    }))
  } finally {
    releaseKey(vaultKey)
  }
}
