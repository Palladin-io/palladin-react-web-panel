import { useTranslation } from 'react-i18next'
import { Timer } from 'lucide-react'
import { Button } from '../../../shared/components/button'
import { PairingCard, PairingPanel, PairingStatusRow } from '../../../shared/components/pairing-card'
import { QrCode } from '../../../shared/components/qr-code'
import { useCountdown } from '../../../shared/hooks/use-countdown'
import { useQrSignIn } from '../hooks/use-qr-sign-in'

const ENDED = {
  expired: 'qrSignIn.expired',
  rejected: 'qrSignIn.rejected',
  failed: 'qrSignIn.failed',
  unavailable: 'secretKey.unavailable',
} as const

export interface QrSignInCardProps {
  /** `unlock` re-opens a locked session on this browser; `sign-in` starts a new one. */
  purpose?: 'sign-in' | 'unlock'
  onSignedIn: () => void
  onUsePassword: () => void
}

export function QrSignInCard({ purpose = 'sign-in', onSignedIn, onUsePassword }: QrSignInCardProps) {
  const { t } = useTranslation()
  const { state, restart, cancel } = useQrSignIn(onSignedIn)
  const remaining = useCountdown(state.step === 'waiting' ? state.expiresAt : null)
  const usePassword = () => { cancel(); onUsePassword() }
  const ended = state.step === 'expired' || state.step === 'rejected' || state.step === 'failed' || state.step === 'unavailable'

  return (
    <PairingCard
      title={t(state.step === 'compare' ? 'qrSignIn.compareTitle' : purpose === 'unlock' ? 'unlock.withQr' : 'qrSignIn.title')}
      actions={ended
        ? <Button size="sm" variant="accent" onClick={() => void restart()}>{t('secretKey.newCode')}</Button>
        : undefined}
      links={state.step === 'compare'
        ? <Button size="sm" variant="ghost" onClick={usePassword}>{t('common.cancel')}</Button>
        : undefined}
      method={state.step === 'compare' ? undefined : { active: 'qr', unlock: purpose === 'unlock', onChange: usePassword }}
    >
      {state.step === 'starting' || state.step === 'waiting' ? (
        <PairingPanel>
          <div className="flex flex-col items-start gap-2 pb-3 pt-1">
            {state.step === 'waiting'
              ? <QrCode value={state.qr} size={208} alt={t('secretKey.newBrowser.qrAlt')} />
              : <div className="h-52 w-52 animate-pulse rounded-lg bg-[var(--cv-bg-subtle)]" role="status" aria-label={t('common.loading')} />}
            <p className="text-meta text-[var(--cv-t2)]">{t('qrSignIn.scan')}</p>
          </div>
          <div>
            <PairingStatusRow status={t('qrSignIn.waitingPhone')}
              trailing={remaining ? <><Timer size={12} /> {t('secretKey.expiresIn', { time: remaining })}</> : null} />
          </div>
        </PairingPanel>
      ) : null}

      {state.step === 'compare' ? (
        <PairingPanel>
          <div className="flex flex-col items-start gap-2 py-2">
            <span className="text-micro text-[var(--cv-t3)]">{t('qrSignIn.codeLabel')}</span>
            <p className="font-mono text-auth-title font-semibold tracking-wide text-[var(--cv-t1)]" data-testid="pairing-sas">{state.sas}</p>
            <p className="text-meta text-[var(--cv-t2)]">{t('qrSignIn.compareWarning')}</p>
          </div>
          <div>
            <PairingStatusRow status={t('qrSignIn.waitingApproval')} />
          </div>
        </PairingPanel>
      ) : null}

      {ended ? <p role="alert" className="text-ui text-[var(--cv-t2)]">{t(ENDED[state.step])}</p> : null}
    </PairingCard>
  )
}
