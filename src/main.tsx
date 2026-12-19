import { StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import './index.css'
import './shared/lib/i18n'
import { StartupError } from './shared/components/startup-error'
import { findMissingRequiredClientEnv } from './shared/lib/required-client-env'
import { clearPendingEntryShare } from './shared/lib/entry-share-ingress'
import { installEntryShareNavigation } from './shared/lib/entry-share-navigation'
import { dropMcpMobileCallback } from './shared/lib/mcp-mobile-callback'

const isMcpMobileCallback = dropMcpMobileCallback(window)
const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Missing application root element')

const root = createRoot(rootElement)
const missingEnvironmentKeys = findMissingRequiredClientEnv(import.meta.env)
let sharingIngressReady = false
try {
  installEntryShareNavigation(window, () => {
    sharingIngressReady = false
    failStartup()
  })
  sharingIngressReady = true
} catch {
  // A failed URL scrub must stop startup before the router or analytics is imported.
}

function failStartup(missingKeys: readonly string[] = []) {
  clearPendingEntryShare()
  renderStartupError(missingKeys)
}

function renderStartupError(missingKeys: readonly string[] = []) {
  root.render(
    <StrictMode>
      <StartupError missingKeys={missingKeys} />
    </StrictMode>,
  )
}

async function startApplication(applicationRoot: Root): Promise<void> {
  // Synchronous @palladin/crypto operations throw until the core WebAssembly module is loaded.
  const { init } = await import('@palladin/crypto')
  await init()
  const { bootstrapBrowserSession, installBrowserSessionLifecycle } = await import('./features/auth/session/browser-session')
  await bootstrapBrowserSession()
  installBrowserSessionLifecycle()
  const [{ default: App }, { analytics }] = await Promise.all([
    import('./App.tsx'),
    import('./shared/lib/analytics.ts'),
  ])
  if (!sharingIngressReady) return

  analytics.reset()
  const { clearLegacyAnalytics } = await import('./shared/lib/clear-legacy-analytics.ts')
  if (!sharingIngressReady) return
  clearLegacyAnalytics()
  applicationRoot.render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

if (isMcpMobileCallback) {
  // Nothing starts here, so no session, router or analytics ever sees this address.
} else if (!sharingIngressReady || missingEnvironmentKeys.length > 0) {
  failStartup(missingEnvironmentKeys)
} else {
  // Keep a hung cookie write alive, but bound the blank startup presentation.
  const startupTimeout = window.setTimeout(() => renderStartupError(), 10_000)
  void startApplication(root).catch(() => {
    console.error('Palladin application bootstrap failed')
    failStartup()
  }).finally(() => window.clearTimeout(startupTimeout))
}
