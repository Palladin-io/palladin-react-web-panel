import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { analytics } from '../../../shared/lib/analytics'
import { RecoveryKeySaveStep } from '../../../shared/components/recovery-key-save-step'

export interface NewRecoveryKeyStepProps {
  mnemonic: string[]
  onFinish: () => void
}

export function NewRecoveryKeyStep({ mnemonic, onFinish }: NewRecoveryKeyStepProps) {
  const { t } = useTranslation()
  useEffect(() => {
    analytics.capture('recovery', 'new-recovery-key-page-viewed')
  }, [])

  return (
    <RecoveryKeySaveStep mnemonic={mnemonic} title={t('recovery.newRecoveryKeyTitle')} continueLabel={t('recovery.finish')}
      warning={t('recovery.newRecoveryKeySubtitle')} onContinue={onFinish} />
  )
}
