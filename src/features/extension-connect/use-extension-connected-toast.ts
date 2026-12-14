import { useEffect } from 'react'
import { HTTPError } from 'ky'
import { toast } from 'sonner'
import { useAuthStore } from '../auth'
import { env } from '../../shared/lib/env'
import i18n from '../../shared/lib/i18n'
import { organizationIdFromAccessToken } from '../../shared/lib/organization-scope'
import { sealExtensionConnectOffer } from '../../shared/crypto/extension-connect'
import { issueExtensionConnectGrant, type IssueExtensionConnectGrantInput } from './api'
import {
  ExtensionConnectIssueRejected,
  startExtensionConnectLifecycle,
  type ExtensionConnectRuntime,
  type ExtensionConnectSession,
} from './connect-lifecycle'

function currentSession(): ExtensionConnectSession | null {
  const { isVaultLocked, masterKey, userId, accessToken } = useAuthStore.getState()
  const organizationId = organizationIdFromAccessToken(accessToken)
  if (isVaultLocked || !masterKey || !userId || !organizationId) return null
  return { accountId: userId, organizationId, masterKey }
}

async function issue(input: IssueExtensionConnectGrantInput, signal: AbortSignal): Promise<unknown> {
  try {
    return await issueExtensionConnectGrant(input, signal)
  } catch (error) {
    // Configuration or account state that a retry within this unlock cannot change.
    if (error instanceof HTTPError && [400, 403, 409].includes(error.response.status)) throw new ExtensionConnectIssueRejected()
    throw error
  }
}

/** Chromium only: Firefox and Safari keep ordinary sign-in (contract scope). */
export function useExtensionConnectedToast(): void {
  useEffect(() => {
    if (env.sharedUnlockTransport !== 'chromium' || !/^[a-p]{32}$/.test(env.sharedUnlockExtensionId)) return
    const browser = window as Window & { chrome?: { runtime?: Partial<ExtensionConnectRuntime> } }
    return startExtensionConnectLifecycle({
      window, document,
      extensionId: env.sharedUnlockExtensionId,
      apiOrigin: new URL(env.apiUrl).origin,
      runtime: () => {
        const runtime = browser.chrome?.runtime
        return typeof runtime?.connect === 'function' ? runtime as ExtensionConnectRuntime : undefined
      },
      session: currentSession,
      subscribe: (listener) => useAuthStore.subscribe(listener),
      issue,
      seal: sealExtensionConnectOffer,
      onConnected: () => { toast.success(i18n.t('extensionConnect.connected'), { id: 'extension-connected' }) },
    })
  }, [])
}
