import { AUTH_STEP_ERROR_ID } from './auth-step-shell'

export interface ConfirmCheckboxProps {
  id: string
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  /** Short requirement shown while the box is disabled. */
  hint?: string
  invalid?: boolean
}

/** Acknowledgement tile in the panel's checkbox-row style (roles, permissions). */
export function ConfirmCheckbox({ id, label, checked, onChange, disabled, hint, invalid }: ConfirmCheckboxProps) {
  return (
    <label htmlFor={id}
      className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors hover:bg-[var(--cv-list-item-hover)]
        has-[:disabled]:cursor-not-allowed has-[:disabled]:hover:bg-transparent
        ${invalid ? 'border-[var(--cv-primary)]' : 'border-[var(--cv-border)]'}`}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? AUTH_STEP_ERROR_ID : undefined}
        className="mt-1 accent-[var(--cv-primary)] disabled:opacity-60"
      />
      <span className="flex flex-col gap-0.5">
        <span className={`text-ui ${disabled ? 'text-[var(--cv-t3)]' : 'text-[var(--cv-t1)]'}`}>{label}</span>
        {disabled && hint ? <span className="text-meta text-[var(--cv-t3)]">{hint}</span> : null}
      </span>
    </label>
  )
}
