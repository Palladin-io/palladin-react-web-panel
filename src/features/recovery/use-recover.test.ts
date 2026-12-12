import {
  deriveIdentityV2Keys, generateRecipientKeyPairHandle, parseSecretKey, deriveRecoveryKeyHandle, RECOVERY_KEY_SALT_BYTES,
  openAccountPrivateKeyHandle, sealAccountPrivateKey, randomBytes, decodeBase64Url, encodeBase64Url,
} from '@palladin/crypto'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import { HTTPError } from 'ky'
import { createElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearClientSession } from '../auth/session/client-session'
import { useAuthStore } from '../auth/stores/auth-store'
import { AccountRecreationRequiredError } from '../../shared/crypto/identity-kdf'
import { generateRecoveryMnemonic, joinMnemonic } from '../../shared/lib/mnemonic'
import { InvalidRecoveryKeyError, RecoveryProofInvalidError, useRecover } from './use-recover'

const mocks = vi.hoisted(() => ({
  account: vi.fn(), recover: vi.fn(), challenge: vi.fn(), proof: vi.fn(), load: vi.fn(), store: vi.fn(), forget: vi.fn(),
}))
vi.mock('../../shared/api/account-api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../shared/api/account-api')>(),
  getAccount: mocks.account, recoverAccount: mocks.recover, issueRecoveryChallenge: mocks.challenge,
}))
vi.mock('../../shared/crypto/account-recovery-proof', () => ({ createAccountRecoveryProof: mocks.proof }))
vi.mock('../../shared/crypto/secret-key', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../shared/crypto/secret-key')>(),
  loadDeviceSecretKey: mocks.load, storeDeviceSecretKey: mocks.store, forgetDeviceSecretKey: mocks.forget,
}))

let stored: number[][] = []
const userId = '00112233-4455-4677-8899-aabbccddeeff'
const otherUserId = 'ffeeddcc-bbaa-4988-8766-554433221100'
const phrase = generateRecoveryMnemonic()
const kdf = {
  securityVersion: 2, minimumSecurityVersion: 2, profileId: 'identity-argon2id-account-secret-v2',
  kdfSalt: encodeBase64Url(new Uint8Array(16).fill(1)), credentialRevision: 3, privateKeyWrapRevision: 4,
}

function wrapper({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: new QueryClient({ defaultOptions: { mutations: { retry: false } } }) }, children)
}

function recover(recoveryMnemonic = phrase) {
  const { result } = renderHook(() => useRecover(), { wrapper })
  return result.current.mutateAsync({ recoveryMnemonic, newPassword: 'new password 1' })
}

function httpError(status: number, body: unknown = {}) {
  return new HTTPError(
    new Response(JSON.stringify(body), { status }),
    new Request('https://api.example.test/api/account/recovery'),
    {} as never,
  )
}

