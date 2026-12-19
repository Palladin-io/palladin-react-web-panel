import { takeMcpServerMaterial, type McpServerMaterial } from '../../../shared/crypto/mcp-server'
import { organizationIdFromAccessToken } from '../../../shared/lib/organization-scope'
import { useAuthStore } from '../../auth'
import { openCurrentMemberEntrySecret } from '../sync/current-member-entry-reader'

/** The structural head of the MCP Entry, from the authenticated member index. */
export interface McpEntryHead {
  vaultId: string
  entryId: string
  currentRevision: string
  currentKeyVersion: number
}

/**
 * Calls `run` with the keys of the current MCP MemberSecret and frees them afterwards. `assertSession`
 * throws once the Vault was locked, so nothing prepared before a lock is shown or sent after it.
 */
export async function withMcpServerMaterial<T>(
  head: McpEntryHead, run: (material: McpServerMaterial, assertSession: () => void) => T | Promise<T>,
): Promise<T> {
  const { userId, privateKey, accessToken, cryptoSessionGeneration } = useAuthStore.getState()
  const organizationId = organizationIdFromAccessToken(accessToken)
  if (!userId || !privateKey || !organizationId) throw new Error('Vault is locked')
  const assertSession = () => {
    const current = useAuthStore.getState()
    if (current.privateKey !== privateKey || current.cryptoSessionGeneration !== cryptoSessionGeneration) {
      throw new Error('Vault lock session changed')
    }
  }
  const material = takeMcpServerMaterial(await openCurrentMemberEntrySecret({
    userId, vaultId: head.vaultId, entryId: head.entryId, memberPrivateKey: privateKey,
    expectedRevision: head.currentRevision, expectedKeyVersion: head.currentKeyVersion,
  }), { organizationId, vaultId: head.vaultId, entryId: head.entryId })
  try {
    assertSession()
    return await run(material, assertSession)
  } finally {
    material.release()
  }
}
