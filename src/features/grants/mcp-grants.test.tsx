import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HTTPError } from 'ky'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  fromBase64, generateSigningKeyPairHandle, openMcpGrantScope, RECIPIENT_KEY_KIND, recipientFingerprint, signingPublicationFingerprint,
  sealMcpGrantScope, SIGNATURE_SUITE, toBase64, toBase64Url, type McpAccessPackageV1, type McpObjectEnvelope, type McpScope, type SecretKeyHandle, type VaultSigningKey,
} from '@palladin/crypto'
import { PERMISSION_GRANT_MANAGE, PERMISSION_VAULT_MANAGE } from '../../shared/lib/permissions'
import { MCP_KEY_ENTRY_ID, MCP_SCOPE, MCP_SECRET_VALUES, mcpKeySecret, mcpMemberSecret } from '../../test/mcp-fixture'
import { freshVaultKey, memberKeyPair, testKey } from '../../test/test-keys'

const mocks = vi.hoisted(() => ({
  createMcpGrant: vi.fn(), changeMcpGrantScope: vi.fn(), getCanonicalEntry: vi.fn(), openSecret: vi.fn(),
  loadSigning: vi.fn(), getAgent: vi.fn(), useOrgGrants: vi.fn(), toastSuccess: vi.fn(), toastError: vi.fn(), wipeSigning: vi.fn(), openReason: vi.fn(), approveMcpGrant: vi.fn(), denyGrant: vi.fn(), toastInfo: vi.fn(), rotate: vi.fn(), getServer: vi.fn(), revoke: vi.fn(),
}))
// One signing key serves a whole test, so the code under test must not free the shared handle.
vi.mock('@palladin/crypto', async (original) => ({ ...await original<typeof import('@palladin/crypto')>(), wipeVaultSigningKey: mocks.wipeSigning, openMcpAccessReason: mocks.openReason }))
vi.mock('./api/org-grants-api', async (original) => ({ ...await original<object>(), revokeGrant: mocks.revoke }))
vi.mock('../vaults/mcp/mcp-state-key-rotation', () => ({ rotateMcpServerStateKey: mocks.rotate, McpAccessNotEndedError: class extends Error {} }))
vi.mock('../vaults/mcp/mcp-api', () => ({
  getMcpServer: mocks.getServer, approveMcpGrant: mocks.approveMcpGrant, createMcpGrant: mocks.createMcpGrant, changeMcpGrantScope: mocks.changeMcpGrantScope,
}))
let serverTools: ReturnType<typeof toolList>
const toolList = () => [

    { name: 'flag-create', description: 'Creates a flag', access: 'write' }, { name: 'flag-delete', description: '', access: 'destructive' },
    { name: 'query-run', description: '', access: 'read' }, { name: 'report-export', description: '', access: 'unknown' },
  ].map((tool) => ({ ...tool, serverAccess: tool.access, classified: false, recentChange: null, shortened: false }))
