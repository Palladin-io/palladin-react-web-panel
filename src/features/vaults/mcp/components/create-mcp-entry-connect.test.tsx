import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MCP_WEB_CALLBACK_CHANNEL } from '../../../../shared/mcp-connector/protocol'
import { McpConnectError, type McpTransport } from '../connect/mcp-connector'
import { McpSaveOutcomeUnknownError } from '../connect/save-connected-mcp-server'

const mocks = vi.hoisted(() => ({ save: vi.fn(), handOver: vi.fn(), toastSuccess: vi.fn() }))
vi.mock('../connect/save-connected-mcp-server', async (original) => ({ ...await original<object>(), saveConnectedMcpServer: mocks.save }))
vi.mock('../mcp-extension-handover', () => ({ handOverMcpServer: mocks.handOver }))
vi.mock('../../../../shared/hooks/use-website-icon', () => ({ useWebsiteIcon: () => null }))
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: vi.fn() } }))
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouterState: ({ select }: { select: (state: object) => unknown }) => select({ location: { pathname: '/vaults', href: '/vaults' } }),
}))

import { CreateMcpEntryModal } from './create-mcp-entry-modal'
import { AuthenticatedSessionBoundary } from '../../../auth/components/authenticated-session-boundary'
import { useAuthStore } from '../../../auth'

const MCP_URL = 'https://mcp.example.com/mcp'
const TOOLS = { protocolVersion: '2026-07-28', messages: [JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [
  { name: 'query-run', description: 'Run a query', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
] } })] }
const TOKENS = { schema: 'palladin.mcp-token-state.v1', accessToken: 'synthetic-access' }

let calls: { op: string; request: unknown }[]
let answers: Record<string, unknown>
const transport: McpTransport = {
  call: async (op, request) => {
    calls.push({ op, request })
    const answer = await answers[op]
    if (answer instanceof McpConnectError) throw answer
    return answer as never
  },
  close: vi.fn(),
}
beforeEach(() => { vi.mocked(transport.close).mockClear() })
let popup: { location: { href: string }; closed: boolean; close: ReturnType<typeof vi.fn> }

beforeEach(() => {
  calls = []
  answers = {
    detect: { kind: 'oauth', issuerHost: 'auth.example.com' },
    beginSignIn: { flowId: 'flow-1', authorizationUrl: 'https://auth.example.com/authorize?state=s', issuer: 'https://auth.example.com', issRequired: false },
    completeSignIn: { issuer: 'https://auth.example.com', resource: MCP_URL, scopes: ['mcp'], subject: 'u', accountLabel: 'synthetic@example.invalid', tools: TOOLS },
    takeTokenState: TOKENS, discardSignIn: null, listTools: TOOLS,
  }
  popup = { location: { href: '/oauth/mcp/web-callback' }, closed: false, close: vi.fn() }
  vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window)
  mocks.save.mockReset().mockResolvedValue('entry')
  mocks.handOver.mockReset().mockResolvedValue('accepted')
})
afterEach(() => vi.restoreAllMocks())

async function openForm(url = MCP_URL) {
  const user = userEvent.setup()
  const onClose = vi.fn()
  const onCreated = vi.fn()
  render(<QueryClientProvider client={new QueryClient()}>
    <CreateMcpEntryModal vault={{ id: 'vault-1', name: 'Team' }} typeSelect={null} onClose={onClose} onCreated={onCreated} connector={async () => transport} />
  </QueryClientProvider>)
  await user.click(screen.getByRole('textbox', { name: 'URL or JSON configuration' }))
  await user.paste(url)
  await user.click(screen.getByRole('button', { name: 'Connect' }))
  return { user, onClose, onCreated }
}

async function signInConnected(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Sign in' }))
  await waitFor(() => expect(popup.location.href).toContain('https://auth.example.com'))
  new BroadcastChannel(MCP_WEB_CALLBACK_CHANNEL).postMessage({ callbackUrl: `${window.location.origin}/oauth/mcp/web-callback?code=c&state=s` })
  await screen.findByText('synthetic@example.invalid')
}

