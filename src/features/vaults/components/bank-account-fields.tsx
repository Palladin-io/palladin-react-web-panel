import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FeedbackSlot, FormInput } from '../../../shared/components/form-field'
import { formatIban } from '../../../shared/lib/iban'
import { bankAccountErrors, type BankAccountForm } from '../bank-account'

export interface BankAccountFieldsProps {
  idPrefix: string
  value: BankAccountForm
  onChange: (next: BankAccountForm) => void
  disabled?: boolean
  /** Shows errors of fields the user has not left yet, after a refused save. */
  showErrors?: boolean
}

export function BankAccountFields({ idPrefix, value, onChange, disabled, showErrors = false }: BankAccountFieldsProps) {
  const { t } = useTranslation()
  const [left, setLeft] = useState<Partial<Record<keyof BankAccountForm, boolean>>>({})
  const errors = bankAccountErrors(value)
  const change = (field: keyof BankAccountForm, next: string) => {
    onChange({ ...value, [field]: next })
    setLeft((current) => ({ ...current, [field]: false }))
  }
  const leave = (field: keyof BankAccountForm) => setLeft((current) => ({ ...current, [field]: true }))
  const ibanError = errors.iban && (showErrors || !!left.iban)
  const bicError = errors.bic && (showErrors || !!left.bic)

  return (
    <div className="ph-no-capture flex flex-col gap-3">
      <div>
        <FormInput id={`${idPrefix}-iban`} label={t('vault.entries.bank.iban')} value={value.iban}
          onChange={(event) => {
            // Regrouping while editing in the middle would move the caret to the end.
            const { value: next, selectionStart } = event.target
            change('iban', selectionStart === next.length ? formatIban(next) : next)
          }}
          onBlur={() => { onChange({ ...value, iban: formatIban(value.iban) }); leave('iban') }}
          autoComplete="off" spellCheck={false} disabled={disabled} error={ibanError} />
        <FeedbackSlot visible={ibanError} color="red">{t('vault.entries.bank.invalidIban')}</FeedbackSlot>
      </div>
      <FormInput id={`${idPrefix}-account-holder`} label={t('vault.entries.bank.accountHolder')} value={value.accountHolder}
        onChange={(event) => change('accountHolder', event.target.value)}
        autoComplete="off" maxLength={256} disabled={disabled} />
      <FormInput id={`${idPrefix}-bank-name`} label={t('vault.entries.bank.bankName')} value={value.bankName}
        onChange={(event) => change('bankName', event.target.value)}
        autoComplete="off" maxLength={256} disabled={disabled} />
      <div>
        <FormInput id={`${idPrefix}-bic`} label={t('vault.entries.bank.bic')} value={value.bic}
          onChange={(event) => change('bic', event.target.value)}
          onBlur={() => leave('bic')}
          autoComplete="off" spellCheck={false} disabled={disabled} error={bicError} />
        <FeedbackSlot visible={bicError} color="red">{t('vault.entries.bank.invalidBic')}</FeedbackSlot>
      </div>
    </div>
  )
}
