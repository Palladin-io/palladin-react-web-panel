import { beforeEach, describe, expect, it, vi } from 'vitest'

const probe = vi.hoisted(() => {
  const privateKey = new Uint8Array(32).fill(7)
  const unlocked = () => ({
    privateKey: privateKey as Uint8Array | null, accessToken: 'token' as string | null, userId: 'member-1',
    isVaultLocked: false, emailVerified: true, cryptoSessionGeneration: 1, permissions: 8,
  })
  return {
  privateKey,
  unlocked,
  auth: unlocked(),
  issueChallenge: vi.fn(),
  createVault: vi.fn(),
  listVaults: vi.fn(),
  createEntry: vi.fn(),
  createPayload: vi.fn(),
  freshSync: vi.fn(),
  }
})

vi.mock('../../auth', () => ({ useAuthStore: { getState: () => probe.auth } }))

function lockVault() {
  probe.privateKey.fill(0)
  probe.auth = { ...probe.auth, privateKey: null, isVaultLocked: true }
}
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
vi.mock('../use-create-entry', () => ({ createEncryptedEntry: probe.createEntry }))
vi.mock('../sync/await-fresh-member-sync', () => ({ awaitFreshMemberSync: probe.freshSync }))

import { isTotpField, ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_KEY } from '../types'
import { AGENT_TEST_LOGIN_URL, AGENT_TEST_USERNAME, agentTestTotpSecret, isValidAgentTestPassword } from '../../../shared/crypto/agent-test'
import { useMemberSyncStore, type DecryptedMemberVault, type MemberIndexRecord } from '../sync/member-sync-store'
import type { CreateEntryInput } from '../use-create-entry'
import { AGENT_TESTS_VAULT_NAME, ensureAgentTestsVault, missingAgentTestEntries } from './ensure-agent-tests-vault'

function entry(entryId: string, memberLabel: string, entryType: string, state: MemberIndexRecord['state'] = 'active'): MemberIndexRecord {
  return {
    entryId, state, updatedAt: '2026-11-28T00:00:00Z', currentRevision: '1', memberIndexRevision: '1',
    currentKeyVersion: 1, corrupt: false,
    payload: { memberLabel, entryType } as unknown as MemberIndexRecord['payload'],
  }
}

function vault(vaultId: string, name: string, entries: MemberIndexRecord[] = []): DecryptedMemberVault {
  return {
    vaultId,
    metadata: { name } as DecryptedMemberVault['metadata'],
    structure: {} as DecryptedMemberVault['structure'],
    entries: new Map(entries.map((item) => [item.entryId, item])),
    appliedThroughSequence: '1',
    status: 'ready',
    failureKind: null,
  }
}

function seedStore(...vaults: DecryptedMemberVault[]) {
  useMemberSyncStore.setState({ vaults: new Map(vaults.map((item) => [item.vaultId, item])) })
}

const createdLabels = () => probe.createEntry.mock.calls.map(([input]: [CreateEntryInput]) => input.label)

