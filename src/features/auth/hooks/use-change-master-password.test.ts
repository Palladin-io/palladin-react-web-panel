import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { CURRENT_IDENTITY_PROFILE } from '../../../shared/crypto/identity-kdf'
import { encodeBase64Url } from '../../../shared/crypto/vault-v2-bytes'
import { SecurityUpgradeIncompleteError, useChangeMasterPassword } from './use-change-master-password'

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
  it('refuses to rotate the master key while the legacy Member key record still awaits re-wrap', async () => {
    mocks.getAccount.mockResolvedValue({
      userId: '00112233-4455-4677-8899-aabbccddeeff',
      encryptedPrivateKey: 'wrapped',
      legacyMemberKey: { memberKeyVersion: 1, encryptedPrivateKey: 'legacy-wrapped' },
      kdf: {
        securityVersion: CURRENT_IDENTITY_PROFILE.securityVersion,
        minimumSecurityVersion: 1,
        profileId: CURRENT_IDENTITY_PROFILE.id,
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

    expect(failure).toBeInstanceOf(SecurityUpgradeIncompleteError)
    expect(mocks.loadSecretKey).not.toHaveBeenCalled()
    expect(mocks.changeMasterPassword).not.toHaveBeenCalled()
  })
})
