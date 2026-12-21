import type { ReactNode } from 'react'
import { READ_CARD_CLASSES } from './read-rows'

export interface FilterListProps<T extends { id: string }> {
  items: readonly T[]
  matches: (item: T) => boolean
  className?: string
  children: (item: T) => ReactNode
}

/**
 * A searchable selection list. Filtered-out rows stay mounted, so a choice survives any search, and collapse and
 * fade with the disclosure transition of `FormSection` (grid rows and opacity, 200 ms ease-out).
 */
export function FilterList<T extends { id: string }>({ items, matches, className = '', children }: FilterListProps<T>) {
  const visible = items.map(matches)
  const first = visible.indexOf(true)
  const last = visible.lastIndexOf(true)
  return (
    <ul className={`${READ_CARD_CLASSES} divide-y divide-[var(--cv-divider)] ${className}${first < 0 ? ' hidden' : ''}`}>
      {items.map((item, index) => (
        <li
          key={item.id}
          inert={!visible[index]}
          aria-hidden={!visible[index]}
          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
            !visible[index] ? '!border-y-0' : `${index === first ? '!border-t-0' : ''} ${index === last ? '!border-b-0' : ''}`}`}
          style={{ gridTemplateRows: visible[index] ? '1fr' : '0fr', opacity: visible[index] ? 1 : 0 }}
        >
          <div className="min-h-0 overflow-hidden">{children(item)}</div>
        </li>
      ))}
    </ul>
  )
}
