import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '../stores/auth-store'
import { subscribeOwnSessionRefreshTriggers, VISIBILITY_REFRESH_MIN_INTERVAL_MS } from './own-session-refresh-triggers'

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

afterEach(() => {
  setVisibility('visible')
  useAuthStore.getState().logout()
})

describe('subscribeOwnSessionRefreshTriggers', () => {
  it('ignores window focus, such as returning from DevTools', () => {
    const changed = vi.fn()
    const unsubscribe = subscribeOwnSessionRefreshTriggers(changed)
    for (let i = 0; i < 5; i++) window.dispatchEvent(new Event('focus'))
    expect(changed).not.toHaveBeenCalled()
    unsubscribe()
  })

  it('refreshes on visibility regain at most once per minimum interval', () => {
    let now = 1_000_000
    const changed = vi.fn()
    const unsubscribe = subscribeOwnSessionRefreshTriggers(changed, () => now)
    setVisibility('hidden')
    setVisibility('visible')
    expect(changed).not.toHaveBeenCalled()

    now += VISIBILITY_REFRESH_MIN_INTERVAL_MS
    setVisibility('hidden')
    expect(changed).not.toHaveBeenCalled()
    setVisibility('visible')
    expect(changed).toHaveBeenCalledTimes(1)

    now += 1_000
    setVisibility('visible')
    expect(changed).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('refreshes immediately on network regain and own session change', () => {
    const changed = vi.fn()
    const unsubscribe = subscribeOwnSessionRefreshTriggers(changed)
    window.dispatchEvent(new Event('online'))
    expect(changed).toHaveBeenCalledTimes(1)
    useAuthStore.setState({ accessToken: 'synthetic-rotated-access' })
    expect(changed).toHaveBeenCalledTimes(2)
    unsubscribe()
    window.dispatchEvent(new Event('online'))
    expect(changed).toHaveBeenCalledTimes(2)
  })
})
