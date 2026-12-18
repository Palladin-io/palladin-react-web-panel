import type { MemberSecretV1 } from '@palladin/crypto'
import type { SecretKeyHandle, VaultSigningKey } from '@palladin/crypto'
import { wipeVaultSigningKey } from '@palladin/crypto'
import { openMemberSecret } from '../../../shared/crypto/entry-protocol'
import { releaseKey } from '../../../shared/crypto/key-lifetime'
import {
  isMcpCryptoError, MCP_GRANT_EXPIRED, MCP_RECIPIENT_CHANGED, openMcpMemberScope, scopeOfCopy, sealMcpGrantPackage,
  type McpGrantPackage, type McpGrantScopeV1, type McpPackageEntry,
} from '../../../shared/crypto/mcp-grant'
import { openMemberVaultKey } from '../../../shared/crypto/vault-protocol'
import { hasApiErrorKey } from '../../../shared/api/error-response'
import { PERMISSION_GRANT_MANAGE, PERMISSION_VAULT_MANAGE } from '../../../shared/lib/permissions'
import { organizationIdFromAccessToken } from '../../../shared/lib/organization-scope'
import { memberKeyFor, useAuthStore } from '../../auth'
import { getCanonicalEntry } from '../api/vault-api'
import { loadOwnedVaultSigningKey } from '../signing-key-migration/vault-signing-key-migration'
import { getEncryptedVault } from '../sync/member-sync-api'
import { raiseEntryRevisionFloor, verifiedEntryRevision } from '../sync/entry-revision-floor'
import { useMemberSyncStore } from '../sync/member-sync-store'
import { readEndedMcpGrants } from './ended-mcp-grants'

type McpMemberSecret = Extract<MemberSecretV1, { entryType: 'mcp' }>
import { changeMcpGrantScope, getMcpDependents, type McpDependentGrant } from './mcp-api'

interface McpPackageContext {
  organizationId: string
  vaultId: string
  vaultKey: SecretKeyHandle
  /** From the member's own opened Vault key envelope. */
  vaultKeyVersion: number
  vaultSigning: VaultSigningKey
}

/** The version of the Vault key this member opened; its envelope authenticates the descriptor. */
export function ownVaultKeyVersion(vault: { memberVaultKey: { wrappedVaultKey: { descriptor: { wrappedKeyVersion: number } } } }): number {
  return vault.memberVaultKey.wrappedVaultKey.descriptor.wrappedKeyVersion
}

/** The Agent key the server names is not the one a member granted; only revoking and granting again changes it. */
export class McpRecipientChangedError extends Error {
  readonly agentId: string
  constructor(agentId: string) {
    super('The Agent key of an MCP access grant changed')
    this.name = 'McpRecipientChangedError'
    this.agentId = agentId
  }
}

export interface McpGrantSession extends McpPackageContext {
  /** Throws once the Vault was locked, so nothing sealed before a lock is sent after it. */
  assertSession: () => void
}

/** Runs `run` with this member's Vault key and its version, and frees the key afterwards. */
export async function withMemberVaultKey<T>(vaultId: string, run: (vaultKey: SecretKeyHandle, vaultKeyVersion: number) => Promise<T>): Promise<T> {
  const { privateKey, accessToken } = useAuthStore.getState()
  const organizationId = organizationIdFromAccessToken(accessToken)
  if (!privateKey || !organizationId) throw new Error('Vault is locked')
  const vault = await getEncryptedVault(vaultId)
  if (vault.id !== vaultId || vault.organizationId !== organizationId) throw new Error('Vault does not match the request')
  const vaultKey = await openMemberVaultKey(vault.memberVaultKey, memberKeyFor(privateKey))
  try {
    return await run(vaultKey, ownVaultKeyVersion(vault))
  } finally {
    releaseKey(vaultKey)
  }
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
    return await run({ organizationId, vaultId, vaultKey, vaultKeyVersion: ownVaultKeyVersion(vault), vaultSigning, assertSession })
  } finally {
    wipeVaultSigningKey(vaultSigning)
    releaseKey(vaultKey)
  }
}

/** An Entry is not at the revision this device verified or the member reviewed, so nothing may be sealed from it. */
export class McpEntryChangedError extends Error {
  constructor() {
    super('The Entry changed, or an old copy of it was received')
    this.name = 'McpEntryChangedError'
  }
}

