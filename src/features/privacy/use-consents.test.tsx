import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '../auth'

const mocks = vi.hoisted(() => ({ getConsents: vi.fn() }))

vi.mock('@tanstack/react-router', () => ({
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({ matches: [{ staticData: { consentSession: true } }] }),
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en' } }) }))
vi.mock('../../shared/api/consents-api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../shared/api/consents-api')>(),
  getConsents: mocks.getConsents,
}))

import { useConsents } from './use-consents'

afterEach(() => {
  vi.useRealTimers()
  focusManager.setFocused(undefined)
  useAuthStore.getState().logout()
})

describe('useConsents', () => {
  it('reads consent on mount and focus but never on a periodic timer', async () => {
    vi.useFakeTimers()
    mocks.getConsents.mockResolvedValue({ maxAgeSeconds: 60, consents: [] })
    useAuthStore.setState({ userId: '11111111-1111-4111-8111-111111111111', accessToken: 'synthetic-access' })
    const client = new QueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const { unmount } = renderHook(() => useConsents(), { wrapper })
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(mocks.getConsents).toHaveBeenCalledTimes(1)

    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000) })
    expect(mocks.getConsents).toHaveBeenCalledTimes(1)

    await act(async () => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(mocks.getConsents).toHaveBeenCalledTimes(2)
    unmount()
    client.clear()
  })
})
