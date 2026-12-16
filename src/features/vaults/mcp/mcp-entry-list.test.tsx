import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render as renderBare, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ params, children }: { params: { entryId: string }; children: ReactNode }) => <a href={`/${params.entryId}`}>{children}</a>,
}))
const listStates = vi.hoisted(() => vi.fn())
const restore = vi.hoisted(() => vi.fn(async (entryIds: string[]) => ({ restored: entryIds, failed: [] })))
vi.mock('./mcp-api', () => ({ listMcpServerStates: listStates }))
vi.mock('../use-recently-deleted-entries', () => ({
  useRecentlyDeletedEntries: () => ({ data: undefined, isLoading: false, isError: false }), useDestroyEntry: () => ({ isPending: false }),
}))
vi.mock('../use-restore-archived-entries', () => ({ useRestoreArchivedEntries: () => ({ isPending: false, mutateAsync: restore }) }))
vi.mock('../components/create-entry-modal', () => ({ CreateEntryModal: () => null }))
vi.mock('../components/global-create-entry', () => ({ GlobalCreateEntry: () => null }))
vi.mock('../../../shared/components/load-more-sentinel', () => ({ LoadMoreSentinel: () => null }))

import { useAuthStore } from '../../auth'
import { searchLocalVaults } from '../../search/use-global-search'
import { testKey } from '../../../test/test-keys'
import { VaultEntriesPanel } from '../components/vault-entries-panel'
import { VaultEntriesTab } from '../components/vault-entries-tab'
import { GlobalEntriesPanel } from '../global-entries-page'
import { useMemberSyncStore } from '../sync/member-sync-store'
import type { Vault } from '../types'

const render = (node: ReactNode) => renderBare(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>)
const VAULT = { id: 'v1', name: 'Team' } as Vault
const record = (entryId: string, state: string, payload: object) => [entryId, {
  entryId, state, updatedAt: '', currentRevision: '1', memberIndexRevision: '1', currentKeyVersion: 1, corrupt: false,
  payload: { schema: 'palladin.member-index.v1', description: null, icon: null, color: null, username: null, customIndex: [], ...payload },
}] as const

beforeEach(() => {
  useMemberSyncStore.setState({ status: 'ready', vaults: new Map([['v1', {
    vaultId: 'v1', status: 'ready', failureKind: null, metadata: { name: 'Team', description: null, icon: null, color: null },
    structure: {}, appliedThroughSequence: '1', entries: new Map([
      record('mcp', 'active', { entryType: 'mcp', memberLabel: 'Analytics', urlDomain: 'mcp.example.com' }),
      record('mcp-old', 'archived', { entryType: 'mcp', memberLabel: 'Old server', urlDomain: 'old.example.com' }),
      record('login', 'active', { entryType: 'credential', memberLabel: 'GitHub', urlDomain: 'github.com' }),
    ]),
  }]]) as never })
})
afterEach(() => useMemberSyncStore.getState().clear())

const glyph = (name: RegExp) => screen.getByRole('link', { name }).querySelector('[data-icon]')?.getAttribute('data-icon')

describe('an MCP server in the Entry lists', () => {
  it.each([
    ['reconnectRequired', true, 'Reconnect'], ['connected', true, 'Catalog change'], ['reconnectRecommended', false, null],
  ])('marks %s with a waiting change %s as %s', async (connectionState, pendingCatalogChange, badge) => {
    useAuthStore.setState({ privateKey: testKey(1) })
    listStates.mockResolvedValue([{ vaultId: 'v1', entryId: 'mcp', connectionState, pendingCatalogChange }])
    render(<VaultEntriesPanel vault={VAULT} />)
    await waitFor(() => expect(listStates).toHaveBeenCalled())
    if (badge) expect(await screen.findByText(badge)).toBeInTheDocument()
    for (const other of ['Reconnect', 'Catalog change'].filter((text) => text !== badge)) expect(screen.queryByText(other)).not.toBeInTheDocument()
    useAuthStore.getState().logout()
  })

  it('shows its name, host and server glyph in the Vault panel', () => {
    render(<VaultEntriesPanel vault={VAULT} />)
    expect(screen.getByRole('link', { name: /Analytics/ })).toHaveTextContent('mcp.example.com')
    expect(glyph(/Analytics/)).toBe('dns')
  })

  it('shows its host next to the Vault name in all Entries and is found by host', async () => {
    render(<GlobalEntriesPanel />)
    expect(screen.getByRole('link', { name: /Analytics/ })).toHaveTextContent('Team · mcp.example.com')
    expect(screen.getByRole('link', { name: /GitHub/ })).toHaveTextContent('Team · Credential')
    await userEvent.type(screen.getByRole('textbox'), 'mcp.example')
    expect(screen.getAllByRole('link')).toHaveLength(1)
  })

  it('offers no reveal, copy or share, and restores an archived server', async () => {
    const user = userEvent.setup()
    render(<VaultEntriesTab vault={VAULT} />)
    await user.type(screen.getByRole('textbox'), 'example.com')
    expect(screen.getByRole('link', { name: /Analytics/ })).toHaveTextContent('mcp.example.com')
    expect(screen.queryByRole('button', { name: /reveal|copy|share|open in/i })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /entry lifecycle/i }))
    await user.click(screen.getByRole('option', { name: /Archived/ }))
    expect(screen.getByText('Old server')).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: /restore/i }).at(-1)!)
    expect(restore).toHaveBeenCalledWith(['mcp-old'])
  })

  it('carries the host only for an MCP server in the global search', () => {
    const results = searchLocalVaults(useMemberSyncStore.getState().vaults, 'example')
    expect(results).toEqual([expect.objectContaining({ type: 'entry', id: 'mcp', vaultName: 'Team', host: 'mcp.example.com' })])
    expect(searchLocalVaults(useMemberSyncStore.getState().vaults, 'github')[0]).not.toHaveProperty('host')
  })
})
