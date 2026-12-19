import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../../../shared/components/icon'
import { IconSelect } from '../../../shared/components/icon-select'
import type { GrantDurationChoice } from '../grant-policy'

const COMPACT_HOURS = [1, 6, 24] as const

/** Compact single-select variant of the grant policy for secondary grants inside another review. */
export function GrantDurationSelect({ value, onChange, disabled, label }: {
  value: GrantDurationChoice
  onChange: (next: GrantDurationChoice) => void
  disabled?: boolean
  label?: string
}) {
  const { t } = useTranslation()
  const id = useId()
  const timer = <Icon name="schedule" size={16} className="text-[var(--cv-icon-muted)]" />
  const options = [
    { value: 'lifetime', label: t('grants.approve.untilRevoked'), icon: <Icon name="timer_off" size={16} className="text-[var(--cv-icon-muted)]" /> },
    ...COMPACT_HOURS.map((hours) => ({ value: String(hours * 60), label: t('grants.approve.quickHours', { count: hours }), icon: timer })),
  ]
  return <IconSelect id={id} label={label ?? t('grants.approve.accessTypeLabel')} value={value} options={options} disabled={disabled}
    onChange={(next) => onChange(next as GrantDurationChoice)} />
}
