import { useTranslation } from 'react-i18next'
import { EmergencyKitPanel } from '../../../shared/components/emergency-kit-panel'
import type { EmergencyKitMaterial } from '../../../shared/crypto/secret-key'

export interface EmergencyKitStepProps {
  kit: EmergencyKitMaterial
  onContinue: () => void
}

/** Last onboarding step: completion waits for the downloaded kit. */
export function EmergencyKitStep({ kit, onContinue }: EmergencyKitStepProps) {
  const { t } = useTranslation()
  return (
    <EmergencyKitPanel
      kit={kit}
      title={t('emergencyKit.title')}
      onContinue={onContinue}
    />
  )
}
