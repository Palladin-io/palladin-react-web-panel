import { describe, expect, it } from 'vitest'
import { compactBankCode, formatIban, isValidBic, isValidIban } from './iban'

describe('IBAN and BIC', () => {
  it('reads a pasted IBAN and shows it in groups of four', () => {
    expect(compactBankCode(' pl61 1090 1014\u00a00000 0712 1981 2874\n')).toBe('PL61109010140000071219812874')
    expect(formatIban('pl61109010140000071219812874')).toBe('PL61 1090 1014 0000 0712 1981 2874')
    expect(isValidIban('pl61 1090 1014 0000 0712 1981 2874')).toBe(true)
  })

  it.each(['', 'PL61', 'PL61 1090 1014 0000 0712 1981 2875', 'PL61-1090-1014-0000-0712-1981-2874', '6161 1090 1014 0000 0712 1981 2874'])(
    'refuses %j as an IBAN', (value) => { expect(isValidIban(value)).toBe(false) })

  it('accepts a BIC of 8 or 11 characters only', () => {
    expect(isValidBic('wbkpplpp')).toBe(true)
    expect(isValidBic('WBKPPLPPXXX')).toBe(true)
    for (const value of ['WBKPPLP', 'WBKPPLPPXX', 'WBKP1LPP', 'WBKPPLP!']) expect(isValidBic(value)).toBe(false)
  })
})
