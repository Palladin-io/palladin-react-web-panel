import type { FormEvent, ReactNode } from 'react'
import { ChevronLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AuthBrandHeader } from './auth-brand-header'
import { AuthMethodLink, type AuthMethodSwitch } from './auth-method'
import { AuthStepProgress, type AuthStepProgressValue } from './auth-step-progress'

export interface AuthStepShellProps {
  title: string
  /** Result or error text on single-message screens; never helper copy. */
  message?: ReactNode
  children?: ReactNode
  /** The one primary action (`Button variant="accent" size="sm"`). */
  actions?: ReactNode
  /** Light text actions under the primary one. */
  links?: ReactNode
  onBack?: () => void
  progress?: AuthStepProgressValue
  method?: AuthMethodSwitch
  /** Steps showing recovery words or the Emergency Kit need room for their grids. */
  wide?: boolean
  legal?: ReactNode
  /** Renders the step as a form so Enter submits the primary action. */
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void
}

/** Split auth surface: the brand shield on the workspace canvas, one borderless form with one primary action. */
export function AuthStepShell({
  title, message, children, actions, links, onBack, progress, method, wide, legal, onSubmit,
}: AuthStepShellProps) {
  const { t } = useTranslation()
  const step = (
    <div key={title} className="step-enter flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        {progress ? <AuthStepProgress {...progress} /> : null}
        <div className="flex items-center gap-2">
          {onBack ? (
            <button type="button" onClick={onBack} aria-label={t('common.back')}
              className="-ml-2 flex h-action w-action shrink-0 items-center justify-center rounded-lg text-[var(--cv-t3)]
                transition-colors hover:bg-[var(--cv-btn-ghost-hover)] hover:text-[var(--cv-t1)]">
              <ChevronLeft size={20} />
            </button>
          ) : null}
          <h1 className="min-w-0 text-auth-title font-bold leading-tight tracking-tight text-[var(--cv-t1)]">{title}</h1>
        </div>
        {message ? <p className="mt-1 text-ui text-[var(--cv-t2)]">{message}</p> : null}
      </header>
      {children}
      {actions ? <div className="flex flex-col gap-2 *:!h-control *:w-full *:text-ui">{actions}</div> : null}
      {links || method ? (
        <nav className="-mx-3 -mt-2 flex flex-wrap items-center justify-between gap-1">
          {method ? <AuthMethodLink {...method} /> : null}
          {links}
        </nav>
      ) : null}
    </div>
  )
  return (
    <main className="auth-shell grid min-h-dvh grid-cols-[minmax(0,2fr)_minmax(0,3fr)] text-[var(--cv-t1)]">
      <div aria-hidden className="auth-brand-glow" />
      <aside className="flex items-center justify-center px-10">
        <AuthBrandHeader />
      </aside>
      <section className="flex min-h-dvh min-w-0 flex-col overflow-y-auto px-10">
        <div className="flex flex-1 items-center justify-center py-12">
          <div className={`w-full ${wide ? 'max-w-[26rem]' : 'max-w-[20rem]'}`}>
            {onSubmit
              ? <form noValidate onSubmit={(event) => { event.preventDefault(); onSubmit(event) }}>{step}</form>
              : step}
          </div>
        </div>
        {legal ? <footer className="flex shrink-0 justify-center pb-6">{legal}</footer> : null}
      </section>
    </main>
  )
}
