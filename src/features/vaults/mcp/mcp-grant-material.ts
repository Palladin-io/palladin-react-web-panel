import type { SecretKeyHandle, VaultSigningKey } from '@palladin/crypto'
import { wipeVaultSigningKey } from '@palladin/crypto'
import { openMemberSecret } from '../../../shared/crypto/entry-protocol'
import { releaseKey } from '../../../shared/crypto/key-lifetime'
import { openMcpMemberScope, sealMcpGrantPackage, type McpGrantPackage, type McpPackageEntry } from '../../../shared/crypto/mcp-grant'
import { takeMcpServerMaterial } from '../../../shared/crypto/mcp-server'
import { openMemberVaultKey } from '../../../shared/crypto/vault-protocol'
import { hasApiErrorKey } from '../../../shared/api/error-response'
import { PERMISSION_GRANT_MANAGE, PERMISSION_VAULT_MANAGE } from '../../../shared/lib/permissions'
import { organizationIdFromAccessToken } from '../../../shared/lib/organization-scope'
import { memberKeyFor, useAuthStore } from '../../auth'
import { getCanonicalEntry } from '../api/vault-api'
import { loadOwnedVaultSigningKey } from '../signing-key-migration/vault-signing-key-migration'
import { getEncryptedVault } from '../sync/member-sync-api'
import { useMemberSyncStore } from '../sync/member-sync-store'
import { changeMcpGrantScope, getMcpDependents, type McpDependentGrant } from './mcp-api'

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

/** New packages with unchanged scopes for `grants`. `changed` is the Entry revision the caller is about to save. */
async function resealGrants(
  context: McpPackageContext, grants: readonly McpDependentGrant[], changed?: McpPackageEntry,
): Promise<{ grant: McpDependentGrant; material: McpGrantPackage }[]> {
  const servers = new Map<string, Awaited<ReturnType<typeof openMcpPackageEntries>>>()
  const result: { grant: McpDependentGrant; material: McpGrantPackage }[] = []
  for (const grant of grants) {
    const entries = servers.get(grant.mcpEntryId) ?? await openMcpPackageEntries(context, grant.mcpEntryId, changed)
    servers.set(grant.mcpEntryId, entries)
    result.push({ grant, material: resealGrant(context, entries, grant) })
  }
  return result
}

/** Agents use the server, and only a member who manages access can give them the new revision. */
export class McpGrantPermissionError extends Error {
  constructor() {
    super('Changing this Entry needs permission to manage access')
    this.name = 'McpGrantPermissionError'
  }
}

/** Whether this Vault has an MCP server at all, so other Entry updates do not ask for dependents. */
function hasMcpServer(vaultId: string): boolean {
  return [...useMemberSyncStore.getState().vaults.get(vaultId)?.entries.values() ?? []].some((record) => record.payload?.entryType === 'mcp')
}

/**
 * The packages an update of an MCP server or a Key must carry: one for every active grant of that server, or
 * of the servers that use the Key. The backend saves the Entry only together with the complete set.
 */
export async function resealMcpGrantsOfEntry(
  context: Omit<McpPackageContext, 'vaultSigning'>, privateKey: SecretKeyHandle, changed: McpPackageEntry,
): Promise<McpGrantPackage[]> {
  const { entryType } = changed.secret
  if (entryType !== 'mcp' && (entryType !== 'key' || !hasMcpServer(context.vaultId))) return []
  const { grants } = await getMcpDependents(context.vaultId, changed.entryId)
  if (grants.length === 0) return []
  if ((useAuthStore.getState().permissions & PERMISSION_GRANT_MANAGE) === 0) throw new McpGrantPermissionError()
  const { signing } = await loadOwnedVaultSigningKey(context.vaultId, context.vaultKey, privateKey)
  try {
    return (await resealGrants({ ...context, vaultSigning: signing }, grants, changed)).map(({ material }) => material)
  } finally {
    wipeVaultSigningKey(signing)
  }
}

/**
 * Seals again the packages an Agent cannot use any more, for example after its server was restored. A grant
 * that another client repaired first is left as it is. Returns how many grants were outdated.
 */
export async function repairMcpGrants(vaultId: string, entryId: string): Promise<number> {
  const outdated = (await getMcpDependents(vaultId, entryId)).grants.filter((grant) => grant.needsRefresh)
  if (outdated.length === 0) return 0
  await withMcpGrantSession(vaultId, async (session) => {
    for (const { grant, material } of await resealGrants(session, outdated)) {
      session.assertSession()
      try {
        await changeMcpGrantScope(vaultId, grant.mcpEntryId, grant.grantId, { expectedPackageRevision: grant.packageRevision, ...material })
      } catch (error) {
        if (!await hasApiErrorKey(error, 'mcp-package-stale')) throw error
      }
    }
  })
  return outdated.length
}

export function canRepairMcpGrants(permissions: number): boolean {
  return (permissions & PERMISSION_GRANT_MANAGE) !== 0 && (permissions & PERMISSION_VAULT_MANAGE) !== 0
}
