import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { PasskeyDetails } from './passkey-details'

const copySecret = vi.hoisted(() => vi.fn(async () => true))
vi.mock('../../../shared/lib/clipboard', () => ({ copySecretToClipboard: copySecret, copyToClipboard: vi.fn() }))

const KEY = 'fixture-private-key'
const WARNING = 'Anyone with this key can sign in to this account.'
const passkey = {
  credentialId: 'credential-1', rpId: 'example.com', userHandle: 'user-1', username: 'alice',
  algorithm: -49, privateKey: KEY, createdAt: '2026-03-14T09:00:00.000Z',
} as const

describe('PasskeyDetails', () => {
  it('hides the private key like a password and warns only while it is shown', async () => {
    render(<PasskeyDetails passkey={passkey} />)
    expect(screen.getByText('Post-quantum (ML-DSA-65)')).toBeInTheDocument()
    expect(screen.queryByText(KEY)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Reveal' }))
    expect(screen.getByText(KEY)).toBeInTheDocument()
    expect(screen.getByText(WARNING)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Hide' }))
    expect(screen.queryByText(KEY)).not.toBeInTheDocument()
    expect(screen.queryByText(WARNING)).not.toBeInTheDocument()
  })

  it('copies the hidden key through the auto-clearing clipboard', async () => {
    render(<PasskeyDetails passkey={passkey} />)
    await userEvent.click(screen.getByRole('button', { name: 'Copy private key' }))
    await waitFor(() => expect(copySecret).toHaveBeenCalledWith(KEY))
    expect(screen.queryByText(KEY)).not.toBeInTheDocument()
  })
})
