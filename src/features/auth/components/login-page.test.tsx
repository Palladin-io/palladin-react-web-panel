import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { toast } from 'sonner'
import { AuthRateLimitError } from '../api/auth-api'
import { SecretKeyRequiredError } from '../../../shared/crypto/identity-kdf'
import { LoginPage } from './login-page'
import { useAuthStore } from '../stores/auth-store'

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

// Controllable mock for the password-login handshake.
const pending = vi.hoisted(() => ({ password: false, totp: false, manual: false }))
const startMutate = vi.hoisted(() => vi.fn())
const totpMutate = vi.hoisted(() => vi.fn())
const navigateMock = vi.hoisted(() => vi.fn())
const clearClientSessionMock = vi.hoisted(() => vi.fn())

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  Link: ({ children, to, search, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { to: string; search?: { redirect?: string } }) => (
    <a {...props} href={to + (search?.redirect ? `?redirect=${encodeURIComponent(search.redirect)}` : '')}>{children}</a>
  ),
}))

// The QR flow stays in its first state so the test exercises the method switch, not the network.
vi.mock('../hooks/use-qr-sign-in', () => ({
  useQrSignIn: () => ({ state: { step: 'starting' }, restart: vi.fn(), cancel: vi.fn() }),
}))

vi.mock('../hooks/use-password-login', () => ({
  usePasswordLogin: () => ({
    cancel: vi.fn(),
    isPending: pending.manual,
    start: { mutate: startMutate, isPending: pending.password },
    submitTotp: { mutate: totpMutate, isPending: pending.totp },
  }),
}))

vi.mock('../session/client-session', async () => ({
  ...await vi.importActual('../session/client-session'),
  clearClientSession: clearClientSessionMock,
}))

vi.mock('./secret-key-required-step', () => ({
  SecretKeyRequiredStep: ({ onSecretKeyStored }: { onSecretKeyStored: () => void }) => (
    <button type="button" onClick={onSecretKeyStored}>synthetic secret key received</button>
  ),
}))

vi.mock('../hooks/use-identity-kdf-migration', () => ({
  useIdentityKdfMigration: () => ({
    mutate: vi.fn(),
    isPending: false,
  }),
}))

