import { api } from '../../../shared/api/client'
import type { CanonicalEntryEnvelopes } from '../../../shared/crypto/entry-protocol'
import type { NewMcpObjects } from '../../../shared/crypto/mcp-create'
import type { EntryUpdateMaterial } from '../api/vault-api'
import type { McpGrantPackage } from '../../../shared/crypto/mcp-grant'
import type { McpCatalogChanges, McpObjectEnvelope, McpToolAccess, SealedMcpServer } from '../../../shared/crypto/mcp-server'

export type McpConnectionState = 'connected' | 'reconnectRecommended' | 'reconnectRequired'

/** `GET …/mcp-servers/{entryId}`. The server cannot read the name, host, tools or classifications. */
export interface McpServerResponse extends SealedMcpServer {
  vaultId: string
  entryId: string
  connectionState: McpConnectionState
  lastRefreshedAt: string | null
  agentsCanReconnect: boolean
  proposal: McpCatalogProposal | null
  /** Access ended, so the state and policy keys have to change. */
  stateKeyRotationRequired: boolean
}

export interface McpCatalogProposal {
  changeId: string
  detectedByAgentId: string | null
  detectedAt: string
  baseCatalogRevision: string
  proposal: McpObjectEnvelope
}

export interface McpPolicyUpdate {
  expectedPolicyRevision: string
  policy: McpObjectEnvelope
  autoApproveToolChanges: boolean
  agentsCanReconnect: boolean
  /** The catalog on the member's screen; required when automatic approval is switched off. */
  expectedCatalogRevision?: string
  classificationChange?: { toolRef: string; from: McpToolAccess; to: McpToolAccess }
}

const serverPath = (vaultId: string, entryId: string) => `api/vaults/${vaultId}/mcp-servers/${entryId}`

export function getMcpServer(vaultId: string, entryId: string, signal?: AbortSignal): Promise<McpServerResponse> {
  return api.get(serverPath(vaultId, entryId), { signal }).json()
}

/** Without a token state, a server with OAuth starts as `reconnectRequired`. */
export async function createMcpServer(vaultId: string, server: NewMcpObjects & {
  entry: CanonicalEntryEnvelopes & { vaultId: string; entryId: string; deliveryPolicy: 'callOnly' }
  /** The existing Key Entry of a server with an API key. */
  keyEntryId?: string
  /** A new Key Entry for the key the member typed, created with the server. */
  keyEntry?: CanonicalEntryEnvelopes & { vaultId: string; entryId: string; deliveryPolicy: 'standard' }
}): Promise<void> {
  await api.post(`api/vaults/${vaultId}/mcp-servers`, { json: server })
}

export async function updateMcpServer(vaultId: string, entryId: string, change: {
  update: EntryUpdateMaterial
  /** The current Key Entry of a server with an API key; absent for OAuth. */
  keyEntryId?: string
  /** True when the address or the authentication changed: the stored token state must not reach the new address. */
  resetConnection: boolean
}): Promise<void> {
  await api.put(serverPath(vaultId, entryId), { json: { ...change, update: { vaultId, entryId, ...change.update } } })
}

export interface McpLease {
  leaseToken: string
  expiresAt: string
  stateRevision: string | null
  stateKeyVersion: number
  tokenState: McpObjectEnvelope | null
}

export function takeMcpLease(vaultId: string, entryId: string): Promise<McpLease> {
  return api.post(`${serverPath(vaultId, entryId)}/refresh-lease`, { json: {} }).json()
}

export async function rotateMcpStateKey(vaultId: string, entryId: string, rotation: {
  update: EntryUpdateMaterial
  newStateKeyVersion: number
  expectedPolicyRevision: string
  policy: McpObjectEnvelope
  leaseToken?: string
  expectedStateRevision?: string
  tokenState?: McpObjectEnvelope
}): Promise<void> {
  await api.post(`${serverPath(vaultId, entryId)}/state-key-rotation`, { json: { ...rotation, update: { vaultId, entryId, ...rotation.update } } })
}

export async function updateMcpPolicy(vaultId: string, entryId: string, update: McpPolicyUpdate): Promise<void> {
  await api.put(`${serverPath(vaultId, entryId)}/policy`, { json: update })
}

export async function publishMcpCatalog(vaultId: string, entryId: string, publication: {
  expectedCatalogRevision: string
  catalogRef: string
  catalog: McpObjectEnvelope
  changes: McpCatalogChanges
}): Promise<void> {
  await api.put(`${serverPath(vaultId, entryId)}/catalog`, { json: publication })
}

export async function approveMcpCatalogChange(vaultId: string, entryId: string, changeId: string, approval: {
  expectedCatalogRevision: string
  catalogRef: string
  catalog: McpObjectEnvelope
  expectedPolicyRevision: string
  policy: McpObjectEnvelope
}): Promise<void> {
  await api.post(`${serverPath(vaultId, entryId)}/catalog-changes/${changeId}/approve`, { json: approval })
}

export async function rejectMcpCatalogChange(vaultId: string, entryId: string, changeId: string): Promise<void> {
  await api.post(`${serverPath(vaultId, entryId)}/catalog-changes/${changeId}/reject`, { json: {} })
}

export interface McpServerState {
  vaultId: string
  entryId: string
  connectionState: McpConnectionState
  pendingCatalogChange: boolean
  stateKeyRotationRequired: boolean
}

/** The state of every MCP server this member can reach; it has no name or host. */
export async function listMcpServerStates(signal?: AbortSignal): Promise<McpServerState[]> {
  const states: McpServerState[] = []
  for (;;) {
    const last = states.at(-1)
    const { items, hasMore } = await api.get('api/mcp-servers', {
      signal, ...(last ? { searchParams: { afterVaultId: last.vaultId, afterEntryId: last.entryId } } : {}),
    }).json<{ items: McpServerState[]; hasMore: boolean }>()
    states.push(...items)
    if (!hasMore || items.length === 0) return states
  }
}

/** At most one of both limits; neither means until revoked. */
export interface McpGrantLimits { expiresAt?: string; queryLimit?: number }

export async function createMcpGrant(
  vaultId: string, entryId: string, body: McpGrantPackage & McpGrantLimits & { grantId: string; agentId: string },
): Promise<void> {
  await api.post(`${serverPath(vaultId, entryId)}/grants`, { json: body })
}

export async function approveMcpGrant(
  vaultId: string, entryId: string, grantId: string, body: McpGrantPackage & McpGrantLimits,
): Promise<void> {
  await api.put(`${serverPath(vaultId, entryId)}/grants/${grantId}/approve`, { json: body })
}

export async function changeMcpGrantScope(
  vaultId: string, entryId: string, grantId: string, body: McpGrantPackage & { expectedPackageRevision: string },
): Promise<void> {
  await api.put(`${serverPath(vaultId, entryId)}/grants/${grantId}/scope`, { json: body })
}

export interface McpDependentGrant {
  grantId: string
  agentId: string
  agentAccessEpoch: number
  recipientKeyVersion: number
  recipientPublicKey: string
  recipientKeySuiteId: string
  mcpEntryId: string
  packageRevision: string
  /** The Agent cannot use this package any more; a member has to seal it again. */
  needsRefresh: boolean
  memberScope: McpObjectEnvelope
}

/** What depends on an MCP server or on its Key Entry. */
export function getMcpDependents(vaultId: string, entryId: string): Promise<{ mcpEntryIds: string[]; grants: McpDependentGrant[] }> {
  return api.get(`api/vaults/${vaultId}/entries/${entryId}/mcp-dependents`).json()
}
