import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuditLogEntry } from './audit-log-entry'
import { middleEllipsis } from '../../../shared/lib/middle-ellipsis'
import type { AuditLogItem } from '../api/audit-api'
import plMessages from '../../../locales/pl.json'

// Closed lists of the backend contract (ReportMcpToolCalls.cs) and the runtime (mcp_audit.rs).
const MCP_FAILED_CODES = ['upstream-unauthorized', 'upstream-error', 'upstream-timeout', 'upstream-unreachable', 'upstream-redirect-rejected',
  'upstream-response-too-large', 'upstream-input-required', 'protected-literal-detected', 'tool-error', 'interrupted']
const MCP_DENIED_CODES = ['outside-scope', 'catalog-approval-pending', 'secret-in-arguments']

const navigate = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/react-router', async (importActual) => ({
  ...(await importActual<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigate,
}))

// The sentence renders names in their own bold <span>s, so the text spans
// multiple elements — match against the whole <p>'s textContent.
const sentence = (re: RegExp) => (_: string, el: Element | null) =>
  el?.tagName === 'P' && re.test((el.textContent ?? '').replace(/[\u2068\u2069]/g, ''))

const detailsToggle = () => screen.getByRole('button', { name: 'Details' })
const chipRow = () => detailsToggle().previousElementSibling as HTMLElement
const details = () => document.getElementById(detailsToggle().getAttribute('aria-controls')!)!
const chips = () => [...chipRow().children].filter((chip) => !chip.hasAttribute('data-chip-more')) as HTMLElement[]
const chipLabels = () => chips().map((chip) => chip.getAttribute('aria-label') ?? chip.textContent)

function item(overrides: Partial<AuditLogItem>): AuditLogItem {
  return {
    id: 'log-1',
    eventType: 'credential.accessed',
    actorType: 'agent',
    agentId: 'agent-1',
    entryId: 'entry-1',
    entryLabel: 'Stripe API Key',
    metadata: {},
    createdAt: '2026-06-27T10:00:00Z',
    ...overrides,
  }
}

beforeEach(() => navigate.mockClear())

