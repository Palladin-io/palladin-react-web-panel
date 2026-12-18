import { beforeEach, describe, expect, it, vi } from 'vitest'
import fixture from '../../../shared/crypto/fixtures/mcp-access-client/http-fixture.json'

const client = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn() }))
vi.mock('../../../shared/api/client', () => ({ api: client }))

import { approveMcpCatalogChange, approveMcpGrant, listMcpServerStates, rejectMcpCatalogChange, changeMcpGrantScope, createMcpGrant, getMcpDependents, getMcpServer, publishMcpCatalog, updateMcpPolicy } from './mcp-api'

interface Route { id: string; path: string; cases: { name: string; request: unknown; response: { body: unknown } }[] }
const route = (id: string) => (fixture.routes as unknown as Route[]).find((item) => item.id === id)!
const path = (id: string) => route(id).path.replace('{vaultId}', 'vault-1').replace('{entryId}', 'entry-1').replace('{grantId}', 'grant-1').replace('{changeId}', 'change-1')

beforeEach(() => vi.clearAllMocks())

describe('mcp-access v1 HTTP contract', () => {
  it.each(route('get-server').cases.map((item) => [item.name, item.response.body] as const))('reads %s', async (_name, body) => {
    client.get.mockReturnValue({ json: async () => body })
    const server = await getMcpServer('vault-1', 'entry-1')
    expect(client.get).toHaveBeenCalledWith(path('get-server'), { signal: undefined })
    expect(['connected', 'reconnectRecommended', 'reconnectRequired']).toContain(server.connectionState)
    for (const field of ['policy', 'catalog'] as const) expect(server[field].encodedSuitePayload).toEqual(expect.any(String))
    for (const field of ['policyRevision', 'catalogRevision'] as const) expect(server[field]).toMatch(/^\d+$/)
    expect([server.autoApproveToolChanges, server.agentsCanReconnect]).toEqual([expect.any(Boolean), expect.any(Boolean)])
    for (const field of ['lastRefreshedAt', 'stateRevision', 'tokenState', 'proposal'] as const) expect(server).toHaveProperty(field)
    if (server.proposal) expect(server.proposal).toMatchObject({ baseCatalogRevision: expect.any(String), proposal: { encodedSuitePayload: expect.any(String) } })
  })

  it.each(route('update-policy').cases.map((item) => [item.name, item.request] as const))('sends %s', async (_name, request) => {
    await updateMcpPolicy('vault-1', 'entry-1', request as never)
    expect(client.put).toHaveBeenCalledWith(path('update-policy'), { json: request })
  })

  it('sends a published catalog', async () => {
    const { request } = route('publish-catalog').cases[0]
    await publishMcpCatalog('vault-1', 'entry-1', request as never)
    expect(client.put).toHaveBeenCalledWith(path('publish-catalog'), { json: request })
  })

  it('sends a decision about a tool change', async () => {
    const { request } = route('approve-catalog-change').cases[0]
    await approveMcpCatalogChange('vault-1', 'entry-1', 'change-1', request as never)
    expect(client.post).toHaveBeenLastCalledWith(path('approve-catalog-change'), { json: request })
    await rejectMcpCatalogChange('vault-1', 'entry-1', 'change-1')
    expect(client.post).toHaveBeenLastCalledWith(path('reject-catalog-change'), { json: {} })
  })

  it('reads every page of server states', async () => {
    const { items } = route('list-servers').cases[0].response.body as { items: { vaultId: string; entryId: string }[] }
    client.get.mockReturnValueOnce({ json: async () => ({ items, hasMore: true }) }).mockReturnValueOnce({ json: async () => ({ items: [items[0]], hasMore: false }) })
    expect(await listMcpServerStates()).toHaveLength(items.length + 1)
    const last = items[items.length - 1]
    expect(client.get).toHaveBeenLastCalledWith('api/mcp-servers', expect.objectContaining({ searchParams: { afterVaultId: last.vaultId, afterEntryId: last.entryId } }))
  })

  it('sends a grant and a changed scope, and reads what depends on an Entry', async () => {
    for (const { request } of route('create-grant').cases) {
      await createMcpGrant('vault-1', 'entry-1', request as never)
      expect(client.post).toHaveBeenLastCalledWith(path('create-grant'), { json: request })
    }
    const approval = route('approve-grant').cases[0].request
    await approveMcpGrant('vault-1', 'entry-1', 'grant-1', approval as never)
    expect(client.put).toHaveBeenLastCalledWith(path('approve-grant'), { json: approval })
    const { request } = route('update-grant-scope').cases[0]
    await changeMcpGrantScope('vault-1', 'entry-1', 'grant-1', request as never)
    expect(client.put).toHaveBeenLastCalledWith(path('update-grant-scope'), { json: request })
    client.get.mockReturnValue({ json: async () => route('dependents').cases[0].response.body })
    const { grants } = await getMcpDependents('vault-1', 'entry-1')
    expect(client.get).toHaveBeenLastCalledWith(path('dependents'))
    for (const field of ['grantId', 'agentId', 'mcpEntryId', 'packageRevision', 'recipientPublicKey', 'recipientKeySuiteId'] as const) {
      expect(grants[0][field]).toEqual(expect.any(String))
    }
  })
})