vi.mock('../vaults/mcp/use-mcp-server', () => ({ useMcpServer: () => ({ data: { tools: serverTools } }) }))
vi.mock('../vaults/api/vault-api', () => ({ getCanonicalEntry: mocks.getCanonicalEntry }))
vi.mock('../vaults/sync/member-sync-api', () => ({
  getEncryptedVault: async (id: string) => ({ id, organizationId: MCP_SCOPE.organizationId, memberVaultKey: { wrappedVaultKey: { descriptor: { wrappedKeyVersion: 1 } } }, vaultPrivateKeys: [], vaultAgentMessageKeySuiteId: 'suite' }),
}))
vi.mock('../../shared/crypto/vault-protocol', () => ({ openMemberVaultKey: async () => (await import('../../test/test-keys')).freshVaultKey() }))
vi.mock('../../shared/crypto/entry-protocol', () => ({ openMemberSecret: mocks.openSecret }))
vi.mock('../vaults/sync/current-member-entry-reader', () => ({ openCurrentMemberEntrySecret: async () => mcpMemberSecret() }))
vi.mock('../vaults/signing-key-migration/vault-signing-key-migration', () => ({ loadOwnedVaultSigningKey: mocks.loadSigning }))
vi.mock('../agents', () => ({
  AgentAvatar: () => <span />, AGENT_STATUS_ACTIVE: 'active', getAgent: mocks.getAgent,
  useAgents: () => ({ data: [['agent-a', 'Deploy Agent'], ['agent-b', 'Covered Agent']].map(([agentId, name]) =>
    ({ agentId, name, status: 'active', iconKey: null, iconColor: null })) }),
}))
vi.mock('../agents/components/agent-avatar', () => ({ AgentAvatar: () => <span /> }))
vi.mock('./api/pending-grants-api', () => ({ denyGrant: mocks.denyGrant }))
vi.mock('./use-org-grants', () => ({ useOrgGrants: mocks.useOrgGrants, useLocatedOrgGrant: () => ({ data: undefined }) }))
vi.mock('./use-grant-reasons', () => ({ useGrantReasons: () => new Map() }))
vi.mock('./use-create-grant', () => ({ useCreateGrant: () => ({ mutate: vi.fn(), isPending: false }) }))
vi.mock('@tanstack/react-router', () => ({ Link: ({ children }: { children: ReactNode }) => <span>{children}</span> }))
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError, info: mocks.toastInfo } }))

import { useAuthStore } from '../auth'
import { useMemberSyncStore } from '../vaults/sync/member-sync-store'
import type { PendingGrant } from './api/pending-grants-api'
import { McpAccessReviewDialog } from './components/mcp-access-review-dialog'
import { McpGrantAccessDialog } from './components/mcp-grant-access-dialog'
import { OrgGrantsPanel } from './components/org-grants-panel'

const { vaultId, entryId, organizationId } = MCP_SCOPE
const conflict = (key: string) => new HTTPError(Response.json({ errors: { generalErrors: [key] } }, { status: 409 }), new Request('https://api.example.invalid'), {} as never)
const GRANT_ID = '3a5e0000-0000-4000-8000-0000000000a5'
const AGENT_ID = '3a5e0000-0000-4000-8000-0000000000a6'
const keySecret = mcpKeySecret()

const scopeEnvelope = (scope: McpScope, packageRevision: string, grantId = GRANT_ID, publicKey = toBase64(agentKey.publicKey)) => sealMcpGrantScope(vaultKey,
  { ...MCP_SCOPE, grantId, packageRevision, vaultKeyVersion: 1 }, { scope, stateKeyVersion: 1, expiresAt: null,
    recipient: { agentId: AGENT_ID, agentAccessEpoch: 2, agentKeyVersion: 4, keySuiteId: agentKey.keySuiteId, publicKey: toBase64Url(fromBase64(publicKey)) } })
const openScope = (envelope: McpObjectEnvelope, grantId: string, packageRevision: string) =>
  openMcpGrantScope(vaultKey, { ...MCP_SCOPE, grantId, packageRevision, vaultKeyVersion: 1, stateKeyVersion: 1 }, envelope)

let agentKey: Awaited<ReturnType<typeof memberKeyPair>>
let vaultKey: SecretKeyHandle
let signing: () => VaultSigningKey
let serverKind: 'oauth' | 'header'

/** The package must be bound to exactly this grant, Agent key, server revision and Vault signing key. */
function expectPackage(sealed: McpAccessPackageV1, grantId: string, patch: object) {
  expect(sealed).toMatchObject({
    organizationId, vaultId, mcpEntryId: entryId, grantId, agentId: AGENT_ID, agentAccessEpoch: 2, mcpRevision: '3', recipientAgentKeyVersion: 4,
    recipientAgentKeyFingerprint: recipientFingerprint({ ...agentKey, keyKind: RECIPIENT_KEY_KIND.agentEncryption }),
    vaultSigningKeyFingerprint: signingPublicationFingerprint(signing().publication), ...patch,
  })
}