describe('AuditLogEntry', () => {
  describe('Agent guardianship events', () => {
    const show = (eventType: string, metadata: Record<string, string>, extra: Partial<AuditLogItem> = {}) => render(
      <AuditLogEntry item={item({ eventType, metadata, actorType: 'user', userId: 'user-1', entryId: undefined, ...extra })}
        agentName="Deploy Bot" actorName="Alice" memberName="Piotr" vaultName="Finance" />)

    it.each([
      ['agent.owner-changed', { change: 'handed-over', previousOwnerId: 'user-1', newOwnerId: 'user-2' }, /^Alice handed Deploy Bot over to Piotr$/],
      ['agent.owner-changed', { change: 'reassigned', newOwnerId: 'user-2' }, /^Alice made Piotr the owner of Deploy Bot$/],
      ['agent.owner-changed', { change: 'member-removed', newOwnerId: 'user-2' }, /^Piotr took over Deploy Bot after its owner was removed$/],
      ['agent.owner-changed', { change: 'member-removed', previousOwnerId: 'user-2' }, /^Deploy Bot has no owner after Piotr was removed$/],
      ['agent.guardian-added', { guardianId: 'user-2' }, /^Alice added Piotr as a guardian of Deploy Bot$/],
      ['agent.guardian-removed', { guardianId: 'user-2', reason: 'removed' }, /^Alice removed guardian Piotr from Deploy Bot$/],
      ['agent.guardian-removed', { guardianId: 'user-2', reason: 'resigned' }, /^Piotr stepped down as guardian of Deploy Bot$/],
      ['agent.guardian-removed', { guardianId: 'user-2', reason: 'member-removed' }, /^Piotr is no longer a guardian of Deploy Bot after leaving the organization$/],
      ['agent.vault-shown', { visible: 'true' }, /^Alice showed vault Finance to Deploy Bot$/],
      ['agent.vault-hidden', { visible: 'false' }, /^Alice hid vault Finance from Deploy Bot$/],
      ['agent.vault-hidden', { visible: 'true' }, /^Alice stopped showing vault Finance to Deploy Bot$/],
    ])('%s %o', (eventType, metadata, text) => {
      show(eventType, metadata, eventType.startsWith('agent.vault') ? { vaultId: 'vault-1' } : {})
      expect(screen.getByText(sentence(text))).toBeInTheDocument()
    })

    it('names a Vault the member cannot read with the generic label', () => {
      render(<AuditLogEntry item={item({ eventType: 'agent.vault-hidden', metadata: { visible: 'false' }, actorType: 'user', userId: 'user-1', entryId: undefined, vaultId: 'vault-9' })}
        agentName="Deploy Bot" actorName="Alice" />)
      expect(screen.getByText(sentence(/^Alice hid vault \(unnamed\) from Deploy Bot$/))).toBeInTheDocument()
    })
  })

  describe('MCP server events', () => {
    const REF = 'q3Zr8mT0wYvKp1LxNc5dHs7uJf2eAb9iGo4nXt6kRzQ'
    const names: Record<string, string> = { [REF]: 'query-run', a1: 'flag-create', a2: 'flag-list', c1: 'query-run', r1: 'legacy-export' }
    const show = (eventType: string, metadata: Record<string, string>, overrides: Partial<AuditLogItem> = {}) => render(
      <AuditLogEntry item={item({ eventType, metadata, ...overrides })} agentName="Deploy Bot" actorName="Alice" entryName="Analytics"
        resolveToolName={(ref) => names[ref] ?? `${ref.slice(0, 8)}…`} />)

    it.each([
      ['mcp.tool-called', { toolRef: REF }, 'Tool called · query-run'],
      ['mcp.tool-failed', { toolRef: REF, code: 'upstream-error' }, 'Tool call failed · query-run · server error'],
      ['mcp.tool-failed', { toolRef: REF, code: 'protected-literal-detected' }, 'Tool call failed · query-run · secret in the result'],
      ['mcp.tool-failed', { toolRef: REF, code: 'interrupted' }, 'Interrupted, result unknown · query-run'],
      ['mcp.tool-denied', { toolRef: REF, code: 'outside-scope' }, 'Tool call blocked · query-run · outside grant scope'],
      ['mcp.tool-denied', { toolRef: REF, code: 'secret-in-arguments' }, 'Tool call blocked · query-run · secret in the arguments'],
      ['mcp.connected', { stateRevision: '1' }, 'Connected · Analytics'],
      ['mcp.reconnected', { stateRevision: '2' }, 'Reconnected · Deploy Bot'],
      ['mcp.reconnect-failed', { code: 'mcp-account-mismatch' }, 'Reconnect failed · Deploy Bot · different account'],
      ['mcp.reconnect-failed', { code: 'a-later-code' }, 'Reconnect failed · Deploy Bot · a-later-code'],
      ['mcp.tool-classification-changed', { toolRef: REF, from: 'unknown', to: 'destructive' }, 'Classification changed · query-run · Unknown → Destructive'],
      ['mcp.settings-changed', { setting: 'agentsCanReconnect', enabled: 'false' }, 'Settings changed · Agents can reconnect · Off'],
      ['grant.created', { grantType: 'McpAccess' }, 'Access granted to Deploy Bot · Analytics'],
      ['grant.revoked', { grantType: 'McpAccess' }, 'Access revoked for Deploy Bot · Analytics'],
      ['grant.updated', { grantType: 'McpAccess', scopeKindFrom: 'All', scopeKindTo: 'ReadOnly' }, 'Access scope changed for Deploy Bot · Analytics · All tools → Read only'],
    ])('describes %s %o', (eventType, metadata, expected) => {
      show(eventType, metadata)
      expect(screen.getByText(sentence(new RegExp(`^${expected}$`)))).toBeInTheDocument()
    })

    it('counts a catalog change in the row and names its tools in the details', () => {
      show('mcp.catalog-changed', { added: 'a1,a2', addedCount: '52', changed: 'c1', changedCount: '1', removed: 'r1', removedCount: '1' }, { actorType: 'system', agentId: null })
      expect(screen.getByText(sentence(/^Catalog changed · 52 added, 1 changed, 1 removed$/))).toBeInTheDocument()
      fireEvent.click(detailsToggle())
      for (const value of ['flag-create, flag-list, +50', 'query-run', 'legacy-export']) expect(within(details()).getByText(value)).toBeInTheDocument()
    })

    it('shows a shortened reference without a resolver, never the whole one', () => {
      const { container } = render(<AuditLogEntry item={item({ eventType: 'mcp.tool-called', metadata: { toolRef: REF } })} />)
      expect(container.textContent).not.toContain(REF)
      expect(screen.getByText(sentence(/^Tool called · q3Zr8mT0….+$/))).toBeInTheDocument()
    })

    it.each(MCP_FAILED_CODES)('names the failure reason %s in both languages', (code) => {
      show('mcp.tool-failed', { toolRef: REF, code })
      expect(screen.getByText(sentence(/^(Tool call failed · query-run · |Interrupted, result unknown · query-run$)/))).toBeInTheDocument()
      expect(screen.queryByText(sentence(new RegExp(`${code}$`)))).toBeNull()
      expect(plMessages).toHaveProperty([`audit.mcpReason.${code}`])
    })

    it.each(MCP_DENIED_CODES)('names the block reason %s in both languages', (code) => {
      show('mcp.tool-denied', { toolRef: REF, code })
      expect(screen.queryByText(sentence(new RegExp(`${code}$`)))).toBeNull()
      expect(plMessages).toHaveProperty([`audit.mcpReason.${code}`])
    })

    describe('call details', () => {
      const call = (mcpCallDetails: Parameters<typeof AuditLogEntry>[0]['mcpCallDetails'], eventType = 'mcp.tool-called', metadata: Record<string, string> = {}) => render(
        <AuditLogEntry item={item({ eventType, metadata: { toolRef: REF, ...metadata } })} mcpCallDetails={mcpCallDetails} />)

      it('names the tool a blocked call attempted, as text only', () => {
        const { container } = call({ status: 'opened', details: { tool: '<b>drop_tables</b>', arguments: { table: 'users' }, truncated: false } },
          'mcp.tool-denied', { code: 'outside-scope' })
        expect(screen.getByText(sentence(/^Tool call blocked · <b>drop_tables<\/b> · outside grant scope$/))).toBeInTheDocument()
        expect(container.querySelector('b')).toBeNull()
        expect(container.textContent).not.toContain(REF.slice(0, 8))
      })

      it('names the tool and reason of a failed call', () => {
        call({ status: 'opened', details: { tool: 'query-run', arguments: { sql: 'select 1' }, truncated: false } }, 'mcp.tool-failed', { code: 'tool-error' })
        expect(screen.getByText(sentence(/^Tool call failed · query-run · tool error$/))).toBeInTheDocument()
      })

      it('hides the arguments of a call made without any', () => {
        const { container } = call({ status: 'opened', details: { tool: 'list-projects', arguments: {}, truncated: false } })
        expect(screen.getByText(sentence(/^Tool called · list-projects$/))).toBeInTheDocument()
        fireEvent.click(detailsToggle())
        expect(container.querySelector('pre')).toBeNull()
        expect(within(details()).queryByText('Arguments')).toBeNull()
      })

      it('names the sealed tool and shows its arguments as plain text', () => {
        call({ status: 'opened', details: { tool: 'exec', arguments: { command: '<img src=x onerror=alert(1)>' }, truncated: false } })
        expect(screen.getByText(sentence(/^Tool called · exec$/))).toBeInTheDocument()
        fireEvent.click(detailsToggle())
        const pre = details().querySelector('pre')!
        expect(pre.textContent).toBe('{\n  "command": "<img src=x onerror=alert(1)>"\n}')
        expect(pre.querySelector('img')).toBeNull()
        expect(within(details()).queryByText('Truncated')).toBeNull()
      })

      it('marks a truncated argument prefix', () => {
        call({ status: 'opened', details: { tool: 'exec', arguments: '{"query":"xx', truncated: true } })
        fireEvent.click(detailsToggle())
        expect(details().querySelector('pre')!.textContent).toBe('{"query":"xx…')
        expect(within(details()).getByText('Truncated')).toBeInTheDocument()
      })

      it('keeps the shortened reference and says the details are unavailable', () => {
        const { container } = call({ status: 'unavailable' })
        expect(screen.getByText(sentence(/^Tool called · q3Zr8mT0….+$/))).toBeInTheDocument()
        fireEvent.click(detailsToggle())
        expect(within(details()).getByText('Details unavailable')).toBeInTheDocument()
        expect(container.querySelector('pre')).toBeNull()
      })
    })
  })

  it('names the targeted account of a failed sign-in without making it the actor', () => {
    const failed = item({
      eventType: 'auth.login-failed',
      actorType: 'system',
      agentId: null,
      entryId: null,
      userId: null,
      metadata: { factor: 'password', targetUserId: 'target-user-id' },
    })
    const { rerender } = render(<AuditLogEntry item={failed} targetUserName="Anna" />)

    expect(screen.getByText(sentence(/^Failed sign-in: Anna$/))).toBeInTheDocument()
    expect(chipLabels()).toEqual(['Anna', 'System'])
    expect(screen.queryByText('target-user-id')).not.toBeInTheDocument()

    rerender(<AuditLogEntry item={{ ...failed, metadata: { factor: 'password' } }} />)
    expect(screen.getByText(sentence(/^Failed sign-in$/))).toBeInTheDocument()
  })

  it('renders the credential-accessed sentence and its attribute chips', () => {
    render(
      <AuditLogEntry
        item={item({ metadata: { grantType: 'full', method: 'get' } })}
        agentName="github-copilot"
        entryName="Stripe API Key"
      />,
    )
    expect(screen.getByText(sentence(/^github-copilot used Stripe API Key$/))).toBeInTheDocument()
    expect(chipLabels()).toEqual(['github-copilot', 'Stripe API Key', 'Whole vault', 'Direct'])
  })

  it('falls back to the opaque agent id when no name resolves', () => {
    render(<AuditLogEntry item={item({})} />)
    expect(screen.getByText(sentence(/agent-1 used entry-1/))).toBeInTheDocument()
  })

  it('names a deleted agent from the row without linking it', () => {
    render(<AuditLogEntry item={item({ agentName: 'deploy-bot' })} allowDenormalizedNames={false} />)
    expect(screen.getByText(sentence(/deploy-bot used entry-1/))).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'deploy-bot' })).not.toBeInTheDocument()
  })

  it('prefers the directory name of a live agent over the row name', () => {
    render(<AuditLogEntry item={item({ agentName: 'old name' })} agentName="copilot" />)
    expect(screen.getByText(sentence(/copilot used/))).toBeInTheDocument()
    expect(screen.queryByText('old name')).not.toBeInTheDocument()
  })

  it('renders an actor + object sentence for entry lifecycle events', () => {
    render(
      <AuditLogEntry
        item={item({ eventType: 'entry.created', actorType: 'user', agentId: null, actorName: 'Patryk' })}
        actorName="Patryk"
        entryName="Stripe API Key"
      />,
    )
    expect(screen.getByText(sentence(/Patryk created entry Stripe API Key/))).toBeInTheDocument()
  })

  it('uses local Vault names and renders the API-key name from audit metadata', () => {
    const { rerender } = render(
      <AuditLogEntry
        item={item({
          eventType: 'vault.created',
          actorType: 'user',
          agentId: null,
          vaultId: 'vault-1',
          entryId: null,
          entryLabel: null,
          actorName: 'Patryk',
          metadata: { name: 'Production Keys' },
        })}
        actorName="Patryk"
        vaultName="Production Keys"
      />,
    )
    expect(screen.getByText(sentence(/Patryk created vault Production Keys/))).toBeInTheDocument()

    rerender(
      <AuditLogEntry
        item={item({
          eventType: 'apikey.created',
          actorType: 'user',
          agentId: null,
          entryId: null,
          entryLabel: null,
          actorName: 'Patryk',
          metadata: { keyName: 'CI Token' },
        })}
        actorName="Patryk"
      />,
    )
    expect(screen.getByText(sentence(/Patryk created API key CI Token/))).toBeInTheDocument()
  })

  it('never uses API-key metadata as the name of another object type', () => {
    render(
      <AuditLogEntry
        item={item({
          eventType: 'vault.created',
          actorType: 'user',
          agentId: null,
          entryId: null,
          entryLabel: null,
          actorName: 'Patryk',
          metadata: { keyName: 'CI Token' },
        })}
        actorName="Patryk"
        allowDenormalizedNames
      />,
    )
    expect(screen.getByText(sentence(/Patryk created vault \(unnamed\)/))).toBeInTheDocument()
    expect(screen.queryByText('CI Token')).not.toBeInTheDocument()
  })

  it('uses a localised "unnamed" object fallback (never an id) when no name resolves', () => {
    render(
      <AuditLogEntry
        item={item({
          eventType: 'vault.created',
          actorType: 'user',
          agentId: null,
          entryId: null,
          entryLabel: null,
          actorName: 'Patryk',
          metadata: {},
        })}
        actorName="Patryk"
      />,
    )
    expect(screen.getByText(sentence(/Patryk created vault \(unnamed\)/))).toBeInTheDocument()
  })

  it('resolves the actor by actorType — a user-blocked agent is never its own blocker', () => {
    render(
      <AuditLogEntry
        item={item({ eventType: 'agent.blocked', actorType: 'user', actorName: null, agentName: 'Claude' })}
        actorName="Unknown user"
        agentName="Claude"
      />,
    )
    expect(screen.getByText(sentence(/^Unknown user blocked Claude$/))).toBeInTheDocument()
  })

  it('uses the agent name as actor for agent-initiated events', () => {
    render(
      <AuditLogEntry
        item={item({ eventType: 'agent.enrolled', actorType: 'agent', agentName: 'deploy-bot' })}
        agentName="deploy-bot"
      />,
    )
    expect(screen.getByText(sentence(/^deploy-bot enrolled$/))).toBeInTheDocument()
  })

  it('hides the entry chip when showEntry is false', () => {
    render(<AuditLogEntry item={item({})} agentName="copilot" entryName="Stripe API Key" showEntry={false} />)
    expect(chipLabels()).toEqual(['copilot'])
    expect(screen.getByText(sentence(/copilot used Stripe API Key/))).toBeInTheDocument()
  })

  it('renders a neutral fallback for an unknown event type', () => {
    render(<AuditLogEntry item={item({ eventType: 'something.weird' })} agentName="x" />)
    expect(screen.getByText(sentence(/^Activity$/))).toBeInTheDocument()
  })

  it('shows a vault chip only when showVault and a vault name are provided', () => {
    const { rerender } = render(
      <AuditLogEntry item={item({ vaultId: 'vault-1' })} agentName="copilot" showVault vaultName="Production Keys" />,
    )
    expect(chipLabels()).toContain('Production Keys')

    rerender(<AuditLogEntry item={item({ vaultId: 'vault-1' })} agentName="copilot" vaultName="Production Keys" />)
    expect(chipLabels()).not.toContain('Production Keys')

    rerender(<AuditLogEntry item={item({ vaultId: 'vault-1' })} agentName="copilot" showVault />)
    expect(chipLabels().join(' ')).not.toContain('vault-1')
  })
})

