import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { MasterPasswordStep } from './master-password-step'

vi.mock('../../../shared/lib/analytics', () => ({
  analytics: { capture: vi.fn() },
}))

describe('MasterPasswordStep', () => {
  it('continues only with a strong enough password that matches its confirmation', async () => {
    const onContinue = vi.fn()
    const user = userEvent.setup()
    render(<MasterPasswordStep onContinue={onContinue} />)

    const submit = screen.getByRole('button', { name: /set master password/i })
    await user.type(screen.getByLabelText(/^master password$/i), 'short')
    await user.click(submit)
    expect(onContinue).not.toHaveBeenCalled()
    expect(screen.getByText(/too short/i)).toBeInTheDocument()

    await user.clear(screen.getByLabelText(/^master password$/i))
    await user.type(screen.getByLabelText(/^master password$/i), 'Abcdef1!ghijk')
    await user.click(submit)
    expect(onContinue).not.toHaveBeenCalled()
    expect(screen.getByLabelText(/confirm password/i)).toHaveAccessibleDescription('Confirm your master password')

    await user.type(screen.getByLabelText(/confirm password/i), 'Abcdef1!ghijk')
    await user.click(submit)
    expect(onContinue).toHaveBeenCalledWith('Abcdef1!ghijk')
  })

  it('shows an error when passwords do not match', async () => {
    const user = userEvent.setup()
    render(<MasterPasswordStep onContinue={vi.fn()} />)

    await user.type(screen.getByLabelText(/^master password$/i), 'Abcdef1!ghijk')
    await user.type(screen.getByLabelText(/confirm password/i), 'Different1!')
    await user.tab()

    expect(screen.getByLabelText(/confirm password/i)).toHaveAccessibleDescription('Passwords do not match.')
  })

  it('invokes onContinue with the password when submitted', async () => {
    const onContinue = vi.fn()
    const user = userEvent.setup()
    render(<MasterPasswordStep onContinue={onContinue} />)

    await user.type(screen.getByLabelText(/^master password$/i), 'Abcdef1!ghijk')
    await user.type(screen.getByLabelText(/confirm password/i), 'Abcdef1!ghijk')
    await user.click(screen.getByRole('button', { name: /set master password/i }))

    expect(onContinue).toHaveBeenCalledWith('Abcdef1!ghijk')
  })

  it('fires the setup-page-viewed analytics event on mount', async () => {
    const { analytics } = await import('../../../shared/lib/analytics')
    render(<MasterPasswordStep onContinue={vi.fn()} />)
    expect(analytics.capture).toHaveBeenCalledWith('onboarding', 'setup-page-viewed')
  })
})
