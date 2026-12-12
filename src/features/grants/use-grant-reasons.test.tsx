import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { grantReasonCoordinateKey } from './grant-reason-coordinate'
import { useGrantReasons, type GrantReasonSource } from './use-grant-reasons'

const mocks = vi.hoisted(() => ({
  openReason: vi.fn(),
  getVault: vi.fn(),
  openVaultKey: vi.fn(),
  sessionKey: new Uint8Array(32).fill(7),
}))
vi.mock('@palladin/crypto', async (importOriginal) => ({
  ...await importOriginal<typeof import('@palladin/crypto')>(),
  openEncryptedReason: mocks.openReason,
}))
vi.mock('../../shared/crypto/vault-protocol', () => ({ openMemberVaultKey: mocks.openVaultKey }))
vi.mock('../vaults/sync/member-sync-api', () => ({ getEncryptedVault: mocks.getVault }))
vi.mock('../auth', () => {
  const state = { privateKey: mocks.sessionKey }
  const useAuthStore = Object.assign(
    (selector: (value: typeof state) => unknown) => selector(state),
    { getState: () => state },
  )
  return { useAuthStore, memberKeyFor: (key: Uint8Array) => ({ keySuiteId: 'palladin-xwing-v1', privateKey: key }) }
})

const agentSigningKey = {
  signatureSuiteId: 'palladin-ed25519-mldsa65-v1', keyKind: 2, keyVersion: 2, publicKey: 'synthetic-hybrid-key',
}
const grant: GrantReasonSource = {
  id: 'g1', vaultId: 'v1', entryId: 'e1', agentId: 'a1',
  encryptedReason: { descriptor: { resourceRevision: '1' } } as GrantReasonSource['encryptedReason'],
  agentSigningPublicKey: 'synthetic-ed25519-key',
  agentSigningKeyVersion: 1,
  agentSigningKeyFingerprint: 'synthetic-fingerprint',
  agentSigningKey,
}

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  mocks.openReason.mockReset().mockResolvedValue('Synthetic login test')
  mocks.getVault.mockReset().mockResolvedValue({
    organizationId: 'org-1', vaultPrivateKeys: [], vaultAgentMessageKeySuiteId: 'palladin-xwing-v1',
  })
  mocks.openVaultKey.mockReset().mockResolvedValue(new Uint8Array(32))
})

describe('useGrantReasons', () => {
  it('verifies a reason against the Agent current signing key publication', async () => {
    const { result } = renderHook(() => useGrantReasons([grant]), { wrapper })
    await waitFor(() => expect(result.current.get(grantReasonCoordinateKey(grant))).toBe('Synthetic login test'))
    expect(mocks.openReason.mock.calls[0][3]).toMatchObject({ current: agentSigningKey })
  })

  it('shows no reason when the Agent signing key publication is missing', async () => {
    const withoutPublication = { ...grant, agentSigningKey: null }
    const { result } = renderHook(() => useGrantReasons([withoutPublication]), { wrapper })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(result.current.size).toBe(0)
    expect(mocks.getVault).not.toHaveBeenCalled()
    expect(mocks.openReason).not.toHaveBeenCalled()
  })
})