describe('AuditLogEntry chip order', () => {
  it('keeps the fixed type order and puts the reason chip last', () => {
    render(
      <AuditLogEntry
        item={item({ vaultId: 'vault-1', metadata: { grantType: 'full', method: 'exec' } })}
        agentName="copilot"
        entryName="Stripe API Key"
        entryLogin={{ login: 'deploy@example.com', current: false }}
        showVault
        vaultName="Production"
        reason="Rotate the deploy key"
      />,
    )
    expect(chipLabels()).toEqual([
      'copilot', 'Stripe API Key', 'deploy@example.com', 'Production', 'Whole vault', 'Script', 'Reason',
    ])
  })

  it('orders people before attributes for membership events', () => {
    render(
      <AuditLogEntry
        item={item({
          eventType: 'org.member-role-changed',
          actorType: 'user',
          userId: 'user-1',
          agentId: null,
          entryId: null,
          metadata: { memberId: 'user-2', memberName: 'Stale row name', newRoles: 'Admin' },
        })}
        actorName="Anna"
        memberName="Marek"
      />,
    )
    expect(chipLabels()).toEqual(['Anna', 'Marek', 'Admin'])
  })

  it('shows no reason chip when the event has no decrypted reason', () => {
    render(<AuditLogEntry item={item({})} agentName="copilot" entryName="Stripe API Key" />)
    expect(screen.queryByRole('button', { name: 'Reason' })).not.toBeInTheDocument()
  })
})

