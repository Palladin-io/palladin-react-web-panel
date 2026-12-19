import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { HTTPError } from 'ky'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  fromBase64, generateSigningKeyPairHandle, openMcpGrantScope, sealMcpGrantScope, SIGNATURE_SUITE, toBase64, toBase64Url, type McpScope, type MemberSecretV1, type SecretKeyHandle,
} from '@palladin/crypto'
import { PERMISSION_GRANT_MANAGE, PERMISSION_VAULT_MANAGE } from '../../../shared/lib/permissions'
import { MCP_KEY_ENTRY_ID, MCP_SCOPE, MCP_SIGN_IN_ENTRY_ID, mcpKeySecret, mcpMemberSecret } from '../../../test/mcp-fixture'
import { freshVaultKey, memberKeyPair, testKey } from '../../../test/test-keys'
import { generateAgentKeyPair, openMcpAccessPackageAsAgent } from '@palladin/crypto-testing'
import { rotateMcpServerKeys } from '../../../shared/crypto/mcp-rotation'
import { mcpVector } from '../../../test/mcp-fixture'

const mocks = vi.hoisted(() => ({ getDependents: vi.fn(), changeScope: vi.fn(), getEntry: vi.fn(), loadSigning: vi.fn(), openLocal: vi.fn(), openSecret: vi.fn(), floor: vi.fn(), ended: vi.fn() }))
vi.mock('@palladin/crypto', async (original) => ({ ...await original<typeof import('@palladin/crypto')>(), wipeVaultSigningKey: vi.fn() }))
vi.mock('./mcp-api', () => ({ getMcpDependents: mocks.getDependents, changeMcpGrantScope: mocks.changeScope }))
vi.mock('../api/vault-api', () => ({ getCanonicalEntry: mocks.getEntry }))
vi.mock('../sync/member-sync-api', () => ({ getEncryptedVault: async (id: string) => ({ id, organizationId: MCP_SCOPE.organizationId, memberVaultKey: { wrappedVaultKey: { descriptor: { wrappedKeyVersion: 1 } } } }) }))
vi.mock('../../../shared/crypto/vault-protocol', () => ({ openMemberVaultKey: async () => (await import('../../../test/test-keys')).freshVaultKey() }))
vi.mock('../../../shared/crypto/entry-protocol', () => ({ openMemberSecret: mocks.openSecret }))
vi.mock('../sync/current-member-entry-reader', () => ({ openCurrentMemberEntrySecret: mocks.openLocal }))
vi.mock('../sync/member-sync-cache', () => ({ memberSyncCache: { readRevisionFloor: mocks.floor, raiseRevisionFloor: async () => undefined, readEndedMcpGrants: mocks.ended } }))
vi.mock('../signing-key-migration/vault-signing-key-migration', () => ({ loadOwnedVaultSigningKey: mocks.loadSigning }))

import { useAuthStore } from '../../auth'
import { useMemberSyncStore } from '../sync/member-sync-store'
import { McpEntryChangedError, McpRecipientChangedError, repairMcpGrants, resealMcpGrantsOfEntry } from './mcp-grant-material'
import { useMcpDependencyWarning } from './use-mcp-dependents'
import { useRepairMcpGrants } from './use-repair-mcp-grants'

const { organizationId, vaultId, entryId } = MCP_SCOPE
const AGENT_ID = '3a5e0000-0000-4000-8000-0000000000a6'
const scopeContext = (grantId: string, packageRevision: string) => ({ ...MCP_SCOPE, grantId, packageRevision, vaultKeyVersion: 1 })
let recipient: Awaited<ReturnType<typeof memberKeyPair>>
let vaultKey: SecretKeyHandle

