import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Download, KeyRound, QrCode as QrCodeIcon } from 'lucide-react'
import { ACCOUNT_QUERY_KEY, getAccount } from '../../../../shared/api/account-api'
import { Button } from '../../../../shared/components/button'
import { DangerZone } from '../../../../shared/components/danger-zone'
import { DialogFooter } from '../../../../shared/components/dialog-footer'
import { MetadataBadge } from '../../../../shared/components/metadata-badge'
import { ModalShell } from '../../../../shared/components/modal-shell'
import { useDeviceSecretKeyStatus, useRemoveAccountFromBrowser } from '../../hooks/use-secret-key'
import { AddPhoneDialog } from './add-phone-dialog'
import { EmergencyKitDialog } from './emergency-kit-dialog'

/** Secret Key, Emergency Kit re-download, device transfer and removing the account from this browser. */
export function SecretKeySection() {
  const { t } = useTranslation()
  const account = useQuery({ queryKey: ACCOUNT_QUERY_KEY, queryFn: getAccount, staleTime: 5 * 60 * 1000 })
  const accountId = account.data?.userId
  const stored = useDeviceSecretKeyStatus(accountId)
  const remove = useRemoveAccountFromBrowser()
  const [dialog, setDialog] = useState<'kit' | 'phone' | 'remove' | null>(null)

  const kdf = account.data?.kdf
  if (!kdf || !accountId) return null
  const onThisBrowser = stored.data === true

  return (
    <section className="rounded-2xl border border-[var(--cv-border)] bg-[var(--cv-card-bg)] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-heading-sm font-bold text-[var(--cv-t1)]">{t('secretKey.settings.title')}</h2>
          <p className="mt-1 text-ui text-[var(--cv-t3)]">{t('secretKey.settings.subtitle')}</p>
        </div>
        <MetadataBadge color={onThisBrowser ? 'var(--cv-success)' : undefined}>
          <KeyRound size={14} />
          {onThisBrowser ? t('secretKey.settings.savedHere') : t('secretKey.settings.notSavedHere')}
        </MetadataBadge>
      </div>

      {onThisBrowser && (
        <>
          <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-[var(--cv-divider)] pt-4">
            <Button variant="subtle" size="sm" onClick={() => setDialog('phone')}>
              <QrCodeIcon size={14} /> {t('secretKey.settings.addPhone')}
            </Button>
            <Button variant="accent" size="sm" onClick={() => setDialog('kit')}>
              <Download size={14} /> {t('secretKey.settings.downloadKit')}
            </Button>
          </div>
          <DangerZone className="mt-4" title={t('secretKey.settings.remove')} description={t('secretKey.settings.removeHint')}>
            <Button variant="accent" size="sm" onClick={() => setDialog('remove')}>
              {t('secretKey.settings.removeAction')}
            </Button>
          </DangerZone>
        </>
      )}

      {dialog === 'kit' && <EmergencyKitDialog onClose={() => setDialog(null)} />}
      {dialog === 'phone' && <AddPhoneDialog accountId={accountId} onClose={() => setDialog(null)} />}
      {dialog === 'remove' && (
        <ModalShell
          onClose={remove.isPending ? undefined : () => setDialog(null)}
          ariaLabel={t('secretKey.settings.removeTitle')}
          title={t('secretKey.settings.removeTitle')}
          width={440}
          footer={
            <DialogFooter>
              <Button variant="subtle" size="sm" className="flex-1" disabled={remove.isPending}
                onClick={() => setDialog(null)}>
                {t('common.cancel')}
              </Button>
              <Button variant="danger" size="sm" className="flex-[2]" disabled={remove.isPending}
                onClick={() => remove.mutate(accountId)}>
                {t('secretKey.settings.removeAction')}
              </Button>
            </DialogFooter>
          }
        >
          <p className="text-ui text-[var(--cv-t2)]">{t('secretKey.settings.removeBody')}</p>
          {remove.isError && (
            <p role="alert" className="mt-3 text-meta text-[var(--cv-primary)]">{t('secretKey.settings.removeError')}</p>
          )}
        </ModalShell>
      )}
    </section>
  )
}