describe('LoginPage', () => {
  beforeEach(() => {
    pending.password = pending.totp = pending.manual = false
    useAuthStore.getState().logout()
    vi.mocked(toast.error).mockReset()
    startMutate.mockReset()
    totpMutate.mockReset()
    navigateMock.mockReset()
    clearClientSessionMock.mockReset().mockResolvedValue(undefined)
  })

  it('reacts to an automatic session installation and preserves the validated deep link', async () => {
    render(<LoginPage redirectTo="/vaults?intent=import#selected" />)
    expect(navigateMock).not.toHaveBeenCalled()
    act(() => {
      useAuthStore.getState().setTokens({ accessToken: 'synthetic-access', sessionId: 'synthetic-refresh',
        userId: '11111111-1111-4111-8111-111111111111', isOnboarded: true })
      useAuthStore.getState().unlockVault(new Uint8Array(32), new Uint8Array(32))
    })
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith({ href: '/vaults?intent=import#selected', replace: true }))
    expect(navigateMock).toHaveBeenCalledOnce()
  })

  it.each(['password', 'totp', 'manual'] as const)('waits for pending %s work before reacting to installed keys', (kind) => {
    pending[kind] = true
    const view = render(<LoginPage redirectTo="/vaults" />)
    act(() => {
      useAuthStore.getState().setTokens({ accessToken: 'synthetic-access', sessionId: 'synthetic-refresh',
        userId: '11111111-1111-4111-8111-111111111111', isOnboarded: true })
      useAuthStore.getState().unlockVault(new Uint8Array(32), new Uint8Array(32))
    })
    expect(navigateMock).not.toHaveBeenCalled()
    pending[kind] = false
    view.rerender(<LoginPage redirectTo="/vaults" />)
    expect(navigateMock).toHaveBeenCalledExactlyOnceWith({ href: '/vaults', replace: true })
  })

  it('redirects an asynchronously restored locked session through Unlock', () => {
    render(<LoginPage redirectTo="/vaults" />)
    act(() => {
      useAuthStore.getState().setTokens({ accessToken: 'synthetic-access', sessionId: 'synthetic-refresh',
        userId: '11111111-1111-4111-8111-111111111111', isOnboarded: true })
    })
    expect(navigateMock).toHaveBeenCalledExactlyOnceWith({ to: '/unlock', search: { redirect: '/vaults' }, replace: true })
  })

  it('waits for authoritative revalidation before redirecting a restored session', () => {
    render(<LoginPage redirectTo="/vaults" />)
    act(() => { useAuthStore.setState({ sessionRevalidating: true, sessionId: 'restored-session', accessToken: 'restored-access' }) })
    expect(navigateMock).not.toHaveBeenCalled()
    act(() => { useAuthStore.setState({ sessionRevalidating: false }) })
    expect(navigateMock).toHaveBeenCalledExactlyOnceWith({ to: '/unlock', search: { redirect: '/vaults' }, replace: true })
  })

  it('preserves only the clean sharing return when switching to registration', () => {
    const destination = '/share/00112233-4455-4677-8899-aabbccddeeff'
    render(<LoginPage redirectTo={`${destination}#key=synthetic`} />)
    expect(screen.getByRole('link', { name: /create an account/i }))
      .toHaveAttribute('href', `/register?redirect=${encodeURIComponent(destination)}`)
    act(() => {
      useAuthStore.getState().setTokens({ accessToken: 'synthetic-access', sessionId: 'synthetic-refresh',
        userId: '11111111-1111-4111-8111-111111111111', isOnboarded: true })
      useAuthStore.getState().unlockVault(new Uint8Array(32), new Uint8Array(32))
    })
    expect(navigateMock).toHaveBeenCalledWith({ href: destination, replace: true })
  })

  it('renders the wordmark and the email/password fields', () => {
    const { container } = render(<LoginPage />)
    expect(screen.getByRole('heading', { name: /sign in/i })).toBeInTheDocument()
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/master password/i)).toBeInTheDocument()
    expect(screen.queryByLabelText(/account secret/i)).not.toBeInTheDocument()
    expect(container.firstElementChild).toHaveClass('auth-shell')
    expect(container.firstElementChild).not.toHaveClass('dark')
    expect(screen.getByRole('link', { name: /create an account/i })).toHaveAttribute('href', expect.stringMatching(/^\/register/))
  })

  it('offers only e-mail and password or a QR code, without OAuth providers', async () => {
    const user = userEvent.setup()
    render(<LoginPage />)
    expect(screen.queryByRole('button', { name: /google|apple|continue with x/i })).not.toBeInTheDocument()
    const qr = screen.getByRole('button', { name: /sign in with qr code/i })
    expect(screen.getByRole('button', { name: /^sign in$/i })).toBeInTheDocument()

    await user.click(qr)
    expect(screen.getByRole('heading', { name: /sign in with qr code/i })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /use e-mail and password/i }))
    expect(screen.getByRole('button', { name: /^sign in$/i })).toBeInTheDocument()
  })

  it('renders the terms footer and names every missing field under its input', async () => {
    const user = userEvent.setup()
    render(<LoginPage />)
    expect(screen.getByText(/by continuing, you agree to our/i)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^sign in$/i }))
    expect(startMutate).not.toHaveBeenCalled()
    expect(screen.getByLabelText(/email/i)).toHaveAccessibleDescription('Email is required')
    expect(screen.getByLabelText(/master password/i)).toHaveAccessibleDescription('Master password is required')
  })

  it('submits email + password through the login handshake', async () => {
    const user = userEvent.setup()
    render(<LoginPage />)

    await user.type(screen.getByLabelText(/email/i), 'user@example.com')
    await user.type(screen.getByLabelText(/master password/i), 'hunter2hunter2')
    await user.click(screen.getByRole('button', { name: /^sign in$/i }))

    expect(startMutate).toHaveBeenCalledTimes(1)
    expect(startMutate.mock.calls[0][0]).toEqual({
      email: 'user@example.com',
      password: 'hunter2hunter2',
    })
  })

  it('keeps the entered credentials while signing in again after the Secret Key arrives, and after a failure', async () => {
    const user = userEvent.setup()
    startMutate.mockImplementationOnce((_input, options) => {
      options.onError(new SecretKeyRequiredError('11111111-1111-4111-8111-111111111111'))
    })
    const view = render(<LoginPage />)
    await user.type(screen.getByLabelText(/email/i), 'jan@example.com')
    await user.type(screen.getByLabelText(/master password/i), 'hunter2hunter2')
    await user.click(screen.getByRole('button', { name: /^sign in$/i }))

    pending.password = true
    await user.click(screen.getByRole('button', { name: /synthetic secret key received/i }))
    expect(startMutate).toHaveBeenLastCalledWith(
      { email: 'jan@example.com', password: 'hunter2hunter2' }, expect.anything())
    expect(screen.getByLabelText(/email/i)).toHaveValue('jan@example.com')
    expect(screen.getByLabelText(/master password/i)).toHaveValue('hunter2hunter2')
    expect(screen.getByRole('button', { name: /signing in/i })).toBeDisabled()

    pending.password = false
    act(() => {
      const options = startMutate.mock.lastCall?.[1]
      options.onError(new Error('synthetic failure'))
      options.onSettled()
    })
    view.rerender(<LoginPage />)
    expect(toast.error).toHaveBeenCalledWith('Incorrect email or password')
    expect(screen.getByLabelText(/email/i)).toHaveAccessibleDescription('Incorrect email or password')
    expect(screen.getByLabelText(/master password/i)).toHaveAccessibleDescription('Incorrect email or password')
    expect(screen.getByLabelText(/master password/i)).toHaveFocus()
    expect(screen.getByLabelText(/email/i)).toHaveValue('jan@example.com')
    await user.click(screen.getByRole('button', { name: /^sign in$/i }))
    expect(startMutate).toHaveBeenCalledTimes(3)
  })

  it('advances to the TOTP challenge when the server requires it', async () => {
    // Make the login handshake resolve into a TOTP challenge.
    startMutate.mockImplementation((_input, opts) => {
      opts.onSuccess({ kind: 'totp', challengeToken: 'chal-123' })
    })
    const user = userEvent.setup()
    render(<LoginPage />)

    await user.type(screen.getByLabelText(/email/i), 'user@example.com')
    await user.type(screen.getByLabelText(/master password/i), 'hunter2hunter2')
    await user.click(screen.getByRole('button', { name: /^sign in$/i }))

    expect(screen.getByLabelText(/authentication code/i)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /use a recovery code instead/i }),
    ).toBeInTheDocument()
  })

  it('returns to the requested deep link after password login', async () => {
    startMutate.mockImplementation((_input, options) => {
      options.onSuccess({ kind: 'authenticated' })
    })
    const user = userEvent.setup()

    render(
      <LoginPage redirectTo="/vaults/vault-1/entries/entry-1?tab=logs#history" />,
    )

    await user.type(screen.getByLabelText(/email/i), 'user@example.com')
    await user.type(screen.getByLabelText(/master password/i), 'hunter2hunter2')
    await user.click(screen.getByRole('button', { name: /^sign in$/i }))

    expect(navigateMock).toHaveBeenCalledWith({
      href: '/vaults/vault-1/entries/entry-1?tab=logs#history',
    })
  })

  it('returns to the requested deep link after the TOTP challenge', async () => {
    startMutate.mockImplementation((_input, options) => {
      options.onSuccess({ kind: 'totp', challengeToken: 'challenge-1' })
    })
    totpMutate.mockImplementation((_input, options) => {
      options.onSuccess()
    })
    const user = userEvent.setup()

    render(<LoginPage redirectTo="/vaults/vault-1/entries/entry-1" />)

    await user.type(screen.getByLabelText(/email/i), 'user@example.com')
    await user.type(screen.getByLabelText(/master password/i), 'hunter2hunter2')
    await user.click(screen.getByRole('button', { name: /^sign in$/i }))
    await user.type(screen.getByLabelText(/authentication code/i), '123456')
    await user.click(screen.getByRole('button', { name: /^verify$/i }))

    expect(navigateMock).toHaveBeenCalledWith({
      href: '/vaults/vault-1/entries/entry-1',
    })
  })

  it('shows the localized rate-limit error for the password step', async () => {
    startMutate.mockImplementation((_input, options) => {
      options.onError(new AuthRateLimitError(60))
    })
    const user = userEvent.setup()
    render(<LoginPage />)

    await user.type(screen.getByLabelText(/email/i), 'user@example.com')
    await user.type(screen.getByLabelText(/master password/i), 'hunter2hunter2')
    await user.click(screen.getByRole('button', { name: /^sign in$/i }))

    expect(toast.error).toHaveBeenCalledWith('Too many attempts. Try again later.')
  })

  it('keeps the TOTP challenge active when verification is rate-limited', async () => {
    startMutate.mockImplementation((_input, options) => {
      options.onSuccess({ kind: 'totp', challengeToken: 'challenge-1' })
    })
    totpMutate.mockImplementation((_input, options) => {
      options.onError(new AuthRateLimitError(60))
    })
    const user = userEvent.setup()
    render(<LoginPage />)

    await user.type(screen.getByLabelText(/email/i), 'user@example.com')
    await user.type(screen.getByLabelText(/master password/i), 'hunter2hunter2')
    await user.click(screen.getByRole('button', { name: /^sign in$/i }))
    await user.type(screen.getByLabelText(/authentication code/i), '123456')
    await user.click(screen.getByRole('button', { name: /^verify$/i }))

    expect(toast.error).toHaveBeenCalledWith('Too many attempts. Try again later.')
    expect(screen.getByLabelText(/authentication code/i)).toHaveFocus()
  })
})