/** The member index is the authority for the current revision; the answer that carries an Entry is not. */
async function assertCurrentRevision(vaultId: string, entryId: string, revision: string): Promise<void> {
  if (await verifiedEntryRevision(vaultId, entryId) === revision) return
  useMemberSyncStore.getState().retry()
  throw new McpEntryChangedError()
}

async function openPackageEntry({ organizationId, vaultId, vaultKey }: McpPackageContext, entryId: string): Promise<McpPackageEntry> {
  const detail = await getCanonicalEntry(vaultId, entryId)
  if (detail.organizationId !== organizationId || detail.vaultId !== vaultId || detail.id !== entryId) {
    throw new Error('Entry does not match the request')
  }
  await assertCurrentRevision(vaultId, entryId, detail.currentRevision)
  const secret = await openMemberSecret(detail.entryKey, detail.memberSecret, vaultKey, {
    organizationId, vaultId, entryId, revision: detail.currentRevision,
  })
  await raiseEntryRevisionFloor(vaultId, entryId, detail.currentRevision)
  return { entryId, revision: detail.currentRevision, secret }
}

interface McpPackageEntries { server: McpPackageEntry; keyEntry?: McpPackageEntry }

/** The current server and, with an API key, its Key Entry. `changed` replaces an Entry that the same request updates. */
async function openMcpPackageEntries(context: McpPackageContext, entryId: string, changed?: McpPackageEntry): Promise<McpPackageEntries> {
  const open = async (id: string) => changed?.entryId === id ? changed : openPackageEntry(context, id)
  const server = await open(entryId)
  if (server.secret.entryType !== 'mcp') throw new Error('Entry is not an MCP server')
  const { auth } = server.secret.content
  return { server, ...(auth.kind === 'header' ? { keyEntry: await open(auth.keyEntryId) } : {}) }
}

/** The entries for access a member decided about; another server than the reviewed one is refused. */
export async function openReviewedMcpEntries(
  context: McpPackageContext, entryId: string, reviewedRevision: string | null,
): Promise<McpPackageEntries> {
  const entries = await openMcpPackageEntries(context, entryId)
  if (entries.server.revision !== reviewedRevision) throw new McpEntryChangedError()
  return entries
}

export function nextPackageRevision(revision: string): string {
  return (BigInt(revision) + 1n).toString()
}

/** The opened copy of a grant: its scope, the granted Agent key and the expiry. */
export function openGrantCopy(
  context: Pick<McpPackageContext, 'organizationId' | 'vaultId' | 'vaultKey' | 'vaultKeyVersion'>, server: McpPackageEntry,
  grant: Pick<McpDependentGrant, 'grantId' | 'packageRevision' | 'memberScope'>, stateKeyVersion?: number,
): McpGrantScopeV1 {
  if (server.secret.entryType !== 'mcp') throw new Error('Entry is not an MCP server')
  const { organizationId, vaultId, vaultKey, vaultKeyVersion } = context
  return openMcpMemberScope(vaultKey, {
    organizationId, vaultId, entryId: server.entryId, grantId: grant.grantId, packageRevision: grant.packageRevision, vaultKeyVersion,
    stateKeyVersion: stateKeyVersion ?? server.secret.content.stateKey.version,
  }, grant.memberScope)
}

/**
 * The next package of an existing grant with the scope, Agent key and expiry of its copy. `rotatedFrom` is the verified
 * current server when the same request rotates its state key: the copy opens at its version and goes to the core as is.
 */
function resealGrant(
  context: McpPackageContext, entries: McpPackageEntries, grant: McpDependentGrant, rotatedFrom?: McpMemberSecret,
): McpGrantPackage {
  const copy = openGrantCopy(context, entries.server, grant, rotatedFrom?.content.stateKey.version)
  try {
    return sealMcpGrantPackage({
      ...context, ...entries, grantId: grant.grantId, packageRevision: nextPackageRevision(grant.packageRevision),
      toolScope: scopeOfCopy(copy),
      basis: rotatedFrom ? { kind: 'rotatedScope', copy: grant.memberScope, previous: rotatedFrom } : { kind: 'openedScope', copy: grant.memberScope },
      agent: {
        agentId: grant.agentId, accessEpoch: grant.agentAccessEpoch, publicKey: grant.recipientPublicKey,
        keySuiteId: grant.recipientKeySuiteId, keyVersion: grant.recipientKeyVersion,
      },
    })
  } catch (error) {
    throw isMcpCryptoError(error, MCP_RECIPIENT_CHANGED) ? new McpRecipientChangedError(grant.agentId) : error
  }
}

