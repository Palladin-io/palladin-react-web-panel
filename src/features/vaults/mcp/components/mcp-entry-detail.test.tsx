import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  mcpApprovedToolsDigest, mcpCatalogRef, mcpKeyHandles, mcpToolDigest, mcpToolRef, openMcpCatalog, openMcpToolPolicy, reduceMcpCatalog,
  sealMcpCatalog, sealMcpCatalogProposal, sealMcpToolPolicy, type McpCatalogTool, type McpCatalogV1, type McpToolPolicyV1,
} from '@palladin/crypto'
import { MCP_KEY_ENTRY_ID, MCP_SCOPE, MCP_SECRET_VALUES, MCP_SIGN_IN_ENTRY_ID, mcpMemberSecret, mcpVector } from '../../../../test/mcp-fixture'
import { testKey } from '../../../../test/test-keys'

const mocks = vi.hoisted(() => ({
  getMcpServer: vi.fn(), updateMcpPolicy: vi.fn(), publishMcpCatalog: vi.fn(), openSecret: vi.fn(),
  toastSuccess: vi.fn(), toastError: vi.fn(),
}))
vi.mock('../mcp-api', () => ({
  getMcpServer: mocks.getMcpServer, updateMcpPolicy: mocks.updateMcpPolicy, publishMcpCatalog: mocks.publishMcpCatalog,
}))
vi.mock('../../sync/current-member-entry-reader', () => ({ openCurrentMemberEntrySecret: mocks.openSecret }))
vi.mock('../../../grants', () => ({ GRANT_STATUS_ACTIVE: 1, useOrgGrants: () => ({ data: undefined }) }))
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ params, children }: { params: { entryId: string }; children: ReactNode }) => <a href={`/${params.entryId}`}>{children}</a>,
}))

import { useAuthStore } from '../../../auth'
import { useMemberSyncStore } from '../../sync/member-sync-store'
import type { McpServerResponse } from '../mcp-api'
import { McpEntryDetail } from './mcp-entry-detail'

const { vaultId, entryId } = MCP_SCOPE
const keys = mcpKeyHandles(mcpMemberSecret().content)
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().replace(/\.\d+Z$/, 'Z')

interface ToolInput { name: string; description?: string; annotations?: Record<string, unknown>; change?: McpCatalogTool['change'] }
function catalogOf(inputs: ToolInput[], removed: string[] = []): McpCatalogV1 {
  const listed = inputs.map(({ name, description = `About ${name}`, annotations = null }) =>
    ({ name, title: null, description, inputSchema: null, outputSchema: null, annotations }))
  const tools = reduceMcpCatalog({ tools: listed, skippedToolCount: 0 }, 900_000).map((tool): McpCatalogTool => ({
    ...tool, toolDigest: mcpToolDigest(keys.catalogKey, MCP_SCOPE, tool), change: inputs.find(({ name }) => name === tool.name)?.change ?? null,
  }))
  return {
    schema: 'palladin.mcp-catalog.v1', catalogRef: mcpCatalogRef(keys.catalogKey, MCP_SCOPE, tools), protocolVersion: '2026-07-28',
    tools, skippedToolCount: 2, removedTools: removed.map((name) => ({ name, at: daysAgo(0) })),
  }
}

const TOOLS: ToolInput[] = [
  { name: 'query-run', annotations: { readOnlyHint: true }, change: { kind: 'changed', at: daysAgo(2) } },
  { name: 'flag-create', annotations: { readOnlyHint: false, destructiveHint: false }, change: { kind: 'added', at: daysAgo(1) } },
  { name: 'flag-delete', annotations: { destructiveHint: true }, change: { kind: 'added', at: daysAgo(9) } },
  { name: 'report-export' },
  { name: 'recordings-search', description: `Finds recordings. ${'x'.repeat(9000)}`, annotations: { readOnlyHint: true } },
  ...['a', 'b', 'c', 'd'].map((suffix) => ({ name: `list-${suffix}`, annotations: { readOnlyHint: true } })),
]

