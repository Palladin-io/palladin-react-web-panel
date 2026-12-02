import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '../../shared/components/button'
import { DialogFooter } from '../../shared/components/dialog-footer'
import { ErrorState } from '../../shared/components/error-state'
import { Icon } from '../../shared/components/icon'
import { ModalShell } from '../../shared/components/modal-shell'
import { useWebPush } from './use-web-push'
import {
  PREFERENCE_CHANNELS,
  type PreferenceChannel,
  type PreferenceItem,
} from './preferences-api'
import {
  useNotificationPreferences,
  useUpdateNotificationPreferences,
} from './notification-queries'

/**
 * Notification preferences — matrix of per-type ×
 * per-channel toggles (inbox / realtime / push), rendered as a `ModalShell`
 * dialog opened from the Inbox header gear (no standalone route).
 *
 * Mandatory types (agent_pending, grant_pending, grant_revoked) keep inbox +
 * realtime LOCKED on — those toggles render disabled; only push is mutable. The
 * server returns the effective state on every save, so a rejected change snaps
 * back without guesswork.
 *
 * The Push column self-disables when the browser doesn't support web push or
 * the user blocked it; toggling push on triggers the permission prompt.
 */
export function NotificationPreferencesDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const preferences = useNotificationPreferences()
  const update = useUpdateNotificationPreferences()
  const webPush = useWebPush()

  const pushUnavailable = !webPush.isSupported || webPush.status === 'denied'

  function toggle(item: PreferenceItem, channel: PreferenceChannel, next: boolean) {
    // Mandatory inbox/realtime are locked — the server ignores them anyway, but
    // we don't even fire the request.
    if (item.mandatory && channel !== 'push') return

    if (channel === 'push' && next && webPush.status !== 'registered') {
      // Enabling push needs OS permission first; only persist once registered.
      void webPush.requestPermissionAndRegister().then((status) => {
        if (status === 'registered') persist(item, channel, true)
      })
      return
    }
    persist(item, channel, next)
  }

  /**
   * Persist a single channel change. We send the FULL triple (current values +
   * the toggled channel), not a partial — the backend `UpdatePreferenceItem` has
   * non-nullable booleans, so a missing field would be read as `false` and a
   * change to one channel would silently disable the other two for this type.
   */
  function persist(item: PreferenceItem, channel: PreferenceChannel, next: boolean) {
    update.mutate(
      {
        items: [
          {
            type: item.type,
            inboxEnabled: item.inboxEnabled,
            signalREnabled: item.signalREnabled,
            pushEnabled: item.pushEnabled,
            [channelField(channel)]: next,
          },
        ],
      },
      { onError: showSaveError },
    )
  }

  function setShowAgentNameInPush(next: boolean) {
    update.mutate({ items: [], showAgentNameInPush: next }, { onError: showSaveError })
  }

  function showSaveError() {
    toast.error(t('notifications.prefs.saveError'))
  }

  return (
    <ModalShell
      onClose={onClose}
      ariaLabel={t('notifications.prefs.title')}
      title={t('notifications.prefs.title')}
      width={560}
      footer={
        // Preferences auto-save on toggle; the footer gives an explicit dismissal.
        <DialogFooter>
          <Button variant="subtle" size="sm" className="flex-1" onClick={onClose}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-ui leading-relaxed text-[var(--cv-t2)]">
          {t('notifications.prefs.subtitle')}
        </p>

        {preferences.isPending ? (
          <PrefsSkeleton />
        ) : preferences.isError ? (
          <ErrorState
            message={t('notifications.prefs.errorLoad')}
            onRetry={preferences.refetch}
          />
        ) : (
          <>
            <div className="overflow-hidden rounded-xl border border-[var(--cv-border)] bg-[var(--cv-card-bg)]">
              {/* Column headers */}
              <div className="grid grid-cols-[1fr_repeat(3,4rem)] items-center gap-2 border-b border-[var(--cv-divider)] px-4 py-2.5 text-meta font-semibold text-[var(--cv-t3)]">
                <span>{t('notifications.prefs.colType')}</span>
                {PREFERENCE_CHANNELS.map((channel) => (
                  <span key={channel} className="text-center">
                    {t(`notifications.prefs.col.${channel}`)}
                  </span>
                ))}
              </div>

              {preferences.data.items.map((item) => (
                <div
                  key={item.type}
                  className="grid grid-cols-[1fr_repeat(3,4rem)] items-center gap-2 border-b border-[var(--cv-divider)] px-4 py-3 last:border-b-0"
                >
                  <div className="min-w-0">
                    <p className="truncate text-ui font-medium text-[var(--cv-t1)]">
                      {t(`notifications.prefs.type.${item.type}`, { defaultValue: item.type })}
                    </p>
                    <p className="truncate text-meta text-[var(--cv-t3)]">
                      {t(`notifications.prefs.typeHint.${item.type}`, { defaultValue: '' })}
                    </p>
                  </div>
                  {PREFERENCE_CHANNELS.map((channel) => (
                    <div key={channel} className="flex justify-center">
                      <ChannelToggle
                        item={item}
                        channel={channel}
                        pushUnavailable={pushUnavailable}
                        disabled={update.isPending}
                        onToggle={(next) => toggle(item, channel, next)}
                      />
                    </div>
                  ))}
                </div>
              ))}
            </div>

            <div className="overflow-hidden rounded-xl border border-[var(--cv-border)] bg-[var(--cv-card-bg)]">
              <div className="grid grid-cols-[1fr_repeat(3,4rem)] items-center gap-2 px-4 py-3">
                <p className="col-span-3 min-w-0 text-ui font-medium text-[var(--cv-t1)]">
                  {t('notifications.prefs.showAgentNameInPush')}
                </p>
                <div className="flex justify-center">
                  <PreferenceSwitch
                    checked={preferences.data.showAgentNameInPush}
                    label={t('notifications.prefs.showAgentNameInPush')}
                    disabled={update.isPending}
                    onToggle={setShowAgentNameInPush}
                  />
                </div>
              </div>
            </div>
          </>
        )}

        {pushUnavailable && (
          <p className="flex items-center gap-1.5 text-meta text-[var(--cv-t3)]">
            <Icon name="notifications_off" size={13} />
            {t('notifications.pushBlocked')}
          </p>
        )}
      </div>
    </ModalShell>
  )
}

