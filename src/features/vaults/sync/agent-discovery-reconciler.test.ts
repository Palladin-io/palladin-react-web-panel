import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  listVaults: vi.fn(),
  getVault: vi.fn(),
  provisioning: vi.fn(),
  provision: vi.fn(async () => {}),
  openMemberVaultKey: vi.fn(async () => new Uint8Array(32)),
  openDerived: vi.fn(async () => new Uint8Array(32)),
  createMaterial: vi.fn(async () => ({ envelope: {}, manifest: {} })),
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
  openVaultDerivedEnvelope: mocks.openDerived,
}))
vi.mock('../../../shared/crypto/vault-v2-rotation', () => ({
  createAgentDiscoveryMaterial: mocks.createMaterial,
}))
vi.mock('../../auth', () => ({
  memberKeyFor: (privateKey: Uint8Array) => ({ privateKey, keySuiteId: 'member-suite' }),
}))

import { reconcileAgentDiscovery } from './agent-discovery-reconciler'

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
  })

  it('does not fetch or open Vault key material when every Agent is current', async () => {
    mocks.provisioning.mockResolvedValue({ items: [agent('a', 'current')], nextAfterId: null })

    await reconcileAgentDiscovery(new Uint8Array(32), new AbortController().signal)

    expect(mocks.getVault).not.toHaveBeenCalled()
    expect(mocks.openMemberVaultKey).not.toHaveBeenCalled()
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
})
