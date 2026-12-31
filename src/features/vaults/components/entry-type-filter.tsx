import { useTranslation } from 'react-i18next'
import { TypeFilterDropdown } from '../../../shared/components/type-filter-dropdown'
import {
  ENTRY_TYPE_BANK_ACCOUNT, ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_CREDIT_CARD, ENTRY_TYPE_KEY, ENTRY_TYPE_PASSKEY, ENTRY_TYPE_SCRIPT,
  type EntryType,
} from '../types'

const TYPE_FILTERS: { type: EntryType; labelKey: string }[] = [
  { type: ENTRY_TYPE_CREDENTIAL, labelKey: 'entries.typeFilter.credential' },
  { type: ENTRY_TYPE_PASSKEY, labelKey: 'entries.typeFilter.passkey' },
  { type: ENTRY_TYPE_KEY, labelKey: 'entries.typeFilter.key' },
  { type: ENTRY_TYPE_SCRIPT, labelKey: 'entries.typeFilter.script' },
  { type: ENTRY_TYPE_CREDIT_CARD, labelKey: 'entries.typeFilter.creditCard' },
  { type: ENTRY_TYPE_BANK_ACCOUNT, labelKey: 'entries.typeFilter.bankAccount' },
]

export interface EntryTypeFilterProps {
  /** Empty means every type, including one this version cannot open. */
  selected: ReadonlySet<EntryType>
  onChange: (next: ReadonlySet<EntryType>) => void
}

export function EntryTypeFilter({ selected, onChange }: EntryTypeFilterProps) {
  const { t } = useTranslation()
  return (
    <TypeFilterDropdown
      options={TYPE_FILTERS.map(({ type, labelKey }) => ({ value: String(type), label: t(labelKey) }))}
      selected={new Set([...selected].map(String))}
      onChange={(next) => onChange(new Set(TYPE_FILTERS.map(({ type }) => type).filter((type) => next.has(String(type)))))}
      placeholder={t('entries.typeFilter.label')}
      triggerClassName="h-control"
    />
  )
}
