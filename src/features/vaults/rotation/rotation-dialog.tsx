import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../shared/components/button'
import { DangerZone } from '../../../shared/components/danger-zone'
import { DialogFooter } from '../../../shared/components/dialog-footer'
import { EncryptionNotice } from '../../../shared/components/encryption-notice'
import { MetadataBadge } from '../../../shared/components/metadata-badge'
import { SkeletonBlock } from '../../../shared/components/skeleton-block'
import { ModalShell } from '../../../shared/components/modal-shell'
import { VaultIconCircle } from '../components/vault-icon-circle'
import {
  closeRotation, dismissRemoval, openRotation, useRotationStore, type AccessRemovalKind, type OtherRotationsSummary,
} from './rotation-store'
import { useKeyRotationOverview, useRotateVaults, type RotationVaultRow } from './use-key-rotation'

/** Rotation dialogs for the authenticated shell; rotation never starts without the user's click. */
export function RotationHost() {
  const open = useRotationStore((state) => state.dialogOpen)
  const removal = useRotationStore((state) => state.removal)
  return open ? <RotationDialog /> : removal ? <AccessRemovedDialog {...removal} /> : null
}

function AccessRemovedDialog({ kind, name }: { kind: AccessRemovalKind; name: string }) {
  const { t } = useTranslation()
  const title = t(`rotation.removed.${kind}`)
  return (
    <ModalShell ariaLabel={title} title={title} width={480} trapFocus onClose={dismissRemoval}
      footer={(
        <DialogFooter>
          <Button variant="subtle" size="sm" className="flex-1" onClick={dismissRemoval}>{t('rotation.later')}</Button>
          <Button variant="accent" size="sm" className="flex-[2]" onClick={openRotation}>{t('rotation.now')}</Button>
        </DialogFooter>
      )}>
      <div className="flex flex-col gap-4">
        <p className="text-ui text-[var(--cv-t1)]">{t('rotation.removed.body', { name })}</p>
        <p className="text-ui text-[var(--cv-t2)]">{t('rotation.batch')}</p>
        <p className="text-meta text-[var(--cv-t3)]">{t('rotation.inboxReminder')}</p>
        <DangerZone title={t('rotation.recommended')} description={t('rotation.why', { name })}>{null}</DangerZone>
      </div>
    </ModalShell>
  )
}

function RotationDialog() {
  const { t } = useTranslation()
  const overview = useKeyRotationOverview()
  const rotate = useRotateVaults()
  const { rows, ready, running, manual, removedNames, others, known, outstanding, pendingFailed } = overview
  const failed = rows.some((row) => row.step === 'failed' || row.step === 'unchecked')
  const ownDone = !running && ready.length === 0
  const unloaded = rows.length === 0 && !known
  const ownAffected = rows.length > 0
  const completion = !ownDone || !known || !ownAffected ? null
    : !others ? (outstanding ? null : 'rotation.allDone') : others.waitingCount > 0 ? 'rotation.partialDone' : null
  return (
    <ModalShell ariaLabel={t('rotation.title')} title={t('rotation.title')} width={560} trapFocus onClose={closeRotation}
      footer={(
        <DialogFooter>
          <Button variant="subtle" size="sm" className="flex-1" onClick={closeRotation}>
            {t(ownDone || running ? 'rotation.close' : 'rotation.later')}
          </Button>
          {unloaded && pendingFailed ? (
            <Button variant="accent" size="sm" className="flex-[2]" onClick={() => void overview.retryPending()}>{t('rotation.retry')}</Button>
          ) : ownDone ? null : (
            <Button variant="accent" size="sm" className="flex-[2]" disabled={running}
              onClick={() => void rotate(ready, overview.pendingByVault, manual ? [] : removedNames)}>
              {running ? t('rotation.running') : failed ? t('rotation.retry') : t('rotation.start', { count: ready.length })}
            </Button>
          )}
        </DialogFooter>
      )}>
      <div className="flex flex-col gap-5">
        {manual || removedNames.length === 0 ? null : <RemovedAccessLine names={removedNames} />}
        {ownAffected || unloaded ? <section className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="text-meta font-semibold text-[var(--cv-t3)]">{t('rotation.yourVaults')}</h3>
            <span className="text-meta tabular-nums text-[var(--cv-t3)]">
              {unloaded ? null : t('rotation.progress', { done: rows.filter((row) => row.step === 'done').length, total: rows.length })}
            </span>
          </div>
          {unloaded && !pendingFailed ? <SkeletonBlock height="3.5rem" rounded="xl" /> : null}
          {!ownAffected ? null : <ul className="max-h-[20rem] overflow-y-auto rounded-xl border border-[var(--cv-border)] bg-[var(--cv-card-bg)]">
            {rows.map((row) => <VaultStatusRow key={row.id} vault={row} />)}
          </ul>}
        </section> : null}
        {others ? <OtherVaultsSection {...others} /> : null}
        {(failed || (unloaded && pendingFailed)) && !running ? <p role="alert" className="text-meta text-[var(--cv-primary)]">{t('rotation.failed')}</p> : null}
        {running ? <p className="text-meta text-[var(--cv-t3)]">{t('rotation.keepOpen')}</p>
          : completion ? <EncryptionNotice>{t(completion)}</EncryptionNotice>
            : ownDone || failed || manual ? null : <p className="text-meta text-[var(--cv-t2)]">{t('rotation.batch')}</p>}
      </div>
    </ModalShell>
  )
}

