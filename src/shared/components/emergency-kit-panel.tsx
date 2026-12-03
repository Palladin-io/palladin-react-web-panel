import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Download } from 'lucide-react'
import type { EmergencyKitMaterial } from '../crypto/secret-key'
import { useEmergencyKitDownload } from '../hooks/use-emergency-kit-download'
import { AuthStepShell } from './auth-step-shell'
import type { AuthStepProgressValue } from './auth-step-progress'
import { Button } from './button'
import { FeedbackSlot } from './form-field'
import { InfoZone } from './info-zone'
import { EmergencyKitSummary } from './emergency-kit-summary'

export interface EmergencyKitPanelProps {
  kit: EmergencyKitMaterial
  title: string
  progress?: AuthStepProgressValue
  /** Danger-zone text; recovery explains that the old kit stopped working. */
  warning?: string
  onContinue: () => void
}

/** Gate shared by registration, first setup and recovery: the kit must be downloaded first. */
export function EmergencyKitPanel({ kit, title, progress, warning, onContinue }: EmergencyKitPanelProps) {
  const { t } = useTranslation()
  const { download, downloading } = useEmergencyKitDownload(kit)
  const [downloaded, setDownloaded] = useState(false)
  const [attempted, setAttempted] = useState(false)

  return (
    <AuthStepShell
      title={title}
      progress={progress}
      wide
      actions={<Button variant="accent" size="sm" onClick={() => { if (downloaded) onContinue(); else setAttempted(true) }}>
        {t('emergencyKit.continue')}
      </Button>}
    >
      <EmergencyKitSummary kit={kit} copyable />
      <InfoZone title={t('emergencyKit.secretKeyLabel')}>
        <p>{warning ?? t('emergencyKit.storeSeparatelyBody')}</p>
        <div><Button
          variant="subtle"
          size="sm"
          disabled={downloading}
          onClick={async () => { if (await download()) setDownloaded(true) }}
        >
          {downloaded ? <Check size={14} /> : <Download size={14} />}
          {t('emergencyKit.downloadPdf')}
        </Button></div>
      </InfoZone>
      {attempted && !downloaded
        ? <FeedbackSlot visible color="red">{t('emergencyKit.downloadFirst')}</FeedbackSlot>
        : null}
    </AuthStepShell>
  )
}
