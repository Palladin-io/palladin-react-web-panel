import { useTranslation } from 'react-i18next'
import type { PasswordStrength } from '../lib/password-strength'

const TONE: Record<'weak' | 'fair' | 'strong', string> = {
  weak: 'var(--cv-primary)',
  fair: 'var(--cv-premium)',
  strong: 'var(--cv-success)',
}

/** Zone-geometry strength readout that recolours with the score: red, amber, then success green. */
export function PasswordStrengthZone({ password, score, attempted = false }: {
  password: string
  score: PasswordStrength
  /** After a submit attempt an empty field shows its requirement too. */
  attempted?: boolean
}) {
  const { t } = useTranslation()
  if (!password && !attempted) return null
  const tone = score <= 1 ? 'weak' : score === 2 ? 'fair' : 'strong'
  const missing = [
    password.length < 8 ? t('passwordStrength.need8') : password.length < 12 ? t('passwordStrength.need12') : null,
    countClasses(password) < 3 ? t('passwordStrength.needVariety') : null,
  ].filter(Boolean)
  return (
    <section
      aria-live="polite"
      className="rounded-xl border bg-[var(--cv-card-bg)] px-4 py-3 transition-colors duration-200"
      style={{ borderColor: TONE[tone] }}
    >
      <h2 className="flex flex-wrap items-center gap-2 text-ui font-semibold">
        <span style={{ color: TONE[tone] }}>{t(`passwordStrength.score${score}`)}</span>
        <span aria-hidden="true" className="text-[var(--cv-t3)]">|</span>
        <span className="text-[var(--cv-t1)]">{t('passwordStrength.title')}</span>
      </h2>
      {missing.length ? <p className="mt-1 text-meta text-[var(--cv-t3)]">{missing.join(' · ')}</p> : null}
    </section>
  )
}

function countClasses(password: string): number {
  return [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter((pattern) => pattern.test(password)).length
}
