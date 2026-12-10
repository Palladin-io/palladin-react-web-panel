import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AccountRecreationRequiredError } from '../../shared/crypto/identity-kdf'
import { encodeBase64Url } from '@palladin/crypto'
import { useUnlock } from './use-unlock'
import { useAuthStore } from '../auth/stores/auth-store'

const getAccount = vi.hoisted(() => vi.fn())
const deriveAccountIdentity = vi.hoisted(() => vi.fn())
const openAccountPrivateKeyHandle = vi.hoisted(() => vi.fn())
const unlockVault = vi.hoisted(() => vi.fn())
const prepareManualSharedUnlock = vi.hoisted(() => vi.fn())
const loadDeviceSecretKey = vi.hoisted(() => vi.fn())

vi.mock('../../shared/api/account-api', () => ({ memberKeySuiteOf: () => 'palladin-xwing-v1', getAccount }))
vi.mock('../../shared/crypto/identity-kdf', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../shared/crypto/identity-kdf')>(),
  deriveAccountIdentity,
}))
vi.mock('../../shared/crypto/secret-key', () => ({ loadDeviceSecretKey }))
vi.mock('@palladin/crypto', async (importOriginal) => ({
  ...await importOriginal<typeof import('@palladin/crypto')>(),
  openAccountPrivateKeyHandle, wipe: vi.fn(),
}))
vi.mock('../auth', async () => ({
  beginManualUnlockAttempt: (await import('../auth/session/manual-unlock-attempt')).beginManualUnlockAttempt,
  useAuthStore: { getState: () => ({ unlockVault }) },
  prepareManualSharedUnlock,
}))

function wrapper({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: new QueryClient() }, children)
}

const accountId = '00112233-4455-4677-8899-aabbccddeeff'
const kdf = {
  securityVersion: 2,
  minimumSecurityVersion: 2,
  profileId: 'identity-argon2id-account-secret-v2',
  kdfSalt: encodeBase64Url(new Uint8Array(16).fill(1)),
  credentialRevision: 2,
  privateKeyWrapRevision: 1,
  deviceWrapperMetadata: null,
}
const account = {
  userId: accountId,
  encryptedPrivateKey: encodeBase64Url(new Uint8Array(72).fill(2)),
  memberKeyVersion: 3,
  memberPublicKeySuiteId: 'palladin-xwing-v1',
  kdf,
}

describe('useUnlock', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    deriveAccountIdentity.mockResolvedValue({
      authCredential: new Uint8Array(32).fill(5),
      masterKey: new Uint8Array(32).fill(6),
    })
    openAccountPrivateKeyHandle.mockReturnValue(new Uint8Array(32).fill(7))
    loadDeviceSecretKey.mockResolvedValue(new Uint8Array(32).fill(9))
    getAccount.mockResolvedValue(account)
  })

  it('derives with this browser\'s Secret Key and installs the X-Wing Member key', async () => {
    const { result } = renderHook(() => useUnlock(), { wrapper })

    await result.current.mutateAsync({ password: 'master-password' })

    expect(deriveAccountIdentity).toHaveBeenCalledWith({
      password: 'master-password', accountId, kdf, accountSecret: new Uint8Array(32).fill(9),
    })
    expect(unlockVault).toHaveBeenCalledWith(expect.any(Uint8Array), expect.any(Uint8Array), undefined, 'palladin-xwing-v1', 3)
    expect(prepareManualSharedUnlock).toHaveBeenCalledOnce()
  })

  it('asks for the Secret Key instead of deriving when this browser holds none', async () => {
    loadDeviceSecretKey.mockResolvedValueOnce(null)
    const { result } = renderHook(() => useUnlock(), { wrapper })

    await expect(result.current.mutateAsync({ password: 'pw' })).rejects.toMatchObject({
      name: 'SecretKeyRequiredError', accountId,
    })
    expect(deriveAccountIdentity).not.toHaveBeenCalled()
    expect(unlockVault).not.toHaveBeenCalled()
  })

  it('fails closed for a password-only account before touching the Secret Key', async () => {
    getAccount.mockResolvedValueOnce({
      ...account, kdf: { ...kdf, securityVersion: 1, minimumSecurityVersion: 1, profileId: 'identity-argon2id-password-v1' },
    })
    const { result } = renderHook(() => useUnlock(), { wrapper })

    await expect(result.current.mutateAsync({ password: 'pw' })).rejects.toBeInstanceOf(AccountRecreationRequiredError)
    expect(loadDeviceSecretKey).not.toHaveBeenCalled()
    expect(deriveAccountIdentity).not.toHaveBeenCalled()
    expect(unlockVault).not.toHaveBeenCalled()
  })

  for (const action of ['lockVault', 'logout', 'expireSession'] as const) {
    it(`cannot publish keys after ${action} while derivation is pending`, async () => {
      let resolve!: (value: { authCredential: Uint8Array; masterKey: Uint8Array }) => void
      deriveAccountIdentity.mockReturnValueOnce(new Promise(r => { resolve = r }))
      const { result } = renderHook(() => useUnlock(), { wrapper })
      const unlocking = result.current.mutateAsync({ password: 'pw' })
      const rejected = expect(unlocking).rejects.toThrow('Unlock attempt cancelled')
      await vi.waitFor(() => expect(deriveAccountIdentity).toHaveBeenCalledOnce())
      useAuthStore.getState()[action]()
      resolve({ authCredential: new Uint8Array(32).fill(5), masterKey: new Uint8Array(32).fill(6) })
      await rejected
      expect(unlockVault).not.toHaveBeenCalled()
      expect(prepareManualSharedUnlock).not.toHaveBeenCalled()
    })
  }
})
