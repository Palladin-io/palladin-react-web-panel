import { hasApiErrorKey } from '../../../shared/api/error-response'
import { openMemberSecret } from '../../../shared/crypto/entry-protocol'
import { releaseKey } from '../../../shared/crypto/key-lifetime'
import { rotateMcpServerKeys } from '../../../shared/crypto/mcp-rotation'
import { openMemberVaultKey } from '../../../shared/crypto/vault-protocol'
import { memberKeyFor, useAuthStore } from '../../auth'
import { getCanonicalEntry } from '../api/vault-api'
import { raiseEntryRevisionFloor, verifiedEntryRevision } from '../sync/entry-revision-floor'
import { getEncryptedVault } from '../sync/member-sync-api'
import { currentEntryRevision, useMemberSyncStore } from '../sync/member-sync-store'
import { prepareCanonicalEntryUpdate } from '../use-update-canonical-entry'
import { getMcpServer, rotateMcpStateKey, takeMcpLease } from './mcp-api'
import { canManageMcpAccess, McpEntryChangedError } from './mcp-grant-material'

/** The server still wants a package for a grant this member ended, so the access did not fully end. */
export class McpAccessNotEndedError extends Error {
  constructor() {
    super('The MCP access could not be fully ended')
    this.name = 'McpAccessNotEndedError'
  }
}

const LOST_RACE = ['mcp-policy-stale', 'mcp-state-stale', 'mcp-package-stale', 'mcp-lease-lost', 'stale-revision']
const MAXIMUM_ATTEMPTS = 5

/** Grants this member ended in this unlock session; only a rotation without them proves that they ended. */
const endedGrants = new Map<string, { session: number; grantIds: Set<string> }>()

function ended(vaultId: string, entryId: string): Set<string> {
  const session = useAuthStore.getState().cryptoSessionGeneration
  const key = `${vaultId}:${entryId}`
  const current = endedGrants.get(key)
  if (current?.session === session) return current.grantIds
  const grantIds = new Set<string>()
  endedGrants.set(key, { session, grantIds })
  return grantIds
}

export function hasEndedGrants(vaultId: string, entryId: string): boolean {
  return ended(vaultId, entryId).size > 0
}

/** One rotation of the state and policy keys of a server, leaving out the grants this member ended. */
async function rotateOnce(vaultId: string, entryId: string): Promise<void> {
  const { privateKey, cryptoSessionGeneration } = useAuthStore.getState()
  if (!privateKey) throw new Error('Vault is locked')
  const [server, detail, vault] = await Promise.all([getMcpServer(vaultId, entryId), getCanonicalEntry(vaultId, entryId), getEncryptedVault(vaultId)])
  if (detail.vaultId !== vaultId || detail.id !== entryId || detail.currentRevision !== await verifiedEntryRevision(vaultId, entryId)) {
    useMemberSyncStore.getState().retry()
    throw new McpEntryChangedError()
  }
  const vaultKey = await openMemberVaultKey(vault.memberVaultKey, memberKeyFor(privateKey))
  const previous = await openMemberSecret(detail.entryKey, detail.memberSecret, vaultKey, {
    organizationId: detail.organizationId, vaultId, entryId, revision: detail.currentRevision,
  }).finally(() => releaseKey(vaultKey))
  if (previous.entryType !== 'mcp') throw new Error('Entry is not an MCP server')
  const lease = server.tokenState ? await takeMcpLease(vaultId, entryId) : null
  if (lease && lease.stateKeyVersion !== previous.content.stateKey.version) throw new McpEntryChangedError()
  const rotated = rotateMcpServerKeys({
    previous, scope: { organizationId: detail.organizationId, vaultId, entryId },
    policyRevision: server.policyRevision, policy: server.policy,
    ...(lease?.tokenState && lease.stateRevision ? { state: { stateRevision: lease.stateRevision, tokenState: lease.tokenState } } : {}),
  })
  const { material } = await prepareCanonicalEntryUpdate(vaultId, {
    detail, vault, cryptoSessionGeneration, previousCanonicalMemberSecret: previous, nextCanonicalMemberSecret: rotated.secret,
    mcpGrants: { excludeGrantIds: new Set(ended(vaultId, entryId)), copyStateKeyVersion: previous.content.stateKey.version },
  }, entryId)
  await rotateMcpStateKey(vaultId, entryId, {
    update: material, newStateKeyVersion: rotated.newStateKeyVersion, expectedPolicyRevision: server.policyRevision, policy: rotated.policy,
    ...(lease && rotated.tokenState ? { leaseToken: lease.leaseToken, expectedStateRevision: lease.stateRevision ?? undefined, tokenState: rotated.tokenState } : {}),
  })
  await raiseEntryRevisionFloor(vaultId, entryId, (BigInt(detail.currentRevision) + 1n).toString())
}

async function nextIndexRevision(vaultId: string, entryId: string, seen: string | null): Promise<void> {
  useMemberSyncStore.getState().retry()
  const deadline = Date.now() + 10_000
  while (currentEntryRevision(vaultId, entryId) === seen && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 250))
}

/**
 * Rotates until this member's own rotation is committed. A rotation by another client proves nothing: it may have
 * kept the grant that ended here, and the server can hide a missing copy.
 */
export async function rotateMcpServerStateKey(vaultId: string, entryId: string, endedGrantId?: string): Promise<void> {
  if (!canManageMcpAccess(useAuthStore.getState().permissions)) return
  if (endedGrantId) ended(vaultId, entryId).add(endedGrantId)
  for (let attempt = 1; ; attempt += 1) {
    const seen = currentEntryRevision(vaultId, entryId)
    try {
      await rotateOnce(vaultId, entryId)
      ended(vaultId, entryId).clear()
      return
    } catch (error) {
      if (await hasApiErrorKey(error, 'mcp-grant-refresh-incomplete')) throw new McpAccessNotEndedError()
      const lost = error instanceof McpEntryChangedError || (await Promise.all(LOST_RACE.map((key) => hasApiErrorKey(error, key)))).some(Boolean)
      if (!lost || attempt >= MAXIMUM_ATTEMPTS) throw error
      await nextIndexRevision(vaultId, entryId, seen)
    }
  }
}