let server: McpServerResponse
let policy: McpToolPolicyV1
function serve(patch: Partial<McpServerResponse> = {}, nextPolicy: Partial<McpToolPolicyV1> = {}, catalog = catalogOf(TOOLS)) {
  policy = {
    schema: 'palladin.mcp-tool-policy.v1', autoApproveToolChanges: true, agentsCanReconnect: true,
    approvedCatalogRef: null, approvedToolsDigest: null, classifications: [], ...nextPolicy,
  }
  server = {
    vaultId, entryId, connectionState: 'connected', lastRefreshedAt: daysAgo(1), proposal: null,
    autoApproveToolChanges: policy.autoApproveToolChanges, agentsCanReconnect: policy.agentsCanReconnect,
    policyRevision: '1', policy: sealMcpToolPolicy(keys.policyKey, { ...MCP_SCOPE, policyRevision: '1', stateKeyVersion: 1 }, policy),
    catalogRevision: '4', catalog: sealMcpCatalog(keys.catalogKey, { ...MCP_SCOPE, catalogRevision: '4' }, catalog),
    stateRevision: mcpVector('token-state').context.revision, tokenState: mcpVector('token-state').envelope, ...patch,
  }
}

const record = (id: string, memberLabel: string) => [id, {
  entryId: id, state: 'active', updatedAt: '', currentRevision: '1', memberIndexRevision: '1', currentKeyVersion: 1, corrupt: false,
  payload: { memberLabel, entryType: 'credential' },
}] as const

function renderDetail() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return { client, ...render(
    <QueryClientProvider client={client}>
      <McpEntryDetail head={{ vaultId, entryId, currentRevision: '3', currentKeyVersion: 1 }}
        entry={{ name: 'Analytics', vaultName: 'Team', host: 'mcp.example.com' }} onBack={() => undefined} hideHeader />
    </QueryClientProvider>,
  ) }
}
beforeEach(() => {
  vi.clearAllMocks()
  const claims = btoa(JSON.stringify({ org_id: MCP_SCOPE.organizationId }))
  useAuthStore.setState({ userId: 'member-1', privateKey: testKey(1), accessToken: `x.${claims}.x`, permissions: 8 | 32 })
  useMemberSyncStore.setState({ vaults: new Map([[vaultId, {
    entries: new Map([record(MCP_SIGN_IN_ENTRY_ID, 'Analytics login'), record(MCP_KEY_ENTRY_ID, 'Analytics key')]),
  }]]) as never })
  mocks.openSecret.mockImplementation(async () => mcpMemberSecret())
  mocks.getMcpServer.mockImplementation(async () => server)
  mocks.publishMcpCatalog.mockResolvedValue(undefined)
  // Accepts only a policy that opens at the next revision, as any other Palladin client would require.
  mocks.updateMcpPolicy.mockImplementation(async (_vault: string, _entry: string, update) => {
    const policyRevision = String(BigInt(update.expectedPolicyRevision) + 1n)
    policy = openMcpToolPolicy(keys.policyKey, { ...MCP_SCOPE, policyRevision, stateKeyVersion: 1 }, update.policy)
    server = { ...server, policyRevision, policy: update.policy,
      autoApproveToolChanges: update.autoApproveToolChanges, agentsCanReconnect: update.agentsCanReconnect }
  })
  serve()
})
afterEach(() => {
  useAuthStore.getState().logout()
  useMemberSyncStore.getState().clear()
})

