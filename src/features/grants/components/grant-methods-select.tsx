import { MetadataBadge } from '../../../shared/components/metadata-badge'
import { useId, useState, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../../../shared/components/icon'
import { Tooltip } from '../../../shared/components/tooltip'
import { FieldFeedback } from '../../../shared/components/form-field'
import { WarningZone } from '../../../shared/components/warning-zone'
import { CHIP_CLASS, SELECTED_CHIP_CLASS } from './grant-policy-fields'
import {
  GRANT_METHODS_DISPLAY_ORDER,
  GRANT_METHOD_DESC_KEY,
  GRANT_METHOD_GET,
  GRANT_METHOD_LABEL_KEY,
  type GrantMethod,
} from '../grant-methods'

export interface GrantMethodsSelectProps {
  idPrefix: string
  value: GrantMethod[]
  /** Methods the agent requested — flagged in the list so the approver sees what was asked for. */
  requested?: GrantMethod[]
  allowed?: GrantMethod[]
  disabled?: boolean
  error?: string | null
  onChange: (methods: GrantMethod[]) => void
}

type Variant = 'list' | 'inline' | 'chips'

// Design-only switch for comparing the three selector layouts in the workbench.
function designVariant(): Variant {
  const v = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('methods')
  return v === 'inline' || v === 'chips' ? v : 'list'
}

const WARNING_ICON_CLASS = 'text-[#D4820A] dark:text-[#F0C040]'

export function GrantMethodsSelect({
  idPrefix,
  value,
  requested,
  allowed,
  disabled,
  error,
  onChange,
}: GrantMethodsSelectProps) {
  const { t } = useTranslation()
  const listId = useId()
  const [open, setOpen] = useState(false)
  const variant = designVariant()

  const selectable = GRANT_METHODS_DISPLAY_ORDER.filter((m) => allowed?.includes(m) ?? true)
  const restricted = selectable.length < GRANT_METHODS_DISPLAY_ORDER.length
  const allSelected = selectable.length > 0 && selectable.every((m) => value.includes(m))

  function toggle(method: GrantMethod) {
    onChange(value.includes(method) ? value.filter((m) => m !== method) : [...value, method])
  }

  // "All" selects the explicit channel set (every requested one when the request restricts it);
  // the grant never stores an open-ended "all" flag, so a later channel never widens old grants.
  function toggleAll() {
    onChange(allSelected ? [] : [...selectable])
  }

  const allDesc = t(restricted ? 'grants.methods.allRequestedDesc' : 'grants.methods.allDesc')
  // With a restricted request the summary names the channels, so "All" never hides what is granted.
  const summary = allSelected && !restricted
    ? t('grants.methods.allLabel')
    : GRANT_METHODS_DISPLAY_ORDER.filter((m) => value.includes(m))
        .map((m) => t(GRANT_METHOD_LABEL_KEY[m]))
        .join(', ')

  const label = (method: GrantMethod) => (
    <span className="flex items-center gap-1.5">
      {t(GRANT_METHOD_LABEL_KEY[method])}
      {method === GRANT_METHOD_GET && <Icon name="warning" size={14} className={WARNING_ICON_CLASS} />}
    </span>
  )

  const optionRows = (asListbox: boolean) => {
    const press = (fn: () => void) =>
      asListbox
        ? {
            onMouseDown: (e: MouseEvent) => {
              // Keep focus on the trigger so the popup stays open for multi-select.
              e.preventDefault()
              fn()
            },
          }
        : { onClick: fn }
    const mark = (checked: boolean, canSelect = true) =>
      asListbox ? (
        <span className="mt-0.5 w-4 shrink-0">{checked && <Icon name="check" size={16} color="var(--cv-t1)" />}</span>
      ) : (
        <input
          type="checkbox"
          tabIndex={-1}
          readOnly
          checked={checked}
          disabled={!canSelect || disabled}
          className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--cv-success)]"
        />
      )
    return (
      <>
        <li role="option" aria-selected={allSelected}>
          <button
            type="button"
            disabled={disabled || selectable.length === 0}
            {...press(toggleAll)}
            className="flex w-full items-start gap-2 border-b border-[var(--cv-border)] px-3 py-2 text-left
              transition-colors hover:bg-[var(--cv-list-item-hover)]"
          >
            {mark(allSelected)}
            <span className="flex flex-col gap-0.5">
              <span className="text-ui font-medium text-[var(--cv-t1)]">{t('grants.methods.allLabel')}</span>
              <span className="text-meta leading-snug text-[var(--cv-t3)]">{allDesc}</span>
            </span>
          </button>
        </li>
        {GRANT_METHODS_DISPLAY_ORDER.map((method) => {
          const checked = value.includes(method)
          const canSelect = selectable.includes(method)
          return (
            <li key={method} role="option" aria-selected={checked}>
              <button
                type="button"
                disabled={!canSelect || disabled}
                {...press(() => canSelect && toggle(method))}
                className="flex w-full items-start gap-2 px-3 py-2 text-left
                  transition-colors hover:bg-[var(--cv-list-item-hover)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                {mark(checked, canSelect)}
                <span className="flex flex-col gap-0.5">
                  <span className="flex items-center gap-1.5 text-ui font-medium text-[var(--cv-t1)]">
                    {label(method)}
                    {requested?.includes(method) && <MetadataBadge>{t('grants.methods.requested')}</MetadataBadge>}
                  </span>
                  <span className="text-meta leading-snug text-[var(--cv-t3)]">{t(GRANT_METHOD_DESC_KEY[method])}</span>
                </span>
              </button>
            </li>
          )
        })}
      </>
    )
  }

  const heading = (
    <div className="mb-1 flex items-center gap-1">
      <label htmlFor={`${idPrefix}-methods`} className="block text-meta font-semibold text-[var(--cv-label-text)]">
        {t('grants.methods.legend')}
      </label>
      <Tooltip content={t('grants.methods.legendHint')} always>
        <span tabIndex={0} className="inline-flex rounded-sm focus-visible:outline focus-visible:outline-1">
          <Icon name="info" size={14} color="var(--cv-t3)" />
          <span className="sr-only">{t('grants.methods.legendHint')}</span>
        </span>
      </Tooltip>
    </div>
  )

  let control
  if (variant === 'inline') {
    control = (
      <ul
        id={`${idPrefix}-methods`}
        role="listbox"
        aria-multiselectable="true"
        aria-label={t('grants.methods.legend')}
        className="rounded-lg border border-[var(--cv-input-border)] bg-[var(--cv-input-bg)] py-1"
      >
        {optionRows(false)}
      </ul>
    )
  } else if (variant === 'chips') {
    const chip = (key: string, pressed: boolean, canSelect: boolean, onClick: () => void, content: ReactNode) => (
      <button
        key={key}
        type="button"
        aria-pressed={pressed}
        disabled={!canSelect || disabled}
        onClick={onClick}
        className={`${CHIP_CLASS} inline-flex items-center justify-center gap-1.5 ${pressed ? SELECTED_CHIP_CLASS : ''}`}
      >
        {content}
      </button>
    )
    control = (
      <div id={`${idPrefix}-methods`} role="group" aria-label={t('grants.methods.legend')} className="grid grid-cols-3 gap-1.5">
        {chip('all', allSelected, selectable.length > 0, toggleAll, t('grants.methods.allLabel'))}
        {GRANT_METHODS_DISPLAY_ORDER.map((method) =>
          chip(method, value.includes(method), selectable.includes(method), () => toggle(method), label(method)),
        )}
      </div>
    )
  } else {
    control = (
      <div className="relative">
        <button
          id={`${idPrefix}-methods`}
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={listId}
          disabled={disabled}
          onClick={() => setOpen((o) => !o)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          className="flex w-full items-center justify-between rounded-lg border border-[var(--cv-input-border)]
            bg-[var(--cv-input-bg)] px-3 py-2 pr-9 text-left text-ui
            focus:border-[var(--cv-t1)] focus:outline-none transition-colors
            disabled:cursor-not-allowed disabled:opacity-40"
        >
          <span className={summary ? 'text-[var(--cv-input-text)]' : 'text-[var(--cv-input-placeholder)]'}>
            {summary || t('grants.methods.placeholder')}
          </span>
        </button>
        <div className="pointer-events-none absolute inset-y-0 right-3 flex items-center">
          <Icon name="expand_more" size={16} color="var(--cv-t3)" />
        </div>

        {open && (
          <ul
            id={listId}
            role="listbox"
            aria-multiselectable="true"
            className="absolute left-0 right-0 top-full z-20 mt-1 max-h-64 overflow-y-auto
              rounded-lg border border-[var(--cv-border)] bg-[var(--cv-modal-bg)] py-1
              shadow-[0_4px_20px_rgba(0,0,0,0.15)]"
          >
            {optionRows(true)}
          </ul>
        )}
      </div>
    )
  }

  return (
    <div>
      {heading}
      {control}
      <div
        className={`grid transition-all duration-200 ease-out ${
          value.includes(GRANT_METHOD_GET)
            ? 'mt-2 grid-rows-[1fr] opacity-100'
            : 'grid-rows-[0fr] opacity-0'
        }`}
        aria-hidden={!value.includes(GRANT_METHOD_GET)}
      >
        <div className="overflow-hidden">
          <WarningZone title={t('grants.methods.warningZoneTitle')}>
            {t('grants.methods.getWarning')}
          </WarningZone>
        </div>
      </div>
      {error && (
        <FieldFeedback visible color="red">
          {t(error)}
        </FieldFeedback>
      )}
    </div>
  )
}
