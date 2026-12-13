import { Check, Circle, ShieldAlert, TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PasswordStrength } from '../lib/password-strength'
import { AUTH_STEP_ERROR_ID } from './auth-step-shell'

const TONE: Record<'weak' | 'fair' | 'strong', string> = {
  weak: 'var(--cv-primary)',
  fair: 'var(--cv-premium)',
  strong: 'var(--cv-success)',
}

/** Zone-geometry strength readout with a requirement checklist (border and label recolour with the score) and the step's issues. */
export function PasswordStrengthZone({ password, score, breached = false, issues = [] }: {
  password: string
  score: PasswordStrength
  /** The password appeared in a known breach (advisory): it never reads as strong. */
  breached?: boolean
  /** The step's other validation issues, listed in the same zone instead of a second box. */
  issues?: string[]
}) {
  const { t } = useTranslation()
  const tone = TONE[score <= 1 ? 'weak' : score === 2 || breached ? 'fair' : 'strong']
  const requirements = [
    { label: t('passwordStrength.need8'), met: password.length >= 8 },
    { label: t('passwordStrength.need12'), met: password.length >= 12 },
    { label: t('passwordStrength.needVariety'), met: countClasses(password) >= 3 },
  ]
  return (
    <section
      aria-live="polite"
      className="rounded-xl border bg-[var(--cv-card-bg)] p-4 shadow-[var(--cv-panel-card-shadow)] transition-colors duration-200 ease-out motion-reduce:transition-none"
      style={{ borderColor: tone }}
    >
      <h2 className="flex flex-wrap items-center gap-2 text-ui font-semibold">
        <span className="transition-colors duration-200 motion-reduce:transition-none" style={{ color: tone }}>
          {breached ? t('passwordStrength.breached') : t(`passwordStrength.score${score}`)}
        </span>
        <span aria-hidden="true" className="text-[var(--cv-t3)]">|</span>
        <span className="text-[var(--cv-t1)]">{t('passwordStrength.title')}</span>
      </h2>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-meta">
        {requirements.map(({ label, met }) => (
          <li key={label} className={`flex items-center gap-1.5 ${met ? 'text-[var(--cv-t1)]' : 'text-[var(--cv-t3)]'}`}>
            {met
              ? <Check size={13} className="text-[var(--cv-success)]" aria-label={t('passwordStrength.met')} />
              : <Circle size={11} aria-label={t('passwordStrength.notMet')} />}
            {label}
          </li>
        ))}
      </ul>
      {breached && (
        <p className="step-enter mt-3 flex items-start gap-1.5 border-t border-[var(--cv-divider)] pt-3 text-meta text-[var(--cv-t2)]">
          <ShieldAlert size={13} className="mt-0.5 shrink-0 text-[var(--cv-premium)]" aria-hidden="true" />
          {t('register.pwnedBody')}
        </p>
      )}
      <ul id={issues.length ? AUTH_STEP_ERROR_ID : undefined} role="alert"
        className={`flex flex-col gap-1 text-meta font-medium text-[var(--cv-primary)] ${issues.length ? 'mt-3 border-t border-[var(--cv-divider)] pt-3' : ''}`}>
        {issues.map((issue) => (
          <li key={issue} className="step-enter flex items-center gap-1.5"><TriangleAlert size={13} />{issue}</li>
        ))}
      </ul>
    </section>
  )
}

function countClasses(password: string): number {
  return [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter((pattern) => pattern.test(password)).length
}
