import { useTranslation } from 'react-i18next'
import { Button } from '../../shared/components/button'
import { Icon } from '../../shared/components/icon'
import { MetadataBadge } from '../../shared/components/metadata-badge'
import { useExtensionConnect } from './use-extension-connect'

export function ExtensionConnectCard() {
  const { t } = useTranslation()
  const { status, extension, connect, dismiss } = useExtensionConnect()
  if (!status || !extension) return null

  const connected = status === 'connected'
  const failed = status === 'failed'
  const connecting = status === 'connecting'

  return (
    <section
      aria-label={t('extensionConnect.title')}
      className="mb-4 flex items-center gap-2.5 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-card-bg)] px-[0.875rem] py-3"
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[0.625rem] border border-[var(--cv-border)]">
        <Icon
          name={connected ? 'check_circle' : failed ? 'error' : 'extension'}
          size={16}
          color={connected ? 'var(--cv-success)' : failed ? 'var(--cv-primary)' : 'var(--cv-t2)'}
        />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="text-ui font-semibold text-[var(--cv-t1)]">
            {t(connected ? 'extensionConnect.connected' : 'extensionConnect.title')}
          </span>
          <MetadataBadge>{extension.browser}</MetadataBadge>
          <MetadataBadge>{extension.version}</MetadataBadge>
        </div>
        {failed && (
          <span role="alert" className="text-meta text-[var(--cv-primary)]">
            {t('extensionConnect.noResponse')}
          </span>
        )}
      </div>
      {!connected && (
        <div className="flex shrink-0 gap-2">
          <Button variant="subtle" size="sm" onClick={dismiss} disabled={connecting}>
            {t('extensionConnect.notNow')}
          </Button>
          <Button
            variant="accent"
            size="sm"
            icon={connecting ? 'progress_activity' : undefined}
            className={connecting ? '[&_svg]:animate-spin [&_svg]:motion-reduce:animate-none' : undefined}
            onClick={connect}
            disabled={connecting}
          >
            {t(
              connecting
                ? 'extensionConnect.connecting'
                : failed
                  ? 'extensionConnect.retry'
                  : 'extensionConnect.connect',
            )}
          </Button>
        </div>
      )}
    </section>
  )
}
