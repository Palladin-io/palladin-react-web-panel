import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowLeft, KeyRound, QrCode } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AppWordmark } from './app-wordmark'
import type { AuthMethodSwitch } from './auth-method'
import { AuthServerRoom } from './auth-server-room'
import { Button, SUBTLE_ICON_BUTTON_SM_CLASS } from './button'
import { DangerZone } from './danger-zone'
import { DialogSurface } from './dialog-surface'
import { Tooltip } from './tooltip'

/** Fields with a step error point `aria-describedby` here. */
export const AUTH_STEP_ERROR_ID = 'auth-step-error'

export interface AuthStepShellProps {
  title: string
  /** Result text on single-message screens; never helper copy. */
  message?: ReactNode
  children?: ReactNode
  /** The primary action (`Button variant="accent" size="sm"`); takes the remaining footer width. */
  actions?: ReactNode
  /** One important secondary action (`Button variant="subtle"`) or `AuthIconButton`s, left of the primary. */
  secondary?: ReactNode
  /** Rare extra actions as small links at the end of the content. */
  links?: ReactNode
  /** Back as an icon at the start of the footer. */
  onBack?: () => void
  /** The other sign-in method as an icon at the start of the footer. */
  method?: AuthMethodSwitch
  /** Specific validation problems (one per field), listed in a danger zone under the card. */
  issues?: string[]
  /** A flow or server error under the card when there are no field issues. */
  error?: string | null
  /** Live feedback under the card, e.g. the password strength zone; it then also carries the step's issues. */
  feedback?: ReactNode
  /** Small centred links under the card, e.g. "Forgot password?". */
  below?: ReactNode
  /** Steps showing recovery words or the Emergency Kit need room for their grids. */
  wide?: boolean
  legal?: ReactNode
  /** Renders the card as a form so Enter submits the primary action. */
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void
}

/** Square subtle icon action with a tooltip, sized like the footer buttons. */
export function AuthIconButton({ label, icon, onClick, disabled }: {
  label: string
  icon: ReactNode
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <Tooltip content={label} always>
      <button type="button" aria-label={label} onClick={onClick} disabled={disabled} className={SUBTLE_ICON_BUTTON_SM_CLASS}>
        {icon}
      </button>
    </Tooltip>
  )
}

/** Small text action style, e.g. "Forgot password?" under the card or the 2FA method switch. */
export const AUTH_TEXT_LINK_CLASSES =
  'text-meta font-medium text-[var(--cv-t2)] underline-offset-4 transition-colors hover:text-[var(--cv-t1)] hover:underline'

