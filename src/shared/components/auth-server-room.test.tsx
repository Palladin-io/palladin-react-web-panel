import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('AuthServerRoom', () => {
  const frames = new Map<number, FrameRequestCallback>()
  const preference = new EventTarget()
  let nextFrame = 1
  let strokes = 0
  let reducedMotion = false
  let resize: () => void = () => undefined

  function runFrame(now: number): number {
    const pending = [...frames.values()]
    frames.clear()
    strokes = 0
    pending.forEach((callback) => callback(now))
    return strokes
  }

  /** A fresh module per test is a fresh page load: the start-up clock begins again. */
  async function loadPage() {
    vi.resetModules()
    vi.spyOn(performance, 'now').mockReturnValue(0)
    return (await import('./auth-server-room')).AuthServerRoom
  }

  beforeEach(() => {
    frames.clear()
    const context = new Proxy({}, {
      get: (_target, property) => property === 'stroke' ? () => { strokes += 1 } : () => undefined,
      set: () => true,
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never)
    vi.stubGlobal('matchMedia', () => Object.defineProperty(preference, 'matches', { configurable: true, get: () => reducedMotion }))
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(nextFrame, callback); return nextFrame++ })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resize = callback }
      observe() {}
      disconnect() { resize = () => undefined }
    })
  })
  afterEach(() => {
    reducedMotion = false
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('stays hidden from assistive technology', async () => {
    const AuthServerRoom = await loadPage()
    const { container } = render(<AuthServerRoom />)
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true')
  })

  it('lights up once and then stops the loop, redrawing the finished room on resize', async () => {
    const AuthServerRoom = await loadPage()
    render(<AuthServerRoom />)
    expect(runFrame(0)).toBe(0)
    expect(runFrame(2000)).toBeGreaterThan(0)
    expect(frames.size).toBe(1)
    const finished = runFrame(8000)
    expect(frames.size).toBe(0)
    resize()
    expect(runFrame(60_000)).toBe(finished)
    expect(frames.size).toBe(0)
  })

  it('does not start over on the next auth step', async () => {
    const AuthServerRoom = await loadPage()
    const first = render(<AuthServerRoom />)
    const finished = runFrame(8000)
    first.unmount()
    render(<AuthServerRoom />)
    expect(runFrame(9000)).toBe(finished)
    expect(frames.size).toBe(0)
  })

  it('cancels the start-up when it unmounts', async () => {
    const AuthServerRoom = await loadPage()
    const { unmount } = render(<AuthServerRoom />)
    runFrame(1000)
    unmount()
    expect(frames.size).toBe(0)
  })

  it('shows the finished room at once when reduced motion is switched on midway', async () => {
    const AuthServerRoom = await loadPage()
    render(<AuthServerRoom />)
    const partial = runFrame(1500)
    reducedMotion = true
    act(() => { preference.dispatchEvent(new Event('change')) })
    expect(runFrame(1600)).toBeGreaterThan(partial)
    expect(frames.size).toBe(0)
  })
})
