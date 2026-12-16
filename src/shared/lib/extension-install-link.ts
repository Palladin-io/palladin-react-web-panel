import { selectSharedUnlockExtension } from './shared-unlock-extension-id'

/** Chrome Web Store page of the configured extension; null in browsers for which no store page is published. */
export function extensionInstallLink(userAgent: string, chromiumId: string): string | null {
  const { transport, extensionId } = selectSharedUnlockExtension(userAgent, chromiumId, '')
  return transport === 'chromium' && /^[a-p]{32}$/.test(extensionId) ? `https://chromewebstore.google.com/detail/${extensionId}` : null
}
