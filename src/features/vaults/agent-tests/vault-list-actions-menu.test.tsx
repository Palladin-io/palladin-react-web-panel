import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const probe = vi.hoisted(() => ({
  navigate: vi.fn(),
  ensure: vi.fn(),
  toastError: vi.fn(),
  privateKey: new Uint8Array(32).fill(1) as Uint8Array | null,
}))

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => probe.navigate }))
vi.mock('sonner', () => ({ toast: { error: probe.toastError } }))
vi.mock('../../auth', () => ({
  useAuthStore: (selector: (state: { privateKey: Uint8Array | null }) => unknown) =>
    selector({ privateKey: probe.privateKey }),
}))
vi.mock('./ensure-agent-tests-vault', () => ({ ensureAgentTestsVault: probe.ensure }))

import { VaultListActionsMenu } from './vault-list-actions-menu'

const trigger = () => screen.getByRole('button', { name: 'More actions' })
const item = () => screen.getByRole('menuitem', { name: 'Create Agent Tests Vault' })

describe('VaultListActionsMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    probe.privateKey = new Uint8Array(32).fill(1)
  })

  it('opens a menu with the Agent Tests action and closes on Escape', () => {
    render(<VaultListActionsMenu />)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    fireEvent.click(trigger())
    expect(item()).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('ensures the Vault once, disables the trigger while running and opens the Vault', async () => {
    let resolve: (value: { status: 'ready'; vaultId: string }) => void = () => {}
    probe.ensure.mockReturnValue(new Promise((done) => { resolve = done }))
    render(<VaultListActionsMenu />)

    fireEvent.click(trigger())
    fireEvent.click(item())
    expect(probe.ensure).toHaveBeenCalledExactlyOnceWith(probe.privateKey)
    expect(screen.getByRole('button', { name: 'Creating...' })).toBeDisabled()

    resolve({ status: 'ready', vaultId: 'agent-tests' })
    await waitFor(() => expect(probe.navigate).toHaveBeenCalledWith({
      to: '/vaults/$vaultId', params: { vaultId: 'agent-tests' },
    }))
    expect(trigger()).toBeEnabled()
  })

  it('shows an error toast and stays usable when ensure fails', async () => {
    probe.ensure.mockResolvedValue({ status: 'failed' })
    render(<VaultListActionsMenu />)

    fireEvent.click(trigger())
    fireEvent.click(item())

    await waitFor(() => expect(probe.toastError).toHaveBeenCalledWith('Could not create the vault. Please try again.'))
    expect(probe.navigate).not.toHaveBeenCalled()
    expect(trigger()).toBeEnabled()
  })

  it('is disabled while the Vault is locked', () => {
    probe.privateKey = null
    render(<VaultListActionsMenu />)
    expect(trigger()).toBeDisabled()
  })
})
