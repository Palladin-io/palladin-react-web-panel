import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { RecoveryKeyStep } from './recovery-key-step'

vi.mock('../../../shared/lib/analytics', () => ({
  analytics: { capture: vi.fn() },
}))

const SAMPLE_WORDS = [
  'alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot',
  'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima',
  'mike', 'nova', 'oscar', 'papa', 'quebec', 'romeo',
  'sierra', 'tango', 'ultra', 'victor', 'whisky', 'xray',
]

describe('RecoveryKeyStep', () => {
  it('renders all 24 words numbered', () => {
    render(<RecoveryKeyStep mnemonic={SAMPLE_WORDS} onContinue={vi.fn()} />)
    for (const word of SAMPLE_WORDS) {
      expect(screen.getByText(word)).toBeInTheDocument()
    }
    expect(screen.getByText('1')).toBeInTheDocument()
    expect(screen.getByText('24')).toBeInTheDocument()
  })

  it('keeps the phrase out of analytics capture and offers an export', () => {
    render(<RecoveryKeyStep mnemonic={SAMPLE_WORDS} onContinue={vi.fn()} />)

    expect(screen.getByText('alpha').closest('ol')).toHaveClass('ph-no-capture')
    expect(screen.getByRole('button', { name: /export as .txt/i })).toBeInTheDocument()
  })

  it('copies the mnemonic to the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    render(<RecoveryKeyStep mnemonic={SAMPLE_WORDS} onContinue={vi.fn()} />)

    await act(async () => {
      screen.getByRole('button', { name: /copy to clipboard/i }).click()
    })

    expect(writeText).toHaveBeenCalledWith(SAMPLE_WORDS.join(' '))
  })

  it('shows a warning banner', () => {
    render(<RecoveryKeyStep mnemonic={SAMPLE_WORDS} onContinue={vi.fn()} />)
    expect(
      screen.getByText(/cannot recover your vault without this key/i),
    ).toBeInTheDocument()
  })

  it('continues only after the saved-phrase acknowledgement', async () => {
    const onContinue = vi.fn()
    const user = userEvent.setup()
    render(<RecoveryKeyStep mnemonic={SAMPLE_WORDS} onContinue={onContinue} />)

    await user.click(screen.getByRole('button', { name: /^continue$/i }))
    expect(onContinue).not.toHaveBeenCalled()
    expect(screen.getByRole('checkbox', { name: /saved my recovery key/i })).toHaveAttribute('aria-invalid', 'true')

    await user.click(screen.getByRole('checkbox', { name: /saved my recovery key/i }))
    await user.click(screen.getByRole('button', { name: /^continue$/i }))
    expect(onContinue).toHaveBeenCalledTimes(1)
  })

  it('fires the recovery-key-page-viewed analytics event on mount', async () => {
    const { analytics } = await import('../../../shared/lib/analytics')
    render(<RecoveryKeyStep mnemonic={SAMPLE_WORDS} onContinue={vi.fn()} />)
    expect(analytics.capture).toHaveBeenCalledWith(
      'onboarding',
      'recovery-key-page-viewed',
    )
  })
})