/** Seals the next packages of several grants, reading each server once. An expired grant is left out. */
function mcpGrantResealer(context: McpPackageContext, changed?: McpPackageEntry, rotatedFrom?: McpMemberSecret) {
  const servers = new Map<string, Promise<McpPackageEntries>>()
  return async (grant: McpDependentGrant): Promise<McpGrantPackage | null> => {
    const entries = servers.get(grant.mcpEntryId) ?? openMcpPackageEntries(context, grant.mcpEntryId, changed)
    servers.set(grant.mcpEntryId, entries)
    try {
      return resealGrant(context, await entries, grant, rotatedFrom)
    } catch (error) {
      if (isMcpCryptoError(error, MCP_GRANT_EXPIRED)) return null
      throw error
    }
  }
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
/** Grants revoked from this browser whose server keys have not changed yet never get a new package here. */
async function endedGrantIds(): Promise<Set<string>> {
  return new Set((await readEndedMcpGrants()).map(({ grantId }) => grantId))
}

export interface McpResealOptions {
  /** Grants this member ended; they get no package whatever the server lists. */
  excludeGrantIds?: ReadonlySet<string>
  /** The verified current server, when the same request rotates its state key. */
  rotatedFrom?: McpMemberSecret
}

export async function resealMcpGrantsOfEntry(
  context: Omit<McpPackageContext, 'vaultSigning'>, privateKey: SecretKeyHandle, changed: McpPackageEntry, options: McpResealOptions = {},
): Promise<McpGrantPackage[]> {
  const { entryType } = changed.secret
  if (entryType !== 'mcp' && (entryType !== 'key' || !hasMcpServer(context.vaultId))) return []
  const ended = await endedGrantIds()
  const grants = (await getMcpDependents(context.vaultId, changed.entryId)).grants
    .filter(({ grantId }) => !options.excludeGrantIds?.has(grantId) && !ended.has(grantId))
  if (grants.length === 0) return []
  if ((useAuthStore.getState().permissions & PERMISSION_GRANT_MANAGE) === 0) throw new McpGrantPermissionError()
  await assertCurrentRevision(context.vaultId, changed.entryId, (BigInt(changed.revision) - 1n).toString())
  const { signing } = await loadOwnedVaultSigningKey(context.vaultId, context.vaultKey, privateKey)
  try {
    const reseal = mcpGrantResealer({ ...context, vaultSigning: signing }, changed, options.rotatedFrom)
    const packages: McpGrantPackage[] = []
    for (const grant of grants) {
      const sealed = await reseal(grant)
      if (sealed) packages.push(sealed)
    }
    return packages
  } finally {
    wipeVaultSigningKey(signing)
  }
}

export interface McpGrantRepair {
  repaired: number
  /** Agents that still have no package they can use. */
  failedAgentIds: string[]
}

/**
 * Seals again the packages an Agent cannot use any more, for example after its server was restored. Each grant is
 * on its own, so one that cannot be repaired does not keep the other Agents without access.
 */
export async function repairMcpGrants(vaultId: string, entryId: string): Promise<McpGrantRepair> {
  const result: McpGrantRepair = { repaired: 0, failedAgentIds: [] }
  const ended = await endedGrantIds()
  const outdated = (await getMcpDependents(vaultId, entryId)).grants.filter((grant) => grant.needsRefresh && !ended.has(grant.grantId))
  if (outdated.length === 0) return result
  await withMcpGrantSession(vaultId, async (session) => {
    const reseal = mcpGrantResealer(session)
    for (const grant of outdated) {
      try {
        const material = await reseal(grant)
        if (!material) continue
        session.assertSession()
        await changeMcpGrantScope(vaultId, grant.mcpEntryId, grant.grantId, { expectedPackageRevision: grant.packageRevision, ...material })
        result.repaired += 1
      } catch (error) {
        // Another Agent key than the granted one: nothing more is sealed until a member decides.
        if (error instanceof McpRecipientChangedError) {
          result.failedAgentIds.push(grant.agentId)
          break
        }
        // Another client repaired it first.
        if (await hasApiErrorKey(error, 'mcp-package-stale')) result.repaired += 1
        else result.failedAgentIds.push(grant.agentId)
      }
    }
  })
  return result
}

/** MCP access needs both: without Vault management a member cannot open the server it seals. */
export function canManageMcpAccess(permissions: number): boolean {
  return (permissions & PERMISSION_GRANT_MANAGE) !== 0 && (permissions & PERMISSION_VAULT_MANAGE) !== 0
}
