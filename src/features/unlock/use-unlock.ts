import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { beginManualUnlockAttempt, prepareManualSharedUnlock, useAuthStore } from '../auth'
import {
  assertCurrentIdentityProfile,
  deriveAccountIdentity,
  SecretKeyRequiredError,
  type IdentityKdfOutputs,
} from '../../shared/crypto/identity-kdf'
import { loadDeviceSecretKey } from '../../shared/crypto/secret-key'
import { decodeBase64Url, openAccountPrivateKeyHandle, wipe, type SecretKeyHandle } from '@palladin/crypto'
import { releaseKey } from '../../shared/crypto/key-lifetime'
import { getAccount, memberKeySuiteOf } from '../../shared/api/account-api'

export class IncorrectMasterPasswordError extends Error {
  constructor() {
    super('Incorrect master password')
    this.name = 'IncorrectMasterPasswordError'
  }
}

export interface UnlockInput {
  password: string
}

export function useUnlock() {
  const activeAttempt = useRef<ReturnType<typeof beginManualUnlockAttempt> | null>(null)
  useEffect(() => () => activeAttempt.current?.cancel(), [])
  return useMutation({
    mutationFn: async ({ password }: UnlockInput) => {
      const attempt = beginManualUnlockAttempt()
      activeAttempt.current = attempt
      const account = await getAccount()
      attempt.assertCurrent()
      if (!account.kdf || !account.encryptedPrivateKey) {
        throw new Error('Account setup incomplete')
      }
      assertCurrentIdentityProfile(account.kdf)

      let accountSecret: Uint8Array | null = null
      let identity: IdentityKdfOutputs | null = null
      let privateKey: SecretKeyHandle | null = null
      let handedOff = false
      let encryptedPrivateKey: Uint8Array | null = null
      try {
        accountSecret = await loadDeviceSecretKey(account.userId)
        if (!accountSecret) throw new SecretKeyRequiredError(account.userId)
        identity = await deriveAccountIdentity({ password, accountId: account.userId, kdf: account.kdf, accountSecret })
        attempt.assertCurrent()

        encryptedPrivateKey = decodeBase64Url(account.encryptedPrivateKey, 4096)
        try {
          privateKey = openAccountPrivateKeyHandle(encryptedPrivateKey, identity.masterKey, 'master-key')
        } catch {
          throw new IncorrectMasterPasswordError()
        }
        attempt.assertCurrent()

        useAuthStore.getState().unlockVault(identity.masterKey, privateKey, undefined, memberKeySuiteOf(account),
          account.memberKeyVersion ?? null)
        handedOff = true
        await prepareManualSharedUnlock(account, identity.authCredential)
      } finally {
        if (accountSecret) wipe(accountSecret)
        if (identity) { if (!handedOff) releaseKey(identity.masterKey); wipe(identity.authCredential) }
        if (!handedOff) releaseKey(privateKey)
        if (encryptedPrivateKey) wipe(encryptedPrivateKey)
      }
    },
  })
}