describe('AuditLogEntry chip overflow', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 100 } as DOMRect)
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 250 })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
  })

  it('folds chips that do not fit, including the reason, behind "+N" and expands them on demand', () => {
    render(
      <AuditLogEntry
        item={item({ vaultId: 'vault-1', metadata: { grantType: 'full', method: 'exec' } })}
        agentName="copilot"
        entryName="Stripe API Key"
        showVault
        vaultName="Production"
        reason="Rotate the deploy key"
      />,
    )
    const more = screen.getByRole('button', { name: 'Show 4 more' })
    expect(more).toHaveTextContent('+4')
    expect(more).toHaveAttribute('aria-expanded', 'false')
    const [first, second, ...folded] = chips()
    expect(first).toBeVisible()
    expect(second).toBeVisible()
    for (const chip of folded) expect(chip).not.toBeVisible()
    expect(folded.at(-1)).toHaveAttribute('aria-label', 'Reason')

    fireEvent.click(more)
    expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true')
    for (const chip of chips()) expect(chip).toBeVisible()
    expect(screen.getByRole('button', { name: 'Reason' })).toBeVisible()
  })

  it('clips a lone chip wider than the row so "+N" stays reachable', () => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 90 })
    render(<AuditLogEntry item={item({})} agentName="copilot" entryName="Stripe API Key" reason="Rotate" />)
    const [first] = chips()
    expect(first).toBeVisible()
    expect(first.style.maxWidth).toBe('58px')
    expect(screen.getByRole('button', { name: /^Show \d+ more$/ })).toBeVisible()
  })

  it('shows no toggle when every chip fits', () => {
    render(<AuditLogEntry item={item({})} agentName="copilot" entryName="Stripe API Key" />)
    expect(screen.queryByRole('button', { name: /^Show/ })).not.toBeInTheDocument()
  })
})

