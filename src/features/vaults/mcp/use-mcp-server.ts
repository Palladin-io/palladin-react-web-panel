import { useEffect } from 'react'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  mcpToolAccessOf, openMcpCatalogDiff, openMcpServerObjects, type McpCatalogTool, type McpCatalogV1, type McpServerMaterial, type McpToolAccess, type McpToolClassification, type McpToolPolicyV1,
} from '../../../shared/crypto/mcp-server'
import { useAuthStore } from '../../auth'
import { getMcpServer, type McpCatalogProposal, type McpConnectionState } from './mcp-api'
import { withMcpServerMaterial, type McpEntryHead } from './mcp-material'

const RECENT_CHANGE_MS = 7 * 24 * 60 * 60 * 1000

/** One version of a tool in a change the member has to decide about. */
export interface McpToolVersion {
  name: string
  title: string | null
  description: string
  shortened: boolean
  access: McpToolAccess
  parameters: string[]
  output: string[]
}

export interface McpChangedTool {
  before: McpToolVersion
  after: McpToolVersion
  /** Parts whose full definition differs, also when the shown summary reads the same. */
  differs: { access: boolean; parameters: boolean; output: boolean }
}

export interface McpCatalogChangeView {
  changeId: string
  detectedByAgentId: string | null
  detectedAt: string
  /** Null when the change does not open or was made for another catalog; it can only be rejected then. */
  tools: { added: McpToolVersion[]; changed: McpChangedTool[]; removed: McpToolVersion[]; skippedToolCount: number } | null
}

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
  /** A tool change that waits for a member's approval. */
  catalogChange: McpCatalogChangeView | null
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
      catalogChange: response.proposal ? catalogChangeView(material, response.proposal, response.catalogRevision, catalog, policy) : null,
      shown: {
        policyRevision: response.policyRevision, policy, catalogRevision: response.catalogRevision, catalog, proposal: response.proposal,
      },
    }
  })
}

function catalogChangeView(
  material: McpServerMaterial, proposal: McpCatalogProposal, catalogRevision: string, catalog: McpCatalogV1 | null, policy: McpToolPolicyV1,
): McpCatalogChangeView {
  const { changeId, detectedByAgentId, detectedAt } = proposal
  const version = (tool: McpCatalogTool): McpToolVersion => ({
    name: tool.name, title: tool.title, description: tool.description, shortened: tool.reduced?.description !== undefined,
    access: mcpToolAccessOf(tool, policy.classifications.find((item) => item.tool === tool.name)?.access ?? null),
    parameters: propertySummary(tool.inputSchema), output: propertySummary(tool.outputSchema),
  })
  const differs = (left: unknown, right: unknown) => JSON.stringify(left) !== JSON.stringify(right)
  let tools: McpCatalogChangeView['tools'] = null
  if (catalog && proposal.baseCatalogRevision === catalogRevision) {
    try {
      const diff = openMcpCatalogDiff(material, catalog, proposal)
      tools = {
        added: diff.added.map(version), removed: diff.removed.map(version), skippedToolCount: diff.next.skippedToolCount,
        changed: diff.changed.map(({ before, after }) => ({ before: version(before), after: version(after), differs: {
          access: differs(before.annotations, after.annotations), parameters: differs(before.inputSchema, after.inputSchema),
          output: differs(before.outputSchema, after.outputSchema),
        } })),
      }
    } catch { /* A change that does not verify shows no tool and cannot be approved. */ }
  }
  return { changeId, detectedByAgentId, detectedAt, tools }
}

/** Top-level properties as `name?: type`, required ones first. The schema is text from the server, so every part may be missing. */
function propertySummary(schema: McpCatalogTool['inputSchema']): string[] {
  const { properties, required } = (schema ?? {}) as { properties?: unknown; required?: unknown }
  if (!properties || typeof properties !== 'object') return []
  const isRequired = (name: string) => Array.isArray(required) && required.includes(name)
  const entries = Object.entries(properties)
  return [...entries.filter(([name]) => isRequired(name)), ...entries.filter(([name]) => !isRequired(name))].map(([name, property]) => {
    const type = (property as { type?: unknown } | null)?.type
    const types = [type].flat().filter((value) => typeof value === 'string').join(' | ')
    return `${name}${isRequired(name) ? '' : '?'}${types ? `: ${types}` : ''}`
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

function mcpServerQuery({ vaultId, entryId, currentRevision, currentKeyVersion }: McpEntryHead, session: number, enabled: boolean) {
  return {
    queryKey: [...mcpServerQueryKey({ vaultId, entryId }), currentRevision, currentKeyVersion, session],
    queryFn: ({ signal }: { signal: AbortSignal }) => loadMcpServer({ vaultId, entryId, currentRevision, currentKeyVersion }, signal),
    enabled, staleTime: 0, gcTime: 0,
  }
}

export function useMcpServer(head: McpEntryHead) {
  const queryClient = useQueryClient()
  const sessionKey = useAuthStore((state) => state.privateKey)
  const session = useAuthStore((state) => state.cryptoSessionGeneration)
  const { vaultId, entryId } = head
  const query = useQuery(mcpServerQuery(head, session, sessionKey !== null))
  useEffect(() => {
    if (!sessionKey) queryClient.removeQueries({ queryKey: mcpServerQueryKey({ vaultId, entryId }) })
  }, [queryClient, sessionKey, vaultId, entryId])
  // A disabled query keeps its last result while it is observed; decrypted data must not outlive the key.
  return { ...query, data: sessionKey ? query.data : undefined }
}

/** Number of changed tools per server, for the cards of waiting changes. Shares the query of {@link useMcpServer}. */
export function useMcpChangeCounts(heads: readonly McpEntryHead[]): Readonly<Record<string, number>> {
  const sessionKey = useAuthStore((state) => state.privateKey)
  const session = useAuthStore((state) => state.cryptoSessionGeneration)
  return useQueries({
    queries: heads.map((head) => mcpServerQuery(head, session, sessionKey !== null)),
    combine: (results) => Object.fromEntries(results.flatMap(({ data }) => {
      const tools = data?.catalogChange?.tools
      return tools ? [[data.head.entryId, tools.added.length + tools.changed.length + tools.removed.length]] : []
    })) as Record<string, number>,
  })
}
