import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HTTPError } from 'ky'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MemberSecretV1 } from '@palladin/crypto'
import { MCP_KEY_ENTRY_ID, MCP_SCOPE, mcpMemberSecret } from '../../../../test/mcp-fixture'
import { testKey } from '../../../../test/test-keys'

const mocks = vi.hoisted(() => ({
  updateServer: vi.fn(), getEntry: vi.fn(), openSecret: vi.fn(), prepare: vi.fn(), icons: vi.fn(), handOver: vi.fn(),
  toastError: vi.fn(), toastSuccess: vi.fn(), retry: vi.fn(),
}))
vi.mock('../mcp-api', () => ({ updateMcpServer: mocks.updateServer }))
vi.mock('../mcp-extension-handover', () => ({ handOverMcpServer: mocks.handOver }))
vi.mock('../../api/vault-api', () => ({ getCanonicalEntry: mocks.getEntry }))
vi.mock('../../sync/member-sync-api', () => ({ getEncryptedVault: async () => ({ memberVaultKey: {} }) }))
vi.mock('../../sync/current-member-entry-reader', () => ({ openCurrentMemberEntrySecret: mocks.openSecret }))
vi.mock('../../use-update-canonical-entry', () => ({ prepareCanonicalEntryUpdate: mocks.prepare }))
vi.mock('../../../../shared/crypto/vault-protocol', () => ({ openMemberVaultKey: async () => testKey(3) }))
vi.mock('../../../../shared/crypto/entry-protocol', () => ({ openMemberSecret: mocks.openSecret }))
vi.mock('../../../../shared/api/public-assets-api', async (original) => ({ ...await original<object>(), ensureWebsiteIconsWithin: mocks.icons }))
vi.mock('../use-mcp-key-entries', () => ({ useMcpKeyEntries: () => [{ id: MCP_KEY_ENTRY_ID, label: 'Server key', type: 0 }, { id: 'other-key', label: 'Other key', type: 0 }] }))
vi.mock('sonner', () => ({ toast: { error: mocks.toastError, success: mocks.toastSuccess } }))
// Without this the form lists Agents from the real API; a local backend answering 401 signs the test out.
vi.mock('../../../agents', () => ({ useAgents: () => ({ data: [] }) }))

import { useAuthStore } from '../../../auth'
import { useMemberSyncStore } from '../../sync/member-sync-store'
import { McpGrantPermissionError } from '../mcp-grant-material'
import { McpEntryEditForm } from './mcp-entry-edit-form'

const { vaultId, entryId, organizationId } = MCP_SCOPE
const head = (currentRevision: string) => ({ vaultId, entryId, currentRevision, currentKeyVersion: 1 })
const savedSecret = () => mocks.prepare.mock.calls.at(-1)![1].nextCanonicalMemberSecret as Extract<MemberSecretV1, { entryType: 'mcp' }>
let kind: 'oauth' | 'header'

const setIndex = (currentRevision: string) => useMemberSyncStore.setState({ vaults: new Map([[vaultId, { entries: new Map([[entryId, {
  entryId, state: 'active', corrupt: false, currentRevision, currentKeyVersion: 1, payload: { entryType: 'mcp', memberLabel: 'Analytics' },
}]]) }]]) as never })

function renderForm() {
  const onDone = vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const form = (revision: string, description = 'Old text') => (
    <QueryClientProvider client={client}>
      <McpEntryEditForm head={head(revision)} entry={{ name: 'Analytics', vaultName: 'Team', host: 'mcp.example.com' }} description={description} onDone={onDone} />
    </QueryClientProvider>
  )
  const { rerender } = render(form('3'))
  return { onDone, user: userEvent.setup(), sync: (revision: string, description: string) => rerender(form(revision, description)) }
}
const save = () => screen.getByRole('button', { name: 'Save Changes' })
const address = () => screen.findByRole('textbox', { name: 'Server URL' })