describe('AuditLogEntry details', () => {
  const accessed = item({ vaultId: 'vault-1', metadata: { grantType: 'granular', method: 'inject' } })

  it('opens from the reason chip with the reason first, then every property', () => {
    render(
      <AuditLogEntry
        item={accessed}
        agentName="copilot"
        entryName="Stripe API Key"
        vaultName="Production"
        reason="Rotate the deploy key"
      />,
    )
    expect(details()).toHaveAttribute('aria-hidden', 'true')

    fireEvent.click(screen.getByRole('button', { name: 'Reason' }))
    expect(details()).toHaveAttribute('aria-hidden', 'false')
    expect(detailsToggle()).toHaveAttribute('aria-expanded', 'true')

    const zone = within(details())
    expect(zone.getByText('Access reason')).toBeInTheDocument()
    const reasonText = zone.getByText('Rotate the deploy key')
    const grid = details().querySelector('dl')!
    expect(reasonText.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect([...grid.querySelectorAll('dt')].map((label) => label.textContent)).toEqual([
      'Who', 'Event', 'Entry', 'Vault', 'Method', 'Scope', 'When',
    ])
    expect(zone.getByText('Credential accessed')).toBeInTheDocument()
    expect(zone.getByText('Palladin extension')).toBeInTheDocument()
    expect(zone.getByText('This entry')).toBeInTheDocument()
    expect(zone.queryByText('IP address')).not.toBeInTheDocument()
    expect(zone.queryByText('Host')).not.toBeInTheDocument()
  })

  it('labels a request reason and omits the reason block when there is none', () => {
    const { rerender } = render(
      <AuditLogEntry item={item({ eventType: 'grant.requested' })} agentName="copilot" reason="Need the key" />,
    )
    fireEvent.click(detailsToggle())
    expect(within(details()).getByText('Request reason')).toBeInTheDocument()

    rerender(<AuditLogEntry item={item({ eventType: 'grant.requested' })} agentName="copilot" />)
    expect(within(details()).queryByText('Request reason')).not.toBeInTheDocument()
    expect(within(details()).getByText('Details')).toBeInTheDocument()
  })

  it('links properties to their screens and to the log narrowed to that value', () => {
    render(<AuditLogEntry item={accessed} agentName="copilot" entryName="Stripe API Key" vaultName="Production" agentLinkable entryLinkable vaultLinkable />)
    fireEvent.click(detailsToggle())
    const zone = within(details())

    fireEvent.click(zone.getByRole('button', { name: /^Who/ }))
    expect(navigate).toHaveBeenLastCalledWith({ to: '/audit', search: { agent: 'agent-1' } })
    fireEvent.click(zone.getByRole('button', { name: /^Event/ }))
    expect(navigate).toHaveBeenLastCalledWith({ to: '/audit', search: { event: 'credential.accessed' } })
    fireEvent.click(zone.getByRole('button', { name: /^Entry/ }))
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/vaults/$vaultId/entries/$entryId',
      params: { vaultId: 'vault-1', entryId: 'entry-1' },
    })
    fireEvent.click(zone.getByRole('button', { name: /^Vault/ }))
    expect(navigate).toHaveBeenLastCalledWith({ to: '/vaults/$vaultId', params: { vaultId: 'vault-1' } })
    expect(zone.queryByRole('button', { name: /^Method/ })).not.toBeInTheDocument()
  })

  it('links a human actor to their log and the targeted agent to its screen', () => {
    render(
      <AuditLogEntry
        item={item({ eventType: 'agent.blocked', actorType: 'user', userId: 'user-1', entryId: null })}
        actorName="Anna"
        agentName="copilot"
        agentLinkable
      />,
    )
    fireEvent.click(detailsToggle())
    const zone = within(details())

    fireEvent.click(zone.getByRole('button', { name: /^Who/ }))
    expect(navigate).toHaveBeenLastCalledWith({ to: '/audit', search: { user: 'user-1' } })
    fireEvent.click(zone.getByRole('button', { name: /^Agent/ }))
    expect(navigate).toHaveBeenLastCalledWith({ to: '/agents/$agentId', params: { agentId: 'agent-1' } })
  })

  it('never links an unavailable Entry', () => {
    render(<AuditLogEntry item={accessed} agentName="copilot" entryName="X" entryAvailable={false} />)
    fireEvent.click(detailsToggle())
    expect(within(details()).queryByRole('button', { name: /^Entry/ })).not.toBeInTheDocument()
    expect(within(details()).getByText('Unavailable entry · entry-1')).toBeInTheDocument()
  })
})