/** A grant row with the members' copy of its scope, sealed for the Agent key the copy names. */
function grant(grantId: string, scope: McpScope, patch: { packageRevision?: string; agentId?: string; needsRefresh?: boolean } = {},
  copy: { publicKey?: string; expiresAt?: string | null } = {}) {
  const agentId = patch.agentId ?? AGENT_ID
  const publicKey = toBase64(recipient.publicKey)
  return {
    grantId, agentId, agentAccessEpoch: 2, recipientKeyVersion: 4, recipientPublicKey: publicKey,
    recipientKeySuiteId: recipient.keySuiteId, mcpEntryId: entryId, packageRevision: '1', needsRefresh: true,
    memberScope: sealMcpGrantScope(vaultKey, scopeContext(grantId, '1'), {
      scope, stateKeyVersion: 1, expiresAt: copy.expiresAt ?? null,
      recipient: { agentId, agentAccessEpoch: 2, agentKeyVersion: 4, keySuiteId: recipient.keySuiteId, publicKey: toBase64Url(fromBase64(copy.publicKey ?? publicKey)) },
    }), ...patch,
  }
}
const GRANTS = ['3a5e0000-0000-4000-8000-0000000000b1', '3a5e0000-0000-4000-8000-0000000000b2']
const nextKey = (): MemberSecretV1 => {
  const secret = mcpKeySecret()
  if (secret.entryType === 'key') secret.content.value = 'synthetic-next-key'
  return secret
}
const reseal = (secret = nextKey()) => resealMcpGrantsOfEntry({ organizationId, vaultId, vaultKey, vaultKeyVersion: 1 }, testKey(1), { entryId: MCP_KEY_ENTRY_ID, revision: '8', secret })
const record = (id: string, entryType: string, memberLabel: string, currentRevision = entryType === 'key' ? '7' : '3') => [id, {
  entryId: id, state: 'active', currentRevision, currentKeyVersion: 1, corrupt: false, payload: { entryType, memberLabel },
}] as const

beforeEach(async () => {
  vi.resetAllMocks()
  recipient = await memberKeyPair()
  vaultKey = await freshVaultKey()
  const signing = await generateSigningKeyPairHandle(SIGNATURE_SUITE.ed25519MlDsa65)
  mocks.loadSigning.mockResolvedValue({ vault: {}, signing: { privateKey: signing.privateKey,
    publication: { signatureSuiteId: SIGNATURE_SUITE.ed25519MlDsa65, keyKind: 3, keyVersion: 1, publicKey: toBase64Url(signing.publicKey) } } })
  mocks.getEntry.mockImplementation(async (_vault: string, id: string) => ({ organizationId, vaultId, id, currentRevision: id === entryId ? '3' : '7', entryKey: {}, memberSecret: {} }))
  mocks.openSecret.mockImplementation(async (_key: unknown, _secret: unknown, _vaultKey: unknown, expected: { entryId: string }) =>
    expected.entryId === entryId ? mcpMemberSecret('header') : mcpKeySecret())
  mocks.openLocal.mockImplementation(async () => mcpMemberSecret())
  mocks.floor.mockResolvedValue(null)
  mocks.getDependents.mockResolvedValue({ mcpEntryIds: [entryId], grants: [grant(GRANTS[0], { kind: 'readOnly' }), grant(GRANTS[1], { kind: 'selected', tools: ['query-run'] })] })
  mocks.ended.mockResolvedValue([])
  useAuthStore.setState({ userId: 'member-1', memberKeyVersion: 1, privateKey: testKey(1), accessToken: `x.${btoa(JSON.stringify({ org_id: organizationId }))}.x`,
    permissions: PERMISSION_GRANT_MANAGE | PERMISSION_VAULT_MANAGE })
  useMemberSyncStore.setState({ vaults: new Map([[vaultId, { status: 'ready', entries: new Map([record(entryId, 'mcp', 'Analytics'), record(MCP_KEY_ENTRY_ID, 'key', 'Analytics key')]) }]]) as never })
})
afterEach(() => {
  useAuthStore.getState().logout()
  useMemberSyncStore.getState().clear()
})

