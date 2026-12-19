import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  generateSigningKeyPairHandle, mcpKeyHandles, openMcpCatalog, openMcpGrantScope, openMcpTokenState, openMcpToolPolicy,
  openMemberVaultKeyHandle, openVaultDerivedKey, SIGNATURE_SUITE, toBase64, toBase64Url, type SecretKeyHandle, type VaultSigningKey,
} from '@palladin/crypto'
import { openMemberSecret } from '../../shared/crypto/entry-protocol'
import { mcpSubmission } from '../../test/mcp-submission-fixture'
import { createdVaultKeys, memberKeyPair } from '../../test/test-keys'

const ORG = '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a'
const VAULT = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e'
const ENTRY = '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f'
const KEY_ENTRY = '1f1f1f1f-1f1f-4f1f-8f1f-1f1f1f1f1f1f'
const MEMBER = '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c'
const AGENT = '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b'

const mocks = vi.hoisted(() => ({
  vaultKey: null as unknown as () => Promise<SecretKeyHandle>, discoveryKey: null as unknown as () => Promise<SecretKeyHandle>,
  privateKey: { member: 'opaque' }, approve: vi.fn(), loadSigning: vi.fn(), agent: {} as object,
}))
vi.mock('@palladin/crypto', async (original) => ({ ...await original<typeof import('@palladin/crypto')>(), wipeVaultSigningKey: vi.fn() }))
vi.mock('../auth', () => ({
  memberKeyFor: () => ({}),
  useAuthStore: { getState: () => ({ privateKey: mocks.privateKey, accessToken: `h.${btoa(JSON.stringify({ org_id: ORG }))}.s`, userId: MEMBER }) },
}))
vi.mock('../agents', () => ({ getAgent: async () => mocks.agent }))
vi.mock('../vaults/api/vault-api', () => ({
  issueEntryCreationChallenges: async (_vault: string, count: number) => [{ entryId: ENTRY }, { entryId: KEY_ENTRY }].slice(0, count),
}))
vi.mock('../vaults/sync/member-sync-api', () => ({ getEncryptedVault: async () => {
  const scope = { organizationId: ORG, vaultId: VAULT }
  return { id: VAULT, organizationId: ORG, memberKeyGeneration: 1, currentKeyEpoch: { vaultKeyVersion: 1, vdkVersion: 1 },
    memberVaultKey: { wrappedVaultKey: { descriptor: { scope: { ...scope, memberId: MEMBER }, wrappedKeyVersion: 1 } } },
    memberVaultMetadata: { descriptor: { scope, keyVersion: 1, memberKeyGeneration: 1 } },
    discoveryKey: { descriptor: { scope, purpose: 2, keyVersion: 1, memberKeyGeneration: 1, binding: { wrappingVaultKeyVersion: 1 } } } }
} }))
vi.mock('../../shared/crypto/vault-protocol', () => ({
  openMemberVaultKey: () => mocks.vaultKey(), openVaultDiscoveryKey: () => mocks.discoveryKey(),
  openVaultProjection: async () => ({ vaultKey: await mocks.vaultKey() }),
}))
vi.mock('../vaults/signing-key-migration/vault-signing-key-migration', () => ({ loadOwnedVaultSigningKey: mocks.loadSigning }))
vi.mock('./api/submissions-api', () => ({ approveSubmissionAsMcpServer: mocks.approve, approveSubmissionAsNewEntry: vi.fn(), approveSubmissionAsUpdate: vi.fn() }))

import { approveAsMcpServer, type ApproveAsMcpServerInput } from './mcp-submission-approval'

const input = (kind: 'oauth' | 'header', patch: Partial<ApproveAsMcpServerInput> = {}): ApproveAsMcpServerInput => ({
  submissionId: 's', agentId: AGENT, vaultId: VAULT, payload: mcpSubmission(kind), keyLabel: 'Analytics API key',
  grant: { scope: { kind: 'all' }, policy: {} }, ...patch,
})
const openSecret = async (entry: { entryKey: never; memberSecret: never }, entryId: string) =>
  openMemberSecret(entry.entryKey, entry.memberSecret, await mocks.vaultKey(), { organizationId: ORG, vaultId: VAULT, entryId, revision: '1' })

beforeAll(async () => {
  const { created, member } = await createdVaultKeys({ organizationId: ORG, vaultId: VAULT })
  mocks.vaultKey = () => openMemberVaultKeyHandle(created.creatorVaultKey, member)
  mocks.discoveryKey = async () => openVaultDerivedKey(created.discoveryKey, await mocks.vaultKey(),
    { organizationId: ORG, vaultId: VAULT, keyVersion: 1 }, 'vault-discovery-key')
  const signing = await generateSigningKeyPairHandle(SIGNATURE_SUITE.ed25519MlDsa65)
  mocks.loadSigning.mockResolvedValue({ vault: {}, signing: { privateKey: signing.privateKey, publication: {
    signatureSuiteId: SIGNATURE_SUITE.ed25519MlDsa65, keyKind: 3, keyVersion: 1, publicKey: toBase64Url(signing.publicKey),
  } } satisfies { vault: object; signing: VaultSigningKey } })
  const agentKey = await memberKeyPair()
  mocks.agent = { agentId: AGENT, accessEpoch: 2, publicKey: toBase64(agentKey.publicKey), keySuiteId: agentKey.keySuiteId, recipientKeyVersion: 4 }
})
beforeEach(() => { mocks.approve.mockReset().mockResolvedValue({}) })

