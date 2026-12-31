import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { describe, expect, it, vi } from 'vitest'
import { NotificationCard } from './notification-card'
import { showNotificationToast } from './notification-toast'
import { notificationOpenTarget, notificationDeepLink, resolveNotificationItem } from './notification-resolution'
import type { Agent } from '../agents'
import type { DecryptedMemberVault } from '../vaults/sync/member-sync-store'
import type { NotificationItem } from './notifications-api'
import { parseNotificationPayload, sanitizeNotificationMetadata } from './notification-types'

vi.mock('sonner', () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params, children }: { to: string; params: Record<string, string>; children: ReactNode }) =>
    <a href={Object.entries(params).reduce((path, [key, value]) => path.replace(`$${key}`, value), to)}>{children}</a>,
}))

const submissionId = '0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d'
const agentId = '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b'

const pending: NotificationItem = {
  id: 'n1', type: 'submission_pending', category: 'actionRequired', titleKey: 'ignored',
  metadata: { submissionId }, occurredAt: '2026-10-29T08:00:00Z', readAt: null, actionState: 'pending',
}

describe('agent submission notifications', () => {
  it('keeps only the opaque submission reference from the wire', () => {
    expect(sanitizeNotificationMetadata({ submissionId, agentName: 'spoofed', host: 'evil' })).toEqual({ submissionId })
    expect(sanitizeNotificationMetadata({ submissionId: '../../vaults' })).toEqual({})
  })

  it('resolves the card from the authorized submissions list and localises it', () => {
    const resolved = resolveNotificationItem(pending, {
      vaults: new Map(), agents: new Map(),
      submissions: new Map([[submissionId, {
        agentId, agentName: 'Deploy Bot', submissionKind: 2, entryType: 1, target: {}, site: 'github.com', label: 'GitHub deploy',
      }]]),
    })
    render(<NotificationCard item={resolved} />)
    expect(screen.getByText('Agent submission')).toBeInTheDocument()
    expect(screen.getByText('Deploy Bot proposed a secret')).toBeInTheDocument()
    expect(screen.getByText('Password update')).toBeInTheDocument()
    expect(screen.getByText('Credential')).toBeInTheDocument()
    expect(screen.getByText('GitHub deploy')).toBeInTheDocument()
    expect(screen.getByText('github.com')).toBeInTheDocument()
    expect(screen.queryByText('0d0d0d0d…0d0d0d')).not.toBeInTheDocument()
  })

  it('renders an unresolved card with neutral placeholders instead of hiding it', () => {
    render(<NotificationCard item={pending} />)
    expect(screen.getByText('Agent submission')).toBeInTheDocument()
    expect(screen.getAllByText('—')).toHaveLength(4)
  })

  it('opens the review in the Inbox from toasts and keeps the card actions on the card', () => {
    expect(notificationDeepLink(pending)).toBeNull()
    expect(notificationDeepLink({ ...pending, type: 'submission_resolved' })).toBeNull()
    const payload = parseNotificationPayload({
      subjectId: submissionId, type: 'submission_pending', category: 'actionRequired',
      metadata: { submissionId }, occurredAt: '2026-10-29T08:00:00Z',
    })!
    expect(notificationOpenTarget(payload)).toEqual({ to: '/inbox', search: { review: submissionId } })
    expect(notificationOpenTarget({ ...payload, data: {} })).toEqual({ to: '/inbox', search: { review: submissionId } })
    expect(notificationOpenTarget({ ...payload, type: 'grant_pending' })).toEqual({ to: '/inbox' })
  })

  describe('after a decision', () => {
    const vaultId = '11112233-4455-4677-8899-aabbccddeeff'
    const entryId = '22222233-4455-4677-8899-aabbccddeeff'
    const decidedBy = '33332233-4455-4677-8899-aabbccddeeff'
    const agents = new Map([[agentId, { agentId, name: 'Deploy Bot' } as Agent]])
    const vaults = new Map([[vaultId, { vaultId, metadata: { name: 'Production' }, entries: new Map([[entryId, {
      entryId, corrupt: false, payload: { memberLabel: 'GitHub', entryType: 'credential', urlDomain: 'github.com' },
    }]]) } as unknown as DecryptedMemberVault]])
    const decided = (type: string, extra: Record<string, string> = {}): NotificationItem => ({
      ...pending, type, category: 'update', actionState: null,
      metadata: sanitizeNotificationMetadata({ submissionId, agentId, submissionKind: '1', decidedBy, ...extra }),
    })

    it('shows an approved submission with its Entry, website and the person who decided', () => {
      const item = resolveNotificationItem(decided('submission_approved', { vaultId, entryId }), {
        vaults, agents, memberNames: { [decidedBy]: 'Anna Kowalska' },
      })
      render(<NotificationCard item={item} />)
      expect(screen.getByRole('article', { name: 'Submission approved' })).toBeInTheDocument()
      expect(screen.getByText('Anna Kowalska')).toBeInTheDocument()
      expect(screen.getByText('github.com')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Deploy Bot' })).toHaveAttribute('href', `/agents/${agentId}`)
      expect(screen.getByRole('link', { name: 'GitHub' })).toHaveAttribute('href', `/vaults/${vaultId}/entries/${entryId}`)
      expect(notificationDeepLink(item)).toEqual({ to: '/vaults/$vaultId/entries/$entryId', params: { vaultId, entryId } })
      cleanup()
    })

    it('shows a denied submission from its readable payload and dashes once it is gone', () => {
      const trashed = new Map([[submissionId, {
        agentId, agentName: 'Deploy Bot', submissionKind: 1, entryType: 1, target: {}, site: 'db.example.com', label: 'Database',
      }]])
      const item = decided('submission_denied')
      const { rerender } = render(<NotificationCard item={resolveNotificationItem(item, {
        vaults, agents, submissions: trashed, memberNames: { [decidedBy]: 'Anna Kowalska' },
      })} />)
      expect(screen.getByRole('article', { name: 'Submission denied' })).toBeInTheDocument()
      for (const value of ['Database', 'db.example.com', 'Anna Kowalska']) expect(screen.getByText(value)).toBeInTheDocument()

      rerender(<NotificationCard item={resolveNotificationItem(item, { vaults, agents: new Map() })} />)
      expect(screen.getAllByText('—')).toHaveLength(3)
      expect(screen.queryByRole('link')).not.toBeInTheDocument()
      expect(screen.getByRole('article').textContent).not.toMatch(/33332233|0b0b0b0b|0d0d0d0d/)
      expect(notificationDeepLink(item)).toBeNull()
      cleanup()
    })

    it('takes no name, host or link from the wire', () => {
      expect(sanitizeNotificationMetadata({
        decidedBy: 'Mallory', agentLinkId: agentId, entryLinkId: entryId, entryUsername: 'x', submissionSite: 'evil.example', actorName: 'x',
      })).toEqual({})
    })
  })

  it('pops a generic local toast for a pending submission and none for its resolution', () => {
    const payload = parseNotificationPayload({
      subjectId: submissionId, type: 'submission_pending', category: 'actionRequired', occurredAt: '2026-10-29T08:00:00Z',
    })!
    showNotificationToast(payload)
    expect(toast.info).toHaveBeenCalledWith('Agent submission waiting', expect.anything())
    vi.mocked(toast.info).mockClear()
    for (const type of ['submission_resolved', 'submission_approved', 'submission_denied']) showNotificationToast({ ...payload, type })
    expect(toast.info).not.toHaveBeenCalled()
  })
})
