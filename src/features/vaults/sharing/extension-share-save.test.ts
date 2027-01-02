// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestExtensionShareSave } from './extension-share-save'

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

describe('optional extension handoff presentation channel', () => {
  it('accepts a matching same-origin response', async () => {
    vi.spyOn(window, 'postMessage').mockImplementation((value) => {
      const request = value as { requestId: string }
      queueMicrotask(() => window.dispatchEvent(new MessageEvent('message', {
        source: window, origin: window.location.origin,
        data: { channel: 'palladin.entry-share.extension-save.v1', type: 'response',
          requestId: request.requestId, status: 'ready' },
      })))
    })
    await expect(requestExtensionShareSave('status')).resolves.toBe('ready')
  })

  it('asks about support only for a passkey or bank account, so an older extension stays silent', async () => {
    const sent: unknown[] = []
    vi.spyOn(window, 'postMessage').mockImplementation((value) => {
      sent.push(value)
      const request = value as { requestId: string }
      queueMicrotask(() => window.dispatchEvent(new MessageEvent('message', {
        source: window, origin: window.location.origin,
        data: { channel: 'palladin.entry-share.extension-save.v1', type: 'response', requestId: request.requestId, status: 'ready' },
      })))
    })
    const snapshot = (entryType: 'passkey' | 'credential' | 'bankAccount') => ({ schema: 'palladin.entry-share.v1' as const, title: 'T', entryType, fields: [] })
    await requestExtensionShareSave('status', snapshot('passkey'))
    await requestExtensionShareSave('status', snapshot('credential'))
    expect(sent[0]).toMatchObject({ type: 'status', entryType: 'passkey' })
    expect(sent[1]).not.toHaveProperty('entryType')
    expect(sent[1]).not.toHaveProperty('snapshot')
    await requestExtensionShareSave('status', snapshot('bankAccount'))
    expect(sent[2]).toMatchObject({ type: 'status', entryType: 'bankAccount' })
  })

  it('waits for a waking extension worker instead of reporting it missing after 1.5 seconds', async () => {
    vi.useFakeTimers()
    vi.spyOn(window, 'postMessage').mockImplementation((value) => {
      const request = value as { requestId: string }
      setTimeout(() => window.dispatchEvent(new MessageEvent('message', {
        source: window, origin: window.location.origin,
        data: { channel: 'palladin.entry-share.extension-save.v1', type: 'response',
          requestId: request.requestId, status: 'ready' },
      })), 2_000)
    })
    const pending = requestExtensionShareSave('status')
    await vi.advanceTimersByTimeAsync(2_001)
    await expect(pending).resolves.toBe('ready')
  })

  it('settles a passkey probe that an older extension ignores as unavailable', async () => {
    vi.useFakeTimers()
    // An extension without passkey support drops a status request with an unknown member.
    vi.spyOn(window, 'postMessage').mockImplementation(() => undefined)
    const pending = requestExtensionShareSave('status', { schema: 'palladin.entry-share.v1', title: 'T', entryType: 'passkey', fields: [] })
    await vi.advanceTimersByTimeAsync(9_999)
    let settled = false
    void pending.then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    await expect(pending).resolves.toBe('unavailable')
  })

  it('ignores an unrelated origin and fails closed on timeout', async () => {
    vi.useFakeTimers()
    vi.spyOn(window, 'postMessage').mockImplementation((value) => {
      const request = value as { requestId: string }
      window.dispatchEvent(new MessageEvent('message', { source: window, origin: 'https://other.example',
        data: { channel: 'palladin.entry-share.extension-save.v1', type: 'response',
          requestId: request.requestId, status: 'ready' } }))
    })
    const pending = requestExtensionShareSave('status')
    await vi.advanceTimersByTimeAsync(10_001)
    await expect(pending).resolves.toBe('unavailable')
  })

  it.each(['saved', 'cancelled'])('does not accept a page-forged %s result as a handoff outcome', async (status) => {
    vi.useFakeTimers()
    vi.spyOn(window, 'postMessage').mockImplementation((value) => {
      const request = value as { requestId: string }
      window.dispatchEvent(new MessageEvent('message', { source: window, origin: window.location.origin,
        data: { channel: 'palladin.entry-share.extension-save.v1', type: 'response',
          requestId: request.requestId, status } }))
    })
    const pending = requestExtensionShareSave('prepare')
    await vi.advanceTimersByTimeAsync(10_001)
    await expect(pending).resolves.toBe('uncertain')
  })
})