const grantRow = (patch: object = {}) => ({
  id: GRANT_ID, vaultId, type: 'mcpAccess', status: 'active', entryId, agentId: AGENT_ID, agentName: 'Deploy Agent', methods: 'Call',
  entryScopes: [], scriptScopes: [], createdAt: '2026-12-01T00:00:00Z', canRevoke: true, canGrantAgain: false, activeCoveringGrantIds: [],
  mcpScopeKind: 'selected', packageRevision: '1', memberScope: scopeEnvelope({ kind: 'selected', tools: ['flag-create', 'query-run'] }, '1'), ...patch,
})

function setIndex(revision: string) {
  const record = (id: string, entryType: string, currentRevision: string) => [id, {
    entryId: id, state: 'active', currentRevision, currentKeyVersion: 1, corrupt: false, payload: { entryType, memberLabel: 'Analytics', urlDomain: 'mcp.example.com' },
  }] as const
  useMemberSyncStore.setState({ vaults: new Map([[vaultId, { metadata: { name: 'Team' }, entries: new Map([
    record(entryId, 'mcp', revision), record(MCP_KEY_ENTRY_ID, 'key', '7'),
  ]) }]]) as never })
}

/** Another member saved the server while a dialog was open. */
function changeServer() {
  act(() => setIndex('4'))
  mocks.getCanonicalEntry.mockImplementation(async (_vault: string, id: string) => ({ organizationId, vaultId, id, currentRevision: '4', entryKey: {}, memberSecret: {} }))
}
const SERVER_CHANGED = 'The server changed in the meantime. Check it and confirm again.'

function show(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return { client, ...render(<QueryClientProvider client={client}>{node}</QueryClientProvider>) }
}

beforeEach(async () => {
  vi.clearAllMocks()
  for (const mock of [mocks.changeMcpGrantScope, mocks.approveMcpGrant, mocks.denyGrant]) mock.mockReset().mockResolvedValue(undefined)
  serverKind = 'oauth'
  mocks.getServer.mockResolvedValue({ stateKeyRotationRequired: false })
  mocks.rotate.mockResolvedValue(undefined)
  serverTools = toolList()
  agentKey = await memberKeyPair()
  vaultKey = await freshVaultKey()
  const pair = await generateSigningKeyPairHandle(SIGNATURE_SUITE.ed25519MlDsa65)
  const publication = { signatureSuiteId: SIGNATURE_SUITE.ed25519MlDsa65, keyKind: 3, keyVersion: 1, publicKey: toBase64Url(pair.publicKey) } as VaultSigningKey['publication']
  signing = () => ({ publication, privateKey: pair.privateKey })
  mocks.loadSigning.mockImplementation(async () => ({ vault: {}, signing: signing() }))
  mocks.getAgent.mockImplementation(async (agentId: string) => ({
    agentId, accessEpoch: 2, publicKey: toBase64(agentKey.publicKey), keySuiteId: agentKey.keySuiteId, recipientKeyVersion: 4,
  }))
  mocks.getCanonicalEntry.mockImplementation(async (_vault: string, id: string) => ({
    organizationId, vaultId, id, currentRevision: id === entryId ? '3' : '7', entryKey: {}, memberSecret: {},
  }))
  mocks.openSecret.mockImplementation(async (_key: unknown, _secret: unknown, _vaultKey: unknown, expected: { entryId: string }) =>
    expected.entryId === entryId ? mcpMemberSecret(serverKind) : structuredClone(keySecret))
  mocks.useOrgGrants.mockReturnValue({ data: { items: [], nextCursor: null }, isPending: false, isError: false })
  useAuthStore.setState({ userId: 'member-1', memberKeyVersion: 1, privateKey: testKey(1), accessToken: `x.${btoa(JSON.stringify({ org_id: organizationId }))}.x`,
    permissions: PERMISSION_GRANT_MANAGE | PERMISSION_VAULT_MANAGE })
  setIndex('3')
})
afterEach(() => {
  useAuthStore.getState().logout()
  useMemberSyncStore.getState().clear()
})

