import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const probe = vi.hoisted(() => ({
  privateKey: new Uint8Array(32).fill(3),
  createDefaultVault: vi.fn(),
  ensureAgentTests: vi.fn(),
}))

vi.mock('../../auth', () => ({
  useAuthStore: {
    getState: () => ({ unlockVault: vi.fn(), markOnboarded: vi.fn(), privateKey: probe.privateKey }),
  },
}))
vi.mock('../../../shared/api/account-api', () => ({
  ACCOUNT_QUERY_KEY: ['account'],
  getAccount: async () => ({ userId: 'user-1' }),
  setupAccount: async () => undefined,
}))
vi.mock('../../../shared/crypto/argon2', () => ({
  RECOVERY_KEY_SALT_BYTES: 16, deriveKey: async () => new Uint8Array(32),
}))
vi.mock('../../../shared/crypto/identity-kdf', () => ({
  IDENTITY_KDF_PROFILE: { securityVersion: 1 },
  IDENTITY_KDF_PROFILE_ID: 'profile',
  IDENTITY_KDF_SALT_BYTES: 16,
  deriveIdentityV1: async () => ({ masterKey: new Uint8Array(32), authCredential: new Uint8Array(32) }),
}))
vi.mock('../../../shared/crypto/sodium', () => ({
  encryptWithKey: async () => new Uint8Array(8),
  generateKeyPair: async () => ({ publicKey: new Uint8Array(32), privateKey: new Uint8Array(32) }),
  randomBytes: async (length: number) => new Uint8Array(length),
  wipe: () => undefined,
}))
vi.mock('../../../shared/lib/create-default-vault-safe', () => ({
  createDefaultVaultSafe: probe.createDefaultVault,
}))
vi.mock('../../vaults', () => ({ ensureAgentTestsVault: probe.ensureAgentTests }))

import { useCompleteSetup } from './use-complete-setup'

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
}

async function completeSetup() {
  const { result } = renderHook(() => useCompleteSetup(), { wrapper })
  await act(async () => {
    await result.current.mutateAsync({ masterPassword: 'master', recoveryMnemonic: ['a', 'b'] })
  })
}

describe('useCompleteSetup Agent Tests seeding', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('seeds the Agent Tests Vault after a newly created default Vault without awaiting it', async () => {
    probe.createDefaultVault.mockResolvedValue('created')
    probe.ensureAgentTests.mockReturnValue(new Promise(() => {}))

    await completeSetup()

    expect(probe.ensureAgentTests).toHaveBeenCalledExactlyOnceWith(probe.privateKey)
  })

  it.each(['already-exists', 'failed'])('does not seed when the default Vault result is %s', async (result) => {
    probe.createDefaultVault.mockResolvedValue(result)

    await completeSetup()

    expect(probe.ensureAgentTests).not.toHaveBeenCalled()
  })
})