function channelField(
  channel: PreferenceChannel,
): 'inboxEnabled' | 'signalREnabled' | 'pushEnabled' {
  if (channel === 'inbox') return 'inboxEnabled'
  if (channel === 'realtime') return 'signalREnabled'
  return 'pushEnabled'
}

function channelValue(item: PreferenceItem, channel: PreferenceChannel): boolean {
  if (channel === 'inbox') return item.inboxEnabled
  if (channel === 'realtime') return item.signalREnabled
  return item.pushEnabled
}

/**
 * On/off switch (track 32×18, thumb 14) matching the prototype's
 * `toggle-track`: ON = primary `--cv-primary`, OFF = `--cv-t3` at 30% opacity. Locked
 * (mandatory) rows keep the same colours — only `disabled` differs.
 */
function ChannelToggle({
  item,
  channel,
  pushUnavailable,
  disabled,
  onToggle,
}: {
  item: PreferenceItem
  channel: PreferenceChannel
  pushUnavailable: boolean
  disabled: boolean
  onToggle: (next: boolean) => void
}) {
  const { t } = useTranslation()
  const checked = channelValue(item, channel)
  const locked = item.mandatory && channel !== 'push'
  const unavailable = channel === 'push' && pushUnavailable
  const isDisabled = disabled || locked || unavailable

  const label = t(`notifications.prefs.col.${channel}`)
  return (
    <PreferenceSwitch
      checked={checked}
      label={`${t(`notifications.prefs.type.${item.type}`, { defaultValue: item.type })} — ${label}`}
      disabled={isDisabled}
      title={locked ? t('notifications.prefs.locked') : undefined}
      onToggle={onToggle}
    />
  )
}

function PreferenceSwitch({
  checked,
  label,
  disabled,
  title,
  onToggle,
}: {
  checked: boolean
  label: string
  disabled: boolean
  title?: string
  onToggle: (next: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onToggle(!checked)}
      title={title}
      className="relative h-[1.125rem] w-[2rem] shrink-0 rounded-[0.5625rem] disabled:cursor-not-allowed disabled:opacity-60"
    >
      {/* Track — only this dims when OFF, matching the prototype's
          `toggle-track.off` (#8A95A6 @0.3) without fading the white thumb. */}
      <span
        className="absolute inset-0 rounded-[0.5625rem] transition-colors"
        style={{ background: checked ? 'var(--cv-primary)' : '#8A95A6', opacity: checked ? undefined : 0.3 }}
      />
      <span
        className="absolute top-[0.125rem] h-[0.875rem] w-[0.875rem] rounded-full bg-white transition-[left]"
        style={{ left: checked ? '1rem' : '0.125rem' }}
      />
    </button>
  )
}

function PrefsSkeleton() {
  return (
    <div className="flex flex-col gap-2">
      {[0, 1, 2, 3, 4, 5].map((index) => (
        <div key={index} className="h-[3.25rem] animate-pulse rounded-xl bg-[var(--cv-card-bg)]" />
      ))}
    </div>
  )
}
