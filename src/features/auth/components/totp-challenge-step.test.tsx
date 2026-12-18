import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { TotpChallengeStep } from './totp-challenge-step'

function setup(props: Partial<React.ComponentProps<typeof TotpChallengeStep>> = {}) {
  const onSubmit = vi.fn()
  const onBack = vi.fn()
  render(
    <TotpChallengeStep
      isPending={false}
      errorMessage={null}
      onSubmit={onSubmit}
      onBack={onBack}
      onFieldChange={vi.fn()}
      {...props}
    />,
  )
  return { onSubmit, onBack }
}

describe('TotpChallengeStep', () => {
  it('rejects an incomplete code on submit and accepts a full 6-digit code', async () => {
    const user = userEvent.setup()
    const { onSubmit } = setup()
    const verify = screen.getByRole('button', { name: /^verify$/i })
    await user.type(screen.getByLabelText(/authentication code/i), '123')
    await user.click(verify)
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByText(/invalid code/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/authentication code/i), '456')
    await user.click(verify)
    expect(onSubmit).toHaveBeenCalledWith('123456')
  })

  it('clears the missing-code error when switching to a recovery code', async () => {
    const user = userEvent.setup()
    setup()
    await user.click(screen.getByRole('button', { name: /^verify$/i }))
    expect(screen.getByLabelText(/authentication code/i)).toHaveAccessibleDescription(/code is required/i)
    await user.click(screen.getByRole('button', { name: /use a recovery code instead/i }))
    expect(screen.getByLabelText(/recovery code/i)).toHaveAttribute('aria-invalid', 'false')
  })

  it('strips non-digits from the TOTP code', async () => {
    const user = userEvent.setup()
    setup()
    const input = screen.getByLabelText(/authentication code/i)
    await user.type(input, '12ab34cd56')
    expect(input).toHaveValue('123456')
  })

  it('submits the entered code', async () => {
    const user = userEvent.setup()
    const { onSubmit } = setup()
    await user.type(screen.getByLabelText(/authentication code/i), '654321')
    await user.click(screen.getByRole('button', { name: /^verify$/i }))
    expect(onSubmit).toHaveBeenCalledWith('654321')
  })

  it('falls back to a recovery code', async () => {
    const user = userEvent.setup()
    const { onSubmit } = setup()
    await user.click(screen.getByRole('button', { name: /use a recovery code instead/i }))
    const input = screen.getByLabelText(/recovery code/i)
    await user.type(input, 'ABCD-1234')
    await user.click(screen.getByRole('button', { name: /^verify$/i }))
    expect(onSubmit).toHaveBeenCalledWith('ABCD-1234')
  })

  it('marks the code invalid after a failed verification', () => {
    setup({ errorMessage: 'Invalid code. Please try again.' })
    expect(screen.getByLabelText(/authentication code/i)).toHaveAccessibleDescription(/invalid code/i)
  })
})
