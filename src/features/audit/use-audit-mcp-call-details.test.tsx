import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { AuditLogItem } from './api/audit-api'
import { useAuditMcpCallDetails } from './use-audit-mcp-call-details'

const mocks = vi.hoisted(() => ({
  openDetails: vi.fn(),
  getVault: vi.fn(),
  grants: vi.fn(),
  openVaultKey: vi.fn(),
  sessionKey: new Uint8Array(32).fill(7),
}))
vi.mock('@palladin/crypto', async (importOriginal) => ({
  ...await importOriginal<typeof import('@palladin/crypto')>(),
  openMcpCallDetails: mocks.openDetails,
}))
vi.mock('../../shared/crypto/vault-protocol', () => ({ openMemberVaultKey: mocks.openVaultKey }))
vi.mock('../vaults/sync/member-sync-api', () => ({ getEncryptedVault: mocks.getVault }))
vi.mock('../grants', () => ({ collectWantedGrants: mocks.grants }))
vi.mock('../auth', () => {
  const state = { privateKey: mocks.sessionKey, cryptoSessionGeneration: 1 }
  const useAuthStore = Object.assign(
    (selector: (value: typeof state) => unknown) => selector(state),
    { getState: () => state },
  )
  return { useAuthStore, memberKeyFor: (key: Uint8Array) => ({ keySuiteId: 'palladin-xwing-v1', privateKey: key }) }
})

const agentSigningKey = { signatureSuiteId: 'palladin-ed25519-mldsa65-v1', keyKind: 2, keyVersion: 2, publicKey: 'synthetic-hybrid-key' }
const envelope = { descriptor: { binding: { eventId: 'event-1' } } } as unknown as NonNullable<AuditLogItem['encryptedDetails']>
const row: AuditLogItem = {
  id: 'log-1', eventType: 'mcp.tool-called', actorType: 'agent', createdAt: '2026-12-29T10:00:00Z',
  vaultId: 'v1', entryId: 'e1', agentId: 'a1',
  metadata: { grantId: 'g1', toolRef: 'ref-1', eventId: 'event-1' },
  encryptedDetails: envelope,
}
const opened = { tool: 'exec', arguments: { command: 'synthetic query' }, truncated: false }

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  mocks.getVault.mockReset().mockResolvedValue({
    organizationId: 'org-1', memberVaultKey: {}, vaultPrivateKeys: [], vaultAgentMessageKeySuiteId: 'palladin-xwing-v1',
  })
  mocks.grants.mockReset().mockResolvedValue([{ id: 'g1', agentId: 'a1', agentSigningKey }])
  mocks.openVaultKey.mockReset().mockResolvedValue({ free: vi.fn() })
  // Stands in for the core: the envelope opens only for the event it was sealed for.
  mocks.openDetails.mockReset().mockImplementation((sealed: typeof envelope, _keys, _vaultKey, _signing, expected: { eventId: string }) => {
    if ((sealed as unknown as { descriptor: { binding: { eventId: string } } }).descriptor.binding.eventId !== expected.eventId) throw new Error('binding')
    return opened
  })
})

describe('useAuditMcpCallDetails', () => {
  it('opens details against the row, the Vault and the grant Agent key', async () => {
    const { result } = renderHook(() => useAuditMcpCallDetails([row]), { wrapper })
    await waitFor(() => expect(result.current(row)).toEqual({ status: 'opened', details: opened }))
    const [sealed, , , signing, expected] = mocks.openDetails.mock.calls[0]
    expect(sealed).toBe(envelope)
    expect(signing).toBe(agentSigningKey)
    expect(expected).toEqual({
      organizationId: 'org-1', vaultId: 'v1', entryId: 'e1', grantId: 'g1', agentId: 'a1', eventId: 'event-1', toolRef: 'ref-1',
      vaultAgentMessageKeySuiteId: 'palladin-xwing-v1',
    })
  })

  it('looks grants up per Agent so a refused lookup affects only that Agent\'s rows', async () => {
    const otherAgent = { ...row, id: 'log-3', agentId: 'a9', metadata: { ...row.metadata, grantId: 'g9' } }
    mocks.grants.mockImplementation(async (_vaultId: string, _ids: ReadonlySet<string>, agentId: string) => {
      if (agentId === 'a9') throw new Error('403')
      return [{ id: 'g1', agentId: 'a1', agentSigningKey }]
    })
    const { result } = renderHook(() => useAuditMcpCallDetails([row, otherAgent]), { wrapper })
    await waitFor(() => expect(result.current(row)).toEqual({ status: 'opened', details: opened }))
    expect(result.current(otherAgent)).toEqual({ status: 'unavailable' })
    expect(mocks.grants).toHaveBeenCalledWith('v1', new Set(['g1']), 'a1')
  })

  it('marks details sealed for another event unavailable', async () => {
    const other = { ...row, id: 'log-2', metadata: { ...row.metadata, eventId: 'event-2' } }
    const { result } = renderHook(() => useAuditMcpCallDetails([other]), { wrapper })
    await waitFor(() => expect(result.current(other)).toEqual({ status: 'unavailable' }))
  })

  it('never verifies with the signing key of a grant held by another Agent', async () => {
    mocks.grants.mockResolvedValue([{ id: 'g1', agentId: 'a2', agentSigningKey }])
    const { result } = renderHook(() => useAuditMcpCallDetails([row]), { wrapper })
    await waitFor(() => expect(result.current(row)).toEqual({ status: 'unavailable' }))
    expect(mocks.openDetails).not.toHaveBeenCalled()
  })

  it('marks a row without its event coordinates unavailable without opening anything', async () => {
    const incomplete = { ...row, metadata: { grantId: 'g1', toolRef: 'ref-1' } }
    const { result } = renderHook(() => useAuditMcpCallDetails([incomplete]), { wrapper })
    expect(result.current(incomplete)).toEqual({ status: 'unavailable' })
    expect(mocks.getVault).not.toHaveBeenCalled()
  })

  it('has no details for a row without an envelope', () => {
    const plain = { ...row, encryptedDetails: null }
    const { result } = renderHook(() => useAuditMcpCallDetails([plain]), { wrapper })
    expect(result.current(plain)).toBeUndefined()
    expect(mocks.getVault).not.toHaveBeenCalled()
  })
})
