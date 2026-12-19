import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mcpCatalogRef, mcpKeyHandles, mcpToolDigest, mcpToolRef, sealMcpCatalog, sealMcpToolPolicy } from '@palladin/crypto'
import { MCP_SCOPE, mcpMemberSecret } from '../../../test/mcp-fixture'
import { testKey } from '../../../test/test-keys'

const mocks = vi.hoisted(() => ({ getMcpServer: vi.fn() }))
vi.mock('./mcp-api', () => ({ getMcpServer: mocks.getMcpServer }))
vi.mock('../sync/current-member-entry-reader', () => ({ openCurrentMemberEntrySecret: async () => mcpMemberSecret() }))

import { useAuthStore } from '../../auth'
import { useMemberSyncStore } from '../sync/member-sync-store'
import { useMcpToolNames } from './use-mcp-tool-names'

const { vaultId, entryId } = MCP_SCOPE
const keys = mcpKeyHandles(mcpMemberSecret().content)
const ref = (name: string) => mcpToolRef(keys.catalogKey, MCP_SCOPE, name)
const ROWS = [{ vaultId, entryId }, { vaultId, entryId }, { vaultId, entryId: 'a-key' }, { vaultId: 'not-a-member', entryId: 'elsewhere' }]

function sealedServer() {
  const tool = { name: 'query-run', title: null, description: '', inputSchema: null, outputSchema: null, annotations: null, reduced: null }
  const tools = [{ ...tool, toolDigest: mcpToolDigest(keys.catalogKey, MCP_SCOPE, tool), change: null }]
  return {
    autoApproveToolChanges: true, policyRevision: '1', catalogRevision: '1', stateRevision: null, tokenState: null,
    policy: sealMcpToolPolicy(keys.policyKey, { ...MCP_SCOPE, policyRevision: '1', stateKeyVersion: 1 }, {
      schema: 'palladin.mcp-tool-policy.v1', autoApproveToolChanges: true, agentsCanReconnect: true, approvedCatalogRef: null, approvedToolsDigest: null, classifications: [],
    }),
    catalog: sealMcpCatalog(keys.catalogKey, { ...MCP_SCOPE, catalogRevision: '1' }, {
      schema: 'palladin.mcp-catalog.v1', catalogRef: mcpCatalogRef(keys.catalogKey, MCP_SCOPE, tools), protocolVersion: '2026-07-28', tools,
      skippedToolCount: 0, removedTools: [{ name: 'legacy-export', at: '2026-12-10T10:00:00Z' }],
    }),
  }
}

function setup() {
  const client = new QueryClient()
  return renderHook(() => useMcpToolNames(ROWS), { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
}

beforeEach(() => {
  mocks.getMcpServer.mockReset().mockResolvedValue(sealedServer())
  useAuthStore.setState({ userId: 'member-1', privateKey: testKey(1), accessToken: `x.${btoa(JSON.stringify({ org_id: MCP_SCOPE.organizationId }))}.x` })
  const record = (id: string, entryType: string) => [id, { entryId: id, state: 'active', currentRevision: '1', currentKeyVersion: 1, corrupt: false, payload: { entryType } }] as const
  useMemberSyncStore.setState({ vaults: new Map([[vaultId, { entries: new Map([record(entryId, 'mcp'), record('a-key', 'key')]) }]]) as never })
})
afterEach(() => {
  useAuthStore.getState().logout()
  useMemberSyncStore.getState().clear()
})

describe('tool names of audit rows', () => {
  it('reads each readable MCP server once and names current and removed tools', async () => {
    const { result } = setup()
    await waitFor(() => expect(result.current(ref('query-run'))).toBe('query-run'))
    expect(result.current(ref('legacy-export'))).toBe('legacy-export')
    expect(mocks.getMcpServer).toHaveBeenCalledTimes(1)
    const unknown = ref('gone-long-ago')
    expect(result.current(unknown)).toBe(`${unknown.slice(0, 8)}…${unknown.slice(-6)}`)
  })

  it('shows codes again as soon as the Vault is locked, and when the server cannot be read', async () => {
    const { result, unmount } = setup()
    await waitFor(() => expect(result.current(ref('query-run'))).toBe('query-run'))
    act(() => useAuthStore.setState({ privateKey: null }))
    expect(result.current(ref('query-run'))).not.toBe('query-run')
    unmount()
    useAuthStore.setState({ privateKey: testKey(1) })
    mocks.getMcpServer.mockRejectedValue(new Error('403'))
    const next = setup()
    await waitFor(() => expect(mocks.getMcpServer).toHaveBeenCalledTimes(2))
    expect(next.result.current(ref('query-run'))).toContain('…')
  })
})
