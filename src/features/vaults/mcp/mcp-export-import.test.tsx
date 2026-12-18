import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { HTTPError } from 'ky'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { encodeMemberSecret, mcpKeyHandles, openMcpCatalog, openMcpToolPolicy, type MemberSecretV1 } from '@palladin/crypto'
import { MCP_KEY_ENTRY_ID, MCP_SCOPE, MCP_SECRET_VALUES, mcpKeySecret, mcpMemberSecret } from '../../../test/mcp-fixture'
import { testKey } from '../../../test/test-keys'

const mocks = vi.hoisted(() => ({
  createServer: vi.fn(), importEntries: vi.fn(), archive: vi.fn(), seal: vi.fn(), secrets: new Map<string, unknown>(), nextId: 0,
}))
vi.mock('./mcp-api', () => ({ createMcpServer: mocks.createServer }))
vi.mock('../api/vault-api', () => ({
  getCanonicalEntry: async (vaultId: string, id: string) => ({
    id, vaultId, organizationId: MCP_SCOPE.organizationId, currentRevision: '1', currentKeyVersion: 1, memberIndexRevision: '1', entryKey: { id }, memberSecret: {},
  }),
  archiveCanonicalEntry: mocks.archive, importEntries: mocks.importEntries,
  issueEntryCreationChallenges: async (_vaultId: string, count: number) => Array.from({ length: count }, () => ({ entryId: newId() })),
}))
vi.mock('../sync/member-sync-api', () => ({ getEncryptedVault: async (id: string) => ({
  id, organizationId: MCP_SCOPE.organizationId, memberVaultKey: {}, memberKeyGeneration: 1, currentKeyEpoch: { vaultKeyVersion: 1, vdkVersion: 1 },
}) }))
vi.mock('../../../shared/crypto/vault-protocol', () => ({ openMemberVaultKey: async () => testKey(3), openVaultDiscoveryKey: async () => testKey(4) }))
vi.mock('../../../shared/crypto/entry-protocol', () => ({
  openMemberSecret: async ({ id }: { id: string }) => structuredClone(mocks.secrets.get(id)), sealCanonicalEntry: mocks.seal,
}))
vi.mock('../../../shared/api/public-assets-api', async (original) => ({
  ...await original<object>(), ensureWebsiteIconsUntilSettled: async () => new Map(), getPublicAssetsByIds: async () => [],
}))

import { useAuthStore } from '../../auth'
import { parseText, type ImportableEntry } from '../import'
import { useMemberSyncStore } from '../sync/member-sync-store'
import { useExportEntries, type ExportFormat } from '../use-export-entries'
import { useImportEntries, type ImportEntriesInput } from '../use-import-entries'

const { vaultId, entryId, organizationId } = MCP_SCOPE
const newId = () => `5a000000-0000-4000-8000-${String(++mocks.nextId).padStart(12, '0')}`
type McpSecret = Extract<MemberSecretV1, { entryType: 'mcp' }>
const sealed = (id: string) => mocks.seal.mock.calls.find(([scope]) => scope.entryId === id)![1] as McpSecret

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
}

function store(...entries: [id: string, secret: MemberSecretV1][]) {
  mocks.secrets = new Map(entries)
  useMemberSyncStore.setState({ vaults: new Map([[vaultId, { vaultId, metadata: { name: 'Team' }, status: 'ready', entries: new Map(entries.map(([id, secret]) => [id, {
    entryId: id, state: 'active', corrupt: false, payload: { memberLabel: secret.memberLabel, entryType: secret.entryType },
  }])) }]]) as never })
}

async function exportFile(format: ExportFormat = 'json') {
  let content = ''
  const { result } = renderHook(useExportEntries, { wrapper })
  result.current.mutate({
    vaults: [{ id: vaultId, name: 'Team' }], format, includeArchived: false, includeDeleted: false, includeHistory: false,
    onFileReady: (file) => { content = new TextDecoder().decode(file.content) },
  })
  await waitFor(() => expect(result.current.isSuccess).toBe(true))
  return content
}

