import { useTranslation } from 'react-i18next'
import { EmergencyKitPanel } from '../../../../shared/components/emergency-kit-panel'
import { RecoveryKeyConfirmationForm } from '../../../../shared/components/recovery-key-confirmation-form'
import { RecoveryKeySaveStep } from '../../../../shared/components/recovery-key-save-step'
import type { EmergencyKitMaterial } from '../../../../shared/crypto/secret-key'

interface RegisterRecoveryStepProps {
  mnemonic: string[]
  onBack: () => void
  onContinue: () => void
}

export function RegisterRecoveryStep({ mnemonic, onBack, onContinue }: RegisterRecoveryStepProps) {
  const { t } = useTranslation()
  return (
    <RecoveryKeySaveStep mnemonic={mnemonic} title={t('onboarding.recoveryKeyTitle')} continueLabel={t('common.continue')}
      onBack={onBack} onContinue={onContinue} />
  )
}

interface RegisterRecoveryConfirmStepProps {
  mnemonic: string[]
  isSubmitting: boolean
  error: string | null
  onBack: () => void
  onConfirmed: () => void
}

export function RegisterRecoveryConfirmStep({
  mnemonic,
  isSubmitting,
  error,
  onBack,
  onConfirmed,
}: RegisterRecoveryConfirmStepProps) {
  return (
    <RecoveryKeyConfirmationForm
      mnemonic={mnemonic}
      isSubmitting={isSubmitting}
      error={error}
      onBack={onBack}
      onConfirmed={onConfirmed}
    />
  )
}

export function RegisterEmergencyKitStep({ kit, onContinue }: { kit: EmergencyKitMaterial; onContinue: () => void }) {
  const { t } = useTranslation()
  return (
    <EmergencyKitPanel
      kit={kit}
      title={t('emergencyKit.title')}
      onContinue={onContinue}
    />
  )
}
