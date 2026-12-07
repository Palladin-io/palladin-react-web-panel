import { useTranslation } from 'react-i18next'
import type { EmergencyKitMaterial } from '../crypto/secret-key'
import { CopyButton } from './copy-button'
import { QrCode } from './qr-code'

/** Account, Secret Key and QR exactly as they appear in the Emergency Kit PDF. */
export function EmergencyKitSummary({ kit, copyable = false }: { kit: EmergencyKitMaterial; copyable?: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="ph-no-capture flex items-start gap-3 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-card-bg)] p-3">
      <div>
        <div className="mb-2 flex min-h-action items-center justify-between gap-2">
          <p className="truncate text-micro text-[var(--cv-t3)]">{kit.email}</p>
          {copyable ? <CopyButton value={kit.secretKey} label={t('emergencyKit.copySecretKey')} secret /> : null}
        </div>
        <ol aria-label={t('emergencyKit.secretKeyLabel')} className="grid grid-cols-5 gap-2 text-meta text-[var(--cv-t1)]">
          {kit.secretKey.split('-').map((group, index) => (
            <li key={index} className="rounded-lg border border-[var(--cv-border)] px-1 py-1.5 text-center font-mono">
              {group}
            </li>
          ))}
        </ol>
      </div>
      <div className="flex flex-1 items-center justify-center self-stretch">
        <QrCode value={kit.qrPayload} size={96} alt={t('emergencyKit.qrAlt')} />
      </div>
    </div>
  )
}
