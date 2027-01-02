import { compactBankCode, formatIban, isValidBic, isValidIban } from '../../shared/lib/iban'
import { ENTRY_TYPE_BANK_ACCOUNT, type EntryPlaintext } from './types'

export type BankAccountPlaintext = Extract<EntryPlaintext, { type: typeof ENTRY_TYPE_BANK_ACCOUNT }>

export interface BankAccountForm {
  iban: string
  accountHolder: string
  bankName: string
  bic: string
}

export const EMPTY_BANK_ACCOUNT: BankAccountForm = { iban: '', accountHolder: '', bankName: '', bic: '' }

export function bankAccountForm(content: BankAccountPlaintext): BankAccountForm {
  return {
    iban: formatIban(content.iban), accountHolder: content.accountHolder ?? '',
    bankName: content.bankName ?? '', bic: content.bic ?? '',
  }
}

export function bankAccountErrors(form: BankAccountForm): { iban: boolean; bic: boolean } {
  return { iban: !isValidIban(form.iban), bic: form.bic.trim() !== '' && !isValidBic(form.bic) }
}

/** The stored content without notes and custom fields; an empty optional field is absent. */
export function bankAccountContent(form: BankAccountForm): Omit<BankAccountPlaintext, 'notes' | 'fields' | 'v'> {
  return {
    type: ENTRY_TYPE_BANK_ACCOUNT, iban: compactBankCode(form.iban),
    accountHolder: form.accountHolder.trim() || undefined,
    bankName: form.bankName.trim() || undefined,
    bic: compactBankCode(form.bic) || undefined,
  }
}
