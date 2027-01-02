const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/
const BIC = /^[A-Z0-9]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/

/** The stored form of an IBAN or a BIC: upper case, without spaces. */
export function compactBankCode(value: string): string {
  return value.replace(/\s/g, '').toUpperCase()
}

/** Groups of four, as printed on bank documents. */
export function formatIban(iban: string): string {
  return compactBankCode(iban).replace(/(.{4})(?=.)/g, '$1 ')
}

/** ISO 13616 structure and checksum. */
export function isValidIban(value: string): boolean {
  const iban = compactBankCode(value)
  if (!IBAN.test(iban)) return false
  let rest = 0
  for (const char of iban.slice(4) + iban.slice(0, 4)) {
    for (const digit of parseInt(char, 36).toString()) rest = (rest * 10 + Number(digit)) % 97
  }
  return rest === 1
}

export function isValidBic(value: string): boolean {
  return BIC.test(compactBankCode(value))
}