describe('changing the Key of an MCP server', () => {
  it('gives every grant a package with the new Key revision and the same scope', async () => {
    const packages = await reseal()
    expect(packages).toHaveLength(2)
    packages.forEach((item, index) => {
      expect(item.package).toMatchObject({ grantId: GRANTS[index], packageRevision: '2', mcpRevision: '3' })
      expect(item.package.scopes.find(({ isMcp }) => !isMcp)).toMatchObject({ entryId: MCP_KEY_ENTRY_ID, entryRevision: '8' })
    })
    expect(openMcpGrantScope(vaultKey, { ...scopeContext(GRANTS[1], '2'), stateKeyVersion: 1 }, packages[1].memberScope)).toMatchObject({ kind: 'selected', tools: ['query-run'] })
    // The new value is not saved yet, so only the server is read again.
    expect(mocks.getEntry).toHaveBeenCalledTimes(1)
  })

  it('fails as a whole when one scope does not open at its revision', async () => {
    mocks.getDependents.mockResolvedValue({ mcpEntryIds: [entryId], grants: [grant(GRANTS[0], { kind: 'all' }), grant(GRANTS[1], { kind: 'all' }, { packageRevision: '9' })] })
    await expect(reseal()).rejects.toThrow()
  })

  it('gives every grant of a changed server a package of the new revision', async () => {
    const secret = { ...mcpMemberSecret('header'), memberLabel: 'Renamed' }
    const packages = await resealMcpGrantsOfEntry({ organizationId, vaultId, vaultKey, vaultKeyVersion: 1 }, testKey(1), { entryId, revision: '4', secret })
    expect(packages).toHaveLength(GRANTS.length)
  })

  it('refuses a member who cannot manage access, before anything is sealed', async () => {
    useAuthStore.setState({ permissions: 1 })
    await expect(reseal()).rejects.toThrow('needs permission to manage access')
    expect(mocks.loadSigning).not.toHaveBeenCalled()
  })

  it('stops when the server names another Agent key than the members granted', async () => {
    const other = await memberKeyPair()
    mocks.getDependents.mockResolvedValue({ mcpEntryIds: [entryId], grants: [grant(GRANTS[0], { kind: 'all' }, {}, { publicKey: toBase64(other.publicKey) })] })
    await expect(reseal()).rejects.toThrow(McpRecipientChangedError)
  })

  it('gives no package to a grant this browser revoked while the server keys have not changed yet', async () => {
    mocks.ended.mockResolvedValue([{ vaultId, entryId, grantId: GRANTS[0] }])
    expect((await reseal()).map((item) => item.package.grantId)).toEqual([GRANTS[1]])
    expect(mocks.ended).toHaveBeenCalledWith('member-1')
  })

  it('gives the remaining grant of a rotated server a package its Agent opens, and none to the revoked one', async () => {
    const agent = generateAgentKeyPair()
    recipient = { ...recipient, keySuiteId: agent.keySuiteId, publicKey: agent.publicKey } as typeof recipient
    mocks.getDependents.mockResolvedValue({ mcpEntryIds: [entryId], grants: [grant(GRANTS[0], { kind: 'all' }), grant(GRANTS[1], { kind: 'readOnly' })] })
    const previous = mcpMemberSecret('header')
    const policy = mcpVector('policy')
    const rotated = rotateMcpServerKeys({ previous, scope: MCP_SCOPE, policyRevision: policy.context.revision, policy: policy.envelope })

    const packages = await resealMcpGrantsOfEntry({ organizationId, vaultId, vaultKey, vaultKeyVersion: 1 }, testKey(1),
      { entryId, revision: '4', secret: rotated.secret }, { excludeGrantIds: new Set([GRANTS[0]]), rotatedFrom: previous })

    expect(packages.map((item) => item.package.grantId)).toEqual([GRANTS[1]])
    const { signing } = await mocks.loadSigning.mock.results[0].value
    const payload = openMcpAccessPackageAsAgent(packages[0].package, agent.privateKey, {
      organizationId, vaultId, mcpEntryId: entryId, grantId: GRANTS[1], agentId: AGENT_ID, agentAccessEpoch: 2,
      mcpRevision: '4', packageRevision: '2', recipientAgentKeyVersion: 4, vaultSigningPublication: signing.publication,
    })
    if (rotated.secret.entryType !== 'mcp') throw new Error('MCP server expected')
    expect(payload.stateKey).toEqual(rotated.secret.content.stateKey)
    // The members' copy moves to the new state key version with the same scope.
    expect(openMcpGrantScope(vaultKey, { ...scopeContext(GRANTS[1], '2'), stateKeyVersion: rotated.newStateKeyVersion }, packages[0].memberScope))
      .toMatchObject({ kind: 'readOnly', stateKeyVersion: rotated.newStateKeyVersion })
  })

  it('refuses to seal from a copy when the server did not rotate both keys of its previous revision', async () => {
    const previous = mcpMemberSecret('header')
    const policy = mcpVector('policy')
    const rotated = rotateMcpServerKeys({ previous, scope: MCP_SCOPE, policyRevision: policy.context.revision, policy: policy.envelope })
    if (rotated.secret.entryType !== 'mcp') throw new Error('MCP server expected')
    // Claims a previous revision that already had the new policy key: not one rotation from N to N + 1.
    const unchangedPolicy = { ...previous, content: { ...previous.content, policyKey: rotated.secret.content.policyKey } }
    await expect(resealMcpGrantsOfEntry({ organizationId, vaultId, vaultKey, vaultKeyVersion: 1 }, testKey(1),
      { entryId, revision: '4', secret: rotated.secret }, { rotatedFrom: unchangedPolicy })).rejects.toThrow('mcp-keys-changed')
  })

  it('refuses to renew a grant from the copy of another grant', async () => {
    const [first, second] = [grant(GRANTS[0], { kind: 'all' }), grant(GRANTS[1], { kind: 'readOnly' })]
    mocks.getDependents.mockResolvedValue({ mcpEntryIds: [entryId], grants: [{ ...first, memberScope: second.memberScope }] })
    // Only the core opens the copy; it is bound to its own grant.
    await expect(reseal()).rejects.toThrow('cryptographic envelope descriptor is invalid')
  })

  it('leaves out a grant that has expired', async () => {
    mocks.getDependents.mockResolvedValue({ mcpEntryIds: [entryId], grants: [
      grant(GRANTS[0], { kind: 'all' }, {}, { expiresAt: '2020-01-01T00:00:00Z' }), grant(GRANTS[1], { kind: 'all' }),
    ] })
    expect((await reseal()).map(({ package: sealed }) => sealed.grantId)).toEqual([GRANTS[1]])
  })

  it('asks for nothing in a Vault without an MCP server', async () => {
    useMemberSyncStore.setState({ vaults: new Map([[vaultId, { entries: new Map([record(MCP_KEY_ENTRY_ID, 'key', 'Key')]) }]]) as never })
    expect(await reseal()).toEqual([])
    expect(mocks.getDependents).not.toHaveBeenCalled()
  })
})

