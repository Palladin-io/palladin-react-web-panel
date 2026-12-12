import {
  ACCOUNT_SECRET_BYTES, deriveIdentityV2Keys, IDENTITY_ACCOUNT_SECRET_PROFILE, identityKdfProfileVersion, wipe,
  decodeBase64Url, encodeBase64Url, type IdentityKeys,
} from '@palladin/crypto'
import { randomUuid } from './random-uuid'

export const IDENTITY_KDF_SALT_BYTES = 16

/** AuthCredential bytes for the server and the Master Key as a core handle owned by the caller. */
export type IdentityKdfOutputs = IdentityKeys

export function generateIdentityAccountId(): string {
  return randomUuid()
}

/** Profile of every supported account (identity-kdf v3: password + Secret Key). */
export const CURRENT_IDENTITY_PROFILE = IDENTITY_ACCOUNT_SECRET_PROFILE

/** This browser holds no Secret Key for `accountId`; the user must transfer or enter it. */
export class SecretKeyRequiredError extends Error {
  readonly accountId: string | undefined

  constructor(accountId?: string) {
    super('account-secret-required')
    this.name = 'SecretKeyRequiredError'
    this.accountId = accountId
  }
}

/**
 * A password-only (security version 1) account. It is not migrated in place:
 * its data is imported into a new account and the old one is deleted.
 */
export class AccountRecreationRequiredError extends Error {
  constructor() {
    super('account-recreation-required')
    this.name = 'AccountRecreationRequiredError'
  }
}

/** KDF state as published by Identity (login bootstrap or authenticated account). */
export interface IdentityKdfDescriptor {
  profileId: string
  securityVersion: number
  kdfSalt: string
}

/**
 * Accepts only the registry-pinned current profile; parameters never come from
 * the server. Fails closed before any KDF runs.
 */
export function assertCurrentIdentityProfile(kdf: IdentityKdfDescriptor): void {
  if (kdf.securityVersion < CURRENT_IDENTITY_PROFILE.securityVersion) throw new AccountRecreationRequiredError()
  identityKdfProfileVersion({
    ...kdf,
    memoryKiB: CURRENT_IDENTITY_PROFILE.memoryKiB,
    iterations: CURRENT_IDENTITY_PROFILE.iterations,
    parallelism: CURRENT_IDENTITY_PROFILE.parallelism,
  })
}

/** Derives MK and AuthCredential from the password and the Secret Key. */
export async function deriveAccountIdentity(input: {
  password: string
  accountId: string
  kdf: IdentityKdfDescriptor
  accountSecret: Uint8Array | null
}): Promise<IdentityKdfOutputs> {
  assertCurrentIdentityProfile(input.kdf)
  if (input.accountSecret?.length !== ACCOUNT_SECRET_BYTES) throw new SecretKeyRequiredError()
  const salt = decodeBase64Url(input.kdf.kdfSalt, IDENTITY_KDF_SALT_BYTES)
  try {
    return await deriveIdentityV2Keys(input.password, input.accountSecret, input.accountId, salt)
  } finally {
    wipe(salt)
  }
}

/** Step-up proof of the current login password; the derived master key is discarded. */
export async function deriveCurrentAuthCredential(
  password: string,
  accountId: string,
  kdf: IdentityKdfDescriptor,
  accountSecret: Uint8Array | null,
): Promise<string> {
  const identity = await deriveAccountIdentity({ password, accountId, kdf, accountSecret })
  try {
    return encodeBase64Url(identity.authCredential)
  } finally {
    wipe(identity.authCredential)
    identity.masterKey.free()
  }
}
