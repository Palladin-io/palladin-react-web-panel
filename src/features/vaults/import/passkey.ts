import { z } from 'zod'
import { ENTRY_TYPE_PASSKEY, PASSKEY_ALGORITHMS } from '../types'
import type { RawEntry } from './normalize'

const passkeySchema = z.object({
  credentialId: z.string().min(1),
  rpId: z.string().min(1),
  userHandle: z.string(),
  username: z.string(),
  algorithm: z.literal(PASSKEY_ALGORITHMS),
  privateKey: z.string().min(1),
  createdAt: z.iso.datetime({ offset: true }),
})

export function palladinPasskey(raw: unknown): Pick<RawEntry, 'passkey' | 'unsupported'> {
  const parsed = passkeySchema.safeParse(raw)
  return parsed.success ? { passkey: parsed.data } : { unsupported: 'passkeyInvalid' }
}

const bitwardenSchema = z.object({
  credentialId: z.string().min(1),
  keyAlgorithm: z.string(),
  keyCurve: z.string(),
  keyValue: z.string().min(1),
  rpId: z.string().min(1),
  userHandle: z.string().nullish(),
  userName: z.string().nullish(),
  creationDate: z.iso.datetime({ offset: true }),
})

/** Bitwarden keeps passkeys inside a login; each one becomes its own Entry named after that login. */
export function bitwardenPasskeys(label: string | undefined, raw: unknown): RawEntry[] {
  if (!Array.isArray(raw)) return []
  return raw.map((item): RawEntry => {
    const common = { type: ENTRY_TYPE_PASSKEY, label }
    const parsed = bitwardenSchema.safeParse(item)
    if (!parsed.success) return { ...common, unsupported: 'passkeyInvalid' }
    const source = parsed.data
    if (source.keyAlgorithm !== 'ECDSA' || source.keyCurve !== 'P-256') {
      return { ...common, unsupported: 'passkeyAlgorithm' }
    }
    return { ...common, passkey: {
      credentialId: source.credentialId, rpId: source.rpId, userHandle: source.userHandle ?? '',
      username: source.userName ?? '', algorithm: -7, privateKey: source.keyValue, createdAt: source.creationDate,
    } }
  })
}
