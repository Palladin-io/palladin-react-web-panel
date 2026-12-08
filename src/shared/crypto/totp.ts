import type { TotpParams } from '../../features/vaults/types'

// Differs from @palladin/crypto formatOtpauthUri (label and whitespace handling); kept until the package contract is settled.
export function formatOtpauthUri(value: Omit<TotpParams, 'issuer' | 'account'> & {
  issuer?: string | null; account?: string | null
}): string {
  const label = [value.issuer, value.account].filter(Boolean).join(':') || 'TOTP'
  const query = new URLSearchParams({
    secret: value.secret, algorithm: value.algorithm, digits: String(value.digits), period: String(value.period),
  })
  if (value.issuer) query.set('issuer', value.issuer)
  return `otpauth://totp/${encodeURIComponent(label)}?${query.toString()}`
}
