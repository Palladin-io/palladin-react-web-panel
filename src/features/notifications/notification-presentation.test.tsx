import { describe, expect, it } from 'vitest'
import type { NotificationItem } from './notifications-api'
import { notificationCardPresentation } from './notification-presentation'

function makeItem(overrides: Partial<NotificationItem>): NotificationItem {
  return {
    id: 'n',
    type: 'grant_pending',
    category: 'actionRequired',
    titleKey: 'notifications.grantPending.title',
    metadata: {},
    occurredAt: '2026-06-15T10:00:00Z',
    readAt: null,
    actionState: 'pending',
    ...overrides,
  }
}

describe('notificationCardPresentation', () => {
  it('builds a grant_pending card with agent avatar + entry/methods/reason rows', () => {
    const card = notificationCardPresentation(
      makeItem({
        type: 'grant_pending',
        metadata: {
          agentName: 'Deploy Bot',
          agentId: 'a-77',
          agentIconKey: 'smart_toy',
          entryLabel: 'GitHub Token',
          vaultName: 'Production',
          methods: 'Get, Inject, Hermes',
          reason: 'deploy pipeline',
        },
      }),
    )

    expect(card.header.kind).toBe('agent')
    // Avatar gets the real agentId (deterministic colour) + iconKey, like the
    // Agents list.
    if (card.header.kind === 'agent') {
      expect(card.header.agentId).toBe('a-77')
      expect(card.header.agentIconKey).toBe('smart_toy')
    }
    // Title = type name; agent name moves to the subtitle.
    expect(card.titleKey).toBe('notifications.type.grantPending')
    expect(card.subtitleKey).toBe('notifications.sub.grantPending')
    expect(card.subtitleAgent).toBe('Deploy Bot')
    expect(card.rows.map((r) => r.labelKey)).toEqual([
      'notifications.card.rowEntry',
      'notifications.card.rowUsername',
      'notifications.card.rowMethods',
      'notifications.card.rowReason',
    ])
    expect(card.rows[0].value).toEqual({
      kind: 'entry', entry: 'GitHub Token', vault: 'Production',
    })
    expect(card.rows[2].value).toEqual({ kind: 'i18nList', keys: [
      'grants.methods.injectLabel', 'grants.methods.hermesLabel', 'grants.methods.getLabel',
    ] })
    expect(card.rows[3].value).toEqual({ kind: 'text', text: 'deploy pipeline' })
  })

  it('uses a red alert glyph + type title for credential_stale', () => {
    const card = notificationCardPresentation(
      makeItem({
        type: 'credential_stale',
        category: 'actionRequired',
        metadata: { agentName: 'Billing Bot', entryLabel: 'Stripe API' },
      }),
    )

    expect(card.header).toEqual({ kind: 'glyph', glyph: 'error', tone: 'red' })
    expect(card.titleKey).toBe('notifications.type.credentialStale')
    expect(card.subtitleAgent).toBe('Billing Bot')
  })

  it('never carries a live status pill — the card is an immutable log', () => {
    // No presentation exposes a `pill`: title + copy describe the event, not the
    // resource's current state.
    const types = [
      'agent_pending',
      'grant_pending',
      'credential_stale',
      'grant_approved',
      'grant_denied',
      'grant_revoked',
      'agent_approved',
      'something_new',
    ]
    for (const type of types) {
      const card = notificationCardPresentation(makeItem({ type }))
      expect(card).not.toHaveProperty('pill')
    }
  })

  it('models the entry row as a bold entry + vault suffix', () => {
    const card = notificationCardPresentation(
      makeItem({ metadata: { entryLabel: 'AWS Key', vaultName: 'Infra' } }),
    )
    expect(card.rows[0].value).toEqual({ kind: 'entry', entry: 'AWS Key', vault: 'Infra' })
  })

  it('falls back to a generic card for an unknown future type', () => {
    const card = notificationCardPresentation(
      makeItem({ type: 'something_new', titleKey: 'x.y' }),
    )
    expect(card.header).toEqual({ kind: 'glyph', glyph: 'notifications', tone: 'grey' })
    expect(card.rows).toHaveLength(0)
  })

  it.each([
    ['grant_pending', ['card.rowEntry', 'card.rowUsername', 'card.rowMethods', 'card.rowReason']],
    ['grant_approved', ['card.rowEntry', 'card.rowMethods', 'card.rowReason', 'card.rowBy']],
    ['grant_denied', ['card.rowEntry', 'card.rowMethods', 'card.rowReason', 'card.rowBy']],
    ['grant_revoked', ['card.rowEntry', 'card.rowUsername', 'card.rowReason', 'card.rowBy']],
    ['agent_pending', ['card.rowAgent', 'card.rowType', 'card.rowHost', 'card.rowIp']],
    ['agent_approved', ['card.rowAgent', 'card.rowType', 'card.rowHostIp', 'card.rowBy']],
    ['agent_deactivated', ['card.rowAgent', 'card.rowType', 'card.rowHostIp', 'card.rowBy']],
    ['credential_stale', ['card.rowEntry', 'card.rowUsername', 'card.rowReason', 'card.rowHostIp']],
    ['submission_pending', ['card.rowEntry', 'card.rowSubmissionKind', 'card.rowType', 'card.rowWebsite']],
    ['submission_resolved', ['card.rowEntry', 'card.rowSubmissionKind', 'card.rowType', 'card.rowWebsite']],
    ['submission_approved', ['card.rowEntry', 'card.rowSubmissionKind', 'card.rowWebsite', 'card.rowBy']],
    ['submission_denied', ['card.rowEntry', 'card.rowSubmissionKind', 'card.rowWebsite', 'card.rowBy']],
    ['entry_share_received', ['card.rowEntry', 'card.rowUsername', 'card.rowVault', 'card.rowReceivedAt']],
    ['mcp_access_pending', ['card.rowMcpServer', 'card.rowMcpHost', 'card.rowMcpScope', 'card.rowReason']],
    ['mcp_submission_pending', ['card.rowMcpServer', 'card.rowMcpHost', 'card.rowMcpTools', 'card.rowVault']],
    ['mcp_catalog_pending', ['card.rowMcpServer', 'card.rowMcpHost', 'card.rowMcpChanges', 'card.rowVault']],
    ['mcp_reconnect_required', ['card.rowMcpServer', 'card.rowMcpHost', 'card.rowMcpStatus', 'card.rowVault']],
    ['mcp_reconnected', ['card.rowMcpServer', 'card.rowMcpHost', 'card.rowMcpStatus', 'card.rowVault']],
  ])('%s has exactly four fixed rows and never falls back to an ID', (type, labels) => {
    const id = '11112233-4455-4677-8899-aabbccddeeff'
    const card = notificationCardPresentation(makeItem({ type, metadata: {
      agentId: id, vaultId: id, entryId: id, shareId: id, submissionId: id, decidedBy: id, grantId: id,
    } }))
    expect(card.rows.map((row) => row.labelKey.replace('notifications.', ''))).toEqual(labels)
    expect(JSON.stringify(card.rows)).not.toMatch(/11112233|ddeeff/)
    expect(card.subtitleAgent).toBeNull()
  })

  it('keeps the whole host behind the shortened "host · ip" value', () => {
    const card = notificationCardPresentation(makeItem({ type: 'agent_approved', metadata: {
      agentType: 'codex', host: 'build-server-eu-west-1.internal', ip: '10.0.0.5',
    } }))
    expect(card.rows[1].value).toEqual({ kind: 'i18n', key: 'agents.typeCodex' })
    expect(card.rows[2].value).toEqual({
      kind: 'text', text: 'build-server…internal · 10.0.0.5', full: 'build-server-eu-west-1.internal · 10.0.0.5',
    })
  })

  it.each([
    ['login_rejected', 'notifications.failure.loginRejected'],
    ['auth_failed', 'notifications.failure.authFailed'],
    ['manual', 'notifications.failure.manual'],
  ])('explains the failure %s in words', (errorHint, key) => {
    const card = notificationCardPresentation(makeItem({ type: 'credential_stale', metadata: { errorHint } }))
    expect(card.rows[2].value).toEqual({ kind: 'i18n', key })
  })

  it('shows no raw code for an unknown failure', () => {
    const card = notificationCardPresentation(makeItem({ type: 'credential_stale', metadata: { errorHint: 'E_42' } }))
    expect(card.rows[2].value).toEqual({ kind: 'text', text: '—' })
  })

  it('grant_approved shows immutable Entry · Methods · Reason · By (no mutable access counter)', () => {
    const card = notificationCardPresentation(
      makeItem({
        type: 'grant_approved',
        category: 'update',
        metadata: {
          entryLabel: 'AWS Key',
          methods: 'get, inject',
          reason: 'CI deploy',
          actorName: 'Patryk R.',
        },
      }),
    )
    expect(card.rows.map((r) => r.labelKey)).toEqual([
      'notifications.card.rowEntry',
      'notifications.card.rowMethods',
      'notifications.card.rowReason',
      'notifications.card.rowBy',
    ])
    expect(card.rows[2].value).toEqual({ kind: 'text', text: 'CI deploy' })
    expect(card.rows[3].value).toEqual({ kind: 'text', text: 'Patryk R.' })

    // Reason falls back to em-dash when absent
    const noReason = notificationCardPresentation(
      makeItem({ type: 'grant_approved', category: 'update', metadata: { entryLabel: 'AWS Key' } }),
    )
    expect(noReason.rows[2].value).toEqual({ kind: 'text', text: '—' })
  })

  it('renders agent_approved as an informational card with an agent header', () => {
    const card = notificationCardPresentation(
      makeItem({
        type: 'agent_approved',
        category: 'update',
        metadata: { agentName: 'CI Runner', agentId: 'a-9', actorName: 'Patryk R.' },
      }),
    )
    expect(card.header.kind).toBe('agent')
  })

  it('degrades agent_pending gracefully when metadata is empty', () => {
    const card = notificationCardPresentation(
      makeItem({ type: 'agent_pending', category: 'actionRequired', metadata: {} }),
    )
    // Still the fixed rows (all em-dash) — never collapses.
    expect(card.rows).toHaveLength(4)
    expect(card.rows[0].value).toEqual({ kind: 'agent', name: null, linkId: null })
    expect(card.rows.slice(1).every((r) => r.value.kind === 'text' && r.value.text === '—')).toBe(true)
    // No agent name → null subtitleAgent + the "Unknown agent" fallback key the
    // card resolves into the subtitle (title stays the localized type name).
    expect(card.titleKey).toBe('notifications.type.agentPending')
    expect(card.subtitleAgent).toBeNull()
    expect(card.subtitleAgentFallbackKey).toBe('grants.unknownAgent')
  })

  it('presents a pending key rotation with the removed principals, Vaults and ready count', () => {
    const card = notificationCardPresentation(makeItem({
      type: 'key_rotation_required',
      metadata: { removed: 'Build bot', vaults: 'Team, Production', ready: '2' },
    }))
    expect(card.titleKey).toBe('rotation.recommended')
    expect(card.subtitleKey).toBe('rotation.card.readyMany')
    expect(card.subtitleAgent).toBe('2')
    expect(card.rows.map((row) => row.labelKey)).toEqual(['rotation.reason', 'rotation.card.vaults', 'rotation.card.readyCount', 'rotation.card.tip'])
  })

  it('names who a finished own part is waiting for', () => {
    const card = notificationCardPresentation(makeItem({
      type: 'key_rotation_required', metadata: { removed: 'Build bot', vaults: '', ready: '0', waitingFor: 'Piotr Nowak' },
    }))
    expect(card.subtitleKey).toBe('rotation.card.waiting')
    expect(card.rows.map((row) => row.labelKey)).toEqual(['rotation.reason', 'rotation.card.vaults', 'rotation.card.readyCount', 'rotation.card.waitingFor'])
  })

  it('presents a completed key rotation without the batching tip', () => {
    const card = notificationCardPresentation(makeItem({
      type: 'key_rotation_completed', category: 'update', metadata: { vaults: 'Team', startedAt: '2026-06-14T10:00:00Z' },
    }))
    expect(card.titleKey).toBe('rotation.card.doneTitle')
    expect(card.subtitleKey).toBe('rotation.allDone')
    expect(card.rows).toEqual([
      { labelKey: 'rotation.reason', value: { kind: 'text', text: '—' } },
      { labelKey: 'rotation.card.vaults', value: { kind: 'text', text: 'Team' } },
      { labelKey: 'rotation.card.started', value: { kind: 'date', iso: '2026-06-14T10:00:00Z' } },
      { labelKey: 'rotation.card.finished', value: { kind: 'date', iso: '2026-06-15T10:00:00Z' } },
    ])
  })
})
