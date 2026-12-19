import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '../auth'
import { useDeleteEntry } from './use-delete-entry'

const mocks = vi.hoisted(() => ({
  getVault: vi.fn(),
  getEntry: vi.fn(),
  deleteEntry: vi.fn(),
  openVaultKey: vi.fn(async () => new Uint8Array(32).fill(7)),
  openDiscoveryKey: vi.fn(async () => new Uint8Array(32).fill(8)),
  decrypt: vi.fn(),
  createMaterial: vi.fn(),
  wipe: vi.fn(),
  retry: vi.fn(),
  reconcile: vi.fn(),
  verifiedRevision: vi.fn(),
}))

vi.mock('../../shared/crypto/key-lifetime', async (importOriginal) => {
  const { releaseKey } = await importOriginal<typeof import('../../shared/crypto/key-lifetime')>()
  return { releaseKey: (key: Parameters<typeof releaseKey>[0]) => { mocks.wipe(key); releaseKey(key) } }
})
vi.mock('./sync/member-sync-api', () => ({ getEncryptedVault: mocks.getVault }))
vi.mock('./api/vault-api', () => ({
  getCanonicalEntry: mocks.getEntry,
  deleteEntry: mocks.deleteEntry,
}))
vi.mock('../../shared/crypto/vault-protocol', () => ({
  openMemberVaultKey: mocks.openVaultKey, openVaultDiscoveryKey: mocks.openDiscoveryKey,
}))
vi.mock('../../shared/crypto/entry-protocol', () => ({
  openMemberSecret: mocks.decrypt, sealCanonicalEntry: mocks.createMaterial,
}))
vi.mock('@palladin/crypto', async (importOriginal) => ({
  ...await importOriginal<typeof import('@palladin/crypto')>(),
  wipe: mocks.wipe,
}))
vi.mock('./sync/entry-revision-floor', () => ({ verifiedEntryRevision: mocks.verifiedRevision }))
vi.mock('./sync/member-sync-store', () => ({
  useMemberSyncStore: {
    getState: () => ({ vaults: new Map([['vault', { entries: new Map([['entry', { entryId: 'entry', state: 'active', memberIndexRevision: '3', currentRevision: '7', currentKeyVersion: 2 }]]) }]]), retry: mocks.retry, reconcileEntry: mocks.reconcile }),
  },
}))

const vault = {
  memberKeyGeneration: 2,
  currentKeyEpoch: { vaultKeyVersion: 4, vdkVersion: 3 },
  memberVaultKey: {},
  discoveryKey: { opaque: 'discovery-key' },
}

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false }, mutations: { retry: false },
  } })
  return createElement(QueryClientProvider, { client }, children)
}

