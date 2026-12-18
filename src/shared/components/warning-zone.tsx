import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export interface WarningZoneProps {
  /** Specific heading after "Warning Zone |"; omit when the zone label alone says enough. */
  title?: string
  children: ReactNode
}

/** DangerZone's geometry with an amber accent: a risky option, an irreversible choice or a security trade-off. */
export function WarningZone({ title, children }: WarningZoneProps) {
  const { t } = useTranslation()
  return (
    <section
      role="alert"
      className="rounded-xl border border-[#D4820A] bg-[var(--cv-card-bg)] p-4 dark:border-[#F0C040]"
    >
      <h3 className="flex flex-wrap items-center gap-2 text-ui font-semibold">
        <span className="text-[#D4820A] dark:text-[#F0C040]">{t('common.warningZone')}</span>
        {title ? (
          <>
            <span aria-hidden="true" className="text-[var(--cv-t3)]">|</span>
            <span className="text-[var(--cv-t1)]">{title}</span>
          </>
        ) : null}
      </h3>
      <p className="mt-3 text-meta text-[var(--cv-t3)]">{children}</p>
    </section>
  )
}
