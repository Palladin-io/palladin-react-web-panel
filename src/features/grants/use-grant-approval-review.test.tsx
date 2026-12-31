import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getEntry: vi.fn(),
  getVault: vi.fn(),
  openVaultKey: vi.fn(async () => (await import('../../test/test-keys')).freshVaultKey()),
  openMemberSecret: vi.fn(),
  openReason: vi.fn(),
  listFields: vi.fn(),
  wipe: vi.fn(),
}))

vi.mock('../vaults/api/vault-api', () => ({ getCanonicalEntry: mocks.getEntry }))
vi.mock('../vaults/sync/member-sync-api', () => ({ getEncryptedVault: mocks.getVault }))
vi.mock('../../shared/crypto/key-lifetime', async (importOriginal) => {
  const { releaseKey } = await importOriginal<typeof import('../../shared/crypto/key-lifetime')>()
  return { releaseKey: (key: Parameters<typeof releaseKey>[0]) => { mocks.wipe(key); releaseKey(key) } }
})
vi.mock('../../shared/crypto/vault-protocol', () => ({ openMemberVaultKey: mocks.openVaultKey }))
vi.mock('../../shared/crypto/entry-protocol', () => ({ openMemberSecret: mocks.openMemberSecret }))
vi.mock('@palladin/crypto', async (importOriginal) => ({
  ...await importOriginal<typeof import('@palladin/crypto')>(),
  openEncryptedReason: mocks.openReason,
  listGrantableFields: mocks.listFields,
  wipe: mocks.wipe,
}))

import { ENVELOPE_PURPOSE } from '@palladin/crypto'
import { useAuthStore } from '../auth'
import type { PendingGrant } from './api/pending-grants-api'
import { GrantReviewUnavailableError, useGrantApprovalReview } from './use-grant-approval-review'

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient({ defaultOptions: {
    queries: { retry: false },
  } })}>{children}</QueryClientProvider>
}

const grant = {
  type: 'granular',
  id: '77777777-7777-4777-8777-777777777777',
  vaultId: '22222222-2222-4222-8222-222222222222',
  entryId: '33333333-3333-4333-8333-333333333333',
  agentId: '55555555-5555-4555-8555-555555555555',
  agentSigningPublicKey: 'signing-public-key',
  agentSigningKeyVersion: 2,
  agentSigningKeyFingerprint: 'fingerprint',
  agentSigningKey: {
    signatureSuiteId: 'palladin-ed25519-mldsa65-v1', keyKind: 2, keyVersion: 2, publicKey: 'hybrid-public-key',
  },
  encryptedReason: {
    descriptor: {
      scope: {
        organizationId: '11111111-1111-4111-8111-111111111111',
        vaultId: '22222222-2222-4222-8222-222222222222',
        entryId: '33333333-3333-4333-8333-333333333333',
        agentId: '55555555-5555-4555-8555-555555555555',
        grantOrRequestId: '77777777-7777-4777-8777-777777777777',
      },
      binding: { recipientKeyVersion: 4 },
    },
  },
} as PendingGrant

describe('useGrantApprovalReview', () => {
  it.each(['future', 'full'])('does not start crypto review for unsupported approval type %s', async (type) => {
    const { result } = renderHook(() => useGrantApprovalReview({ ...grant, type: type as never }), { wrapper })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(mocks.getVault).not.toHaveBeenCalled()
    expect(mocks.openVaultKey).not.toHaveBeenCalled()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    useAuthStore.setState({ memberKeyVersion: 1, privateKey: new Uint8Array(32).fill(3) })
    mocks.getVault.mockResolvedValue({
      memberVaultKey: {},
      currentKeyEpoch: { agentMessageKeyVersion: 4 },
      vaultPrivateKeys: [{
        descriptor: { purpose: ENVELOPE_PURPOSE.agentMessagePrivateByVk, keyVersion: 4 },
      }],
    })
    mocks.getEntry.mockResolvedValue({
      organizationId: '11111111-1111-4111-8111-111111111111',
      currentRevision: '7',
      state: 'active',
      entryKey: {},
      memberSecret: {},
    })
  })


  it('leaves an unreadable reason unavailable and never opens keys for approval', async () => {
    const { result } = renderHook(() => useGrantApprovalReview({ ...grant, encryptedReason: null }), { wrapper })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error).toBeInstanceOf(GrantReviewUnavailableError)
    expect(mocks.getEntry).not.toHaveBeenCalled()
    expect(mocks.getVault).not.toHaveBeenCalled()
    expect(mocks.openVaultKey).not.toHaveBeenCalled()
    expect(mocks.openReason).not.toHaveBeenCalled()
    expect(mocks.listFields).not.toHaveBeenCalled()
  })

  it.each(['creditCard', 'bankAccount', 'mcp', 'unsupported'])('keeps a pending %s request denyable but unavailable for approval', async (entryType) => {
    mocks.openMemberSecret.mockResolvedValue({
      schemaVersion: 1,
      entryType,
      content: {},
    })
    const { result } = renderHook(() => useGrantApprovalReview(grant), { wrapper })

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error).toBeInstanceOf(GrantReviewUnavailableError)
    expect((result.current.error as GrantReviewUnavailableError).stage).toBe('preflight')
    expect(mocks.openReason).not.toHaveBeenCalled()
    expect(mocks.listFields).not.toHaveBeenCalled()
    expect(mocks.wipe).toHaveBeenCalledTimes(1)
  })

  it('refuses approval review when the grant has no current Agent signing key publication', async () => {
    const { result } = renderHook(() => useGrantApprovalReview({ ...grant, agentSigningKey: null }), { wrapper })

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect((result.current.error as GrantReviewUnavailableError).stage).toBe('preflight')
    expect(mocks.openVaultKey).not.toHaveBeenCalled()
    expect(mocks.openReason).not.toHaveBeenCalled()
  })

  it('verifies the reason with the current key publication and never accepts a frozen reason after rotation', async () => {
    mocks.openMemberSecret.mockResolvedValue({ schemaVersion: 1, entryType: 'credential', content: {} })
    mocks.openReason.mockRejectedValue(new Error('frozen Ed25519 format'))
    const { result } = renderHook(() => useGrantApprovalReview(grant), { wrapper })

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect((result.current.error as GrantReviewUnavailableError).stage).toBe('encryptedReason')
    const agentSigning = mocks.openReason.mock.calls[0]?.[3] as Record<string, unknown>
    expect(agentSigning.current).toEqual(grant.agentSigningKey)
    expect(agentSigning).not.toHaveProperty('acceptFrozenAfterRotation')
    expect(mocks.listFields).not.toHaveBeenCalled()
  })
})
