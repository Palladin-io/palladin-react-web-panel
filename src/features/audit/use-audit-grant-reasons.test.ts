import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { AuditLogItem } from './api/audit-api'
import { useAuditGrantReasons } from './use-audit-grant-reasons'

const metadata = vi.hoisted(() => vi.fn())
vi.mock('../grants', () => ({
  grantHistoryCoordinateKey: (coordinate: unknown) => JSON.stringify(coordinate),
  useGrantHistoryMetadata: metadata,
}))

function row(overrides: Partial<AuditLogItem>): AuditLogItem {
  return {
    id: 'log', eventType: 'grant.requested', actorType: 'agent', agentId: 'agent-1', vaultId: 'vault-1',
    entryId: 'entry-1', metadata: { grantId: 'grant-1' }, createdAt: '2026-11-20T10:00:00Z', ...overrides,
  }
}

describe('useAuditGrantReasons', () => {
  it('binds each reason to its exact grant, Vault, Entry and Agent', () => {
    const granular = row({})
    const full = row({ id: 'full', eventType: 'credential.accessed', metadata: { grantId: 'grant-2', grantType: 'Full' } })
    const reasons = new Map([
      [JSON.stringify({ type: 'grant_approved', grantId: 'grant-1', vaultId: 'vault-1', entryId: 'entry-1', agentId: 'agent-1' }), { reason: 'Rotate keys' }],
      [JSON.stringify({ type: 'grant_approved', grantId: 'grant-2', vaultId: 'vault-1', entryId: null, agentId: 'agent-1' }), { reason: 'Deploy' }],
    ])
    metadata.mockReturnValue(reasons)

    const { result } = renderHook(() => useAuditGrantReasons([granular, full]))

    expect(result.current(granular)).toBe('Rotate keys')
    expect(result.current(full)).toBe('Deploy')
    expect(result.current(row({ agentId: 'agent-2' }))).toBeUndefined()
  })

  it('asks for no reason on events whose grant carries none', () => {
    metadata.mockReturnValue(new Map())
    renderHook(() => useAuditGrantReasons([
      row({ eventType: 'grant.revoked' }),
      row({ metadata: {} }),
      row({ vaultId: null }),
    ]))
    expect(metadata).toHaveBeenLastCalledWith([])
  })
})
