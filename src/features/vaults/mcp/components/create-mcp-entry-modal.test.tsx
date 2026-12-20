import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ handOver: vi.fn(), toastSuccess: vi.fn(), installUrl: 'https://chromewebstore.google.com/detail/x' as string | null }))
vi.mock('../mcp-extension-handover', () => ({ handOverMcpServer: mocks.handOver }))
vi.mock('../../../../shared/lib/env', async (original) => {
  const actual = await original<typeof import('../../../../shared/lib/env')>()
  return { env: { ...actual.env, get extensionInstallUrl() { return mocks.installUrl } } }
})
vi.mock('../../../../shared/hooks/use-website-icon', () => ({ useWebsiteIcon: () => null }))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: vi.fn() } }))

import { CreateEntryModal } from '../../components/create-entry-modal'
import type { Vault } from '../../types'

const CONFIG = JSON.stringify({ mcpServers: {
  local: { command: 'npx' },
  analytics: { url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer synthetic-secret', 'X-Region': 'eu', 'X-Team': '${TEAM}' } },
  docs: { url: 'https://docs.example.com/mcp' },
} })
const source = () => screen.getByRole('textbox', { name: 'URL or JSON configuration' })

async function openForm() {
  const user = userEvent.setup()
  const onClose = vi.fn()
  render(<QueryClientProvider client={new QueryClient()}><CreateEntryModal open vault={{ id: 'v1', name: 'Team' } as Vault} onClose={onClose} /></QueryClientProvider>)
  await user.selectOptions(screen.getByRole('combobox', { name: 'Entry Type' }), 'MCP server')
  return { user, onClose }
}

beforeEach(() => {
  mocks.handOver.mockReset().mockResolvedValue('accepted')
  mocks.toastSuccess.mockReset()
  mocks.installUrl = 'https://chromewebstore.google.com/detail/x'
})

describe('adding an MCP server', () => {
  it('continues in the extension with the address and the name only', async () => {
    const { user, onClose } = await openForm()
    await user.click(source())
    await user.paste(CONFIG)
    expect(screen.getByText('mcp.example.com')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByText('Not transferred, enter again in the extension').closest('div')).toHaveTextContent('Authorization, X-Region, X-Team')
    expect(document.body.textContent).not.toContain('synthetic-secret')
    expect(screen.getByText("palladin mcp add 'https://mcp.example.com/mcp'")).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Continue in extension' }))
    expect(mocks.handOver).toHaveBeenCalledWith({ type: 'add', server: { url: 'https://mcp.example.com/mcp', name: 'analytics' } })
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Continue in the Palladin extension')
  })

  it('slides the recognised server in and out, keeping its host while it closes', async () => {
    const { user } = await openForm()
    const slot = screen.getByTestId('mcp-server-slot')
    expect(slot).toHaveStyle({ gridTemplateRows: '0fr', opacity: '0' })
    expect(slot).toHaveClass('motion-reduce:transition-none')
    await user.type(source(), 'https://mcp.example.com/mcp')
    expect(slot).toHaveStyle({ gridTemplateRows: '1fr', opacity: '1' })
    expect(slot).not.toHaveAttribute('aria-hidden')
    await user.clear(source())
    expect(slot).toHaveStyle({ gridTemplateRows: '0fr', opacity: '0' })
    expect(slot).toHaveAttribute('aria-hidden', 'true')
    expect(slot).toHaveTextContent('mcp.example.com')
  })

  it('lets the member choose between several remote servers', async () => {
    const { user } = await openForm()
    await user.click(source())
    await user.paste(CONFIG)
    await user.selectOptions(screen.getByRole('combobox', { name: 'Server' }), 'docs')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.queryByText('Not transferred, enter again in the extension')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Continue in extension' }))
    expect(mocks.handOver).toHaveBeenCalledWith({ type: 'add', server: { url: 'https://docs.example.com/mcp', name: 'docs' } })
  })

  it.each([
    ['http://mcp.example.com', 'Only HTTPS servers are supported.'], ['https://localhost/mcp', 'A local address cannot be used.'],
    ['nonsense', 'Enter a valid URL.'], ['{"mcpServers":{"a":{"command":"npx"}}}', 'The configuration has no remote (URL) server.'],
  ])('explains why %s cannot be added', async (input, message) => {
    const { user } = await openForm()
    await user.click(source())
    await user.paste(input)
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByText(message)).toBeInTheDocument()
    expect(source()).toHaveValue(input)
  })

  it('offers installation and the command line without the extension, and keeps the input', async () => {
    mocks.handOver.mockResolvedValue('notInstalled')
    const { user, onClose } = await openForm()
    await user.type(source(), 'https://mcp.example.com/mcp')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.click(screen.getByRole('button', { name: 'Continue in extension' }))
    expect(await screen.findByText('The Palladin extension was not found.')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Continue in extension' })).toHaveLength(1)
    expect(screen.getByRole('link', { name: 'Install the Palladin extension' })).toHaveAttribute('href', mocks.installUrl)
    expect(onClose).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(source()).toHaveValue('https://mcp.example.com/mcp')
  })

  it.each([['locked', 'Unlock the Palladin extension and try again.'], ['unknown', 'The extension did not confirm. Check it before you try again.']])(
    'says what to do when the extension is %s', async (result, message) => {
      mocks.handOver.mockResolvedValue(result)
      const { user } = await openForm()
      await user.type(source(), 'https://mcp.example.com/mcp')
      await user.click(screen.getByRole('button', { name: 'Continue' }))
      await user.click(screen.getByRole('button', { name: 'Continue in extension' }))
      expect(await screen.findByText(message)).toBeInTheDocument()
      expect(screen.queryByRole('link')).not.toBeInTheDocument()
    })

  it('returns to the regular form with another type', async () => {
    const { user } = await openForm()
    await user.selectOptions(screen.getByRole('combobox', { name: 'Entry Type' }), 'Key — API key, token, env variable')
    expect(source).toThrow()
    expect(screen.getByRole('button', { name: 'Save Entry' })).toBeInTheDocument()
  })
})