beforeEach(() => {
  vi.clearAllMocks()
  kind = 'header'
  useAuthStore.setState({ userId: 'user-1', privateKey: testKey(1), memberKeyVersion: 1, permissions: 0x7fffffff })
  useMemberSyncStore.setState({ retry: mocks.retry })
  setIndex('3')
  mocks.openSecret.mockImplementation(async () => mcpMemberSecret(kind))
  mocks.getEntry.mockResolvedValue({ organizationId, currentRevision: '3', entryKey: {}, memberSecret: {} })
  mocks.prepare.mockResolvedValue({ material: { baseRevision: '3' } })
  mocks.icons.mockResolvedValue(new Map())
  mocks.updateServer.mockResolvedValue(undefined)
  mocks.handOver.mockResolvedValue('accepted')
})

describe('editing an MCP server', () => {
  it('saves a new name without touching the connection', async () => {
    const { user, onDone } = renderForm()
    const name = await screen.findByRole('textbox', { name: /label/i })
    await user.clear(name)
    await user.type(name, 'Reports')
    await user.click(save())
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(mocks.updateServer).toHaveBeenCalledWith(vaultId, entryId, { update: { baseRevision: '3' }, keyEntryId: MCP_KEY_ENTRY_ID, resetConnection: false })
    expect(savedSecret()).toMatchObject({ memberLabel: 'Reports', content: mcpMemberSecret('header').content })
  })

  it('asks before the same API key is used at another host', async () => {
    const { user, onDone } = renderForm()
    const url = await address()
    const oldHost = new URL((url as HTMLInputElement).value).host
    await user.clear(url)
    await user.type(url, 'https://new.example.com/mcp')
    await user.click(save())
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent(oldHost)
    expect(dialog).toHaveTextContent('new.example.com')
    expect(mocks.updateServer).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(url).toHaveValue('https://new.example.com/mcp')
    await user.click(save())
    const confirm = within(screen.getByRole('dialog')).getByRole('button', { name: 'Save Changes' })
    expect(confirm).toBeDisabled()
    expect(screen.getByRole('dialog')).toHaveTextContent('X-Region')
    expect(screen.getByRole('dialog')).not.toHaveTextContent('eu')
    await user.click(screen.getByRole('button', { name: 'Keep' }))
    await user.click(confirm)
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(savedSecret().content.extraHeaders).toEqual(mcpMemberSecret('header').content.extraHeaders)
    expect(mocks.updateServer.mock.calls[0][2]).toMatchObject({ keyEntryId: MCP_KEY_ENTRY_ID, resetConnection: true })
    expect(savedSecret().content.server).toEqual({ url: 'https://new.example.com/mcp', host: 'new.example.com' })
  })

  it('asks about extra headers also when another key is chosen, without a warning about the old one', async () => {
    const { user } = renderForm()
    const url = await address()
    await user.clear(url)
    await user.type(url, 'https://new.example.com/mcp')
    await user.click(screen.getByRole('combobox', { name: 'Key entry' }))
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Other key' }))
    await user.click(save())
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByRole('button', { name: 'Save Changes' })).toBeDisabled()
    expect(dialog.queryByText(/The API key will be sent/)).not.toBeInTheDocument()
    expect(mocks.updateServer).not.toHaveBeenCalled()
  })

  it('does not save an address that cannot be used', async () => {
    const { user } = renderForm()
    const url = await address()
    await user.clear(url)
    await user.type(url, 'http://new.example.com')
    await user.click(save())
    expect(screen.getByText('Only HTTPS servers are supported.')).toBeInTheDocument()
    expect(mocks.updateServer).not.toHaveBeenCalled()
  })

  it('continues in the extension for a new address of a signed-in server', async () => {
    kind = 'oauth'
    const { user, onDone } = renderForm()
    const url = await address()
    await user.clear(url)
    await user.type(url, 'https://new.example.com/mcp')
    expect(screen.queryByRole('button', { name: 'Save Changes' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Continue in extension' }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(mocks.handOver).toHaveBeenCalledWith({ type: 'open', vaultId, entryId, purpose: 'edit' })
    expect(mocks.updateServer).not.toHaveBeenCalled()
  })

  it('has one way to continue after a failed handover', async () => {
    kind = 'oauth'
    mocks.handOver.mockResolvedValue('locked')
    const { user } = renderForm()
    await user.type(await address(), '2')
    await user.click(screen.getByRole('button', { name: 'Continue in extension' }))
    expect(await screen.findByText('Unlock the Palladin extension and try again.')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Continue in extension' })).toHaveLength(1)
  })

  it('refuses to overwrite a newer revision, keeps the typed text and follows the other fields', async () => {
    const { user, sync, onDone } = renderForm()
    const name = await screen.findByRole('textbox', { name: /label/i })
    await user.clear(name)
    await user.type(name, 'Reports')
    mocks.getEntry.mockResolvedValue({ organizationId, currentRevision: '4', entryKey: {}, memberSecret: {} })
    setIndex('4')
    sync('4', 'New text')
    await waitFor(() => expect(save()).toBeEnabled())
    await user.click(save())
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('This server changed in the meantime. Check the details and save again.'))
    expect(mocks.updateServer).not.toHaveBeenCalled()
    expect(mocks.retry).toHaveBeenCalled()
    expect(name).toHaveValue('Reports')
    await user.click(save())
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(savedSecret()).toMatchObject({ memberLabel: 'Reports', description: 'New text' })
  })

  it('does not build on an older copy than the one in the member index', async () => {
    setIndex('4')
    const { user } = renderForm()
    await user.type(await screen.findByRole('textbox', { name: /label/i }), ' 2')
    await user.click(save())
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled())
    expect(mocks.prepare).not.toHaveBeenCalled()
  })

  it('treats the refusal of the server the same way', async () => {
    mocks.updateServer.mockRejectedValue(new HTTPError(new Response(JSON.stringify({ errors: { generalErrors: ['stale-revision'] } }), { status: 409 }), new Request('https://api.example/'), {} as never))
    const { user, onDone } = renderForm()
    await user.type(await screen.findByRole('textbox', { name: /label/i }), ' 2')
    await user.click(save())
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('This server changed in the meantime. Check the details and save again.'))
    expect(onDone).not.toHaveBeenCalled()
  })

  it('says who can change a server that agents use', async () => {
    mocks.prepare.mockRejectedValue(new McpGrantPermissionError())
    const { user } = renderForm()
    await user.type(await screen.findByRole('textbox', { name: /label/i }), ' 2')
    await user.click(save())
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('Agents use this server. Only a member who can manage access can change it.'))
  })

  it.each([['follows the address when it was automatic', 'old', 'new'], ['stays when the member chose it', 'other', undefined]])(
    'the icon %s', async (_name, saved, expected) => {
      const asset = (id: string) => ({ id: `5a000000-0000-4000-8000-0000000000${id}`, revision: 1, url: 'https://assets.example/x' })
      const ids: Record<string, string> = { old: '01', new: '02', other: '03' }
      const secret = { ...mcpMemberSecret('header') }
      const { publicAssetIconReference, parsePublicAssetIconReference } = await import('@palladin/crypto')
      const icon = (name: string) => { const { id, ...rest } = asset(ids[name]); return parsePublicAssetIconReference(publicAssetIconReference({ assetId: id, ...rest })) }
      secret.icon = icon(saved)
      mocks.openSecret.mockImplementation(async () => structuredClone(secret))
      mocks.icons.mockImplementation(async ([host]: string[]) => new Map([[host, asset(host === 'new.example.com' ? '02' : '01')]]))
      const { user, onDone } = renderForm()
      const url = await address()
      await user.clear(url)
      await user.type(url, 'https://new.example.com/mcp')
      await user.click(save())
      await user.click(screen.getByRole('button', { name: 'Remove' }))
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save Changes' }))
      await waitFor(() => expect(onDone).toHaveBeenCalled())
      expect(savedSecret().content.extraHeaders).toEqual([])
      expect(savedSecret().icon).toEqual(icon(expected ?? saved))
    })
})