describe('useRecover', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    useAuthStore.setState({ userId })
    const member = await generateRecipientKeyPairHandle()
    const recoverySalt = await randomBytes(RECOVERY_KEY_SALT_BYTES)
    const recoveryKey = await deriveRecoveryKeyHandle(joinMnemonic(phrase), recoverySalt)
    mocks.account.mockResolvedValue({
      userId, email: 'user@example.com', memberPublicKeySuiteId: member.keySuiteId,
      recoverySalt: encodeBase64Url(recoverySalt),
      encryptedPrivateKeyByRecovery: encodeBase64Url(sealAccountPrivateKey(member.privateKey, recoveryKey, 'recovery-key')),
      kdf,
    })
    mocks.challenge.mockResolvedValue({ version: 2, sealedChallenge: 'challenge', expiresAt: '' })
    mocks.proof.mockResolvedValue('proof')
    mocks.recover.mockResolvedValue(undefined)
    mocks.load.mockResolvedValue(new Uint8Array(32).fill(9))
    stored = []
    mocks.store.mockImplementation(async (_accountId: string, key: Uint8Array) => { stored.push(Array.from(key)) })
  })

  it('issues a new Secret Key and kit, keeps the Member key and stores the key before the commit', async () => {
    const recovered = await recover()

    const payload = mocks.recover.mock.calls[0][0]
    expect(payload).toMatchObject({
      securityVersion: 2, kdfProfileId: 'identity-argon2id-account-secret-v2',
      baseCredentialRevision: 3, basePrivateKeyWrapRevision: 4, recoveryProof: 'proof',
    })
    expect(mocks.proof).toHaveBeenCalledWith('challenge', userId, expect.objectContaining({ keySuiteId: 'palladin-xwing-v1' }))
    expect(mocks.store.mock.invocationCallOrder[0]).toBeLessThan(mocks.recover.mock.invocationCallOrder[0])

    const secret = parseSecretKey(userId, recovered.kit.secretKey)
    expect(stored).toEqual([Array.from(secret)])
    const identity = await deriveIdentityV2Keys('new password 1', secret, userId, decodeBase64Url(payload.newKdfSalt, 16))
    expect(encodeBase64Url(identity.authCredential)).toBe(payload.newAuthCredential)
    const account = await mocks.account()
    const rk = await deriveRecoveryKeyHandle(joinMnemonic(phrase), decodeBase64Url(account.recoverySalt))
    const original = openAccountPrivateKeyHandle(decodeBase64Url(account.encryptedPrivateKeyByRecovery), rk, 'recovery-key')
    const rewrapped = openAccountPrivateKeyHandle(decodeBase64Url(payload.newEncryptedPrivateKey), identity.masterKey, 'master-key')
    expect(rewrapped.matches(original)).toBe(true)
    for (const key of [identity.masterKey, rk, original, rewrapped]) key.free()
    expect(recovered.recoveryMnemonic).toHaveLength(24)
  })

  it('does not commit when the new Secret Key cannot be stored on this browser', async () => {
    mocks.store.mockRejectedValueOnce(new Error('IndexedDB unavailable'))
    await expect(recover()).rejects.toThrow('IndexedDB unavailable')
    expect(mocks.recover).not.toHaveBeenCalled()
  })

  it('restores the previous Secret Key when Identity refuses the proof', async () => {
    mocks.recover.mockRejectedValueOnce(httpError(403, { errors: { generalErrors: ['errors.backend.recovery-proof-invalid'] } }))
    await expect(recover()).rejects.toBeInstanceOf(RecoveryProofInvalidError)
    expect(stored).toHaveLength(2)
    expect(stored[1]).toEqual(Array(32).fill(9))
  })

  it('restores the previous Secret Key after a sign-out during a refused commit', async () => {
    mocks.recover.mockImplementationOnce(async () => {
      await clearClientSession()
      throw httpError(409)
    })
    await expect(recover()).rejects.toBeInstanceOf(HTTPError)
    expect(stored).toHaveLength(2)
    expect(stored[1]).toEqual(Array(32).fill(9))
  })

  it('does not store or commit when the session ended before the device write', async () => {
    mocks.load.mockImplementationOnce(async () => {
      await clearClientSession()
      return null
    })
    await expect(recover()).rejects.toThrow('Recovery session ended')
    expect(mocks.store).not.toHaveBeenCalled()
    expect(mocks.recover).not.toHaveBeenCalled()
  })

  it('keeps the new Secret Key when the commit outcome is unknown', async () => {
    mocks.recover.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(recover()).rejects.toThrow('Failed to fetch')
    expect(mocks.store).toHaveBeenCalledOnce()
    expect(mocks.forget).not.toHaveBeenCalled()
  })

  it('refuses a challenge other than v2 before storing anything', async () => {
    mocks.challenge.mockResolvedValueOnce({ version: 1, sealedChallenge: 'challenge', expiresAt: '' })
    await expect(recover()).rejects.toBeInstanceOf(RecoveryProofInvalidError)
    expect(mocks.recover).not.toHaveBeenCalled()
    expect(mocks.store).not.toHaveBeenCalled()
  })

  it('binds the proof to the session user, not the account response', async () => {
    mocks.account.mockResolvedValue({ ...await mocks.account(), userId: otherUserId })
    await recover()
    expect(mocks.proof).toHaveBeenCalledWith('challenge', userId, expect.anything())
  })

  it('throws InvalidRecoveryKeyError when the phrase does not unwrap the server blob', async () => {
    await expect(recover(generateRecoveryMnemonic())).rejects.toBeInstanceOf(InvalidRecoveryKeyError)
    expect(mocks.recover).not.toHaveBeenCalled()
  })

  it('fails closed for a password-only account', async () => {
    mocks.account.mockResolvedValue({ ...await mocks.account(), kdf: { ...kdf, securityVersion: 1, profileId: 'identity-argon2id-password-v1' } })
    await expect(recover()).rejects.toBeInstanceOf(AccountRecreationRequiredError)
    expect(mocks.recover).not.toHaveBeenCalled()
  })

  it('surfaces a plain Error when the account lacks recovery material', async () => {
    mocks.account.mockResolvedValue({})
    await expect(recover()).rejects.toThrow(/missing recovery material/i)
    expect(mocks.recover).not.toHaveBeenCalled()
  })
})
