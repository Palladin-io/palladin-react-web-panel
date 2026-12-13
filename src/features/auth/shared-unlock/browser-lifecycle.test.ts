import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { startSharedUnlockBrowserLifecycle } from './browser-lifecycle'
import type { SharedUnlockBrowserRoute, SharedUnlockNativeRuntime } from './browser-channel'
vi.mock('@palladin/crypto', async (importOriginal) => ({
  ...await importOriginal<typeof import('@palladin/crypto')>(),
  randomBytes: async () => new Uint8Array(32), wipe: (bytes: Uint8Array) => bytes.fill(0),
}))
function event<T extends unknown[]>() {
  const callbacks = new Set<(...args: T) => void>()
  return { addListener: (cb: (...args: T) => void) => callbacks.add(cb), removeListener: (cb: (...args: T) => void) => callbacks.delete(cb),
    emit: (...args: T) => { for (const cb of [...callbacks]) cb(...args) } }
}
function fixture() {
  const owner = new EventTarget() as unknown as Window
  Object.assign(owner, { location: { origin: 'https://app.example.test' }, top: owner })
  const document = new EventTarget() as Document
  Object.assign(document, { visibilityState: 'visible' })
  const ports: ReturnType<typeof newPort>[] = []
  function newPort() { return { onMessage: event<[unknown]>(), onDisconnect: event<[]>(), postMessage: vi.fn(), disconnect: vi.fn() } }
  const runtime: SharedUnlockNativeRuntime = { connect: vi.fn(() => { const port = newPort(); ports.push(port); return port }) }
  const options = { window: owner, document, extensionId: 'a'.repeat(32), apiUrl: 'https://api.example.test', runtime: vi.fn(() => runtime as SharedUnlockNativeRuntime | undefined), retireDocument: vi.fn() }
  const accept = (index = ports.length - 1, protocol = 'palladin.shared-unlock.browser.v1') => ports[index].onMessage.emit({ type: 'ready', protocol,
    apiUrl: options.apiUrl, webOrigin: owner.location.origin, extensionId: options.extensionId, webNonce: 'A'.repeat(43),
    channelId: 'E'.repeat(43), documentBinding: `7/document/${'E'.repeat(43)}` })
  return { owner, document, runtime, options, ports, accept }
}
const settle = async () => { for (let i = 0; i < 15; i++) await Promise.resolve() }
beforeEach(() => vi.useFakeTimers())
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })
describe('document-owned shared unlock connection', () => {
  it('falls back for an old extension handshake and keeps the legacy route usable', async () => {
    const f = fixture(), c = startSharedUnlockBrowserLifecycle({ ...f.options, authoritySync: true });
    await settle(); expect(f.runtime.connect).toHaveBeenLastCalledWith(f.options.extensionId, { name: 'palladin.shared-unlock.browser.v2' });
    f.ports[0].onDisconnect.emit(); await settle(); await vi.advanceTimersByTimeAsync(1000);
    expect(f.runtime.connect).toHaveBeenLastCalledWith(f.options.extensionId, { name: 'palladin.shared-unlock.browser.v1' });
    f.accept(); await settle(); expect(c.currentRoute()?.authoritySync).toBe(false); c.close();
  });
  it('retries v2 after a legacy connection and after local document retirement', async () => {
    const f = fixture(), c = startSharedUnlockBrowserLifecycle({ ...f.options, authoritySync: true });
    await settle(); f.owner.dispatchEvent(new Event('pagehide')); await settle();
    f.owner.dispatchEvent(new Event('pageshow')); await settle();
    expect(f.runtime.connect).toHaveBeenLastCalledWith(f.options.extensionId, { name: 'palladin.shared-unlock.browser.v2' });
    f.ports[1].onDisconnect.emit(); await settle(); await vi.advanceTimersByTimeAsync(1000);
    f.accept(); await settle(); expect(c.currentRoute()?.authoritySync).toBe(false);
    f.ports[2].onDisconnect.emit(); await settle(); await vi.advanceTimersByTimeAsync(1000);
    expect(f.runtime.connect).toHaveBeenLastCalledWith(f.options.extensionId, { name: 'palladin.shared-unlock.browser.v2' });
    f.accept(3, 'palladin.shared-unlock.browser.v2'); await settle(); expect(c.currentRoute()?.authoritySync).toBe(true); c.close();
  });
  it('re-probes v2 once after a transient failure even while the fallback stays connected', async () => {
    const f = fixture(), c = startSharedUnlockBrowserLifecycle({ ...f.options, authoritySync: true });
    await settle(); f.ports[0].onDisconnect.emit(); await settle(); await vi.advanceTimersByTimeAsync(1000);
    f.accept(); await settle(); expect(c.currentRoute()?.authoritySync).toBe(false);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(f.runtime.connect).toHaveBeenLastCalledWith(f.options.extensionId, { name: 'palladin.shared-unlock.browser.v2' });
    f.ports[2].onDisconnect.emit(); await settle(); await vi.advanceTimersByTimeAsync(1000);
    f.accept(); await settle(); await vi.advanceTimersByTimeAsync(60_000);
    expect(f.ports).toHaveLength(4); expect(c.currentRoute()?.authoritySync).toBe(false); c.close();
  });
  it('never downgrades an established v2 operation failure', async () => {
    const f = fixture(), c = startSharedUnlockBrowserLifecycle({ ...f.options, authoritySync: true });
    await settle(); f.accept(0, 'palladin.shared-unlock.browser.v2'); await settle();
    expect(c.currentRoute()?.authoritySync).toBe(true);
    f.ports[0].onMessage.emit({ invalid: true }); await settle(); await vi.advanceTimersByTimeAsync(1000);
    expect(f.runtime.connect).toHaveBeenLastCalledWith(f.options.extensionId, { name: 'palladin.shared-unlock.browser.v2' }); c.close();
  });
  it('reports route readiness and does not publish a retired attempt failure after teardown', async () => {
    const f = fixture(), onStatus = vi.fn()
    const c = startSharedUnlockBrowserLifecycle({ ...f.options, onStatus })
    expect(onStatus).toHaveBeenLastCalledWith('connecting')
    await settle(); f.accept(); await settle()
    expect(onStatus).toHaveBeenLastCalledWith('connected')
    f.ports[0].onDisconnect.emit()
    expect(onStatus).toHaveBeenLastCalledWith('unavailable')
    await vi.advanceTimersByTimeAsync(1000)
    c.close(); onStatus.mockClear(); await settle()
    expect(onStatus).not.toHaveBeenCalled()
  })
  it('registers the coordinator on the live route and retires it on pagehide', async () => {
    const f = fixture(), received = vi.fn(), onReady = vi.fn((route: SharedUnlockBrowserRoute) => { route.onOperation(received) })
    const c = startSharedUnlockBrowserLifecycle({ ...f.options, onReady }); await settle(); f.accept(); await settle()
    const route = c.currentRoute()!
    expect(onReady).toHaveBeenCalledExactlyOnceWith(route)
    f.ports[0].onMessage.emit({ type: 'operation', protocol: 'palladin.shared-unlock.browser.v1', apiUrl: f.options.apiUrl,
      webNonce: 'A'.repeat(43), channelId: route.channelId, documentBinding: route.documentBinding,
      attemptId: 'A'.repeat(43), payload: { kind: 'cancel' } })
    expect(received).toHaveBeenCalledOnce()
    f.owner.dispatchEvent(new Event('pagehide')); expect(route.signal.aborted).toBe(true); c.close()
  })
  it('disconnects a route when coordinator registration fails, then retries without expiring own keys', async () => {
    const f = fixture(), onReady = vi.fn(() => { throw new Error('coordinator unavailable') })
    const c = startSharedUnlockBrowserLifecycle({ ...f.options, onReady }); await settle(); f.accept(); await settle()
    expect(f.ports[0].disconnect).toHaveBeenCalledOnce(); expect(c.currentRoute()).toBeNull()
    await vi.advanceTimersByTimeAsync(1000); expect(f.ports).toHaveLength(2)
    expect(f.options.retireDocument).not.toHaveBeenCalled(); c.close()
  })

  it('reconnects after peer loss while leaving own session untouched', async () => {
    const f = fixture(); const c = startSharedUnlockBrowserLifecycle(f.options); await settle(); f.accept(); await settle()
    const old = c.currentRoute()!; f.ports[0].onDisconnect.emit(); expect(old.signal.aborted).toBe(true)
    expect(c.currentRoute()).toBeNull(); expect(f.options.retireDocument).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000); expect(f.ports).toHaveLength(2); f.accept(); await settle(); expect(c.currentRoute()).not.toBeNull(); c.close()
  })
  it('retires on pagehide, stays stopped in BFCache and reconnects on pageshow with a new route', async () => {
    const f = fixture(); const c = startSharedUnlockBrowserLifecycle(f.options); await settle(); f.accept(); await settle(); const old = c.currentRoute()!
    f.owner.dispatchEvent(new Event('pagehide')); expect(old.signal.aborted).toBe(true); expect(f.options.retireDocument).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(60000); expect(f.ports).toHaveLength(1)
    f.owner.dispatchEvent(new Event('pageshow')); await settle(); f.accept(); await settle(); expect(c.currentRoute()).not.toBe(old)
    expect(() => old.assertCurrent()).toThrow(); c.close()
  })
  it('cancels a pending handshake at pagehide and rejects late ready', async () => {
    const f = fixture(); const c = startSharedUnlockBrowserLifecycle(f.options); await settle(); f.owner.dispatchEvent(new Event('pagehide'))
    f.accept(); await settle(); expect(c.currentRoute()).toBeNull(); c.close()
  })
  it('repairs worker loss while Web is hidden without retiring or renewing its own session', async () => {
    const f = fixture(); const c = startSharedUnlockBrowserLifecycle(f.options); await settle(); f.accept(); await settle()
    const old = c.currentRoute()!
    Object.assign(f.document, { visibilityState: 'hidden' }); f.ports[0].onDisconnect.emit()
    await vi.advanceTimersByTimeAsync(1000); expect(f.ports).toHaveLength(2)
    f.accept(); await settle(); expect(c.currentRoute()).not.toBeNull()
    expect(() => old.assertCurrent()).toThrow()
    expect(f.options.retireDocument).not.toHaveBeenCalled(); c.close()
  })
  it('bounds retries for unavailable runtime and recovers if it appears', async () => {
    const f = fixture(); f.options.runtime.mockReturnValue(undefined); const c = startSharedUnlockBrowserLifecycle(f.options)
    await vi.advanceTimersByTimeAsync(60000); expect(f.options.runtime.mock.calls.length).toBeLessThan(9)
    f.options.runtime.mockReturnValue(f.runtime); f.document.dispatchEvent(new Event('visibilitychange')); await settle(); expect(f.ports).toHaveLength(1); c.close()
  })
  it.each(['iframe', 'prerender'])('does not connect from %s', async kind => {
    const f = fixture(); if (kind === 'iframe') Object.assign(f.owner, { top: {} }); else Object.assign(f.document, { prerendering: true })
    const c = startSharedUnlockBrowserLifecycle(f.options); await settle(); expect(f.ports).toHaveLength(0); c.close()
  })
  it('effect teardown removes listeners and timers without expiring own keys', async () => {
    const f = fixture(); const c = startSharedUnlockBrowserLifecycle(f.options); await settle(); c.close(); c.close()
    f.owner.dispatchEvent(new Event('pageshow')); f.owner.dispatchEvent(new Event('pagehide')); f.document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(60000); expect(f.ports).toHaveLength(1); expect(f.options.retireDocument).not.toHaveBeenCalled()
  })
})