export function AuthTextLink({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <button type="button" onClick={onClick} className={AUTH_TEXT_LINK_CLASSES}>{children}</button>
}

function methodLabel({ active, unlock }: AuthMethodSwitch): string {
  return active === 'password'
    ? (unlock ? 'unlock.withQr' : 'login.signInWithQr')
    : (unlock ? 'qrSignIn.useMasterPassword' : 'qrSignIn.usePassword')
}

/** Every auth step: a brand-header card on the auth canvas; one footer row of small icon actions, then text actions sharing the width equally with the primary. */
export function AuthStepShell({
  title, message, children, actions, secondary, links, onBack, method, issues, error, feedback, below, wide, legal, onSubmit,
}: AuthStepShellProps) {
  const { t } = useTranslation()
  const width = wide ? 520 : 480
  // Without a primary or another secondary, the method switch reads better as a full-width text action.
  const methodAsText = method && !actions && !secondary
  const methodSwitch = method
    ? methodAsText
      ? <Button variant="subtle" size="sm" className="flex-1"
        onClick={() => method.onChange(method.active === 'password' ? 'qr' : 'password')}>{t(methodLabel(method))}</Button>
      : <AuthIconButton label={t(methodLabel(method))}
        icon={method.active === 'password' ? <QrCode size={16} /> : <KeyRound size={16} />}
        onClick={() => method.onChange(method.active === 'password' ? 'qr' : 'password')} />
    : null
  const hasFooter = Boolean(actions || secondary || onBack || method)
  const card = (
    <DialogSurface
      width={width}
      surface="card"
      className="shadow-[var(--cv-panel-card-shadow)]"
      footerClassName="card-brand-footer !py-3"
      header={<header className="card-brand-header">
        <AppWordmark size="sharing" />
        <h1 className="min-w-0 truncate text-meta font-semibold text-[var(--cv-t1)]">{title}</h1>
      </header>}
      footer={hasFooter
        ? <div className="flex items-center gap-2 *:shrink-0">
          {onBack ? <AuthIconButton label={t('common.back')} icon={<ArrowLeft size={16} />} onClick={onBack} /> : null}
          {methodSwitch}
          {secondary ? <div className="flex min-w-0 flex-1 items-center gap-2 *:shrink-0 [&>a]:min-w-0 [&>a]:flex-1 [&>a]:whitespace-nowrap [&>button]:min-w-0 [&>button]:flex-1 [&>button]:whitespace-nowrap">{secondary}</div> : null}
          {actions ? <div className="flex min-w-0 flex-1 *:w-full">{actions}</div> : null}
        </div>
        : undefined}
    >
      <AnimatedHeight>
        <div key={title} className="step-enter flex flex-col gap-4">
          {message ? <p className="text-ui text-[var(--cv-t2)]">{message}</p> : null}
          {children}
          {links ? <nav className="flex flex-wrap items-center gap-x-4 gap-y-1">{links}</nav> : null}
        </div>
      </AnimatedHeight>
    </DialogSurface>
  )
  return (
    <main className="auth-shell flex min-h-dvh flex-col items-center justify-center px-6 py-12 text-[var(--cv-t1)]">
      <AuthServerRoom />
      {onSubmit
        ? <form noValidate className="contents" onSubmit={(event) => { event.preventDefault(); onSubmit(event) }}>{card}</form>
        : card}
      <Collapsible open={Boolean(feedback)} width={width}>
        <AnimatedHeight carryOver={false}><div className="pt-3">{feedback}</div></AnimatedHeight>
      </Collapsible>
      <AuthStepError issues={issues} error={error} width={width} />
      {below ? <nav className="mt-3 flex flex-wrap items-center justify-center gap-x-4">{below}</nav> : null}
      {legal ? <div className="mt-4">{legal}</div> : null}
    </main>
  )
}

// The last card body height, so a new step or view grows from it instead of jumping.
let lastBodyHeight: number | null = null

/** Animates to its content height (steps, views, appearing fields); the centred card moves with it. */
function AnimatedHeight({ children, carryOver = true }: { children: ReactNode; carryOver?: boolean }) {
  const inner = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number | null>(carryOver ? lastBodyHeight : null)
  useLayoutEffect(() => {
    const element = inner.current
    // Without ResizeObserver (old browsers, jsdom) the body simply keeps its natural height.
    if (!element || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      if (carryOver) lastBodyHeight = element.offsetHeight
      setHeight(element.offsetHeight)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [carryOver])
  return (
    <div className="overflow-hidden transition-[height] duration-200 ease-out motion-reduce:transition-none"
      style={{ height: height ?? undefined }}>
      <div ref={inner}>{children}</div>
    </div>
  )
}

/** Height and opacity slide like `FeedbackSlot`; children stay mounted while closing. */
function Collapsible({ open, width, children }: { open: boolean; width: number; children: ReactNode }) {
  return (
    <div
      className="grid w-full transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none"
      style={{ gridTemplateRows: open ? '1fr' : '0fr', opacity: open ? 1 : 0, maxWidth: `calc(${width}px * var(--cv-density-scale))` }}
    >
      <div className="min-h-0 overflow-hidden" aria-hidden={!open || undefined}>{children}</div>
    </div>
  )
}

/** Field issues or a flow error as the panel's DangerZone under the card; keeps its content while closing. */
function AuthStepError({ issues, error, width }: { issues?: string[]; error?: string | null; width: number }) {
  const { t } = useTranslation()
  const current = issues?.length ? { title: t('auth.issues.title'), lines: issues }
    : error ? { title: t('auth.issues.failedTitle'), lines: [error] } : null
  const [shown, setShown] = useState(current)
  if (current && JSON.stringify(current) !== JSON.stringify(shown)) setShown(current)
  return (
    <Collapsible open={Boolean(current)} width={width}>
      <div id={current ? AUTH_STEP_ERROR_ID : undefined} role="alert" className="pt-3">
        {shown ? (
          <DangerZone title={shown.title} description={shown.lines.join('\n')}
            className="shadow-[var(--cv-panel-card-shadow)] [&_p]:whitespace-pre-line [&_p]:leading-relaxed">
            {null}
          </DangerZone>
        ) : null}
      </div>
    </Collapsible>
  )
}