describe('AuditLogEntry chip links', () => {
  const accessed = item({ vaultId: 'vault-1', metadata: { grantType: 'granular', method: 'inject' } })

  it('opens the agent, entry and vault a chip names and leaves attribute chips inert', () => {
    render(<AuditLogEntry item={accessed} agentName="copilot" entryName="Stripe API Key" showVault vaultName="Production" agentLinkable entryLinkable vaultLinkable />)

    fireEvent.click(screen.getByRole('button', { name: 'copilot' }))
    expect(navigate).toHaveBeenLastCalledWith({ to: '/agents/$agentId', params: { agentId: 'agent-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Stripe API Key' }))
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/vaults/$vaultId/entries/$entryId',
      params: { vaultId: 'vault-1', entryId: 'entry-1' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Production' }))
    expect(navigate).toHaveBeenLastCalledWith({ to: '/vaults/$vaultId', params: { vaultId: 'vault-1' } })
    expect(screen.queryByRole('button', { name: 'Palladin extension' })).not.toBeInTheDocument()
  })

  it('never links an agent, entry or vault that no longer resolves', () => {
    render(<AuditLogEntry item={accessed} showVault />)
    fireEvent.click(detailsToggle())
    expect(screen.queryAllByRole('button').map((button) => button.textContent).filter((text) => /^(Agent|Entry|Vault)|^(agent-1|entry-1|vault-1)$/.test(text ?? ''))).toEqual([])
  })

  it('links a live agent without a name by its directory presence', () => {
    render(<AuditLogEntry item={item({ agentId: 'agent-1' })} agentLinkable />)
    fireEvent.click(screen.getByRole('button', { name: 'agent-1' }))
    expect(navigate).toHaveBeenLastCalledWith({ to: '/agents/$agentId', params: { agentId: 'agent-1' } })
  })

  it('shows a deleted Entry and an unknown Vault by label without linking them', () => {
    render(<AuditLogEntry item={accessed} agentName="copilot" entryName="Old key" showVault vaultName="vault-1" />)
    expect(screen.getAllByText('Old key').length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: 'Old key' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'vault-1' })).not.toBeInTheDocument()
  })

  it('never links an unavailable Entry chip', () => {
    render(<AuditLogEntry item={accessed} agentName="copilot" entryName="X" entryAvailable={false} />)
    expect(screen.queryByRole('button', { name: /Unavailable entry/ })).not.toBeInTheDocument()
  })
})