describe('granting access to an MCP server', () => {
  const dialog = <McpGrantAccessDialog vaultId={vaultId} entryId={entryId} agent={{ id: AGENT_ID, label: 'Deploy Agent' }} onClose={() => undefined} />
  const confirm = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Grant access' }))

  it('seals the chosen tools for the Agent and for members, without naming a tool to the server', async () => {
    const user = userEvent.setup()
    show(dialog)
    await user.click(screen.getByRole('combobox', { name: 'Tools' }))
    await user.click(screen.getByRole('option', { name: 'Selected tools' }))
    // The previous choice was "Read only", so its tools start selected.
    expect(screen.getByRole('checkbox', { name: /query-run/ })).toBeChecked()
    await user.click(screen.getByRole('checkbox', { name: /flag-create/ }))
    await confirm(user)
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalled())
    const [vault, entry, body] = mocks.createMcpGrant.mock.calls[0]
    expect([vault, entry, body.agentId]).toEqual([vaultId, entryId, AGENT_ID])
    expect(Date.parse(body.expiresAt)).toBeGreaterThan(Date.now())
    expectPackage(body.package, body.grantId, { packageRevision: '1', scopeKind: 'selected' })
    expect(mocks.wipeSigning).toHaveBeenCalled()
    expect(openScope(body.memberScope, body.grantId, '1')).toMatchObject({ kind: 'selected', tools: ['flag-create', 'query-run'] })
    const sent = JSON.stringify(body)
    for (const value of [...MCP_SECRET_VALUES, 'flag-create', 'mcp.example.com']) expect(sent).not.toContain(value)
  }, 30_000)

  it('shows the host of the server', async () => {
    show(dialog)
    expect(await screen.findByText('mcp.example.com')).toBeInTheDocument()
  })

  it('asks again when the server changed after the dialog was opened', async () => {
    const user = userEvent.setup()
    show(dialog)
    changeServer()
    await confirm(user)
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(SERVER_CHANGED))
    expect(mocks.createMcpGrant).not.toHaveBeenCalled()
    await confirm(user)
    await waitFor(() => expect(mocks.createMcpGrant).toHaveBeenCalled())
    expect(mocks.createMcpGrant.mock.calls[0][2].package.mcpRevision).toBe('4')
  }, 30_000)

  it('first ends earlier access of the server, then asks to confirm the new revision', async () => {
    const user = userEvent.setup()
    mocks.getServer.mockResolvedValue({ stateKeyRotationRequired: true })
    show(dialog)
    await confirm(user)
    await waitFor(() => expect(mocks.rotate).toHaveBeenCalledWith(vaultId, entryId))
    expect(mocks.toastError).toHaveBeenCalledWith(SERVER_CHANGED)
    expect(mocks.createMcpGrant).not.toHaveBeenCalled()
  }, 30_000)

  it('packs the current API key with its server', async () => {
    const user = userEvent.setup()
    serverKind = 'header'
    show(dialog)
    await confirm(user)
    await waitFor(() => expect(mocks.createMcpGrant).toHaveBeenCalled())
    const body = mocks.createMcpGrant.mock.calls[0][2]
    expect(body.package.scopes.map((scope: { entryId: string; entryRevision: string }) => [scope.entryId, scope.entryRevision]))
      .toEqual(expect.arrayContaining([[entryId, '3'], [MCP_KEY_ENTRY_ID, '7']]))
    expectPackage(body.package, body.grantId, { packageRevision: '1', scopeKind: 'readOnly' })
  }, 30_000)

  it('sends nothing without a tool, for an Agent without a key, or after the Vault was locked', async () => {
    const user = userEvent.setup()
    show(dialog)
    await user.click(screen.getByRole('combobox', { name: 'Tools' }))
    await user.click(screen.getByRole('option', { name: 'Selected tools' }))
    await user.click(screen.getByRole('checkbox', { name: /query-run/ }))
    expect(screen.getByText('Select at least one tool.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Grant access' })).toBeDisabled()
    await user.click(screen.getByRole('checkbox', { name: /query-run/ }))
    mocks.getAgent.mockResolvedValueOnce({ agentId: AGENT_ID, accessEpoch: 2, publicKey: null, keySuiteId: null })
    await confirm(user)
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(1))
    mocks.loadSigning.mockImplementationOnce(async () => { act(() => useAuthStore.setState({ privateKey: testKey(9) })); return { vault: {}, signing: signing() } })
    await confirm(user)
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(2))
    expect(mocks.createMcpGrant).not.toHaveBeenCalled()
  }, 30_000)

  it('does not offer an Agent that can already call the server', async () => {
    const user = userEvent.setup()
    mocks.useOrgGrants.mockReturnValue({ data: { items: [grantRow({ agentId: 'agent-b' })] } })
    show(<McpGrantAccessDialog vaultId={vaultId} entryId={entryId} onClose={() => undefined} />)
    await user.click(screen.getByPlaceholderText('Search agents…'))
    expect(await screen.findByText('Deploy Agent')).toBeInTheDocument()
    expect(screen.queryByText('Covered Agent')).not.toBeInTheDocument()
  })
})

