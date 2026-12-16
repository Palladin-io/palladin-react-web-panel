import type { MemberKeyAuthority } from '@palladin/crypto'

export type RotationCheck = (memberKey: MemberKeyAuthority, signal: AbortSignal) => Promise<void>

/** The server switched the keys, or may have, but this client could not read them back; only `check` may be repeated. */
export class RotationUncheckedError extends Error {
  readonly check: RotationCheck
  constructor(check: RotationCheck, cause?: unknown) {
    super('Vault rotation could not be checked after commit', { cause })
    this.name = 'RotationUncheckedError'
    this.check = check
  }
}
