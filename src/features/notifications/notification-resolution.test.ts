import { describe, expect, it } from 'vitest'
import type { Agent } from '../agents'
import type { DecryptedMemberVault } from '../vaults/sync/member-sync-store'
import type { NotificationItem } from './notifications-api'
import { notificationCardPresentation } from './notification-presentation'
import { notificationDeepLink, resolveNotificationItem } from './notification-resolution'

const vaultId = '11112233-4455-4677-8899-aabbccddeeff'
const entryId = '22222233-4455-4677-8899-aabbccddeeff'
const agentId = '33332233-4455-4677-8899-aabbccddeeff'

const item: NotificationItem = {
  id: 'notification', type: 'grant_pending', category: 'actionRequired', titleKey: 'ignored',
  metadata: { vaultId, entryId, agentId, grantId: 'grant' },
  occurredAt: '2026-07-26T12:00:00Z', readAt: null, actionState: 'pending',
}

describe('notification local resolution', () => {
  it('adds presentation only from unlocked MemberIndex and the authorized Agent cache', () => {
    const vault = {
      vaultId,
      metadata: { name: 'Production' },
      entries: new Map([[entryId, {
        entryId, corrupt: false, payload: { memberLabel: 'GitHub', entryType: 0, searchFields: [] },
      }]]),
    } as unknown as DecryptedMemberVault
    const agent = {
      agentId, name: 'Deploy Bot', type: 'codex', lastHostname: 'runner.local', lastIp: '127.0.0.1',
      iconKey: 'robot',
    } as Agent

    expect(resolveNotificationItem(item, {
      vaults: new Map([[vaultId, vault]]), agents: new Map([[agentId, agent]]),
    }).metadata).toEqual(expect.objectContaining({
      vaultName: 'Production', entryLabel: 'GitHub', agentName: 'Deploy Bot',
      agentType: 'codex', host: 'runner.local', ip: '127.0.0.1',
    }))
  })

  it.each(['unsupported', 'creditCard'])('marks a request for an Entry of type %s', (entryType) => {
    const vault = { vaultId, entries: new Map([[entryId, { entryId, corrupt: false,
      payload: { memberLabel: 'Future', entryType } }]]) } as unknown as DecryptedMemberVault
    const resolved = resolveNotificationItem(item, { vaults: new Map([[vaultId, vault]]), agents: new Map() })
    expect(notificationCardPresentation(resolved).rows).toContainEqual({
      labelKey: 'notifications.card.rowEntry', value: expect.objectContaining({ entry: 'Future', typeLabelKey: `entries.type.${entryType}` }) })
  })

  it('takes the agent icon colour from the current Agent, dropping a stale metadata colour', () => {
    const stale = { ...item, metadata: { ...item.metadata, agentIconColor: '#A78BFA' } }
    const withColor = { agentId, name: 'Deploy Bot', iconKey: 'cloud', iconColor: '#60A5FA' } as Agent
    const withoutColor = { agentId, name: 'Deploy Bot', iconKey: 'cloud', iconColor: null } as Agent

    expect(resolveNotificationItem(stale, { vaults: new Map(), agents: new Map([[agentId, withColor]]) })
      .metadata.agentIconColor).toBe('#60A5FA')
    expect(resolveNotificationItem(stale, { vaults: new Map(), agents: new Map([[agentId, withoutColor]]) })
      .metadata).not.toHaveProperty('agentIconColor')
  })

  it('keeps missing/deleted references opaque and derives only internal routes', () => {
    const unresolved = resolveNotificationItem(item, { vaults: new Map(), agents: new Map() })
    expect(unresolved.metadata).not.toHaveProperty('vaultName')
    expect(notificationDeepLink(unresolved)).toEqual({
      to: '/vaults/$vaultId', params: { vaultId }, search: { tab: 'agents', grant: 'grant' },
    })
    expect(notificationDeepLink({ ...item, type: 'future', metadata: {} })).toBeNull()
  })

  it('resolves the approver of an approved agent from the authorized Agent cache', () => {
    const agent = {
      agentId,
      name: 'Deploy Bot',
      enrolledByName: 'Patryk R.',
    } as Agent
    const approved = {
      ...item,
      type: 'agent_approved',
      category: 'update' as const,
      metadata: { agentId },
      actionState: null,
    }

    expect(resolveNotificationItem(approved, {
      vaults: new Map(),
      agents: new Map([[agentId, agent]]),
    }).metadata.actorName).toBe('Patryk R.')
  })

  it('links the Entry and shows its login only while this device knows it', () => {
    const vault = { vaultId, metadata: { name: 'Production' }, entries: new Map([[entryId, {
      entryId, corrupt: false, payload: { memberLabel: 'GitHub', entryType: 'credential', username: 'deploy' },
    }]]) } as unknown as DecryptedMemberVault
    const rows = (vaults: Map<string, DecryptedMemberVault>) =>
      notificationCardPresentation(resolveNotificationItem(item, { vaults, agents: new Map() })).rows.map((row) => row.value)
    expect(rows(new Map([[vaultId, vault]])).slice(0, 2)).toEqual([
      { kind: 'entry', entry: 'GitHub', vault: 'Production', link: { vaultId, entryId } }, { kind: 'text', text: 'deploy' },
    ])
    expect(rows(new Map()).slice(0, 2)).toEqual([{ kind: 'entry', entry: '—', vault: null }, { kind: 'text', text: '—' }])
  })

  it('names who deactivated an Agent', () => {
    const agent = { agentId, name: 'Deploy Bot', deactivatedByName: 'Anna K.' } as Agent
    expect(resolveNotificationItem({ ...item, type: 'agent_deactivated', metadata: { agentId } }, {
      vaults: new Map(), agents: new Map([[agentId, agent]]),
    }).metadata.actorName).toBe('Anna K.')
  })

  it('restores the connection details of a pending Agent and links it, without its public key', () => {
    const pending = {
      ...item,
      type: 'agent_pending',
      metadata: { agentId, agentType: 'Unknown' },
    }
    const agent = {
      agentId,
      publicKeyPrefix: 'ABCDEFGH',
      publicKeySuffix: '12345678',
      lastHostname: 'Patryks-Mac-Studio.local',
      lastIp: '127.0.0.1',
    } as Agent

    const resolved = resolveNotificationItem(pending, {
      vaults: new Map(),
      agents: new Map([[agentId, agent]]),
    })

    expect(resolved.metadata).toEqual(expect.objectContaining({
      agentLinkId: agentId,
      host: 'Patryks-Mac-Studio.local',
      ip: '127.0.0.1',
      agentType: 'Unknown',
    }))
    const rows = notificationCardPresentation(resolved).rows
    expect(rows.map((row) => row.value)).toEqual([
      { kind: 'agent', name: null, linkId: agentId },
      { kind: 'text', text: 'Unknown' },
      { kind: 'text', text: 'Patryks-Mac-Studio.local' },
      { kind: 'text', text: '127.0.0.1' },
    ])
    expect(JSON.stringify(rows)).not.toContain('ABCDEFGH')
  })
})

describe('grant notification destinations', () => {
  it.each(['grant_approved', 'grant_denied', 'grant_revoked'])('selects the original %s grant in the Vault Agents tab', (type) => {
    expect(notificationDeepLink({ ...item, type })).toEqual({
      to: '/vaults/$vaultId', params: { vaultId }, search: { tab: 'agents', grant: 'grant' },
    })
  })
  it('falls back to the Vault when an older notification has no grant ID', () => {
    expect(notificationDeepLink({ ...item, metadata: { vaultId } })).toEqual({
      to: '/vaults/$vaultId', params: { vaultId }, search: { tab: 'agents' },
    })
  })
})
