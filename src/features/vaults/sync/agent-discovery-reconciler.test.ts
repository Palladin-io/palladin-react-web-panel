import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  listVaults: vi.fn(),
  getVault: vi.fn(),
  provisioning: vi.fn(),
  provision: vi.fn(async () => {}),
  openMemberVaultKey: vi.fn(async () => new Uint8Array(32)),
  openDerived: vi.fn(async () => new Uint8Array(32)),
  createMaterial: vi.fn(async () => ({ envelope: {}, manifest: {} })),
  loadSigning: vi.fn(),
}))

vi.mock('@palladin/crypto', async (importOriginal) => ({
  ...await importOriginal<typeof import('@palladin/crypto')>(),
  AgentSigningKeyUnavailableError: class extends Error {},
  createAgentDiscoveryMaterial: mocks.createMaterial,
  openVaultAgentMessagePrivateKeyHandle: () => new Uint8Array(32),
}))
vi.mock('./member-sync-api', () => ({
  listEncryptedVaults: mocks.listVaults,
  getEncryptedVault: mocks.getVault,
}))
vi.mock('../api/agent-discovery-api', () => ({
  DISCOVERY_STATUS_PENDING: 'pending',
  getAgentDiscoveryProvisioning: mocks.provisioning,
  provisionAgentDiscovery: mocks.provision,
}))
vi.mock('../../../shared/crypto/vault-protocol', () => ({
  openMemberVaultKey: mocks.openMemberVaultKey,
  openVaultDiscoveryKey: mocks.openDerived,
}))
vi.mock('../signing-key-migration/vault-signing-key-migration', () => ({
  loadVaultSigningKey: mocks.loadSigning,
}))
vi.mock('../../auth', () => ({
  memberKeyFor: (privateKey: Uint8Array) => ({ privateKey, keySuiteId: 'member-suite' }),
}))

import { reconcileAgentDiscovery } from './agent-discovery-reconciler'
import { signingKeyHandle } from '../../../test/test-keys'

const vaultId = '11111111-1111-4111-8111-111111111111'

function agent(agentId: string, status: 'current' | 'pending') {
  return {
    agentId,
    agentName: null,
    x25519PublicKey: 'x',
    ed25519PublicKey: 'e',
    recipientKeyVersion: 1,
    status,
    manifestRevision: null,
  }
}

const encryptedVault = {
  id: vaultId,
  organizationId: '22222222-2222-4222-8222-222222222222',
  memberVaultKey: {},
  discoveryKey: {},
  vaultPrivateKeys: [{ descriptor: { purpose: 3 } }, { descriptor: { purpose: 4 } }],
  currentKeyEpoch: { vdkVersion: 1, agentMessageKeyVersion: 1, manifestSigningKeyVersion: 1 },
}

describe('reconcileAgentDiscovery', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listVaults.mockResolvedValue([{ id: vaultId }])
    mocks.getVault.mockResolvedValue(encryptedVault)
    mocks.loadSigning.mockImplementation(async () => ({
      vault: encryptedVault,
      signing: { publication: { signatureSuiteId: 'palladin-ed25519-mldsa65-v1' }, privateKey: await signingKeyHandle() },
    }))
  })

  it('does not fetch or open Vault key material when every Agent is current', async () => {
    mocks.provisioning.mockResolvedValue({ items: [agent('a', 'current')], nextAfterId: null })

    await reconcileAgentDiscovery(new Uint8Array(32), new AbortController().signal)

    expect(mocks.getVault).not.toHaveBeenCalled()
    expect(mocks.openMemberVaultKey).not.toHaveBeenCalled()
    expect(mocks.loadSigning).not.toHaveBeenCalled()
    expect(mocks.provision).not.toHaveBeenCalled()
  })

  it('opens the Vault and provisions only a pending Agent found on a later page', async () => {
    mocks.provisioning
      .mockResolvedValueOnce({ items: [agent('a', 'current')], nextAfterId: 'a' })
      .mockResolvedValueOnce({ items: [agent('b', 'pending'), agent('c', 'current')], nextAfterId: null })

    await reconcileAgentDiscovery(new Uint8Array(32), new AbortController().signal)

    expect(mocks.provisioning).toHaveBeenNthCalledWith(2, vaultId, 'a', expect.any(AbortSignal))
    expect(mocks.getVault).toHaveBeenCalledExactlyOnceWith(vaultId, expect.any(AbortSignal))
    expect(mocks.provision).toHaveBeenCalledExactlyOnceWith(vaultId, 'b', expect.anything(), expect.any(AbortSignal))
  })

  it('signs pending manifests only with the migrated hybrid Vault key and wipes it afterwards', async () => {
    mocks.provisioning.mockResolvedValue({ items: [agent('b', 'pending')], nextAfterId: null })

    await reconcileAgentDiscovery(new Uint8Array(32), new AbortController().signal)

    expect(mocks.loadSigning).toHaveBeenCalledExactlyOnceWith(vaultId, expect.any(Uint8Array), expect.any(AbortSignal))
    const signing = (await mocks.loadSigning.mock.results[0].value).signing
    expect(mocks.createMaterial.mock.calls[0][3]).toMatchObject({ manifestSigning: signing })
    expect(() => signing.privateKey.kind).toThrow()
  })
})