async function importAll(creates: ImportableEntry[], patch: Partial<ImportEntriesInput> = {}) {
  const { result } = renderHook(useImportEntries, { wrapper })
  result.current.mutate({ vaultId, format: 'palladin-json', creates, overwrites: [], ...patch })
  await waitFor(() => expect(result.current.isSuccess || result.current.isError).toBe(true))
  expect(result.current.error).toBeNull()
  return result.current.data!
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.nextId = 0
  useAuthStore.setState({ privateKey: testKey(1), memberKeyVersion: 1 })
  useMemberSyncStore.setState({ retry: vi.fn() })
  mocks.seal.mockResolvedValue({ entryKey: {}, memberIndex: {}, memberSecret: {}, agentDiscovery: {} })
  mocks.importEntries.mockImplementation(async (_vaultId: string, { entries }: { entries: unknown[] }) => ({ importedCount: entries.length }))
  mocks.createServer.mockResolvedValue(undefined)
})

describe('exporting MCP servers', () => {
  it('writes the configuration and never a key, token or tool of the server', async () => {
    store([entryId, mcpMemberSecret('header')], [MCP_KEY_ENTRY_ID, mcpKeySecret()])
    const file = await exportFile()
    const { server, auth, extraHeaders } = mcpMemberSecret('header').content
    expect(JSON.parse(file).vaults[0].entries[0]).toMatchObject({ type: 5, server, auth, extraHeaders })
    for (const secret of MCP_SECRET_VALUES) expect(file).not.toContain(secret)
    expect(file).not.toMatch(/stateKey|catalogKey|policyKey|classification|toolDigest/)
  })

  it('leaves out the reference to an Entry that is not in the file', async () => {
    store([entryId, mcpMemberSecret('header')])
    expect(await exportFile()).not.toContain(MCP_KEY_ENTRY_ID)
    store([entryId, mcpMemberSecret('oauth')])
    expect(await exportFile()).not.toContain('signInEntryId')
  })

  it('skips them in CSV', async () => {
    store([entryId, mcpMemberSecret()], [MCP_KEY_ENTRY_ID, mcpKeySecret()])
    const file = await exportFile('csv')
    expect(file).toContain(mcpKeySecret().memberLabel)
    expect(file).not.toContain(mcpMemberSecret().content.server.host)
  })
})

