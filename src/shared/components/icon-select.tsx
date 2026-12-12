import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './icon'
import { SearchBar } from './search-bar'

export interface IconSelectOption {
  value: string
  label: string
  icon: ReactNode
}

export interface IconSelectProps {
  id: string
  label: string
  value: string
  options: IconSelectOption[]
  onChange: (value: string) => void
  disabled?: boolean
  /** Adds a search field above the options that filters them by label. */
  searchPlaceholder?: string
  /** Shown when the search matches no option. */
  emptyText?: string
}

/**
 * Single-select dropdown whose options carry an icon, styled like {@link FormSelect}.
 * The list renders through a portal so dialog bodies (overflow hidden) never clip it.
 */
export function IconSelect({ id, label, value, options, onChange, disabled, searchPlaceholder, emptyText }: IconSelectProps) {
  const listId = useId()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const [query, setQuery] = useState('')
  const selected = options.find((option) => option.value === value)
  const needle = query.trim().toLocaleLowerCase()
  const visible = needle ? options.filter((option) => option.label.toLocaleLowerCase().includes(needle)) : options

  useLayoutEffect(() => {
    if (open && buttonRef.current) setRect(buttonRef.current.getBoundingClientRect())
  }, [open])

  useEffect(() => {
    if (!open) return
    const handleOutside = (event: MouseEvent) => {
      const target = event.target as Node
      if (!buttonRef.current?.contains(target) && !popoverRef.current?.contains(target)) close()
    }
    const dismiss = () => close()
    document.addEventListener('mousedown', handleOutside)
    window.addEventListener('resize', dismiss)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      window.removeEventListener('resize', dismiss)
    }
  }, [open])

  function choose(option: IconSelectOption) {
    onChange(option.value)
    close()
    buttonRef.current?.focus()
  }

  function close() {
    setOpen(false)
    setQuery('')
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        setActive(Math.max(0, options.findIndex((option) => option.value === value)))
        setOpen(true)
      }
      return
    }
    if (event.key === 'Escape') {
      // The surrounding dialog must stay open; only the list closes.
      event.stopPropagation()
      close()
      buttonRef.current?.focus()
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((index) => Math.min(visible.length - 1, index + 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => Math.max(0, index - 1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (visible[active]) choose(visible[active])
    }
  }

  return (
    <div className="w-full min-w-0">
      <label htmlFor={id} className="mb-1.5 block text-meta font-semibold text-[var(--cv-label-text)]">{label}</label>
      <button
        ref={buttonRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={handleKeyDown}
        className="relative flex h-control w-full min-w-0 items-center gap-2 rounded-lg border border-[var(--cv-input-border)]
          bg-[var(--cv-input-bg)] pl-2.5 pr-10 text-left text-ui text-[var(--cv-input-text)]
          focus:border-[var(--cv-t1)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-40"
      >
        {selected ? <span className="flex shrink-0 items-center">{selected.icon}</span> : null}
        <span className="min-w-0 truncate">{selected?.label ?? ''}</span>
        <Icon
          name="expand_more"
          size={18}
          className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[var(--cv-t3)]"
        />
      </button>
      {open && rect ? createPortal(
        <div
          ref={popoverRef}
          onKeyDown={handleKeyDown}
          style={{ position: 'fixed', left: rect.left, top: rect.bottom + 4, width: rect.width }}
          className="z-[100] flex flex-col gap-1 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-card-bg)] p-1 shadow-xl"
        >
          {searchPlaceholder ? (
            <SearchBar
              value={query}
              onChange={(next) => { setQuery(next); setActive(0) }}
              placeholder={searchPlaceholder}
              className=""
              autoFocus
            />
          ) : null}
          <ul id={listId} role="listbox" aria-labelledby={id} className="subtle-scrollbar max-h-64 overflow-y-auto">
            {visible.map((option, index) => (
              <li
                key={option.value}
                role="option"
                aria-selected={option.value === value}
                onMouseEnter={() => setActive(index)}
                onMouseDown={(event) => { event.preventDefault(); choose(option) }}
                className={`flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-ui text-[var(--cv-t1)] ${
                  index === active ? 'bg-[var(--cv-card-hover)]' : ''}`}
              >
                <span className="flex shrink-0 items-center">{option.icon}</span>
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {option.value === value ? <Icon name="check" size={16} className="shrink-0 text-[var(--cv-t3)]" /> : null}
              </li>
            ))}
            {visible.length === 0 && emptyText ? (
              <li className="px-2 py-2 text-meta text-[var(--cv-t3)]">{emptyText}</li>
            ) : null}
          </ul>
        </div>,
        document.body,
      ) : null}
    </div>
  )
}
