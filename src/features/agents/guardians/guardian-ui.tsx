import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../shared/components/button'
import { DialogFooter } from '../../../shared/components/dialog-footer'
import { Icon } from '../../../shared/components/icon'
import { ModalShell } from '../../../shared/components/modal-shell'
import { READ_CARD_CLASSES } from '../../../shared/components/read-rows'
import { Tooltip } from '../../../shared/components/tooltip'
import { WarningZone } from '../../../shared/components/warning-zone'
import { shortList } from '../../../shared/lib/short-list'
import { ENTITY_ICON_FRAME_CLASSES } from '../../../shared/lib/styles'
import { VaultIconCircle } from '../../vaults/components/vault-icon-circle'
import { agentInitials } from '../components/agent-presentation'
import type { RevocationPreview } from './guardianship-api'
import type { GuardianPerson, VaultPresentation } from './use-guardian-data'

export const LIST_CLASSES = `${READ_CARD_CLASSES} divide-y divide-[var(--cv-divider)]`
export const ROW_CLASSES = 'flex flex-wrap items-center gap-3 px-3 py-3'
/** Static card of a Vault entry row (`LifecycleEntryRow`): framed, no hover, for rows that do not navigate. */
export const STATIC_CARD_CLASSES = 'flex items-center gap-3 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-card-bg)] px-4 py-2.5'
export const CHECK_CLASSES = 'mt-0.5 shrink-0 accent-[var(--cv-primary)]'
export const EMPTY_SEARCH_CLASSES = 'rounded-2xl border border-dashed border-[var(--cv-empty-border)] bg-[var(--cv-empty-bg)] p-6 text-center text-ui text-[var(--cv-t3)]'
/** List of a `fill` dialog: shrinks between the pinned search and the footer and scrolls only when it must. */
export const FILL_LIST_CLASSES = 'subtle-scrollbar min-h-0 !shrink overflow-y-auto'
export const SUMMARY_CARD_CLASSES = `${READ_CARD_CLASSES} divide-y divide-[var(--cv-divider)] px-3`


/** Team member avatar (`TeamMemberCard`). */
export function MemberAvatar({ name }: { name: string }) {
  return (
    <span aria-hidden className={`${ENTITY_ICON_FRAME_CLASSES} size-8 bg-[rgb(var(--cv-info-rgb)/0.14)] text-meta font-medium text-[var(--cv-info)]`}>
      {agentInitials(name) || '?'}
    </span>
  )
}

export function PersonRow({ person, meta, leading, children }: {
  person: GuardianPerson
  meta?: ReactNode | null
  leading?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className={ROW_CLASSES}>
      {leading}
      <MemberAvatar name={person.name} />
      <div className="min-w-0 flex-1 basis-28">
        <Tooltip content={person.name} className="block min-w-0 truncate text-ui font-medium text-[var(--cv-t1)]">{person.name}</Tooltip>
        {meta === null ? null : <p className="truncate text-meta text-[var(--cv-t3)]">{meta ?? person.email}</p>}
      </div>
      {children}
    </div>
  )
}

export function VaultIdentity({ vault }: { vault: VaultPresentation }) {
  return <VaultIconCircle vaultId={vault.id} icon={vault.icon} color={vault.color} size={32} />
}

export function VaultRow({ vault, note, leading }: { vault: VaultPresentation; note?: string; leading?: ReactNode }) {
  return (
    <div className={ROW_CLASSES}>
      {leading}
      <VaultIdentity vault={vault} />
      <div className="min-w-0 flex-1 basis-28">
        <Tooltip content={vault.name} className="block truncate text-ui font-medium text-[var(--cv-t1)]">{vault.name}</Tooltip>
        {note ? <p className="truncate text-meta text-[var(--cv-t3)]">{note}</p> : null}
      </div>
    </div>
  )
}