describe('a Palladin server that answers with an older Entry', () => {
  const answer = (revisions: Record<string, string>) => mocks.getEntry.mockImplementation(async (_vault: string, id: string) =>
    ({ organizationId, vaultId, id, currentRevision: revisions[id] ?? (id === entryId ? '3' : '7'), entryKey: {}, memberSecret: {} }))

  it.each([['server address', { [entryId]: '2' }], ['API key', { [MCP_KEY_ENTRY_ID]: '6' }]])('gets no package with an old %s from a repair', async (_name, revisions) => {
    answer(revisions)
    expect(await repairMcpGrants(vaultId, entryId)).toMatchObject({ repaired: 0, failedAgentIds: [AGENT_ID, AGENT_ID] })
    expect(mocks.changeScope).not.toHaveBeenCalled()
  })

  it('gets no package with an old server address and the new API key from a Key update', async () => {
    answer({ [entryId]: '2' })
    await expect(reseal()).rejects.toThrow(McpEntryChangedError)
  })

  it('cannot lower the revision with a newer snapshot either', async () => {
    const publish = (revision: string) => useMemberSyncStore.getState().publishVault({ vaultId, entries: new Map([
      record(entryId, 'mcp', 'Analytics', revision), record(MCP_KEY_ENTRY_ID, 'key', 'Analytics key')]) } as never)
    publish('3')
    publish('2')
    answer({ [entryId]: '2' })
    await repairMcpGrants(vaultId, entryId)
    expect(mocks.changeScope).not.toHaveBeenCalled()
  })

  it('remembers a newer revision across a reload, so an old snapshot cannot replace it', async () => {
    mocks.floor.mockImplementation(async (_user: string, _vault: string, id: string) => id === entryId ? '4' : null)
    await expect(reseal()).rejects.toThrow(McpEntryChangedError)
  })

  it('refuses when this device cannot read what it has seen', async () => {
    mocks.floor.mockRejectedValue(new Error('IndexedDB'))
    await expect(reseal()).rejects.toThrow()
    expect(mocks.loadSigning).not.toHaveBeenCalled()
  })

  it('cannot make a Key update that skips a revision this device has not seen', async () => {
    await expect(resealMcpGrantsOfEntry({ organizationId, vaultId, vaultKey, vaultKeyVersion: 1 }, testKey(1), { entryId: MCP_KEY_ENTRY_ID, revision: '7', secret: nextKey() }))
      .rejects.toThrow(McpEntryChangedError)
  })
})

