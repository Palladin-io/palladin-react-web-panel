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
import { create } from 'zustand'
import { forgetEndedMcpGrants, readEndedMcpGrants, recordEndedMcpGrant } from './ended-mcp-grants'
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

/** One rotation of the state and policy keys of a server, leaving out the grants this browser ended. False when none is needed. */
/** Servers whose last answer asked for a rotation; a failure there is shown even without a revocation from here. */
const rotationRequired = new Set<string>()

async function rotateOnce(vaultId: string, entryId: string, ended: ReadonlySet<string>): Promise<boolean> {
  const { privateKey, cryptoSessionGeneration } = useAuthStore.getState()
  if (!privateKey) throw new Error('Vault is locked')
  const [server, detail, vault] = await Promise.all([getMcpServer(vaultId, entryId), getCanonicalEntry(vaultId, entryId), getEncryptedVault(vaultId)])
  if (detail.vaultId !== vaultId || detail.id !== entryId || detail.currentRevision !== await verifiedEntryRevision(vaultId, entryId)) {
    useMemberSyncStore.getState().retry()
    throw new McpEntryChangedError()
  }
  if (server.stateKeyRotationRequired) rotationRequired.add(endedMcpAccessKey(vaultId, entryId))
  else rotationRequired.delete(endedMcpAccessKey(vaultId, entryId))
  if (ended.size === 0 && !server.stateKeyRotationRequired) return false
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
    mcpGrants: { excludeGrantIds: ended, rotatedFrom: previous },
  }, entryId)
  await rotateMcpStateKey(vaultId, entryId, {
    update: material, newStateKeyVersion: rotated.newStateKeyVersion, expectedPolicyRevision: server.policyRevision, policy: rotated.policy,
    ...(lease && rotated.tokenState ? { leaseToken: lease.leaseToken, expectedStateRevision: lease.stateRevision ?? undefined, tokenState: rotated.tokenState } : {}),
  })
  await raiseEntryRevisionFloor(vaultId, entryId, (BigInt(detail.currentRevision) + 1n).toString())
  return true
}

async function nextIndexRevision(vaultId: string, entryId: string, seen: string | null): Promise<void> {
  useMemberSyncStore.getState().retry()
  const deadline = Date.now() + 10_000
  while (currentEntryRevision(vaultId, entryId) === seen && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 250))
}

/** Servers whose last attempt to end access failed while a revocation is still pending, from here or flagged by Palladin. */
export const useEndedMcpAccessStore = create<{ failed: ReadonlySet<string> }>(() => ({ failed: new Set() }))

function markFailed(key: string, failed: boolean) {
  const current = useEndedMcpAccessStore.getState().failed
  if (current.has(key) === failed) return
  const next = new Set(current)
  if (failed) next.add(key)
  else next.delete(key)
  useEndedMcpAccessStore.setState({ failed: next })
}

export function endedMcpAccessKey(vaultId: string, entryId: string): string {
  return `${vaultId}:${entryId}`
}

async function endedGrantsOf(vaultId: string, entryId: string): Promise<Set<string>> {
  return new Set((await readEndedMcpGrants()).filter((grant) => grant.vaultId === vaultId && grant.entryId === entryId).map(({ grantId }) => grantId))
}

async function rotateUntilCommitted(vaultId: string, entryId: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    const seen = currentEntryRevision(vaultId, entryId)
    // Read again each time: a grant revoked meanwhile must be left out as well.
    const ended = await endedGrantsOf(vaultId, entryId)
    try {
      if (await rotateOnce(vaultId, entryId, ended)) await forgetEndedMcpGrants(ended)
      return
    } catch (error) {
      if (await hasApiErrorKey(error, 'mcp-grant-refresh-incomplete')) throw new McpAccessNotEndedError()
      const lost = error instanceof McpEntryChangedError || (await Promise.all(LOST_RACE.map((key) => hasApiErrorKey(error, key)))).some(Boolean)
      if (!lost || attempt >= MAXIMUM_ATTEMPTS) throw error
      await nextIndexRevision(vaultId, entryId, seen)
    }
  }
}

const running = new Map<string, Promise<void>>()

/**
 * Rotates until this browser's own rotation is committed. A rotation by another client proves nothing: it may have
 * kept the grant that ended here, and the server can hide a missing copy. The revoked grants stay stored per account
 * until then, so a later unlock continues. Rotations of one server run one after another.
 */
export async function rotateMcpServerStateKey(vaultId: string, entryId: string, endedGrantId?: string): Promise<void> {
  // Recorded first: every later reseal here must leave the grant out, also when another member rotates.
  if (endedGrantId) await recordEndedMcpGrant({ vaultId, entryId, grantId: endedGrantId })
  if (!canManageMcpAccess(useAuthStore.getState().permissions)) return
  const key = endedMcpAccessKey(vaultId, entryId)
  const rotation = (running.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => rotateUntilCommitted(vaultId, entryId))
  running.set(key, rotation)
  markFailed(key, false)
  try {
    await rotation
  } catch (error) {
    if (rotationRequired.has(key) || (await endedGrantsOf(vaultId, entryId)).size > 0) markFailed(key, true)
    throw error
  } finally {
    if (running.get(key) === rotation) running.delete(key)
  }
}

/** After unlock: finish what an earlier session of this account left. */
export async function resumeEndedMcpAccess(): Promise<void> {
  if (!canManageMcpAccess(useAuthStore.getState().permissions)) return
  const servers = new Map((await readEndedMcpGrants()).map((grant) => [endedMcpAccessKey(grant.vaultId, grant.entryId), grant]))
  await Promise.all([...servers.values()].map(({ vaultId, entryId }) => rotateMcpServerStateKey(vaultId, entryId).catch(() => undefined)))
}

export async function hasEndedMcpGrants(vaultId: string, entryId: string): Promise<boolean> {
  return (await endedGrantsOf(vaultId, entryId)).size > 0
}
