import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { analytics } from '../../../shared/lib/analytics'
import { AuthStepShell } from '../../../shared/components/auth-step-shell'
import { useAuthStepProgress } from '../../../shared/hooks/use-auth-step-progress'
import { Button } from '../../../shared/components/button'
import { FeedbackSlot } from '../../../shared/components/form-field'
import { RecoveryMnemonicPanel } from '../../../shared/components/recovery-mnemonic-panel'

export interface NewRecoveryKeyStepProps {
  mnemonic: string[]
  onFinish: () => void
}

export function NewRecoveryKeyStep({ mnemonic, onFinish }: NewRecoveryKeyStepProps) {
  const { t } = useTranslation()
  const progress = useAuthStepProgress('recovery', 3)
  const [acknowledged, setAcknowledged] = useState(false)
  const [attempted, setAttempted] = useState(false)

  useEffect(() => {
    analytics.capture('recovery', 'new-recovery-key-page-viewed')
  }, [])

  return (
    <AuthStepShell
      wide
      title={t('recovery.newRecoveryKeyTitle')}
      progress={progress}
      actions={<Button variant="accent" size="sm" onClick={() => { if (acknowledged) onFinish(); else setAttempted(true) }}>
        {t('recovery.finish')}
      </Button>}
    >
      <RecoveryMnemonicPanel mnemonic={mnemonic} warning={t('recovery.newRecoveryKeySubtitle')}>
        <label className="flex items-center gap-2 text-ui text-[var(--cv-t1)]">
          <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} />
          {t('recovery.savedCheckbox')}
        </label>
        <FeedbackSlot visible={attempted && !acknowledged} color="red">{t('validation.required')}</FeedbackSlot>
      </RecoveryMnemonicPanel>
    </AuthStepShell>
  )
}