describe('access kept by a restored server', () => {
  it('repairs every grant it can and names the Agents of the others', async () => {
    mocks.getDependents.mockResolvedValue({ mcpEntryIds: [entryId], grants: [
      grant(GRANTS[0], { kind: 'all' }, { packageRevision: '9', agentId: '3a5e0000-0000-4000-8000-0000000000c9' }), grant(GRANTS[1], { kind: 'all' }),
    ] })
    expect(await repairMcpGrants(vaultId, entryId)).toEqual({ repaired: 1, failedAgentIds: ['3a5e0000-0000-4000-8000-0000000000c9'] })
    expect(mocks.changeScope).toHaveBeenCalledWith(vaultId, entryId, GRANTS[1], expect.anything())
  })

  it('ends quietly, sealing nothing more, when the server names another Agent key', async () => {
    const other = await memberKeyPair()
    mocks.getDependents.mockResolvedValue({ mcpEntryIds: [entryId], grants: [
      grant(GRANTS[0], { kind: 'all' }, {}, { publicKey: toBase64(other.publicKey) }), grant(GRANTS[1], { kind: 'all' }),
    ] })
    expect(await repairMcpGrants(vaultId, entryId)).toEqual({ repaired: 0, failedAgentIds: [AGENT_ID] })
    expect(mocks.changeScope).not.toHaveBeenCalled()
  })

  it('does not repair a grant this browser revoked', async () => {
    mocks.ended.mockResolvedValue([{ vaultId, entryId, grantId: GRANTS[0] }])
    mocks.getDependents.mockResolvedValue({ mcpEntryIds: [entryId], grants: [grant(GRANTS[0], { kind: 'all' }), grant(GRANTS[1], { kind: 'all' })] })
    expect(await repairMcpGrants(vaultId, entryId)).toEqual({ repaired: 1, failedAgentIds: [] })
    expect(mocks.changeScope).toHaveBeenCalledTimes(1)
    expect(mocks.changeScope).toHaveBeenCalledWith(vaultId, entryId, GRANTS[1], expect.anything())
  })

  it('repairs only outdated packages and accepts that another client was faster', async () => {
    mocks.getDependents.mockResolvedValue({ mcpEntryIds: [entryId], grants: [
      grant(GRANTS[0], { kind: 'readOnly' }), grant(GRANTS[1], { kind: 'all' }, { needsRefresh: false }),
    ] })
    mocks.changeScope.mockRejectedValue(new HTTPError(Response.json({ code: 'mcp-package-stale' }, { status: 409 }), new Request('https://api.example.invalid'), {} as never))
    expect(await repairMcpGrants(vaultId, entryId)).toEqual({ repaired: 1, failedAgentIds: [] })
    expect(mocks.changeScope).toHaveBeenCalledTimes(1)
    expect(mocks.changeScope).toHaveBeenCalledWith(vaultId, entryId, GRANTS[0], expect.objectContaining({ expectedPackageRevision: '1' }))
  })

  it('runs when a member with both permissions opens the server, and not for others', async () => {
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
    const head = { vaultId, entryId, currentRevision: '3', currentKeyVersion: 1 }
    useAuthStore.setState({ permissions: PERMISSION_VAULT_MANAGE })
    const other = renderHook(() => useRepairMcpGrants(head), { wrapper })
    expect(mocks.getDependents).not.toHaveBeenCalled()
    other.unmount()
    useAuthStore.setState({ permissions: PERMISSION_GRANT_MANAGE | PERMISSION_VAULT_MANAGE })
    renderHook(() => useRepairMcpGrants(head), { wrapper })
    await waitFor(() => expect(mocks.changeScope).toHaveBeenCalledTimes(2))
  })
})

