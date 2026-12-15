import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IncorrectMasterPasswordError } from '../use-confirm-master-password'
import { PasskeyDetails } from './passkey-details'

const confirm = vi.hoisted(() => vi.fn())
const copySecret = vi.hoisted(() => vi.fn(async () => true))

vi.mock('../use-confirm-master-password', async (importOriginal) => ({
  ...await importOriginal<typeof import('../use-confirm-master-password')>(),
  useConfirmMasterPassword: () => ({ mutate: confirm, isPending: false }),
}))
vi.mock('../../../shared/lib/clipboard', () => ({ copySecretToClipboard: copySecret, copyToClipboard: vi.fn() }))

const KEY = 'fixture-private-key'
const WARNING = 'Anyone with this key can sign in to this account.'
const passkey = {
  credentialId: 'credential-1', rpId: 'example.com', userHandle: 'user-1', username: 'alice',
  algorithm: -49, privateKey: KEY, createdAt: '2026-03-14T09:00:00.000Z',
} as const

async function enterPassword() {
  await userEvent.type(screen.getByLabelText('Master Password'), 'fixture')
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
}

describe('PasskeyDetails', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    confirm.mockImplementation((_password, { onSuccess }) => onSuccess())
  })

  it('keeps the key hidden until the master password is confirmed, then warns', async () => {
    render(<PasskeyDetails passkey={passkey} />)
    expect(screen.getByText('Post-quantum (ML-DSA-65)')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Reveal' }))
    expect(screen.queryByText(KEY)).not.toBeInTheDocument()
    await enterPassword()
    expect(screen.getByText(KEY)).toBeInTheDocument()
    expect(screen.getByText(WARNING)).toBeInTheDocument()
    expect(copySecret).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Hide' }))
    expect(screen.queryByText(KEY)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Reveal' }))
    expect(screen.getByLabelText('Master Password')).toHaveValue('')
  })

  it('copies a hidden key only after the password', async () => {
    render(<PasskeyDetails passkey={passkey} />)
    await userEvent.click(screen.getByRole('button', { name: 'Copy private key' }))
    expect(copySecret).not.toHaveBeenCalled()
    await enterPassword()
    await waitFor(() => expect(copySecret).toHaveBeenCalledWith(KEY))
    expect(screen.getByText(WARNING)).toBeInTheDocument()
  })

  it('reports a wrong password and reveals nothing', async () => {
    confirm.mockImplementation((_password, { onError }) => onError(new IncorrectMasterPasswordError()))
    render(<PasskeyDetails passkey={passkey} />)
    await userEvent.click(screen.getByRole('button', { name: 'Reveal' }))
    await enterPassword()
    expect(screen.getByText('Incorrect master password')).toBeInTheDocument()
    expect(screen.queryByText(KEY)).not.toBeInTheDocument()
  })
})