describe('connecting an MCP server in the browser', () => {
  it('signs in in a window on this origin and saves the server with the tokens the connector hands over', async () => {
    const { user, onCreated } = await openForm()
    expect(await screen.findByText('auth.example.com')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(window.open).toHaveBeenCalledWith('/oauth/mcp/web-callback', 'palladin-mcp-sign-in', expect.stringContaining('popup'))
    await waitFor(() => expect(popup.location.href).toBe('https://auth.example.com/authorize?state=s'))
    const callbackUrl = `${window.location.origin}/oauth/mcp/web-callback?code=c&state=s&iss=https%3A%2F%2Fauth.example.com`
    new BroadcastChannel(MCP_WEB_CALLBACK_CHANNEL).postMessage({ callbackUrl })
    expect(await screen.findByText('synthetic@example.invalid')).toBeInTheDocument()
    expect(calls.find(({ op }) => op === 'completeSignIn')?.request).toEqual({ flowId: 'flow-1', callbackUrl })
    expect(calls.some(({ op }) => op === 'takeTokenState')).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Save Entry' }))
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('entry'))
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({
      vaultId: 'vault-1', name: 'Example MCP Server', connection: expect.objectContaining({ kind: 'oauth', tokenState: TOKENS }),
      catalog: expect.objectContaining({ tools: [expect.objectContaining({ name: 'query-run' })] }),
    }))
  })

  it('shows the label first and the server with the tools and the account in one card', async () => {
    const { user } = await openForm()
    await signInConnected(user)
    const label = screen.getByRole('textbox', { name: 'Label' })
    expect(label).toHaveValue('Example MCP Server')
    expect(screen.queryByTestId('mcp-server-slot')).not.toBeInTheDocument()
    const card = screen.getByText('synthetic@example.invalid').closest('.divide-y')
    expect(card).toHaveTextContent(/^Servermcp\.example\.comTools1Account/)
    expect(label.compareDocumentPosition(card!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows the server and the other sign-in host in one card before signing in', async () => {
    await openForm()
    const signIn = await screen.findByText('auth.example.com')
    expect(signIn.closest('.divide-y')).toHaveTextContent(/^Servermcp\.example\.comSign-inauth\.example\.com$/)
    expect(screen.queryByTestId('mcp-server-slot')).not.toBeInTheDocument()
  })

  it('leaves out the sign-in host when it is the server itself', async () => {
    answers.detect = { kind: 'oauth', issuerHost: 'mcp.example.com' }
    await openForm()
    const server = await screen.findByText('mcp.example.com')
    await screen.findByRole('button', { name: 'Sign in' })
    expect(server.closest('.divide-y')).toHaveTextContent(/^Servermcp\.example\.com$/)
    expect(screen.queryByText('Sign-in')).not.toBeInTheDocument()
  })

  it('shows no account when the provider names none, never its subject', async () => {
    answers.completeSignIn = { ...answers.completeSignIn as object, accountLabel: null, subject: '5f1d2c3b-0000-4000-8000-00000000abcd' }
    const { user } = await openForm()
    await user.click(await screen.findByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(popup.location.href).toContain('https://auth.example.com'))
    new BroadcastChannel(MCP_WEB_CALLBACK_CHANNEL).postMessage({ callbackUrl: `${window.location.origin}/oauth/mcp/web-callback?code=c&state=s` })
    expect(await screen.findByRole('button', { name: 'Save Entry' })).toBeInTheDocument()
    expect(screen.queryByText('Account')).not.toBeInTheDocument()
    expect(document.body.textContent).not.toContain('5f1d2c3b')
  })

  it('keeps a label the member typed when they connect again', async () => {
    const { user, onCreated } = await openForm()
    await signInConnected(user)
    const label = screen.getByRole('textbox', { name: 'Label' })
    await user.clear(label)
    await user.type(label, 'Product analytics')
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(screen.getByRole('button', { name: 'Connect' }))
    await signInConnected(user)
    expect(screen.getByRole('textbox', { name: 'Label' })).toHaveValue('Product analytics')
    await user.click(screen.getByRole('button', { name: 'Save Entry' }))
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('entry'))
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ name: 'Product analytics' }))
  })

  it('ignores an answer for another address or another sign-in on the channel', async () => {
    const { user } = await openForm()
    await user.click(await screen.findByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(popup.location.href).toContain('https://auth.example.com'))
    new BroadcastChannel(MCP_WEB_CALLBACK_CHANNEL).postMessage({ callbackUrl: 'https://evil.example.invalid/oauth/mcp/web-callback?code=c&state=s' })
    new BroadcastChannel(MCP_WEB_CALLBACK_CHANNEL).postMessage({ callbackUrl: `${window.location.origin}/oauth/mcp/web-callback?code=c&state=other-tab` })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(calls.some(({ op }) => op === 'completeSignIn')).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(calls.at(-1)).toEqual({ op: 'discardSignIn', request: { flowId: 'flow-1' } })
    expect(popup.close).toHaveBeenCalled()
  })

  it('ends the sign-in after a refused save, and keeps it when the server may have been stored', async () => {
    for (const [error, settled] of [[new Error('refused'), 'discardSignIn'], [new McpSaveOutcomeUnknownError(), 'releaseSignIn']] as const) {
      calls = []
      mocks.save.mockRejectedValueOnce(error)
      const { user } = await openForm()
      await user.click(await screen.findByRole('button', { name: 'Sign in' }))
      await waitFor(() => expect(popup.location.href).toContain('https://auth.example.com'))
      new BroadcastChannel(MCP_WEB_CALLBACK_CHANNEL).postMessage({ callbackUrl: `${window.location.origin}/oauth/mcp/web-callback?code=c&state=s` })
      await user.click(await screen.findByRole('button', { name: 'Save Entry' }))
      expect(await screen.findByText('Could not save the server.')).toBeInTheDocument()
      expect(calls.at(-1)).toEqual({ op: settled, request: { flowId: 'flow-1' } })
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
      cleanup()
    }
  })

  it('ends a sign-in cancelled while its code is exchanged, and shows nothing of it', async () => {
    let finish!: (value: unknown) => void
    const completeSignIn = answers.completeSignIn
    answers.completeSignIn = new Promise((resolve) => { finish = resolve })
    const { user } = await openForm()
    await user.click(await screen.findByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(popup.location.href).toContain('https://auth.example.com'))
    new BroadcastChannel(MCP_WEB_CALLBACK_CHANNEL).postMessage({ callbackUrl: `${window.location.origin}/oauth/mcp/web-callback?code=c&state=s` })
    await waitFor(() => expect(calls.some(({ op }) => op === 'completeSignIn')).toBe(true))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    finish(completeSignIn)
    await waitFor(() => expect(calls.filter(({ op }) => op === 'discardSignIn').length).toBeGreaterThan(0))
    expect(screen.queryByText('synthetic@example.invalid')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled()
  })

  it('ends a sign-in whose tool list the core refuses', async () => {
    answers.completeSignIn = { ...answers.completeSignIn as object, tools: { protocolVersion: '2026-07-28', messages: ['not json'] } }
    const { user } = await openForm()
    await user.click(await screen.findByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(popup.location.href).toContain('https://auth.example.com'))
    new BroadcastChannel(MCP_WEB_CALLBACK_CHANNEL).postMessage({ callbackUrl: `${window.location.origin}/oauth/mcp/web-callback?code=c&state=s` })
    expect(await screen.findByText('Could not connect to the server.')).toBeInTheDocument()
    expect(calls.at(-1)).toEqual({ op: 'discardSignIn', request: { flowId: 'flow-1' } })
  })

  it.each([
    ['another issuer', '&iss=https%3A%2F%2Fevil.example.invalid', false],
    ['two issuers', '&iss=https%3A%2F%2Fauth.example.com&iss=https%3A%2F%2Fevil.example.invalid', false],
    ['no issuer from a provider that names itself', '', true],
  ])('forwards no answer with %s to the connector', async (_name, issuer, issRequired) => {
    answers.beginSignIn = { ...answers.beginSignIn as object, issRequired }
    const { user } = await openForm()
    await user.click(await screen.findByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(popup.location.href).toContain('https://auth.example.com'))
    new BroadcastChannel(MCP_WEB_CALLBACK_CHANNEL).postMessage({ callbackUrl: `${window.location.origin}/oauth/mcp/web-callback?code=c&state=s${issuer}` })
    expect(await screen.findByText("This server's sign-in is not supported.")).toBeInTheDocument()
    expect(calls.some(({ op }) => op === 'completeSignIn')).toBe(false)
    expect(calls.at(-1)).toEqual({ op: 'discardSignIn', request: { flowId: 'flow-1' } })
  })

  it('forwards no answer with two states', async () => {
    const { user } = await openForm()
    await user.click(await screen.findByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(popup.location.href).toContain('https://auth.example.com'))
    new BroadcastChannel(MCP_WEB_CALLBACK_CHANNEL).postMessage({ callbackUrl: `${window.location.origin}/oauth/mcp/web-callback?code=c&state=s&state=s` })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(calls.some(({ op }) => op === 'completeSignIn')).toBe(false)
  })

  it('keeps a pasted Basic scheme with its key', async () => {
    answers.detect = { kind: 'apiKey' }
    const { user } = await openForm(JSON.stringify({ mcpServers: { analytics: { url: MCP_URL, headers: { Authorization: 'Basic c3ludGhldGlj' } } } }))
    await user.click(await screen.findByRole('button', { name: 'Connect' }))
    await waitFor(() => expect(calls.some(({ op }) => op === 'listTools')).toBe(true))
    expect(calls.find(({ op }) => op === 'listTools')?.request).toEqual({ url: MCP_URL, headers: { Authorization: 'Basic c3ludGhldGlj' } })
  })

  it('tests a typed key before it saves the server with a new Key Entry', async () => {
    answers.detect = { kind: 'apiKey' }
    const { user, onCreated } = await openForm()
    await user.type(await screen.findByLabelText('API key'), 'synthetic-key')
    answers.listTools = new McpConnectError('unauthorized')
    await user.click(screen.getByRole('button', { name: 'Connect' }))
    expect(await screen.findByText('The server refused this key.')).toBeInTheDocument()
    answers.listTools = TOOLS
    await user.click(screen.getByRole('button', { name: 'Connect' }))
    expect(calls.filter(({ op }) => op === 'listTools').at(-1)?.request).toEqual({ url: MCP_URL, headers: { Authorization: 'Bearer synthetic-key' } })
    await user.click(await screen.findByRole('button', { name: 'Save Entry' }))
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('entry'))
    expect(mocks.save.mock.calls[0][0].connection).toEqual({ kind: 'apiKey', headerName: 'Authorization', prefix: 'Bearer ', value: 'synthetic-key', keyLabel: 'Example MCP Server API key' })
  })

  it('leaves a server the connector cannot reach to the extension', async () => {
    answers.detect = new McpConnectError('blocked')
    const { user } = await openForm()
    expect(await screen.findByText('This server requires the Palladin extension')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Continue in extension' }))
    expect(mocks.handOver).toHaveBeenCalledWith({ type: 'add', server: { url: MCP_URL, name: 'Example' } })
  })

  it('keeps the connector until a cancelled sign-in has ended at the provider', async () => {
    let ended!: () => void
    const { user } = await openForm()
    await user.click(await screen.findByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(popup.location.href).toContain('https://auth.example.com'))
    answers.discardSignIn = new Promise((resolve) => { ended = () => resolve(null) })
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(transport.close).not.toHaveBeenCalled()
    ended()
    await waitFor(() => expect(transport.close).toHaveBeenCalled())
  })

  it('ends the sign-in at the provider when the Vault locks with the dialog open', async () => {
    useAuthStore.setState({ accessToken: 'synthetic', isVaultLocked: false, sessionRevalidating: false })
    const user = userEvent.setup()
    render(<QueryClientProvider client={new QueryClient()}><AuthenticatedSessionBoundary>
      <CreateMcpEntryModal vault={{ id: 'vault-1', name: 'Team' }} typeSelect={null} onClose={vi.fn()} onCreated={vi.fn()} connector={async () => transport} />
    </AuthenticatedSessionBoundary></QueryClientProvider>)
    await user.click(screen.getByRole('textbox', { name: 'URL or JSON configuration' }))
    await user.paste(MCP_URL)
    await user.click(screen.getByRole('button', { name: 'Connect' }))
    await user.click(await screen.findByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(popup.location.href).toContain('https://auth.example.com'))
    new BroadcastChannel(MCP_WEB_CALLBACK_CHANNEL).postMessage({ callbackUrl: `${window.location.origin}/oauth/mcp/web-callback?code=c&state=s` })
    await screen.findByText('synthetic@example.invalid')
    act(() => useAuthStore.setState({ isVaultLocked: true }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(calls.at(-1)).toEqual({ op: 'discardSignIn', request: { flowId: 'flow-1' } }))
    await waitFor(() => expect(transport.close).toHaveBeenCalled())
  })

  it('ends the sign-in at the provider when the dialog closes unsaved', async () => {
    const { user } = await openForm()
    await user.click(await screen.findByRole('button', { name: 'Sign in' }))
    new BroadcastChannel(MCP_WEB_CALLBACK_CHANNEL).postMessage({ callbackUrl: `${window.location.origin}/oauth/mcp/web-callback?code=c&state=s` })
    await screen.findByText('synthetic@example.invalid')
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await waitFor(() => expect(calls.at(-1)).toEqual({ op: 'discardSignIn', request: { flowId: 'flow-1' } }))
  })
})