describe('deleting an Entry an MCP server relies on', () => {
  const vaultOf = (patch: object, record_: object) => useMemberSyncStore.setState({ vaults: new Map([[vaultId, { status: 'ready', ...patch,
    entries: new Map([[entryId, { ...record(entryId, 'mcp', 'Analytics')[1], ...record_ }]]) }]]) as never })

  it('also warns about an archived server', async () => {
    vaultOf({}, { state: 'archived' })
    expect(await settled(warningFor(MCP_SIGN_IN_ENTRY_ID, 1))).toBe('Without this entry, Agents can no longer sign in to Analytics.')
  })

  it.each([
    ['a record is corrupt', () => vaultOf({}, { corrupt: true, payload: null })], ['the Vault is still loading', () => vaultOf({ status: 'syncing' }, {})],
    ['the Vault is missing', () => useMemberSyncStore.setState({ vaults: new Map() })],
  ])('says that the check is incomplete when %s', async (_name, arrange) => {
    arrange()
    expect(await settled(warningFor('another-login', 1))).toBe('Could not check whether an MCP server uses this entry.')
  })

  const warningFor = (id: string, type: number) => renderHook(() => useMcpDependencyWarning(vaultId, id, type as 0 | 1, true), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>,
  })
  const settled = async (hook: ReturnType<typeof warningFor>) => {
    await waitFor(() => expect(hook.result.current.isChecking).toBe(false))
    return hook.result.current.warning
  }

  it('names the servers that lose their Key', async () => {
    expect(await settled(warningFor(MCP_KEY_ENTRY_ID, 0))).toBe('Without this key, the connection to Analytics will stop working.')
    mocks.getDependents.mockResolvedValue({ mcpEntryIds: [], grants: [] })
    expect(await settled(warningFor('unused-key', 0))).toBeNull()
    mocks.getDependents.mockRejectedValue(new Error('500'))
    expect(await settled(warningFor(MCP_KEY_ENTRY_ID, 0))).toBe('Could not check whether an MCP server uses this entry.')
  })

  it('finds the servers that sign in with a Credential on this device only', async () => {
    expect(await settled(warningFor(MCP_SIGN_IN_ENTRY_ID, 1))).toBe('Without this entry, Agents can no longer sign in to Analytics.')
    expect(await settled(warningFor('another-login', 1))).toBeNull()
    mocks.openLocal.mockRejectedValue(new Error('not in the cache'))
    expect(await settled(warningFor('another-login', 1))).toBe('Could not check whether an MCP server uses this entry.')
    expect(mocks.getDependents).not.toHaveBeenCalled()
  })
})
