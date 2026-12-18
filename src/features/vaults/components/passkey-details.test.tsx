import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { PasskeyContentV1 } from '@palladin/crypto'
import { PasskeyDetails } from './passkey-details'

const copySecret = vi.hoisted(() => vi.fn(async () => true))
vi.mock('../../../shared/lib/clipboard', () => ({ copySecretToClipboard: copySecret, copyToClipboard: vi.fn() }))

const KEY = 'fixture-private-key'
const WARNING = 'Anyone with this key can sign in to this account.'
const passkey: PasskeyContentV1 = {
  credentialId: 'credential-1', rpId: 'example.com', rpName: 'Example', userHandle: 'user-1', username: 'alice', userDisplayName: null,
  algorithm: -49, privateKey: KEY, createdAt: '2026-03-14T09:00:00.000Z', notes: null, customFields: [],
}

describe('PasskeyDetails', () => {
  it('hides the private key like a password and warns only while it is shown', async () => {
    render(<PasskeyDetails passkey={passkey} />)
    for (const value of ['example.com', 'alice', 'Post-quantum (ML-DSA-65)', 'March 14, 2026']) {
      expect(screen.getByText(value)).toBeInTheDocument()
    }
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

  it('omits a creation date an imported passkey does not have', () => {
    render(<PasskeyDetails passkey={{ ...passkey, algorithm: -7, createdAt: null }} />)
    expect(screen.getByText('Standard (ES256)')).toBeInTheDocument()
    expect(screen.queryByText('Created')).not.toBeInTheDocument()
  })
})
