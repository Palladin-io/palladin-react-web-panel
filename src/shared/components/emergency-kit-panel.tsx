import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Download } from 'lucide-react'
import type { EmergencyKitMaterial } from '../crypto/secret-key'
import { useEmergencyKitDownload } from '../hooks/use-emergency-kit-download'
import { AuthStepShell } from './auth-step-shell'
import { Button } from './button'
import { ConfirmCheckbox } from './confirm-checkbox'
import { InfoZone } from './info-zone'
import { EmergencyKitSummary } from './emergency-kit-summary'

export interface EmergencyKitPanelProps {
  kit: EmergencyKitMaterial
  title: string
  /** Danger-zone text; recovery explains that the old kit stopped working. */
  warning?: string
  onContinue: () => void
}

/** Gate shared by registration, first setup and recovery: the kit must be downloaded first. */
export function EmergencyKitPanel({ kit, title, warning, onContinue }: EmergencyKitPanelProps) {
  const { t } = useTranslation()
  const { download, downloading } = useEmergencyKitDownload(kit)
  const [downloaded, setDownloaded] = useState(false)
  const [saved, setSaved] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const missing = attempted && !saved

  return (
    <AuthStepShell
      secondary={<Button
        variant="subtle"
        size="sm"
        disabled={downloading}
        onClick={async () => { if (await download()) setDownloaded(true) }}
      >
        {downloaded ? <Check size={14} /> : <Download size={14} />}
        {t('emergencyKit.downloadPdf')}
      </Button>}
      issues={missing ? [t(downloaded ? 'auth.issues.confirmKitSaved' : 'emergencyKit.downloadFirst')] : []}
      title={title}
      wide
      actions={<Button variant="accent" size="sm" onClick={() => { if (saved) onContinue(); else setAttempted(true) }}>
        {t('common.continue')}
      </Button>}
    >
      <EmergencyKitSummary kit={kit} copyable />
      <InfoZone title={t('emergencyKit.secretKeyLabel')}>
        <p>{warning ?? t('emergencyKit.storeSeparatelyBody')}</p>
      </InfoZone>
      <ConfirmCheckbox id="emergency-kit-saved" label={t('emergencyKit.savedConfirm')} checked={saved} onChange={setSaved}
        disabled={!downloaded} hint={t('emergencyKit.downloadFirst')} invalid={missing} />
    </AuthStepShell>
  )
}
