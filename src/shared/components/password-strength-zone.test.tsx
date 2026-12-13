import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { evaluatePasswordStrength } from '../lib/password-strength'
import { PasswordStrengthZone } from './password-strength-zone'

function renderZone(password: string, issues: string[] = []) {
  const { score } = evaluatePasswordStrength(password)
  return render(<PasswordStrengthZone password={password} score={score} issues={issues} />)
}

function requirement(name: RegExp) {
  return screen.getByText(name).closest('li')
}

describe('PasswordStrengthZone', () => {
  it.each([
    ['short', 'Too short', 'var(--cv-primary)'],
    ['abcdefgh', 'Weak', 'var(--cv-primary)'],
    ['abcdefghijkl', 'Fair', 'var(--cv-premium)'],
    ['Correct-horse-91!', 'Very strong', 'var(--cv-success)'],
  ])('labels %s as %s and recolours the zone', (password, label, tone) => {
    renderZone(password)
    expect(screen.getByText(label).closest('section')?.getAttribute('style')).toContain(tone)
  })

  it('ticks only the requirements the password meets', () => {
    renderZone('abcdefghijkl')
    expect(requirement(/at least 8 characters/i)).toContainElement(screen.getAllByLabelText('Met')[0])
    expect(requirement(/at least 12 characters/i)).toContainElement(screen.getAllByLabelText('Met')[1])
    expect(requirement(/mix of letters, digits and symbols/i)).toContainElement(screen.getByLabelText('Not met'))
  })

  it('carries the step issues as an alert in the same zone', () => {
    renderZone('Correct-horse-91!', ["Passwords don't match"])
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent("Passwords don't match")
    expect(alert.id).toBe('auth-step-error')
  })

  it('flags a breached password in the zone and never reads it as strong', () => {
    const { score } = evaluatePasswordStrength('Correct-horse-91!')
    render(<PasswordStrengthZone password="Correct-horse-91!" score={score} breached />)
    expect(screen.queryByText('Very strong')).not.toBeInTheDocument()
    expect(screen.getByText('Found in a data breach').closest('section')?.getAttribute('style')).toContain('var(--cv-premium)')
    expect(screen.getByText(/appeared in known data breaches/i)).toBeInTheDocument()
  })
})
