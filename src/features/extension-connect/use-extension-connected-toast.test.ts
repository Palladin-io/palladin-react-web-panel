import { renderHook } from '@testing-library/react'
import { HTTPError } from 'ky'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  env: { sharedUnlockTransport: 'chromium', sharedUnlockExtensionId: 'abcdefghijklmnopabcdefghijklmnop', apiUrl: 'https://api.example.test/' },
  start: vi.fn(() => vi.fn()),
  issueGrant: vi.fn(),
  success: vi.fn(),
}))
vi.mock('../../shared/lib/env', () => ({ env: mocks.env }))
vi.mock('./api', () => ({ issueExtensionConnectGrant: mocks.issueGrant }))
vi.mock('sonner', () => ({ toast: { success: mocks.success } }))
vi.mock('./connect-lifecycle', async (importOriginal) => ({
  ...await importOriginal<typeof import('./connect-lifecycle')>(),
  startExtensionConnectLifecycle: mocks.start,
}))

import { ExtensionConnectIssueRejected } from './connect-lifecycle'
import { useExtensionConnectedToast } from './use-extension-connected-toast'

type StartOptions = Parameters<typeof import('./connect-lifecycle').startExtensionConnectLifecycle>[0]
const startedWith = () => (mocks.start.mock.calls[0] as unknown as [StartOptions])[0]

describe('useExtensionConnectedToast', () => {
  beforeEach(() => {
    mocks.start.mockClear()
    mocks.success.mockClear()
    mocks.env.sharedUnlockTransport = 'chromium'
    mocks.env.sharedUnlockExtensionId = 'abcdefghijklmnopabcdefghijklmnop'
  })

  it('connects only to the configured Chromium extension and API origin, and stops on unmount', () => {
    const { unmount } = renderHook(() => useExtensionConnectedToast())
    expect(startedWith()).toMatchObject({ extensionId: 'abcdefghijklmnopabcdefghijklmnop', apiOrigin: 'https://api.example.test' })
    unmount()
    expect(mocks.start.mock.results[0].value).toHaveBeenCalled()
  })

  it.each([
    ['Firefox', { sharedUnlockTransport: 'firefox' }],
    ['Safari', { sharedUnlockTransport: 'safari' }],
    ['no configured extension', { sharedUnlockExtensionId: '' }],
    ['a malformed configured extension ID', { sharedUnlockExtensionId: 'ABCDEFGHIJKLMNOPABCDEFGHIJKLMNOP' }],
  ])('does nothing for %s', (_, change) => {
    Object.assign(mocks.env, change)
    renderHook(() => useExtensionConnectedToast())
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it('shows the localized success toast once connected', () => {
    renderHook(() => useExtensionConnectedToast())
    startedWith().onConnected()
    expect(mocks.success).toHaveBeenCalledWith('Extension connected', { id: 'extension-connected' })
  })

  it('maps final Identity refusals to a rejection and leaves other failures retryable', async () => {
    renderHook(() => useExtensionConnectedToast())
    const { issue } = startedWith()
    const input = { apiOrigin: '', webOrigin: '', extensionId: '', connectNonce: '', recipientPublicKey: '' }
    const httpError = (status: number) => new HTTPError(new Response(null, { status }), new Request('https://api.example.test/'), {} as never)

    mocks.issueGrant.mockRejectedValueOnce(httpError(409))
    await expect(issue(input, new AbortController().signal)).rejects.toBeInstanceOf(ExtensionConnectIssueRejected)
    mocks.issueGrant.mockRejectedValueOnce(httpError(429))
    await expect(issue(input, new AbortController().signal)).rejects.toBeInstanceOf(HTTPError)
  })
})
