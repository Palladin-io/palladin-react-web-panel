import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RegisterCredentialsStep } from './register-credentials-step'

const pwnedCheck = vi.hoisted(() => vi.fn())

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, ...props }: { children: React.ReactNode }) => (
    <a {...props}>{children}</a>
  ),
}))
vi.mock('../../../../shared/lib/hibp', () => ({ checkPasswordPwned: pwnedCheck }))

describe('RegisterCredentialsStep', () => {
  beforeEach(() => {
    pwnedCheck.mockReset().mockResolvedValue({ pwned: false, count: 0 })
  })

  it('reports every missing requirement on submit instead of continuing', async () => {
    const onContinue = vi.fn()
    const user = userEvent.setup()
    render(<RegisterCredentialsStep onContinue={onContinue} />)

    await user.click(screen.getByRole('button', { name: /continue/i }))
    expect(onContinue).not.toHaveBeenCalled()
    expect(screen.getByLabelText(/email/i)).toHaveAccessibleDescription('Enter a valid email address')
    expect(screen.getByLabelText(/^master password$/i)).toHaveAccessibleDescription('Master password is required')
    expect(screen.getByLabelText(/confirm master password/i)).toHaveAccessibleDescription('Confirm your master password')
    expect(screen.getByText(/too short/i)).toBeInTheDocument()
  })

  it('names a field error once the user leaves the field, not while typing', async () => {
    const user = userEvent.setup()
    render(<RegisterCredentialsStep onContinue={vi.fn()} />)
    const email = screen.getByLabelText(/email/i)
    const confirm = screen.getByLabelText(/confirm master password/i)

    await user.type(email, 'user')
    expect(email).toHaveAttribute('aria-invalid', 'false')
    await user.type(screen.getByLabelText(/^master password$/i), 'StrongPass123')
    expect(email).toHaveAccessibleDescription('Enter a valid email address')

    await user.type(confirm, 'Strong')
    expect(confirm).toHaveAttribute('aria-invalid', 'false')
    await user.tab()
    expect(confirm).toHaveAccessibleDescription("Passwords don't match")
    await user.type(confirm, 'Pass123')
    expect(confirm).toHaveAttribute('aria-invalid', 'false')
  })

  it('passes the trimmed email and password to onContinue', async () => {
    const onContinue = vi.fn()
    const user = userEvent.setup()
    render(<RegisterCredentialsStep onContinue={onContinue} />)

    await user.type(screen.getByLabelText(/email/i), '  user@example.com  ')
    await user.type(screen.getByLabelText(/^master password$/i), 'StrongPass123')
    await user.type(screen.getByLabelText(/confirm master password/i), 'StrongPass123')
    await user.click(screen.getByRole('button', { name: /continue/i }))

    expect(onContinue).toHaveBeenCalledWith({
      email: 'user@example.com',
      password: 'StrongPass123',
    })
  })

  it('warns when the password appears in a breach (advisory, not blocking)', async () => {
    pwnedCheck.mockResolvedValue({ pwned: true, count: 9 })
    const user = userEvent.setup()
    render(<RegisterCredentialsStep onContinue={vi.fn()} />)

    await user.type(screen.getByLabelText(/^master password$/i), 'StrongPass123')
    expect(
      await screen.findByText(/found in a data breach/i),
    ).toBeInTheDocument()
  })
})
