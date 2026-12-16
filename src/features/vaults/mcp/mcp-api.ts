import { api } from '../../../shared/api/client'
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
}

export interface McpCatalogProposal {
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