describe('MCP server details', () => {
  it('shows the server without any key, token, full URL or header value', async () => {
    const { client, container } = renderDetail()
    expect(await screen.findByText('Connected')).toBeInTheDocument()
    expect(screen.getByText('mcp.example.com')).toBeInTheDocument()
    expect(screen.getByText('OAuth')).toBeInTheDocument()
    expect(screen.getByText('9 tools')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Analytics login' })).toBeInTheDocument()
    expect(screen.queryByText('No automatic refresh')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /share/i })).not.toBeInTheDocument()
    const cached = JSON.stringify(client.getQueryCache().getAll().map(({ queryKey, state }) => [queryKey, state]))
    for (const secret of [...MCP_SECRET_VALUES, 'tenant=1', 'X-Region']) {
      expect(container.innerHTML).not.toContain(secret)
      expect(cached).not.toContain(secret)
    }
  })

  it('names the key of a server with an API key, and a missing one by its short ID', async () => {
    mocks.openSecret.mockImplementation(async () => mcpMemberSecret('header'))
    serve({ tokenState: null, stateRevision: null, lastRefreshedAt: null, connectionState: 'reconnectRecommended' })
    const { unmount } = renderDetail()
    expect(await screen.findByText('Reconnect recommended')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Analytics key' })).toBeInTheDocument()
    unmount()
    useMemberSyncStore.setState({ vaults: new Map() })
    renderDetail()
    await screen.findByText('Reconnect recommended')
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.queryByText(MCP_KEY_ENTRY_ID)).not.toBeInTheDocument()
  })

  it('saves a setting at once in the sealed policy', async () => {
    const user = userEvent.setup()
    serve({}, { classifications: [{ tool: 'report-export', access: 'write' }] })
    renderDetail()
    await user.click(await screen.findByRole('switch', { name: 'Agents can reconnect' }))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Agents can reconnect' })).not.toBeChecked())
    expect(policy).toMatchObject({ agentsCanReconnect: false, autoApproveToolChanges: true, classifications: [{ tool: 'report-export', access: 'write' }] })
    expect(mocks.updateMcpPolicy.mock.calls[0][2]).not.toHaveProperty('classificationChange')
  })

  it('returns to the stored value and says so when a setting is not saved', async () => {
    const user = userEvent.setup()
    mocks.updateMcpPolicy.mockRejectedValue(new Error('409'))
    renderDetail()
    await user.click(await screen.findByRole('switch', { name: 'Agents can reconnect' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('Could not save the setting. Try again.'))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Agents can reconnect' })).toBeEnabled())
    expect(screen.getByRole('switch', { name: 'Agents can reconnect' })).toBeChecked()
  })

  it('approves the catalog on the screen when automatic approval is switched off', async () => {
    const user = userEvent.setup()
    renderDetail()
    await user.click(await screen.findByRole('switch', { name: 'Auto-approve tool changes' }))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Auto-approve tool changes' })).not.toBeChecked())
    const catalog = catalogOf(TOOLS)
    expect(mocks.updateMcpPolicy.mock.calls[0][2]).toMatchObject({ expectedCatalogRevision: '4', autoApproveToolChanges: false })
    expect(policy).toMatchObject({ approvedCatalogRef: catalog.catalogRef, approvedToolsDigest: mcpApprovedToolsDigest(catalog.tools) })
    expect(screen.getByText('9 tools')).toBeInTheDocument()
  })

  it('publishes the waiting change when automatic approval is switched on, and keeps the setting if that fails', async () => {
    const user = userEvent.setup()
    const current = catalogOf(TOOLS)
    const proposed = catalogOf([...TOOLS.slice(1), { name: 'warehouse-run', change: { kind: 'added', at: daysAgo(0) } }], ['query-run'])
    serve({ proposal: { baseCatalogRevision: '4',
      proposal: sealMcpCatalogProposal(keys.catalogKey, { ...MCP_SCOPE, baseCatalogRevision: '4' }, proposed) } },
    { autoApproveToolChanges: false, approvedCatalogRef: current.catalogRef, approvedToolsDigest: mcpApprovedToolsDigest(current.tools) }, current)
    mocks.publishMcpCatalog.mockRejectedValue(new Error('409'))
    renderDetail()
    await user.click(await screen.findByRole('switch', { name: 'Auto-approve tool changes' }))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Auto-approve tool changes' })).toBeChecked())
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(policy).toMatchObject({ autoApproveToolChanges: true, approvedCatalogRef: null, approvedToolsDigest: null })
    const publication = mocks.publishMcpCatalog.mock.calls[0][2]
    expect(openMcpCatalog(keys.catalogKey, { ...MCP_SCOPE, catalogRevision: '5' }, publication.catalog)).toEqual(proposed)
    const ref = (name: string) => mcpToolRef(keys.catalogKey, MCP_SCOPE, name)
    expect(publication).toMatchObject({ expectedCatalogRevision: '4', changes: { added: [ref('warehouse-run')], changed: [], removed: [ref('query-run')] } })
  })

  it('shows an error for a policy that does not open, and for a token state revision that moved back', async () => {
    serve({ policyRevision: '2' })
    const first = renderDetail()
    expect(await screen.findByText('Could not load entry. Please reload the page.')).toBeInTheDocument()
    first.unmount()
    serve({ stateRevision: '6' })
    renderDetail()
    expect(await screen.findByText('Could not load entry. Please reload the page.')).toBeInTheDocument()
  })

  it('drops the decrypted data as soon as the Vault is locked', async () => {
    renderDetail()
    expect(await screen.findByText('OAuth')).toBeInTheDocument()
    act(() => useAuthStore.setState({ privateKey: null }))
    await waitFor(() => expect(screen.queryByText('OAuth')).not.toBeInTheDocument())
  })
})
