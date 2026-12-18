import type { ReactNode } from 'react'
import { Icon } from './icon'

export interface WarningZoneProps {
  title: string
  children: ReactNode
}

/** The app's in-form caution callout: a risky option, an irreversible choice or a security trade-off. */
export function WarningZone({ title, children }: WarningZoneProps) {
  return (
    <section
      role="alert"
      className="flex items-start gap-2.5 rounded-xl border border-[rgba(212,130,10,0.35)] bg-[rgba(212,130,10,0.07)] px-3 py-2.5
        dark:border-[rgba(240,192,64,0.3)] dark:bg-[rgba(240,192,64,0.08)]"
    >
      <Icon name="warning" size={16} className="mt-px text-[#D4820A] dark:text-[#F0C040]" />
      <div className="min-w-0">
        <h3 className="text-meta font-semibold text-[var(--cv-t1)]">{title}</h3>
        <p className="mt-0.5 text-meta leading-snug text-[var(--cv-t2)]">{children}</p>
      </div>
    </section>
  )
}
