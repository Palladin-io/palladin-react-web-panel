import { useTranslation } from 'react-i18next'

export interface AuthStepProgressValue {
  current: number
  total: number
}

/** Quiet "Step 2 of 4" label above the step title. */
export function AuthStepProgress({ current, total }: AuthStepProgressValue) {
  const { t } = useTranslation()
  return <p className="text-meta text-[var(--cv-t3)]">{t('auth.stepOf', { current: current + 1, total })}</p>
}
