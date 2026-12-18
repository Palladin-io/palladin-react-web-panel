import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthServerRoom } from './auth-server-room'

describe('AuthServerRoom', () => {
  const frames = new Map<number, FrameRequestCallback>()
  const typed: string[] = []
  let nextFrame = 1
  let reducedMotion = false
  const preference = new EventTarget()

  function runFrame(now: number) {
    const pending = [...frames.values()]
    frames.clear()
    pending.forEach((callback) => callback(now))
  }

  beforeEach(() => {
    frames.clear()
    typed.length = 0
    const context = new Proxy({}, {
      get: (_target, property) => property === 'fillText' ? (value: string) => typed.push(value) : () => undefined,
      set: () => true,
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never)
    vi.stubGlobal('matchMedia', () => Object.defineProperty(preference, 'matches', { configurable: true, get: () => reducedMotion }))
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(nextFrame, callback); return nextFrame++ })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  })
  afterEach(() => {
    reducedMotion = false
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('stays hidden from assistive technology', () => {
    const { container } = render(<AuthServerRoom />)
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true')
  })

  it('keeps typing until it unmounts', () => {
    const { unmount } = render(<AuthServerRoom />)
    runFrame(1000)
    const first = typed.splice(0)
    runFrame(1300)
    expect(typed).not.toEqual(first)
    expect(frames.size).toBe(1)
    unmount()
    expect(frames.size).toBe(0)
  })

  it('draws one still frame for reduced motion and repeats it only on resize', () => {
    reducedMotion = true
    render(<AuthServerRoom />)
    runFrame(1000)
    const first = typed.splice(0)
    expect(first).not.toHaveLength(0)
    expect(frames.size).toBe(0)
    window.dispatchEvent(new Event('resize'))
    runFrame(9000)
    expect(typed).toEqual(first)
  })

  it('follows the reduced-motion preference while mounted', () => {
    render(<AuthServerRoom />)
    runFrame(1000)
    expect(frames.size).toBe(1)
    reducedMotion = true
    preference.dispatchEvent(new Event('change'))
    runFrame(1100)
    expect(frames.size).toBe(0)
    reducedMotion = false
    preference.dispatchEvent(new Event('change'))
    runFrame(1200)
    expect(frames.size).toBe(1)
  })
})