describe('reviewing an MCP access request', () => {
  const grant = {
    id: GRANT_ID, vaultId, entryId, agentId: AGENT_ID, type: 'mcpAccess', encryptedReason: { sealed: true },
    agentSigningPublicKey: 'signing', agentSigningKeyVersion: 1, agentSigningKeyFingerprint: 'fingerprint', agentSigningKey: { keyVersion: 1 },
  } as unknown as PendingGrant
  const onClose = vi.fn()
  const open = async (mcpScope: McpScope) => {
    onClose.mockReset()
    mocks.openReason.mockReturnValue({ reason: 'Weekly report', mcpScope })
    show(<McpAccessReviewDialog grant={grant} onClose={onClose} />)
    expect(await screen.findByText('Weekly report')).toBeInTheDocument()
  }

  it('approves a narrower scope after verifying the signed request', async () => {
    const user = userEvent.setup()
    await open({ kind: 'readWrite' })
    const [, , , signing, expected] = mocks.openReason.mock.calls[0]
    expect(signing).not.toHaveProperty('acceptFrozenAfterRotation')
    expect(expected).toMatchObject({ organizationId, vaultId, entryId, grantId: GRANT_ID, agentId: AGENT_ID })
    await user.click(screen.getByRole('combobox', { name: 'Tools' }))
    expect(screen.queryByRole('option', { name: 'All tools' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('option', { name: 'Read only' }))
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    const [vault, entry, id, body] = mocks.approveMcpGrant.mock.calls[0]
    expect([vault, entry, id]).toEqual([vaultId, entryId, GRANT_ID])
    expectPackage(body.package, GRANT_ID, { packageRevision: '1', scopeKind: 'readOnly' })
    expect(Date.parse(body.expiresAt)).toBeGreaterThan(Date.now())
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Access approved')
  }, 30_000)

  it('approves only the server that was reviewed', async () => {
    const user = userEvent.setup()
    await open({ kind: 'all' })
    changeServer()
    await user.click(await screen.findByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(SERVER_CHANGED))
    expect(mocks.approveMcpGrant).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  }, 30_000)

  it('refuses an older server than the one in the member index', async () => {
    const user = userEvent.setup()
    mocks.getCanonicalEntry.mockImplementation(async (_vault: string, id: string) => ({ organizationId, vaultId, id, currentRevision: '2', entryKey: {}, memberSecret: {} }))
    await open({ kind: 'all' })
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(SERVER_CHANGED))
    expect(mocks.approveMcpGrant).not.toHaveBeenCalled()
  }, 30_000)

  it('can only be denied by a member who cannot open the server', async () => {
    const user = userEvent.setup()
    useAuthStore.setState({ permissions: PERMISSION_GRANT_MANAGE })
    await open({ kind: 'all' })
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Deny' }))
    await waitFor(() => expect(mocks.denyGrant).toHaveBeenCalled())
  }, 30_000)

  it('offers only requested tools and never grants a name the server does not offer', async () => {
    const user = userEvent.setup()
    await open({ kind: 'selected', tools: ['flag-create', 'not-there'] })
    expect(screen.getByText('not-there')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: /query-run/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(mocks.approveMcpGrant).toHaveBeenCalled())
    expect(openScope(mocks.approveMcpGrant.mock.calls[0][3].memberScope, GRANT_ID, '1')).toMatchObject({ tools: ['flag-create'] })
  }, 30_000)

  it.each(['Approve', 'Deny'])('closes without an error when %s comes after another decision', async (button) => {
    const user = userEvent.setup()
    mocks.approveMcpGrant.mockRejectedValue(conflict('grant-not-pending'))
    mocks.denyGrant.mockRejectedValue(conflict('grant-not-pending'))
    await open({ kind: 'all' })
    await user.click(screen.getByRole('button', { name: button }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mocks.toastInfo).toHaveBeenCalledWith('This request was already decided.')
    expect(mocks.toastError).not.toHaveBeenCalled()
  }, 30_000)

  it('cannot approve a request whose signature does not verify, but can deny it', async () => {
    const user = userEvent.setup()
    mocks.openReason.mockImplementation(() => { throw new Error('signature') })
    show(<McpAccessReviewDialog grant={grant} onClose={onClose} />)
    expect(await screen.findByText(/Unlock Palladin or refresh/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Deny' }))
    await waitFor(() => expect(mocks.denyGrant).toHaveBeenCalledWith(vaultId, GRANT_ID))
  })
})

describe('MCP access in the grants panel', () => {
  const openDialog = async (user: ReturnType<typeof userEvent.setup>) => {
    mocks.useOrgGrants.mockReturnValue({ data: { items: [grantRow()], nextCursor: null }, isPending: false, isError: false })
    show(<OrgGrantsPanel entryId={entryId} />)
    expect(await screen.findByText('2 selected')).toBeInTheDocument()
    expect(screen.queryByText('Until revoked')).not.toBeInTheDocument()
    await user.hover(screen.getByText('Active'))
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Until revoked')
    await user.hover(screen.getByText('2 selected'))
    expect(await screen.findByText('flag-create, query-run')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Change scope' }))
    expect(await within(screen.getByRole('dialog')).findByText('mcp.example.com')).toBeInTheDocument()
    await user.click(screen.getByRole('combobox', { name: 'Tools' }))
    await user.click(screen.getByRole('option', { name: 'Read only' }))
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  }

  it('changes the scope in the next package of the same grant', async () => {
    const user = userEvent.setup()
    await openDialog(user)
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('Scope changed'))
    const [, , grantId, body] = mocks.changeMcpGrantScope.mock.calls[0]
    expect(grantId).toBe(GRANT_ID)
    expect(body.expectedPackageRevision).toBe('1')
    expectPackage(body.package, GRANT_ID, { packageRevision: '2', scopeKind: 'readOnly' })
    expect(openScope(body.memberScope, GRANT_ID, '2')).toMatchObject({ kind: 'readOnly' })
  }, 30_000)

  it('asks to revoke and grant again when the server names another Agent key', async () => {
    const user = userEvent.setup()
    const other = await memberKeyPair()
    mocks.useOrgGrants.mockReturnValue({ data: { items: [grantRow({ memberScope: scopeEnvelope({ kind: 'selected', tools: ['flag-create', 'query-run'] }, '1', GRANT_ID, toBase64(other.publicKey)) })], nextCursor: null }, isPending: false, isError: false })
    show(<OrgGrantsPanel entryId={entryId} />)
    await user.click(await screen.findByRole('button', { name: 'Change scope' }))
    await user.click(screen.getByRole('combobox', { name: 'Tools' }))
    await user.click(screen.getByRole('option', { name: 'Read only' }))
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('Deploy Agent has another key now. Revoke its access, then grant it again.'))
    expect(mocks.changeMcpGrantScope).not.toHaveBeenCalled()
  }, 30_000)

  it('does not replace a scope that another member changed meanwhile', async () => {
    const user = userEvent.setup()
    mocks.changeMcpGrantScope.mockRejectedValue(conflict('mcp-package-stale'))
    await openDialog(user)
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('The access changed in the meantime. Check it and try again.'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  }, 30_000)

  it.each([['another grant', { grantId: '3a5e0000-0000-4000-8000-0000000000af' }], ['an older package', { listed: '2' }]])(
    'falls back to the kind when the scope belongs to %s, and offers no change', async (_name, { grantId, listed = '1' }: { grantId?: string; listed?: string }) => {
    mocks.useOrgGrants.mockReturnValue({ data: { items: [grantRow({
      packageRevision: listed, memberScope: scopeEnvelope({ kind: 'selected', tools: ['query-run'] }, '1', grantId),
    })] }, isPending: false, isError: false })
    show(<OrgGrantsPanel entryId={entryId} />)
    expect(await screen.findByText('Selected tools')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Change scope' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Revoke' })).toBeEnabled()
  })

  it('promises no delete for read and write only when the catalog has no unmarked tool', async () => {
    mocks.useOrgGrants.mockReturnValue({ data: { items: [grantRow({ mcpScopeKind: 'readWrite', memberScope: scopeEnvelope({ kind: 'readWrite' }, '1') })] }, isPending: false, isError: false })
    const { unmount } = show(<OrgGrantsPanel entryId={entryId} />)
    expect(await screen.findByText('Read & write')).toBeInTheDocument()
    unmount()
    serverTools = serverTools.filter((tool) => tool.access !== 'unknown')
    show(<OrgGrantsPanel entryId={entryId} />)
    expect(await screen.findByText('Read & write (no delete)')).toBeInTheDocument()
  })

  it('changes the keys of the server at once when this member ends MCP access', async () => {
    const user = userEvent.setup()
    mocks.revoke.mockResolvedValue(undefined)
    mocks.useOrgGrants.mockReturnValue({ data: { items: [grantRow()], nextCursor: null }, isPending: false, isError: false })
    show(<OrgGrantsPanel entryId={entryId} />)
    await user.click(await screen.findByRole('button', { name: 'Revoke' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Revoke' }))
    await waitFor(() => expect(mocks.rotate).toHaveBeenCalledWith(vaultId, entryId, GRANT_ID))
  })

  it('lets a member without Vault management revoke, but not change the scope', async () => {
    useAuthStore.setState({ permissions: PERMISSION_GRANT_MANAGE })
    mocks.useOrgGrants.mockReturnValue({ data: { items: [grantRow()], nextCursor: null }, isPending: false, isError: false })
    show(<OrgGrantsPanel entryId={entryId} />)
    expect(await screen.findByRole('button', { name: 'Revoke' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Change scope' })).not.toBeInTheDocument()
  })

  it('lists whole-Vault access that allows tool calls next to the access to the server itself', async () => {
    const user = userEvent.setup()
    const full = (id: string, methods: string) => grantRow({ id, type: 'full', entryId: null, methods, mcpScopeKind: null, memberScope: null, agentName: methods })
    mocks.useOrgGrants.mockImplementation((params: { vaultId?: string }) => ({ isPending: false, isError: false,
      data: { items: params.vaultId ? [full('f1', 'Exec, Call'), full('f2', 'Exec, Inject')] : [grantRow({ queryLimit: 5, queryCount: 2 })] } }))
    show(<OrgGrantsPanel entryId={entryId} mcpServerVaultId={vaultId} />)
    expect(await screen.findByText('All tools')).toBeInTheDocument()
    expect(screen.getByText('Exec, Call')).toBeInTheDocument()
    expect(screen.queryByText('Exec, Inject')).not.toBeInTheDocument()
    expect(screen.queryByText('3/5 uses left')).not.toBeInTheDocument()
    const serverCard = screen.getByText('Deploy Agent').closest<HTMLElement>('.rounded-xl')!
    await user.hover(within(serverCard).getByText('Active'))
    expect(await screen.findByRole('tooltip')).toHaveTextContent('3/5 uses left')
  })

  it('grants ended access again in its own dialog', async () => {
    const user = userEvent.setup()
    mocks.useOrgGrants.mockReturnValue({ data: { items: [grantRow({
      status: 'revoked', canRevoke: false, canGrantAgain: true, mcpScopeKind: null, memberScope: null,
    })] }, isPending: false, isError: false })
    show(<OrgGrantsPanel entryId={entryId} />)
    await user.click(screen.getByRole('button', { name: 'Grant again' }))
    expect(screen.getByRole('combobox', { name: 'Tools' })).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveTextContent('Grant access')
  })
})
