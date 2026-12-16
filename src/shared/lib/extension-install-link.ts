import { isFirefoxSharedUnlockExtensionId, selectSharedUnlockExtension } from './shared-unlock-extension-id'

/** Store page of the extension this deployment is configured for; null where no store link can be built from its ID. */
export function extensionInstallLink(userAgent: string, chromiumId: string, firefoxId: string): string | null {
  const { transport, extensionId } = selectSharedUnlockExtension(userAgent, chromiumId, firefoxId)
  if (transport === 'chromium' && /^[a-p]{32}$/.test(extensionId)) return `https://chromewebstore.google.com/detail/${extensionId}`
  if (transport === 'firefox' && isFirefoxSharedUnlockExtensionId(extensionId)) return `https://addons.mozilla.org/firefox/addon/${encodeURIComponent(extensionId)}/`
  return null
}
