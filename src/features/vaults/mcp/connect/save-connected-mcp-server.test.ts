import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mcpKeyHandles, openMcpTokenState, type McpTokenStateV1, type MemberSecretV1 } from '@palladin/crypto'
import { MCP_SCOPE } from '../../../../test/mcp-fixture'

const mocks = vi.hoisted(() => ({ create: vi.fn(), seal: vi.fn(), challenges: vi.fn(), icons: vi.fn() }))
vi.mock('../../../submissions/submission-approval', () => ({
  currentAuthority: () => ({ privateKey: mocks, organizationId: '00000000-0000-4000-8000-000000000001', memberId: 'member' }),
  assertSession: () => undefined,
}))
vi.mock('../../../auth', () => ({ memberKeyFor: () => ({}) }))
vi.mock('../../sync/member-sync-api', () => ({ getEncryptedVault: async () => ({}) }))
vi.mock('../../api/vault-api', () => ({ issueEntryCreationChallenges: mocks.challenges }))
vi.mock('../../../../shared/crypto/entry-share-copy-encryption', () => ({ sealEntryShareCopy: mocks.seal }))
vi.mock('../mcp-api', () => ({ createMcpServer: mocks.create }))
vi.mock('../../../../shared/api/public-assets-api', () => ({ ensureWebsiteIconsWithin: mocks.icons }))

import { McpSaveOutcomeUnknownError, saveConnectedMcpServer } from './save-connected-mcp-server'
import { HTTPError } from 'ky'

const { organizationId, vaultId } = { ...MCP_SCOPE, organizationId: '00000000-0000-4000-8000-000000000001' }
const SERVER = { url: 'https://mcp.example.com/mcp', host: 'mcp.example.com', extraHeaders: [{ name: 'X-Region', value: 'eu' }] }
const CATALOG = { protocolVersion: '2026-07-28', skippedToolCount: 0, tools: [{
  name: 'query-run', title: null, description: 'Run a query', inputSchema: null, outputSchema: null, annotations: { readOnlyHint: true }, reduced: null,
}] }
const ENTRY = '3a5e0000-0000-4000-8000-0000000000e1'
const KEY_ENTRY = '3a5e0000-0000-4000-8000-0000000000e2'
const TOKENS: McpTokenStateV1 = {
  schema: 'palladin.mcp-token-state.v1', issuer: 'https://auth.example.com', serverOrigin: 'https://mcp.example.com', clientId: 'client',
  clientSecret: null, accessToken: 'synthetic-access', accessTokenExpiresAt: null, refreshToken: 'synthetic-refresh', refreshTokenExpiresAt: null,
  obtainedAt: '2026-12-19T12:00:00Z', scopes: ['mcp'], subject: 'synthetic-user',
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.challenges.mockImplementation(async (_vault: string, count: number) => [{ entryId: ENTRY }, { entryId: KEY_ENTRY }].slice(0, count))
  mocks.seal.mockResolvedValue({ sealed: true })
  mocks.icons.mockResolvedValue(new Map())
})
const secretOf = (entryId: string) => mocks.seal.mock.calls.find(([, , authority]) => authority.entryId === entryId)![0] as MemberSecretV1