function OtherVaultsSection({ waitingCount, rotators, permissionMissing, orphanedCount }: OtherRotationsSummary) {
  const { t } = useTranslation()
  const names = rotators.join(', ')
  const card = (count: number, body: string, badge: string | null) => (
    <div className="flex items-center gap-3 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-card-bg)] p-3">
      <div className="min-w-0 flex-1">
        <p className="text-ui font-medium text-[var(--cv-t1)]">{t('rotation.others.count', { count })}</p>
        <p className="text-meta text-[var(--cv-t3)]">{body}</p>
      </div>
      {badge ? <MetadataBadge color="var(--cv-pending)">{badge}</MetadataBadge> : null}
    </div>
  )
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-meta font-semibold text-[var(--cv-t3)]">{t('rotation.others')}</h3>
      {waitingCount > 0 ? card(waitingCount,
        permissionMissing ? t('rotation.others.permission', { name: names }) : t('rotation.others.body', { names }),
        t(permissionMissing ? 'rotation.others.blocked' : 'rotation.others.notified')) : null}
      {orphanedCount > 0 ? card(orphanedCount, t('rotation.others.orphaned'), null) : null}
    </section>
  )
}

function RemovedAccessLine({ names }: { names: string[] }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLSpanElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflows, setOverflows] = useState(false)
  useLayoutEffect(() => {
    const element = ref.current
    if (element && !expanded) setOverflows(element.scrollWidth > element.clientWidth)
  }, [names, expanded])
  return (
    <p className="flex items-baseline gap-3 text-meta">
      <span className="shrink-0 font-semibold text-[var(--cv-t3)]">{t('rotation.reason')}</span>
      <span ref={ref} className={`min-w-0 flex-1 text-[var(--cv-t1)] ${expanded ? 'break-words' : 'truncate'}`}>{names.join(', ')}</span>
      {overflows ? (
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
          className="shrink-0 font-medium text-[var(--cv-t2)] transition-colors hover:text-[var(--cv-t1)]">
          {t(expanded ? 'rotation.collapse' : 'rotation.expand')}
        </button>
      ) : null}
    </p>
  )
}

function VaultStatusRow({ vault }: { vault: RotationVaultRow }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLLIElement>(null)
  const active = vault.step === 'prepare'
  useLayoutEffect(() => {
    if (active) ref.current?.scrollIntoView?.({ block: 'nearest' })
  }, [active])
  const color = vault.step === 'done' ? 'var(--cv-success)' : vault.step === 'failed' ? 'var(--cv-primary)'
    : vault.step === 'pending' ? undefined : 'var(--cv-pending)'
  return (
    <li ref={ref} className="flex items-center gap-3 border-b border-[var(--cv-divider)] px-3 py-2 last:border-b-0">
      <VaultIconCircle vaultId={vault.id} icon={vault.icon} color={vault.color} size={32} />
      <span className="min-w-0 flex-1 truncate text-ui font-medium text-[var(--cv-t1)]">{vault.name}</span>
      <span role="status"><MetadataBadge color={color}>{t(`rotation.status.${vault.step === 'unchecked' ? 'check' : vault.step}`)}</MetadataBadge></span>
    </li>
  )
}
