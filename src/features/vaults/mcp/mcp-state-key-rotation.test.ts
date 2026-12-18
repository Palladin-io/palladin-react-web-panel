import { HTTPError } from 'ky'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PERMISSION_GRANT_MANAGE, PERMISSION_VAULT_MANAGE } from '../../../shared/lib/permissions'
import { MCP_SCOPE, mcpMemberSecret, mcpVector } from '../../../test/mcp-fixture'
import { testKey } from '../../../test/test-keys'

const mocks = vi.hoisted(() => ({ server: vi.fn(), lease: vi.fn(), rotate: vi.fn(), prepare: vi.fn(), entry: vi.fn(), revision: vi.fn() }))
vi.mock('./mcp-api', () => ({ getMcpServer: mocks.server, takeMcpLease: mocks.lease, rotateMcpStateKey: mocks.rotate }))
vi.mock('../api/vault-api', () => ({ getCanonicalEntry: mocks.entry }))
vi.mock('../sync/member-sync-api', () => ({ getEncryptedVault: async () => ({ memberVaultKey: {} }) }))
vi.mock('../../../shared/crypto/vault-protocol', () => ({ openMemberVaultKey: async () => testKey(3) }))
vi.mock('../../../shared/crypto/entry-protocol', () => ({ openMemberSecret: async () => mcpMemberSecret() }))
vi.mock('../use-update-canonical-entry', () => ({ prepareCanonicalEntryUpdate: mocks.prepare }))
vi.mock('../sync/entry-revision-floor', () => ({ verifiedEntryRevision: async () => mocks.revision(), raiseEntryRevisionFloor: async () => undefined }))
vi.mock('../sync/member-sync-store', () => ({ currentEntryRevision: () => mocks.revision(), useMemberSyncStore: { getState: () => ({ retry: vi.fn() }) } }))

import { useAuthStore } from '../../auth'
import { McpAccessNotEndedError, rotateMcpServerStateKey } from './mcp-state-key-rotation'

const { vaultId, entryId, organizationId } = MCP_SCOPE
const ENDED = '3a5e0000-0000-4000-8000-0000000000e1'
const conflict = (key: string) => new HTTPError(Response.json({ errors: { generalErrors: [key] } }, { status: 409 }), new Request('https://api.example.invalid'), {} as never)
const policy = mcpVector('policy')
const state = mcpVector('token-state')

beforeEach(() => {
  vi.clearAllMocks()
  useAuthStore.setState({ privateKey: testKey(1), memberKeyVersion: 1, cryptoSessionGeneration: 7, permissions: PERMISSION_GRANT_MANAGE | PERMISSION_VAULT_MANAGE })
  mocks.revision.mockReturnValue('3')
  mocks.entry.mockImplementation(async () => ({ id: entryId, vaultId, organizationId, currentRevision: mocks.revision(), entryKey: {}, memberSecret: {} }))
  mocks.server.mockResolvedValue({ policyRevision: policy.context.revision, policy: policy.envelope, tokenState: state.envelope })
  mocks.lease.mockResolvedValue({ leaseToken: 'lease', stateRevision: state.context.revision, stateKeyVersion: 1, tokenState: state.envelope })
  mocks.prepare.mockResolvedValue({ material: { baseRevision: '3' } })
  mocks.rotate.mockResolvedValue(undefined)
})

describe('ending MCP access', () => {
  it('rotates under a lease, with the next state, and without the ended grant', async () => {
    await rotateMcpServerStateKey(vaultId, entryId, ENDED)
    const [, , rotation] = mocks.rotate.mock.calls[0]
    expect(rotation).toMatchObject({ newStateKeyVersion: 2, expectedPolicyRevision: policy.context.revision, leaseToken: 'lease', expectedStateRevision: state.context.revision })
    expect(rotation.tokenState).toBeDefined()
    expect(mocks.prepare.mock.calls[0][1].mcpGrants).toEqual({ excludeGrantIds: new Set([ENDED]), copyStateKeyVersion: 1 })
  })

  it('rotates again after a lost race until its own rotation is committed', async () => {
    mocks.rotate.mockRejectedValueOnce(conflict('mcp-policy-stale')).mockImplementation(async () => undefined)
    mocks.revision.mockReturnValueOnce('3').mockReturnValueOnce('3').mockReturnValueOnce('3').mockReturnValue('4')
    await rotateMcpServerStateKey(vaultId, entryId, ENDED)
    expect(mocks.rotate).toHaveBeenCalledTimes(2)
    expect(mocks.prepare.mock.calls[1][1].mcpGrants.excludeGrantIds).toEqual(new Set([ENDED]))
  })

  it('says so when Palladin still wants a package for the ended grant', async () => {
    mocks.rotate.mockRejectedValue(conflict('mcp-grant-refresh-incomplete'))
    await expect(rotateMcpServerStateKey(vaultId, entryId, ENDED)).rejects.toThrow(McpAccessNotEndedError)
  })

  it('needs no lease for a server without a token state, and nothing without both permissions', async () => {
    mocks.server.mockResolvedValue({ policyRevision: policy.context.revision, policy: policy.envelope, tokenState: null })
    await rotateMcpServerStateKey(vaultId, entryId)
    expect(mocks.lease).not.toHaveBeenCalled()
    expect(mocks.rotate.mock.calls[0][2]).not.toHaveProperty('tokenState')
    useAuthStore.setState({ permissions: PERMISSION_GRANT_MANAGE })
    await rotateMcpServerStateKey(vaultId, entryId)
    expect(mocks.rotate).toHaveBeenCalledTimes(1)
  })
})
