import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  mcpToolAccessOf, openMcpServerObjects, type McpCatalogV1, type McpToolAccess, type McpToolClassification, type McpToolPolicyV1,
} from '../../../shared/crypto/mcp-server'
import { useAuthStore } from '../../auth'
import { getMcpServer, type McpCatalogProposal, type McpConnectionState } from './mcp-api'
import { withMcpServerMaterial, type McpEntryHead } from './mcp-material'

const RECENT_CHANGE_MS = 7 * 24 * 60 * 60 * 1000

export interface McpToolView {
  name: string
  description: string
  access: McpToolAccess
  /** What the server's own hints say; `access` differs only after a member's choice. */
  serverAccess: McpToolAccess
  classified: boolean
  recentChange: 'added' | 'changed' | null
  /** The description is cut and nothing proves the shown part. */
  shortened: boolean
}

/** What the MCP detail shows. It never holds a key, a token, a header value or the full URL. */
export interface McpServerDetail {
  head: McpEntryHead
  description: string | null
  authKind: 'oauth' | 'header'
  /** Entries of the same Vault, named in the encrypted MemberSecret. */
  apiKeyEntryId: string | null
  signInEntryId: string | null
  connectionState: McpConnectionState
  lastRefreshedAt: string | null
  autoRefresh: boolean | null
  agentsCanReconnect: boolean
  autoApproveToolChanges: boolean
  /** Null when the catalog could not be verified. */
  tools: McpToolView[] | null
  skippedToolCount: number
  /** The exact state on the screen, which the next policy write replaces. */
  shown: {
    policyRevision: string
    policy: McpToolPolicyV1
    catalogRevision: string
    catalog: McpCatalogV1 | null
    proposal: McpCatalogProposal | null
  }
}

export const mcpServerQueryKey = ({ vaultId, entryId }: Pick<McpEntryHead, 'vaultId' | 'entryId'>) => ['mcp', 'server', vaultId, entryId] as const

/** Highest token state revision seen per server in this unlock session; an older answer is a replay. */
const seenStateRevisions = new Map<string, { session: number; revision: bigint }>()

function assertNotReplayed({ vaultId, entryId }: McpEntryHead, stateRevision: string | null): void {
  if (stateRevision === null) return
  const session = useAuthStore.getState().cryptoSessionGeneration
  const key = `${vaultId}:${entryId}`
  const seen = seenStateRevisions.get(key)
  const revision = BigInt(stateRevision)
  if (seen?.session === session && revision < seen.revision) throw new Error('MCP token state revision moved back')
  seenStateRevisions.set(key, { session, revision })
}

export async function loadMcpServer(head: McpEntryHead, signal?: AbortSignal): Promise<McpServerDetail> {
  const response = await getMcpServer(head.vaultId, head.entryId, signal)
  assertNotReplayed(head, response.stateRevision)
  return withMcpServerMaterial(head, (material) => {
    const { policy, catalog, autoRefresh } = openMcpServerObjects(material, response)
    return {
      head, autoRefresh,
      description: material.description,
      authKind: material.auth.kind,
      apiKeyEntryId: material.auth.kind === 'header' ? material.auth.keyEntryId : null,
      signInEntryId: material.signInEntryId,
      connectionState: response.connectionState,
      lastRefreshedAt: response.lastRefreshedAt,
      agentsCanReconnect: response.agentsCanReconnect && policy.agentsCanReconnect,
      // The stricter of the two values applies, as in the Agent runtime.
      autoApproveToolChanges: response.autoApproveToolChanges && policy.autoApproveToolChanges,
      tools: catalog ? toolViews(catalog, policy) : null,
      skippedToolCount: catalog?.skippedToolCount ?? 0,
      shown: {
        policyRevision: response.policyRevision, policy, catalogRevision: response.catalogRevision, catalog, proposal: response.proposal,
      },
    }
  })
}

function toolViews(catalog: McpCatalogV1, policy: McpToolPolicyV1): McpToolView[] {
  const classifications = new Map<string, McpToolClassification>(policy.classifications.map(({ tool, access }) => [tool, access]))
  const recentSince = Date.now() - RECENT_CHANGE_MS
  return catalog.tools.map((tool) => {
    const classification = classifications.get(tool.name) ?? null
    return {
      name: tool.name,
      description: tool.description,
      access: mcpToolAccessOf(tool, classification),
      serverAccess: mcpToolAccessOf(tool, null),
      classified: classification !== null,
      recentChange: tool.change && Date.parse(tool.change.at) >= recentSince ? tool.change.kind : null,
      shortened: tool.reduced?.description !== undefined,
    }
  })
}

export function useMcpServer(head: McpEntryHead) {
  const queryClient = useQueryClient()
  const sessionKey = useAuthStore((state) => state.privateKey)
  const session = useAuthStore((state) => state.cryptoSessionGeneration)
  const { vaultId, entryId, currentRevision, currentKeyVersion } = head
  const query = useQuery({
    queryKey: [...mcpServerQueryKey({ vaultId, entryId }), currentRevision, currentKeyVersion, session],
    queryFn: ({ signal }) => loadMcpServer({ vaultId, entryId, currentRevision, currentKeyVersion }, signal),
    enabled: sessionKey !== null,
    staleTime: 0,
    gcTime: 0,
  })
  useEffect(() => {
    if (!sessionKey) queryClient.removeQueries({ queryKey: mcpServerQueryKey({ vaultId, entryId }) })
  }, [queryClient, sessionKey, vaultId, entryId])
  // A disabled query keeps its last result while it is observed; decrypted data must not outlive the key.
  return { ...query, data: sessionKey ? query.data : undefined }
}
