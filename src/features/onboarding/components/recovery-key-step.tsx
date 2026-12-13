import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { analytics } from '../../../shared/lib/analytics'
import { RecoveryKeySaveStep } from '../../../shared/components/recovery-key-save-step'

export interface RecoveryKeyStepProps {
  mnemonic: string[]
  onContinue: () => void
  onBack?: () => void
}

export function RecoveryKeyStep({ mnemonic, onContinue, onBack }: RecoveryKeyStepProps) {
  const { t } = useTranslation()

  useEffect(() => {
    analytics.capture('onboarding', 'recovery-key-page-viewed')
  }, [])

  return (
    <RecoveryKeySaveStep mnemonic={mnemonic} title={t('onboarding.recoveryKeyTitle')} continueLabel={t('common.continue')}
      onBack={onBack} onContinue={onContinue} />
  )
}
