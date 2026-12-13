import { describe, expect, it } from 'vitest'
import {
  AccountRecreationRequiredError,
  assertCurrentIdentityProfile,
  CURRENT_IDENTITY_PROFILE,
  deriveAccountIdentity,
  SecretKeyRequiredError,
} from './identity-kdf'

const kdfSalt = 'AAECAwQFBgcICQoLDA0ODw'
const accountId = '00112233-4455-4677-8899-aabbccddeeff'

describe('Identity profile', () => {
  it('accepts only the current Secret Key profile', () => {
    expect(() => assertCurrentIdentityProfile({
      profileId: CURRENT_IDENTITY_PROFILE.id, securityVersion: CURRENT_IDENTITY_PROFILE.securityVersion, kdfSalt,
    })).not.toThrow()
    expect(() => assertCurrentIdentityProfile({
      profileId: 'identity-argon2id-password-v3', securityVersion: 3, kdfSalt,
    })).toThrow('upgrade-required')
  })

  it('fails closed for a password-only account before any KDF runs', async () => {
    const legacy = { profileId: 'identity-argon2id-password-v1', securityVersion: 1, kdfSalt }
    expect(() => assertCurrentIdentityProfile(legacy)).toThrow(AccountRecreationRequiredError)
    await expect(deriveAccountIdentity({ password: 'pw', accountId, kdf: legacy, accountSecret: new Uint8Array(32) }))
      .rejects.toBeInstanceOf(AccountRecreationRequiredError)
  })

  it('requires the Secret Key', async () => {
    const kdf = { profileId: CURRENT_IDENTITY_PROFILE.id, securityVersion: CURRENT_IDENTITY_PROFILE.securityVersion, kdfSalt }
    await expect(deriveAccountIdentity({ password: 'pw', accountId, kdf, accountSecret: null }))
      .rejects.toBeInstanceOf(SecretKeyRequiredError)
  })
})
