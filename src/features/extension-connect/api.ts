import { api } from '../../shared/api/client'
import { browserSessionHeaders } from '../../shared/api/browser-session-transport'

export interface IssueExtensionConnectGrantInput {
  apiOrigin: string
  webOrigin: string
  extensionId: string
  connectNonce: string
  recipientPublicKey: string
}

/** The sealed grant is opaque to the panel; the crypto core checks its context against the panel's own authority. */
export function issueExtensionConnectGrant(input: IssueExtensionConnectGrantInput, signal: AbortSignal): Promise<unknown> {
  return api.post('api/browser/account/extension-connect/grants', {
    json: input, headers: browserSessionHeaders, signal, retry: 0, cache: 'no-store',
  }).json<unknown>()
}