describe('AuditLogEntry entry identity chip', () => {
  it('shows the login next to the Entry name and marks a login changed after the event', () => {
    const { rerender } = render(<AuditLogEntry item={item({})} entryName="X" entryAvailable entryLogin={{ login: 'synthetic_one', current: false }} />)
    expect(chipLabels()).toContain('synthetic_one')
    rerender(<AuditLogEntry item={item({})} entryName="X" entryAvailable entryLogin={{ login: 'synthetic_two', current: true }} />)
    expect(chipLabels()).toContain('synthetic_two (current)')
  })

  it('renders an unavailable Entry without inventing a name or login', () => {
    render(
      <AuditLogEntry
        item={item({ entryId: '55555555-5555-4555-8555-555555555555' })}
        entryName="55555555…555555"
        entryAvailable={false}
        entryLogin={{ login: 'synthetic_one', current: false }}
      />,
    )
    expect(chipLabels()).toContain('Unavailable entry · 55555555…555555')
    expect(chipLabels()).not.toContain('synthetic_one')
  })
})

describe('AuditLogEntry shortened chips', () => {
  it('keeps the full login reachable by keyboard and screen readers', () => {
    const login = 'marek.demo.with.a.very.long.mailbox.name@regional-subsidiary.example.com'
    render(<AuditLogEntry item={item({})} entryName="X" entryAvailable entryLogin={{ login, current: true }} />)
    const row = within(chipRow())
    expect(row.getByText(`${login} (current)`)).toHaveClass('sr-only')
    const trigger = row.getByText(middleEllipsis(login) + ' (current)').parentElement!
    expect(trigger).toHaveAttribute('tabindex', '0')
  })
})

describe('middleEllipsis', () => {
  it('keeps both ends of a long Entry name or login and leaves short values intact', () => {
    const value = 'marek.demo.with.a.very.long.mailbox.name@regional-subsidiary.example.com'
    const shortened = middleEllipsis(value)
    expect([...shortened]).toHaveLength(32)
    expect(shortened.startsWith('marek.demo.with.a.v')).toBe(true)
    expect(shortened.endsWith('.example.com')).toBe(true)
    expect(middleEllipsis('@anna.demo')).toBe('@anna.demo')
  })
})
