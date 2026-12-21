import { describe, expect, it, vi } from 'vitest'
const json = vi.hoisted(() => vi.fn())
const get = vi.hoisted(() => vi.fn(() => ({ json })))
vi.mock('../../../shared/api/client', () => ({ api: { get } }))
import { getAgentAuditLogs, getVaultAuditLogs } from './audit-api'

describe('audit structural projection', () => {
  it('keeps only the write-time agent name among legacy presentation fields', async () => {
    json.mockResolvedValue({ items: [{
      id: 'audit-1',
      eventType: 'credential.accessed',
      actorType: 'agent',
      userId: null,
      agentId: 'agent-1',
      vaultId: 'vault-1',
      entryId: 'entry-1',
      agentName: 'Nightly backup',
      actorName: 'MALICIOUS SERVER MEMBER',
      entryLabel: 'MALICIOUS SERVER ENTRY',
      agentReason: 'MALICIOUS SERVER REASON',
      metadata: {},
      createdAt: '2026-07-26T12:00:00Z',
    }] })
    const { items: [parsed] } = await getVaultAuditLogs('vault-1')

    expect(parsed).toHaveProperty('agentName', 'Nightly backup')
    expect(parsed).not.toHaveProperty('actorName')
    expect(parsed).not.toHaveProperty('entryLabel')
    expect(parsed).not.toHaveProperty('agentReason')
  })
})

describe('one Agent\'s log', () => {
  it('reads the Agent-scoped endpoint with only event type and dates', async () => {
    json.mockResolvedValue({ items: [], nextCursor: null })
    await getAgentAuditLogs('agent-1', { eventType: 'agent.vault-hidden', pageSize: 25 })
    const [path, options] = get.mock.calls.at(-1) as unknown as [string, { searchParams: URLSearchParams }]
    expect(path).toBe('api/agents/agent-1/audit-logs')
    expect(options.searchParams.toString()).toBe('eventType=agent.vault-hidden&pageSize=25')
  })
})
