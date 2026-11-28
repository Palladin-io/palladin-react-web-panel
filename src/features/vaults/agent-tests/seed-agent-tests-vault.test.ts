import { beforeEach, describe, expect, it, vi } from 'vitest'

const probe = vi.hoisted(() => ({
  privateKey: new Uint8Array(32).fill(7),
  issueChallenge: vi.fn(),
  createVault: vi.fn(),
  listVaults: vi.fn(),
  createEntry: vi.fn(),
  createPayload: vi.fn(),
  retry: vi.fn(),
}))

vi.mock('../../auth', () => ({
  useAuthStore: { getState: () => ({ privateKey: probe.privateKey, accessToken: 'token' }) },
}))
vi.mock('../../../shared/lib/jwt', () => ({ parseJwtPayload: () => ({ org_id: 'org-1' }) }))
vi.mock('../../../shared/api/account-api', () => ({
  getAccount: async () => ({ userId: 'member-1', memberKeyVersion: 1 }),
}))
vi.mock('../api/vault-api', () => ({
  issueVaultCreationChallenge: probe.issueChallenge,
  createVault: probe.createVault,
}))
vi.mock('../../../shared/crypto/create-vault-protocol', () => ({
  createVaultProtocolPayload: probe.createPayload,
}))
vi.mock('../sync/member-sync-api', () => ({ listEncryptedVaults: probe.listVaults }))
vi.mock('../sync/member-sync-store', () => ({
  useMemberSyncStore: { getState: () => ({ retry: probe.retry }) },
}))
vi.mock('../use-create-entry', () => ({ createEncryptedEntry: probe.createEntry }))

import { isTotpField, ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_KEY } from '../types'
import { AGENT_TEST_LOGIN_URL, AGENT_TEST_USERNAME, agentTestTotpSecret, isValidAgentTestPassword } from '../../../shared/crypto/agent-test'
import { buildAgentTestEntries, seedAgentTestsVault } from './seed-agent-tests-vault'

describe('seedAgentTestsVault', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    probe.issueChallenge.mockResolvedValue({ vaultId: 'vault-1' })
    probe.createPayload.mockImplementation(async (input: { vaultId: string }) => ({ vaultId: input.vaultId }))
    probe.createVault.mockResolvedValue(undefined)
    probe.listVaults.mockResolvedValue([])
    probe.createEntry.mockResolvedValue({ id: 'entry' })
  })

  it('creates the Vault with the localized name and both Entries', async () => {
    await expect(seedAgentTestsVault(probe.privateKey)).resolves.toBe('created')

    expect(probe.createPayload).toHaveBeenCalledWith(expect.objectContaining({
      vaultId: 'vault-1', organizationId: 'org-1', memberId: 'member-1',
      metadata: expect.objectContaining({ name: 'Agent Tests' }),
    }))
    expect(probe.createEntry).toHaveBeenCalledTimes(2)
    expect(probe.createEntry.mock.calls.map(([input]) => input.label)).toEqual(['Test login', 'Test API key'])
    expect(probe.retry).toHaveBeenCalled()
  })

  it('continues with entries when an ambiguous Vault create was committed', async () => {
    probe.createVault.mockRejectedValue(new Error('network'))
    probe.listVaults.mockResolvedValue([{ id: 'vault-1' }])

    await expect(seedAgentTestsVault(probe.privateKey)).resolves.toBe('created')
    expect(probe.createEntry).toHaveBeenCalledTimes(2)
  })

  it('reports failure without throwing', async () => {
    probe.createVault.mockRejectedValue(new Error('network'))
    await expect(seedAgentTestsVault(probe.privateKey)).resolves.toBe('failed')
    expect(probe.createEntry).not.toHaveBeenCalled()

    probe.createVault.mockResolvedValue(undefined)
    probe.createEntry.mockRejectedValueOnce(new Error('boom'))
    await expect(seedAgentTestsVault(probe.privateKey)).resolves.toBe('failed')
  })

  it('does nothing for a stale private key', async () => {
    await expect(seedAgentTestsVault(new Uint8Array(32))).resolves.toBe('failed')
    expect(probe.issueChallenge).not.toHaveBeenCalled()
  })
})

describe('buildAgentTestEntries', () => {
  it('builds a Credential with exactly one derived TOTP field and a prefixed Key', () => {
    const [login, key] = buildAgentTestEntries('vault-1')

    expect(login.type).toBe(ENTRY_TYPE_CREDENTIAL)
    if (login.payload.type !== ENTRY_TYPE_CREDENTIAL) throw new Error('expected Credential')
    expect(login.payload).toMatchObject({ v: 2, username: AGENT_TEST_USERNAME, url: AGENT_TEST_LOGIN_URL })
    expect(login.payload.totp).toBeUndefined()
    expect(isValidAgentTestPassword(login.payload.password)).toBe(true)
    const totpFields = (login.payload.fields ?? []).filter(isTotpField)
    expect(totpFields).toHaveLength(1)
    expect(totpFields[0]).toMatchObject({
      label: '2FA',
      value: {
        secret: agentTestTotpSecret(login.payload.password), algorithm: 'SHA1', digits: 6, period: 30,
        issuer: 'Palladin Tests', account: AGENT_TEST_USERNAME,
      },
    })
    expect(login.policy.fields[`custom:${totpFields[0].id}`]).toBe('onGrantDerived')

    expect(key.type).toBe(ENTRY_TYPE_KEY)
    if (key.payload.type !== ENTRY_TYPE_KEY) throw new Error('expected Key')
    expect(key.payload.value).toMatch(/^owl-exec-[a-hjkmnp-z2-9]{24}$/)
    expect(key.payload.notes).toContain('palladin exec')
  })
})
