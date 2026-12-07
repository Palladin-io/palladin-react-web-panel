import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '../auth'
import { analytics } from '../../shared/lib/analytics'

const mocks = vi.hoisted(() => ({ getConsents: vi.fn(), route: { routeId: '/vaults', href: '/vaults' } }))

vi.mock('@tanstack/react-router', () => ({
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({ matches: [{ routeId: mocks.route.routeId, staticData: { consentSession: true } }], location: { href: mocks.route.href } }),
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en' } }) }))
vi.mock('../../shared/api/consents-api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../shared/api/consents-api')>(),
  getConsents: mocks.getConsents,
}))

import { ConsentRuntime } from './consent-runtime'

const notice = { version: 'test-v1', locale: 'en', text: 'Synthetic notice' }
const grantedConsents = {
  maxAgeSeconds: 60,
  consents: [{ purpose: 'product_analytics', scope: 'account', status: 'granted', revision: 1, activationRevision: 1,
    recordedAt: null, noticeVersion: notice.version, noticeLocale: 'en', currentNotice: notice }],
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  mocks.getConsents.mockReset()
  mocks.route.routeId = '/vaults'
  mocks.route.href = '/vaults'
  useAuthStore.getState().logout()
})

function renderRuntime() {
  const client = new QueryClient()
  const tree = () => <QueryClientProvider client={client}><ConsentRuntime /></QueryClientProvider>
  const view = render(tree())
  return { navigate(routeId: string, href = routeId) { mocks.route.routeId = routeId; mocks.route.href = href; view.rerender(tree()) }, client, view }
}

describe('ConsentRuntime on-demand consent refresh', () => {
  it('makes no consent requests while idle, then re-reads once on navigation after expiry before capture resumes', async () => {
    vi.useFakeTimers()
    const authorize = vi.spyOn(analytics, 'authorize').mockImplementation(() => {})
    vi.spyOn(analytics, 'pageview').mockImplementation(() => {})
    vi.spyOn(analytics, 'reset').mockImplementation(() => {})
    mocks.getConsents.mockResolvedValue(grantedConsents)
    useAuthStore.setState({ userId: '11111111-1111-4111-8111-111111111111', accessToken: 'synthetic-access' })
    const runtime = renderRuntime()
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(mocks.getConsents).toHaveBeenCalledTimes(1)
    expect(authorize).toHaveBeenCalledTimes(1)

    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000) })
    expect(mocks.getConsents).toHaveBeenCalledTimes(1)

    let finishRead!: (value: typeof grantedConsents) => void
    mocks.getConsents.mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve }))
    await act(async () => { runtime.navigate('/entries') })
    await act(async () => { runtime.navigate('/agents') })
    expect(mocks.getConsents).toHaveBeenCalledTimes(2)
    expect(authorize).toHaveBeenCalledTimes(1)

    await act(async () => {
      finishRead(grantedConsents)
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(authorize).toHaveBeenCalledTimes(2)
    expect(authorize.mock.calls[1][1]).toBeGreaterThan(Date.now())

    await act(async () => { runtime.navigate('/settings') })
    expect(mocks.getConsents).toHaveBeenCalledTimes(2)
    runtime.view.unmount()
    runtime.client.clear()
  })

  it('treats navigation between entries of the same route template as activity', async () => {
    vi.useFakeTimers()
    vi.spyOn(analytics, 'authorize').mockImplementation(() => {})
    vi.spyOn(analytics, 'pageview').mockImplementation(() => {})
    vi.spyOn(analytics, 'reset').mockImplementation(() => {})
    mocks.getConsents.mockResolvedValue(grantedConsents)
    mocks.route.routeId = '/vaults/$vaultId/entries/$entryId'
    mocks.route.href = '/vaults/a/entries/x'
    useAuthStore.setState({ userId: '11111111-1111-4111-8111-111111111111', accessToken: 'synthetic-access' })
    const runtime = renderRuntime()
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(mocks.getConsents).toHaveBeenCalledTimes(1)

    await act(async () => { await vi.advanceTimersByTimeAsync(2 * 60_000) })
    await act(async () => { runtime.navigate('/vaults/$vaultId/entries/$entryId', '/vaults/a/entries/y') })
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(mocks.getConsents).toHaveBeenCalledTimes(2)
    runtime.view.unmount()
    runtime.client.clear()
  })
})