/** Label left, value right: the row of "Each Agent" (`FormSection`) without the disclosure. */
export function SummaryRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-control items-center gap-3 py-3 text-meta text-[var(--cv-t1)]">
      <span className="shrink-0 font-medium">{label}</span>
      <span className="min-w-0 flex-1 break-words text-right text-[var(--cv-t2)]">{children}</span>
    </div>
  )
}

/** Small ghost icon action with the product tooltip as its label, as in the Vault entry rows. */
export function RowAction({ icon, label, ariaLabel, onClick }: { icon: string; label: string; ariaLabel?: string; onClick: () => void }) {
  return (
    <Tooltip always content={label}>
      <Button variant="ghost" size="sm" aria-label={ariaLabel ?? label} onClick={onClick} className="w-action shrink-0 !px-0">
        <Icon name={icon} size={16} />
      </Button>
    </Tooltip>
  )
}

/** Lines of a long hint as separate blocks; a line "Name: description" gets its name in bold on its own line. */
export function HintBlocks({ text }: { text: string }) {
  return (
    <span className="flex max-w-80 flex-col gap-2 whitespace-normal py-1">
      {text.split('\n').map((line) => {
        const heading = /^([^:.]{1,24}): (.+)$/.exec(line)
        return heading ? (
          <span key={line} className="flex flex-col">
            <span className="font-semibold">{heading[1]}</span>
            <span>{heading[2].charAt(0).toLocaleUpperCase() + heading[2].slice(1)}</span>
          </span>
        ) : <span key={line}>{line}</span>
      })}
    </span>
  )
}

/** Header icon button whose explanation is the product tooltip, pinned by a click. */
export function InfoHint({ text, label }: { text: string; label: string }) {
  return (
    <Tooltip always clickable content={<HintBlocks text={text} />} className="flex shrink-0">
      <Button variant="subtle" size="sm" icon="info" aria-label={label} className="w-action shrink-0 !px-0" />
    </Tooltip>
  )
}

/**
 * What an Agent loses with a change: a warning (amber), not a danger, since nothing is deleted. Entry names come only
 * from the caller's own decrypted Vaults; other Vaults are counted.
 */
export function RevokedZone({ preview, entryName }: { preview: RevocationPreview | undefined; entryName: (vaultId: string, entryId: string | null) => string }) {
  const { t } = useTranslation()
  if (!preview) return null
  const count = preview.revokedGrants.length
  if (count === 0 && preview.foreignVaultCount === 0) return null
  const names = [...new Set(preview.revokedGrants.map((grant) => entryName(grant.vaultId, grant.entryId)))]
  const lines = [
    ...(names.length ? [t('guardians.losesAccessTo', { names: shortList(names) })] : []),
    ...(preview.foreignVaultCount ? [t('guardians.losesForeign', { count: preview.foreignVaultCount })] : []),
  ]
  return <WarningZone title={t('guardians.revoked', { count })}>{lines.join(' ')}</WarningZone>
}

export function GuardianDialog({ title, confirm, danger, disabled, pending, width = 480, fill = false, cancel, onCancel, onClose, onConfirm, children }: {
  title: string
  confirm: string
  danger?: boolean
  disabled?: boolean
  pending?: boolean
  width?: number
  fill?: boolean
  cancel?: string
  onCancel?: () => void
  onClose: () => void
  onConfirm: () => void
  children: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <ModalShell
      ariaLabel={title}
      title={title}
      width={width}
      fill={fill}
      trapFocus
      onClose={pending ? undefined : onClose}
      footer={(
        <DialogFooter>
          <Button variant="subtle" size="sm" className="flex-1" disabled={pending} onClick={onCancel ?? onClose}>{cancel ?? t('guardians.cancel')}</Button>
          <Button variant={danger ? 'danger' : 'accent'} size="sm" className="flex-[2]" disabled={disabled || pending} onClick={onConfirm}>{confirm}</Button>
        </DialogFooter>
      )}
    >
      <div className={fill ? 'flex min-h-0 flex-1 flex-col gap-4 [&>*]:shrink-0' : 'flex flex-col gap-4'}>{children}</div>
    </ModalShell>
  )
}
