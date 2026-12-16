import type { SecretKeyHandle, VaultSigningKey } from '@palladin/crypto'
import { wipeVaultSigningKey } from '@palladin/crypto'
import { openMemberSecret } from '../../../shared/crypto/entry-protocol'
import { releaseKey } from '../../../shared/crypto/key-lifetime'
import { openMcpMemberScope, sealMcpGrantPackage, type McpGrantPackage, type McpPackageEntry } from '../../../shared/crypto/mcp-grant'
import { takeMcpServerMaterial } from '../../../shared/crypto/mcp-server'
import { openMemberVaultKey } from '../../../shared/crypto/vault-protocol'
import { organizationIdFromAccessToken } from '../../../shared/lib/organization-scope'
import { memberKeyFor, useAuthStore } from '../../auth'
import { getCanonicalEntry } from '../api/vault-api'
import { loadOwnedVaultSigningKey } from '../signing-key-migration/vault-signing-key-migration'
import { getEncryptedVault } from '../sync/member-sync-api'
import { getMcpDependents, type McpDependentGrant } from './mcp-api'

interface McpPackageContext {
  organizationId: string
  vaultId: string
  vaultKey: SecretKeyHandle
  vaultSigning: VaultSigningKey
}

export interface McpGrantSession extends McpPackageContext {
  /** Throws once the Vault was locked, so nothing sealed before a lock is sent after it. */
  assertSession: () => void
}

/** Runs `run` with the Vault's current signing key and frees every key afterwards. */
export async function withMcpGrantSession<T>(vaultId: string, run: (session: McpGrantSession) => Promise<T>): Promise<T> {
  const { privateKey, accessToken } = useAuthStore.getState()
  const organizationId = organizationIdFromAccessToken(accessToken)
  if (!privateKey || !organizationId) throw new Error('Vault is locked')
  const assertSession = () => {
    if (useAuthStore.getState().privateKey !== privateKey) throw new Error('Vault lock session changed')
  }
  const vault = await getEncryptedVault(vaultId)
  if (vault.id !== vaultId || vault.organizationId !== organizationId) throw new Error('Vault does not match the request')
  assertSession()
  const vaultKey = await openMemberVaultKey(vault.memberVaultKey, memberKeyFor(privateKey))
  let vaultSigning: VaultSigningKey | undefined
  try {
    vaultSigning = (await loadOwnedVaultSigningKey(vaultId, vaultKey, privateKey)).signing
    return await run({ organizationId, vaultId, vaultKey, vaultSigning, assertSession })
  } finally {
    wipeVaultSigningKey(vaultSigning)
    releaseKey(vaultKey)
  }
}

async function openPackageEntry({ organizationId, vaultId, vaultKey }: McpPackageContext, entryId: string): Promise<McpPackageEntry> {
  const detail = await getCanonicalEntry(vaultId, entryId)
  if (detail.organizationId !== organizationId || detail.vaultId !== vaultId || detail.id !== entryId) {
    throw new Error('Entry does not match the request')
  }
  const secret = await openMemberSecret(detail.entryKey, detail.memberSecret, vaultKey, {
    organizationId, vaultId, entryId, revision: detail.currentRevision,
  })
  return { entryId, revision: detail.currentRevision, secret }
}

/** The current server and, with an API key, its Key Entry. `changed` replaces an Entry that the same request updates. */
export async function openMcpPackageEntries(
  context: McpPackageContext, entryId: string, changed?: McpPackageEntry,
): Promise<{ server: McpPackageEntry; keyEntry?: McpPackageEntry }> {
  const open = async (id: string) => changed?.entryId === id ? changed : openPackageEntry(context, id)
  const server = await open(entryId)
  if (server.secret.entryType !== 'mcp') throw new Error('Entry is not an MCP server')
  const { auth } = server.secret.content
  return { server, ...(auth.kind === 'header' ? { keyEntry: await open(auth.keyEntryId) } : {}) }
}

export function nextPackageRevision(revision: string): string {
  return (BigInt(revision) + 1n).toString()
}

/** The next package of an existing grant with its current scope, which opens only at the grant's current revision. */
function resealGrant(
  context: McpPackageContext, entries: Awaited<ReturnType<typeof openMcpPackageEntries>>, grant: McpDependentGrant,
): McpGrantPackage {
  const { organizationId, vaultId, vaultSigning } = context
  const material = takeMcpServerMaterial(entries.server.secret, { organizationId, vaultId, entryId: entries.server.entryId })
  try {
    return sealMcpGrantPackage({
      organizationId, vaultId, ...entries, vaultSigning, grantId: grant.grantId,
      packageRevision: nextPackageRevision(grant.packageRevision),
      toolScope: openMcpMemberScope(material, grant.grantId, grant.packageRevision, grant.memberScope),
      agent: {
        agentId: grant.agentId, accessEpoch: grant.agentAccessEpoch, publicKey: grant.recipientPublicKey,
        keySuiteId: grant.recipientKeySuiteId, keyVersion: grant.recipientKeyVersion,
      },
    })
  } finally {
    material.release()
  }
}

/**
 * Fresh packages for every active grant that depends on `entryId`, an MCP server or its Key Entry.
 * `changed` is the revision of that Entry which the caller is about to save.
 */
export async function resealDependentMcpGrants(
  context: McpPackageContext, entryId: string, changed?: McpPackageEntry,
): Promise<{ grant: McpDependentGrant; package: McpGrantPackage }[]> {
  const { grants } = await getMcpDependents(context.vaultId, entryId)
  const servers = new Map<string, Awaited<ReturnType<typeof openMcpPackageEntries>>>()
  const result: { grant: McpDependentGrant; package: McpGrantPackage }[] = []
  for (const grant of grants) {
    const entries = servers.get(grant.mcpEntryId) ?? await openMcpPackageEntries(context, grant.mcpEntryId, changed)
    servers.set(grant.mcpEntryId, entries)
    result.push({ grant, package: resealGrant(context, entries, grant) })
  }
  return result
}