describe('useDeleteEntry', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAuthStore.setState({ memberKeyVersion: 1, privateKey: new Uint8Array(32).fill(5) })
    mocks.getVault.mockResolvedValue(vault)
    mocks.getEntry.mockResolvedValue({
      organizationId: 'org', currentRevision: '7', currentKeyVersion: 2,
      memberIndexRevision: '3', entryKey: { descriptor: { resourceRevision: '2' } }, memberSecret: {},
    })
    mocks.decrypt.mockResolvedValue({ memberLabel: 'preserved secret' })
    mocks.createMaterial.mockResolvedValue({
      entryKey: { descriptor: { keyVersion: 3 } },
      memberIndex: { descriptor: { resourceRevision: '8' } },
      memberSecret: { encrypted: true }, agentDiscovery: { mustNotBeSent: true },
    })
    mocks.deleteEntry.mockResolvedValue({ state: 'deleted', currentRevision: '8' })
    mocks.verifiedRevision.mockResolvedValue('7')
  })

  it('does not build the tombstone of an MCP server or Key from a revision below what this device has seen', async () => {
    for (const entryType of ['mcp', 'key']) {
      mocks.decrypt.mockResolvedValueOnce({ entryType, memberLabel: 'older' })
      mocks.verifiedRevision.mockResolvedValueOnce(null)
      const { result } = renderHook(() => useDeleteEntry('vault'), { wrapper })
      await act(async () => { await expect(result.current.mutateAsync('entry')).rejects.toThrow('changed') })
    }
    expect(mocks.createMaterial).not.toHaveBeenCalled()
    expect(mocks.deleteEntry).not.toHaveBeenCalled()
    expect(mocks.retry).toHaveBeenCalledTimes(2)
  })

  it('seals the next deleted revision, omits Discovery, and reconciles the list after commit', async () => {
    const { result } = renderHook(() => useDeleteEntry('vault'), { wrapper })
    await act(async () => { await result.current.mutateAsync('entry') })
    expect(mocks.decrypt).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.any(Uint8Array), {
      organizationId: 'org', vaultId: 'vault', entryId: 'entry', revision: '7',
    })
    expect(mocks.createMaterial).toHaveBeenCalledWith(expect.objectContaining({
      revision: '8', entryKeyRevision: '1', entryKeyVersion: 3, memberIndexRevision: '8',
    }), { memberLabel: 'preserved secret' }, expect.any(Uint8Array), expect.any(Uint8Array), 5)
    expect(mocks.deleteEntry).toHaveBeenCalledWith('vault', 'entry', {
      baseRevision: '7', newEntryKey: { descriptor: { keyVersion: 3 } },
      memberIndex: { descriptor: { resourceRevision: '8' } }, memberSecret: { encrypted: true },
    }, expect.any(AbortSignal))
    expect(mocks.reconcile).toHaveBeenCalledWith('vault', expect.objectContaining({
      entryId: 'entry', state: 'deleted', currentRevision: '8', memberIndexRevision: '8',
    }))
    expect(mocks.retry).toHaveBeenCalledOnce()
    expect(mocks.wipe).toHaveBeenCalledTimes(2)
  })

  it('rejects a newer canonical head before decrypting and requests Member sync', async () => {
    mocks.getEntry.mockResolvedValueOnce({ currentRevision: '8', currentKeyVersion: 2 })
    const { result } = renderHook(() => useDeleteEntry('vault'), { wrapper })
    await act(async () => { await expect(result.current.mutateAsync('entry')).rejects.toThrow('changed after Member sync') })
    expect(mocks.decrypt).not.toHaveBeenCalled()
    expect(mocks.deleteEntry).not.toHaveBeenCalled()
    expect(mocks.retry).toHaveBeenCalledOnce()
  })

  it('aborts the transport when the unlock session changes during the request', async () => {
    let signal: AbortSignal | undefined
    mocks.deleteEntry.mockImplementationOnce((_vault, _entry, _material, requestSignal: AbortSignal) => {
      signal = requestSignal
      return new Promise((_resolve, reject) => {
        signal!.addEventListener('abort', () => reject(new Error('aborted')))
      })
    })
    const { result } = renderHook(() => useDeleteEntry('vault'), { wrapper })
    let mutation: Promise<unknown>
    act(() => { mutation = result.current.mutateAsync('entry').catch((error: unknown) => error) })
    await waitFor(() => expect(signal).toBeDefined())
    await act(async () => {
      useAuthStore.setState({ memberKeyVersion: 1, privateKey: new Uint8Array(32).fill(9) })
      await mutation!
    })
    expect(signal!.aborted).toBe(true)
    expect(mocks.reconcile).not.toHaveBeenCalled()
  })

  it('does not remove the Entry locally when the server rejects the deletion', async () => {
    mocks.deleteEntry.mockRejectedValueOnce(new Error('conflict'))
    const { result } = renderHook(() => useDeleteEntry('vault'), { wrapper })
    await act(async () => { await expect(result.current.mutateAsync('entry')).rejects.toThrow('conflict') })
    expect(mocks.reconcile).not.toHaveBeenCalled()
    expect(mocks.retry).not.toHaveBeenCalled()
    expect(mocks.wipe).toHaveBeenCalledTimes(2)
  })

  it('never posts ciphertext prepared during a replaced unlock session', async () => {
    let release: (() => void) | undefined
    mocks.createMaterial.mockImplementationOnce(() => new Promise((resolve) => {
      release = () => resolve({ entryKey: {}, memberIndex: {}, memberSecret: {} })
    }))
    const { result } = renderHook(() => useDeleteEntry('vault'), { wrapper })
    let mutation: Promise<unknown>
    act(() => { mutation = result.current.mutateAsync('entry').catch((error: unknown) => error) })
    await waitFor(() => expect(release).toBeTypeOf('function'))
    useAuthStore.setState({ memberKeyVersion: 1, privateKey: new Uint8Array(32).fill(9) })
    let error: unknown
    await act(async () => { release!(); error = await mutation! })
    expect(error).toBeInstanceOf(Error)
    expect(mocks.deleteEntry).not.toHaveBeenCalled()
    expect(mocks.reconcile).not.toHaveBeenCalled()
    expect(mocks.wipe).toHaveBeenCalledTimes(2)
  })
})
