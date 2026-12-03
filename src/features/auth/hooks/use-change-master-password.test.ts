import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { AccountRecreationRequiredError } from '../../../shared/crypto/identity-kdf'
import { encodeBase64Url } from '../../../shared/crypto/vault-v2-bytes'
import { useChangeMasterPassword } from './use-change-master-password'

const mocks = vi.hoisted(() => ({ getAccount: vi.fn(), changeMasterPassword: vi.fn(), loadSecretKey: vi.fn() }))

vi.mock('../../../shared/api/account-api', async (importActual) => ({
  ...(await importActual<typeof import('../../../shared/api/account-api')>()),
  getAccount: mocks.getAccount,
  changeMasterPassword: mocks.changeMasterPassword,
}))
vi.mock('../../../shared/crypto/secret-key', async (importActual) => ({
  ...(await importActual<typeof import('../../../shared/crypto/secret-key')>()),
  loadDeviceSecretKey: mocks.loadSecretKey,
}))

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  return createElement(QueryClientProvider, { client }, children)
}

describe('useChangeMasterPassword', () => {
  it('fails closed for a password-only account before touching the Secret Key', async () => {
    mocks.getAccount.mockResolvedValue({
      userId: '00112233-4455-4677-8899-aabbccddeeff',
      encryptedPrivateKey: 'wrapped',
      kdf: {
        securityVersion: 1,
        minimumSecurityVersion: 1,
        profileId: 'identity-argon2id-password-v1',
        kdfSalt: encodeBase64Url(new Uint8Array(16).fill(7)),
        credentialRevision: 1,
        privateKeyWrapRevision: 1,
        deviceWrapperMetadata: null,
      },
    })
    const { result } = renderHook(() => useChangeMasterPassword(), { wrapper })

    let failure: unknown
    await act(async () => {
      await result.current.mutateAsync({ currentPassword: 'old', newPassword: 'new' }).catch((error) => { failure = error })
    })

    expect(failure).toBeInstanceOf(AccountRecreationRequiredError)
    expect(mocks.loadSecretKey).not.toHaveBeenCalled()
    expect(mocks.changeMasterPassword).not.toHaveBeenCalled()
  })
})