describe('ensureAgentTestsVault', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
    probe.privateKey.fill(7)
    probe.auth = probe.unlocked()
    useMemberSyncStore.getState().clear()
    probe.issueChallenge.mockResolvedValue({ vaultId: 'vault-1' })
    probe.createPayload.mockImplementation(async (input: { vaultId: string }) => ({ vaultId: input.vaultId }))
    probe.createVault.mockResolvedValue(undefined)
    probe.listVaults.mockResolvedValue([])
    probe.createEntry.mockResolvedValue({ id: 'entry' })
    probe.freshSync.mockResolvedValue(true)
  })

  it('creates the English-named Vault and both Entries when none exists', async () => {
    seedStore(vault('personal', 'Personal'))

    await expect(ensureAgentTestsVault(probe.privateKey)).resolves.toEqual({ status: 'ready', vaultId: 'vault-1' })

    expect(probe.createPayload).toHaveBeenCalledWith(expect.objectContaining({
      vaultId: 'vault-1', organizationId: 'org-1', memberId: 'member-1',
      metadata: expect.objectContaining({ name: AGENT_TESTS_VAULT_NAME }),
    }))
    expect(AGENT_TESTS_VAULT_NAME).toBe('Agent Tests')
    expect(createdLabels()).toEqual(['Test login', 'Test API key'])
  })

  it('repairs a partial Vault by creating only the missing Entry', async () => {
    seedStore(vault('agent-tests', 'Agent Tests', [entry('e1', 'Test login', 'credential')]))

    await expect(ensureAgentTestsVault(probe.privateKey)).resolves.toEqual({ status: 'ready', vaultId: 'agent-tests' })

    expect(probe.issueChallenge).not.toHaveBeenCalled()
    expect(createdLabels()).toEqual(['Test API key'])
    expect(probe.createEntry.mock.calls[0][0].vaultId).toBe('agent-tests')
  })

  it('creates nothing when the Vault is complete', async () => {
    seedStore(vault('agent-tests', 'Agent Tests', [
      entry('e1', 'Test login', 'credential'), entry('e2', 'Test API key', 'key'),
    ]))

    await expect(ensureAgentTestsVault(probe.privateKey)).resolves.toEqual({ status: 'ready', vaultId: 'agent-tests' })
    expect(probe.createVault).not.toHaveBeenCalled()
    expect(probe.createEntry).not.toHaveBeenCalled()
  })

  it('shares one run between concurrent calls', async () => {
    const [first, second] = [ensureAgentTestsVault(probe.privateKey), ensureAgentTestsVault(probe.privateKey)]
    expect(first).toBe(second)
    await first
    expect(probe.createVault).toHaveBeenCalledTimes(1)
    expect(probe.createEntry).toHaveBeenCalledTimes(2)
  })

  it('continues with Entries when an ambiguous Vault create was committed', async () => {
    probe.createVault.mockRejectedValue(new Error('network'))
    probe.listVaults.mockResolvedValue([{ id: 'vault-1' }])

    await expect(ensureAgentTestsVault(probe.privateKey)).resolves.toEqual({ status: 'ready', vaultId: 'vault-1' })
    expect(probe.createEntry).toHaveBeenCalledTimes(2)
  })

  it('reports failure without throwing', async () => {
    probe.createVault.mockRejectedValue(new Error('network'))
    await expect(ensureAgentTestsVault(probe.privateKey)).resolves.toEqual({ status: 'failed' })
    expect(probe.createEntry).not.toHaveBeenCalled()

    probe.createVault.mockResolvedValue(undefined)
    probe.createEntry.mockRejectedValueOnce(new Error('boom'))
    await expect(ensureAgentTestsVault(probe.privateKey)).resolves.toEqual({ status: 'failed' })
  })

  it('writes nothing when a fresh successful sync is unavailable', async () => {
    probe.freshSync.mockResolvedValue(false)

    await expect(ensureAgentTestsVault(probe.privateKey)).resolves.toEqual({ status: 'failed' })
    expect(probe.issueChallenge).not.toHaveBeenCalled()
    expect(probe.createVault).not.toHaveBeenCalled()
    expect(probe.createEntry).not.toHaveBeenCalled()
  })

  it('decides from the state published by the fresh sync, not the earlier cache', async () => {
    probe.freshSync.mockImplementation(async () => {
      seedStore(vault('agent-tests', 'Agent Tests', [entry('e1', 'Test login', 'credential')]))
      return true
    })

    await expect(ensureAgentTestsVault(probe.privateKey)).resolves.toEqual({ status: 'ready', vaultId: 'agent-tests' })
    expect(probe.createVault).not.toHaveBeenCalled()
    expect(createdLabels()).toEqual(['Test API key'])
  })

  it('repairs on retry after the Vault was created but an Entry failed', async () => {
    probe.createEntry
      .mockResolvedValueOnce({ id: 'login' })
      .mockRejectedValueOnce(new Error('network'))
    await expect(ensureAgentTestsVault(probe.privateKey)).resolves.toEqual({ status: 'failed' })
    expect(probe.createVault).toHaveBeenCalledTimes(1)

    probe.freshSync.mockImplementation(async () => {
      seedStore(vault('vault-1', 'Agent Tests', [entry('e1', 'Test login', 'credential')]))
      return true
    })
    await expect(ensureAgentTestsVault(probe.privateKey)).resolves.toEqual({ status: 'ready', vaultId: 'vault-1' })

    expect(probe.createVault).toHaveBeenCalledTimes(1)
    expect(createdLabels()).toEqual(['Test login', 'Test API key', 'Test API key'])
    expect(probe.createEntry.mock.calls[2][0].vaultId).toBe('vault-1')
  })

  it('sends no Vault create when the Vault locks during the challenge', async () => {
    probe.issueChallenge.mockImplementation(async () => {
      lockVault()
      return { vaultId: 'vault-1' }
    })

    await expect(ensureAgentTestsVault(probe.privateKey)).resolves.toEqual({ status: 'failed' })
    expect(probe.createPayload).not.toHaveBeenCalled()
    expect(probe.createVault).not.toHaveBeenCalled()
  })

  it('sends no Vault create when the session changes while the payload is sealed', async () => {
    probe.createPayload.mockImplementation(async (input: { vaultId: string }) => {
      probe.auth = { ...probe.auth, cryptoSessionGeneration: 2 }
      return { vaultId: input.vaultId }
    })

    await expect(ensureAgentTestsVault(probe.privateKey)).resolves.toEqual({ status: 'failed' })
    expect(probe.createVault).not.toHaveBeenCalled()
  })

  it('sends no Entry create when the Vault locks after the Vault create', async () => {
    probe.createVault.mockImplementation(async () => { lockVault() })

    await expect(ensureAgentTestsVault(probe.privateKey)).resolves.toEqual({ status: 'failed' })
    expect(probe.createEntry).not.toHaveBeenCalled()
  })

  it('passes a live session guard to each Entry commit', async () => {
    seedStore(vault('agent-tests', 'Agent Tests', [entry('e1', 'Test login', 'credential')]))
    probe.createEntry.mockImplementation(async (_input: CreateEntryInput, options: { isSessionCurrent: () => boolean }) => {
      expect(options.isSessionCurrent()).toBe(true)
      lockVault()
      expect(options.isSessionCurrent()).toBe(false)
      return { id: 'entry' }
    })

    await ensureAgentTestsVault(probe.privateKey)
    expect(probe.createEntry).toHaveBeenCalledOnce()
  })

  it('runs the fresh sync, decision and creates inside an account-scoped Web Lock', async () => {
    let held = false
    const request = vi.fn(async (_name: string, action: () => Promise<unknown>) => {
      held = true
      try { return await action() } finally { held = false }
    })
    vi.stubGlobal('navigator', { locks: { request } })
    probe.freshSync.mockImplementation(async () => { expect(held).toBe(true); return true })
    probe.createVault.mockImplementation(async () => { expect(held).toBe(true) })
    probe.createEntry.mockImplementation(async () => { expect(held).toBe(true); return { id: 'entry' } })

    await expect(ensureAgentTestsVault(probe.privateKey)).resolves.toEqual({ status: 'ready', vaultId: 'vault-1' })
    expect(request).toHaveBeenCalledExactlyOnceWith('palladin:agent-tests-vault:org-1:member-1', expect.any(Function))
    expect(probe.createEntry).toHaveBeenCalledTimes(2)
  })

  it('does nothing for a stale private key', async () => {
    await expect(ensureAgentTestsVault(new Uint8Array(32))).resolves.toEqual({ status: 'failed' })
    expect(probe.issueChallenge).not.toHaveBeenCalled()
  })
})

describe('missingAgentTestEntries', () => {
  it('matches Entries by exact label and type among active Entries only', () => {
    const labels = (entries: MemberIndexRecord[]) =>
      missingAgentTestEntries('v', vault('v', 'Agent Tests', entries)).map((input) => input.label)

    expect(labels([entry('a', 'Test login', 'key'), entry('b', 'test api key', 'key')]))
      .toEqual(['Test login', 'Test API key'])
    expect(labels([entry('a', 'Test login', 'credential', 'deleted'), entry('b', 'Test API key', 'key')]))
      .toEqual(['Test login'])
  })

  it('builds a Credential with exactly one derived TOTP field and a prefixed Key', () => {
    const [login, key] = missingAgentTestEntries('vault-1')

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