describe('saving a server connected in the browser', () => {
  it('stores the signed-in account and its tokens, sealed under the new state key', async () => {
    await saveConnectedMcpServer({ vaultId, name: 'Analytics', server: SERVER, catalog: CATALOG, connection: {
      kind: 'oauth', tokenState: TOKENS,
      signedIn: { issuer: 'https://auth.example.com', resource: SERVER.url, scopes: ['mcp'], subject: 'synthetic-user', accountLabel: 'synthetic@example.invalid' },
    } })
    const secret = secretOf(ENTRY)
    if (secret.entryType !== 'mcp') throw new Error('MCP server expected')
    expect(secret.content.auth).toEqual({ kind: 'oauth', issuer: 'https://auth.example.com', resource: SERVER.url, scopes: ['mcp'],
      preRegisteredClient: null, subject: 'synthetic-user', accountLabel: 'synthetic@example.invalid' })
    const [, body] = mocks.create.mock.calls[0]
    expect(body.entry).toMatchObject({ vaultId, entryId: ENTRY, deliveryPolicy: 'callOnly' })
    expect(body.keyEntry).toBeUndefined()
    const { stateKey } = mcpKeyHandles(secret.content)
    expect(openMcpTokenState(stateKey, { organizationId, vaultId, entryId: ENTRY, stateRevision: '1', stateKeyVersion: secret.content.stateKey.version,
      issuer: 'https://auth.example.com', serverOrigin: 'https://mcp.example.com' }, body.tokenState)).toMatchObject({ accessToken: 'synthetic-access' })
  })

  it('keeps the automatic service icon the form showed for the host', async () => {
    mocks.icons.mockResolvedValue(new Map([[SERVER.host, {
      id: '10000000-0000-4000-8000-0000000000aa', type: 'websiteIcon', name: SERVER.host, url: 'https://assets.example.com/icon.png', revision: 3,
    }]]))
    await saveConnectedMcpServer({ vaultId, name: 'Analytics', server: SERVER, catalog: CATALOG, connection: {
      kind: 'apiKey', headerName: 'X-Api-Key', prefix: '', value: 'synthetic-key', keyLabel: 'Analytics API key',
    } })
    expect(mocks.icons).toHaveBeenCalledWith([SERVER.host], expect.any(Number))
    expect(secretOf(ENTRY).icon).toMatchObject({ assetId: '10000000-0000-4000-8000-0000000000aa', revision: 3 })
  })

  it('saves the server without an icon when the host has none', async () => {
    mocks.icons.mockRejectedValue(new Error('offline'))
    await saveConnectedMcpServer({ vaultId, name: 'Analytics', server: SERVER, catalog: CATALOG, connection: {
      kind: 'apiKey', headerName: 'X-Api-Key', prefix: '', value: 'synthetic-key', keyLabel: 'Analytics API key',
    } })
    expect(secretOf(ENTRY).icon).toBeNull()
    expect(mocks.create).toHaveBeenCalled()
  })

  it('creates a Key Entry for a typed key and sends no tokens', async () => {
    await saveConnectedMcpServer({ vaultId, name: 'Analytics', server: SERVER, catalog: CATALOG, connection: {
      kind: 'apiKey', headerName: 'X-Api-Key', prefix: '', value: 'synthetic-key', keyLabel: 'Analytics API key',
    } })
    const server = secretOf(ENTRY)
    const key = secretOf(KEY_ENTRY)
    if (server.entryType !== 'mcp' || key.entryType !== 'key') throw new Error('MCP server and Key expected')
    expect(server.content.auth).toEqual({ kind: 'header', headerName: 'X-Api-Key', prefix: '', keyEntryId: KEY_ENTRY })
    expect(server.content.extraHeaders).toEqual([{ name: 'X-Region', value: 'eu' }])
    expect(key.content.value).toBe('synthetic-key')
    const [, body] = mocks.create.mock.calls[0]
    expect(body.keyEntry).toMatchObject({ vaultId, entryId: KEY_ENTRY, deliveryPolicy: 'standard' })
    expect(body.tokenState).toBeUndefined()
  })

  it('refuses tokens for a resource of another origin', async () => {
    await expect(saveConnectedMcpServer({ vaultId, name: 'Analytics', server: SERVER, catalog: CATALOG, connection: {
      kind: 'oauth', tokenState: TOKENS,
      signedIn: { issuer: 'https://auth.example.com', resource: 'https://other.example.com/mcp', scopes: ['mcp'], subject: null, accountLabel: null },
    } })).rejects.toThrow('mcp-resource-mismatch')
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('tells a refusal from an answer that may hide a stored server', async () => {
    const save = () => saveConnectedMcpServer({ vaultId, name: 'Analytics', server: SERVER, catalog: CATALOG, connection: {
      kind: 'apiKey', headerName: 'X-Api-Key', prefix: '', value: 'synthetic-key', keyLabel: 'Analytics API key',
    } })
    const refusal = new HTTPError(new Response(null, { status: 409 }), new Request('https://api.example.invalid'), {} as never)
    mocks.create.mockRejectedValueOnce(refusal)
    await expect(save()).rejects.toBe(refusal)
    for (const lost of [new TypeError('Failed to fetch'), new HTTPError(new Response(null, { status: 502 }), new Request('https://api.example.invalid'), {} as never)]) {
      mocks.create.mockRejectedValueOnce(lost)
      await expect(save()).rejects.toBeInstanceOf(McpSaveOutcomeUnknownError)
    }
  })
})