describe('importing MCP servers', () => {
  it('links a server to its imported Key and gives it new keys', async () => {
    store([entryId, mcpMemberSecret('header')], [MCP_KEY_ENTRY_ID, mcpKeySecret()])
    const result = await importAll(parseText(await exportFile()).entries)
    expect(result).toMatchObject({ importedCount: 2, failed: [] })
    const [, body] = mocks.createServer.mock.calls[0]
    const keyId = mocks.importEntries.mock.calls[0][1].entries[0].entryId
    expect(body).toMatchObject({ keyEntryId: keyId, entry: { vaultId, deliveryPolicy: 'callOnly' } })
    const secret = sealed(body.entry.entryId)
    const original = mcpMemberSecret('header')
    expect(secret.content).toMatchObject({ server: original.content.server, auth: { ...original.content.auth, keyEntryId: keyId }, extraHeaders: original.content.extraHeaders })
    for (const key of ['stateKey', 'catalogKey', 'policyKey'] as const) expect(secret.content[key].value).not.toBe(original.content[key].value)
    expect(() => encodeMemberSecret(secret)).not.toThrow()

    const keys = mcpKeyHandles(secret.content)
    const scope = { organizationId, vaultId, entryId: body.entry.entryId }
    expect(openMcpCatalog(keys.catalogKey, { ...scope, catalogRevision: '1' }, body.catalog)).toMatchObject({ tools: [], catalogRef: body.catalogRef })
    expect(openMcpToolPolicy(keys.policyKey, { ...scope, policyRevision: '1', stateKeyVersion: 1 }, body.policy)).toMatchObject({ classifications: [] })
  })

  it('creates a server with a sign-in without tokens, so it has to be reconnected', async () => {
    store([entryId, mcpMemberSecret('oauth')])
    expect(await importAll(parseText(await exportFile()).entries)).toMatchObject({ importedCount: 1, failed: [] })
    const [, body] = mocks.createServer.mock.calls[0]
    expect(body).not.toHaveProperty('tokenState')
    expect(body).not.toHaveProperty('keyEntryId')
    expect(sealed(body.entry.entryId).content.signInEntryId).toBeNull()
  })

  it('names every server it cannot import and continues with the rest', async () => {
    store([entryId, mcpMemberSecret('oauth')])
    const file = JSON.parse(await exportFile())
    const [good] = file.vaults[0].entries
    file.vaults[0].entries = [
      { ...good, id: 'a', name: 'Local', server: { url: 'https://localhost/mcp', host: 'localhost' } },
      { ...good, id: 'b', name: 'No issuer', auth: { ...good.auth, issuer: 'not a url' } },
      { ...good, id: 'c', name: 'No key', auth: { kind: 'header', headerName: 'X-Api-Key', prefix: '', keyEntryId: 'b' } },
      { ...good, id: 'd', name: 'Transport', extraHeaders: [{ name: 'Host', value: 'x' }] },
      { ...good, id: 'e', name: 'Other resource', auth: { ...good.auth, resource: 'https://other-service.example/mcp' } },
      good,
    ]
    const { importedCount, failed } = await importAll(parseText(JSON.stringify(file)).entries)
    expect(failed.map(({ label, reasonKey }) => [label, reasonKey])).toEqual([
      ['Local', 'mcpInvalid'], ['No issuer', 'mcpInvalid'], ['No key', 'mcpKeyMissing'], ['Transport', 'mcpInvalid'], ['Other resource', 'mcpInvalid'],
    ])
    expect(importedCount).toBe(1)
  })

  it('takes no account and no registered client from the file, and keeps a server hidden from Agents', async () => {
    const hidden = mcpMemberSecret('oauth')
    hidden.discoverable = false
    hidden.agentLabel = null
    store([entryId, hidden])
    const file = JSON.parse(await exportFile())
    Object.assign(file.vaults[0].entries[0].auth, { preRegisteredClient: { clientId: 'c', clientSecret: 'file-secret', tokenEndpointAuthMethod: 'client_secret_post' } })
    expect(file.vaults[0].entries[0]).toMatchObject({ discoverable: false })
    await importAll(parseText(JSON.stringify(file)).entries)
    const secret = sealed(mocks.createServer.mock.calls[0][1].entry.entryId)
    expect(secret.content.auth).toMatchObject({ subject: null, accountLabel: null, preRegisteredClient: null })
    expect(secret).toMatchObject({ discoverable: false, agentLabel: null })
    expect(Object.entries(secret.agentFieldAccess).filter(([, access]) => access === 'discovery')).toEqual([])
  })

  it('takes the host from the address, not from the file', async () => {
    store([entryId, mcpMemberSecret('oauth')])
    const [entry] = parseText((await exportFile()).replace(/"host": "[^"]+"/, '"host": "other.example.com"')).entries
    expect(entry).toMatchObject({ config: { server: mcpMemberSecret().content.server } })
  })

  it('says that the Key is missing when the server refuses it', async () => {
    store([entryId, mcpMemberSecret('header')], [MCP_KEY_ENTRY_ID, mcpKeySecret()])
    mocks.createServer.mockRejectedValue(new HTTPError(
      new Response(JSON.stringify({ code: 'key-entry-unavailable' }), { status: 409 }), new Request('https://api.example/'), {} as never))
    expect((await importAll(parseText(await exportFile()).entries)).failed).toMatchObject([{ reasonKey: 'mcpKeyMissing' }])
  })

  it('never overwrites an existing Entry, and archives what was archived', async () => {
    store([entryId, mcpMemberSecret('oauth')])
    const [entry] = parseText((await exportFile()).replace('"state": "active"', '"state": "archived"')).entries
    const result = await importAll([entry], { overwrites: [{ entryId: 'existing', entry }] })
    expect(result.failed).toMatchObject([{ label: entry.label, reasonKey: 'mcpOverwrite' }])
    expect(mocks.createServer).toHaveBeenCalledOnce()
    expect(mocks.archive).toHaveBeenCalledOnce()
  })
})
