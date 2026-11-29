import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { awaitFreshMemberSync } from './await-fresh-member-sync'
import { useMemberSyncStore } from './member-sync-store'

describe('awaitFreshMemberSync', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useMemberSyncStore.getState().clear()
  })
  afterEach(() => vi.useRealTimers())

  it('requests a sync and resolves true when a run started afterwards completes', async () => {
    const result = awaitFreshMemberSync()
    expect(useMemberSyncStore.getState().retryGeneration).toBe(1)
    useMemberSyncStore.getState().begin()
    useMemberSyncStore.getState().complete()
    await expect(result).resolves.toBe(true)
  })

  it('ignores the completion of a run that began before the request', async () => {
    useMemberSyncStore.getState().begin()
    const result = awaitFreshMemberSync(1_000)
    useMemberSyncStore.getState().complete()
    await vi.advanceTimersByTimeAsync(1_000)
    await expect(result).resolves.toBe(false)
  })

  it('resolves false when the requested run fails', async () => {
    const result = awaitFreshMemberSync()
    useMemberSyncStore.getState().begin()
    useMemberSyncStore.getState().fail()
    await expect(result).resolves.toBe(false)
  })

  it('does not treat an already completed cache state as fresh', async () => {
    useMemberSyncStore.getState().begin()
    useMemberSyncStore.getState().complete()
    const result = awaitFreshMemberSync(1_000)
    await vi.advanceTimersByTimeAsync(1_000)
    await expect(result).resolves.toBe(false)
  })

  it('keeps run counters monotonic across clear', async () => {
    useMemberSyncStore.getState().begin()
    useMemberSyncStore.getState().complete()
    const result = awaitFreshMemberSync()
    useMemberSyncStore.getState().clear()
    useMemberSyncStore.getState().begin()
    useMemberSyncStore.getState().complete()
    await expect(result).resolves.toBe(true)
  })
})