describe('approving a submitted MCP server', () => {
  it('creates the server with its tokens, first catalog, default policy and access to all tools', async () => {
    await approveAsMcpServer(input('oauth'))
    const [submissionId, body] = mocks.approve.mock.calls[0]
    expect(submissionId).toBe('s')
    expect(body.server.entry).toMatchObject({ vaultId: VAULT, entryId: ENTRY, deliveryPolicy: 'callOnly' })
    expect(body.server).not.toHaveProperty('keyEntry')
    for (const value of ['synthetic-access-token', 'synthetic-refresh-token', 'Analytics', 'query-run', 'mcp.example.com']) {
      expect(JSON.stringify(body)).not.toContain(value)
    }
    const secret = await openSecret(body.server.entry, ENTRY)
    if (secret.entryType !== 'mcp') throw new Error('not an MCP secret')
    expect(secret).toMatchObject({ memberLabel: 'Analytics', discoverable: true, content: { signInEntryId: null, auth: { kind: 'oauth' }, stateKey: { version: 1 } } })
    const keys = mcpKeyHandles(secret.content)
    const scope = { organizationId: ORG, vaultId: VAULT, entryId: ENTRY }
    const catalog = openMcpCatalog(keys.catalogKey, { ...scope, catalogRevision: '1' }, body.server.catalog)
    expect(catalog).toMatchObject({ catalogRef: body.server.catalogRef, skippedToolCount: 1, removedTools: [] })
    expect(catalog.tools.map(({ name, change }) => [name, change])).toEqual([['flag-delete', null], ['query-run', null]])
    expect(openMcpToolPolicy(keys.policyKey, { ...scope, policyRevision: '1', stateKeyVersion: 1 }, body.server.policy))
      .toMatchObject({ autoApproveToolChanges: true, agentsCanReconnect: true, classifications: [] })
    expect(openMcpTokenState(keys.stateKey, { ...scope, stateRevision: '1', stateKeyVersion: 1, issuer: 'https://auth.example.com',
      serverOrigin: 'https://mcp.example.com' }, body.server.tokenState)).toMatchObject({ refreshToken: 'synthetic-refresh-token' })
    expect(body.grant).toMatchObject({ package: { agentId: AGENT, scopeKind: 'all', packageRevision: '1', mcpRevision: '1', grantId: body.grant.grantId } })
    expect(body.grant).not.toHaveProperty('expiresAt')
    expect(openMcpGrantScope(await mocks.vaultKey(), { ...scope, grantId: body.grant.grantId, packageRevision: '1', vaultKeyVersion: 1, stateKeyVersion: 1 }, body.grant.memberScope))
      .toMatchObject({ kind: 'all', expiresAt: null, recipient: { agentId: AGENT, agentAccessEpoch: 2, agentKeyVersion: 4 } })
  })

  it('saves a submitted API key as its own Key Entry that no Agent discovers', async () => {
    await approveAsMcpServer(input('header'))
    const { server, grant } = mocks.approve.mock.calls[0][1]
    expect(server.keyEntry).toMatchObject({ entryId: KEY_ENTRY, deliveryPolicy: 'standard' })
    expect(server).not.toHaveProperty('tokenState')
    expect(await openSecret(server.keyEntry, KEY_ENTRY)).toMatchObject({
      entryType: 'key', memberLabel: 'Analytics API key', discoverable: false, content: { value: 'synthetic-api-key' },
    })
    expect(await openSecret(server.entry, ENTRY)).toMatchObject({ content: { auth: { kind: 'header', keyEntryId: KEY_ENTRY } } })
    expect(grant.package.scopes.map(({ entryId }: { entryId: string }) => entryId).sort()).toEqual([ENTRY, KEY_ENTRY])
  })

  it('creates only the server when the member keeps the Agent without access', async () => {
    await approveAsMcpServer(input('oauth', { grant: null }))
    expect(mocks.approve.mock.calls[0][1]).not.toHaveProperty('grant')
  })

  it('refuses tokens of another issuer or server', async () => {
    for (const patch of [{ issuer: 'https://evil.example.com' }, { serverOrigin: 'https://evil.example.com' }]) {
      const payload = mcpSubmission('oauth')
      Object.assign(payload.content.tokenState!, patch)
      await expect(approveAsMcpServer(input('oauth', { payload }))).rejects.toThrow()
    }
    expect(mocks.approve).not.toHaveBeenCalled()
  })

  it('refuses a sign-in resource of another service', async () => {
    const payload = mcpSubmission('oauth')
    if (payload.content.auth.kind === 'oauth') payload.content.auth.resource = 'https://other-service.example/mcp'
    await expect(approveAsMcpServer(input('oauth', { payload }))).rejects.toThrow('mcp-resource-mismatch')
    expect(mocks.approve).not.toHaveBeenCalled()
  })
})
