import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { EmergencyKitPanel } from './emergency-kit-panel'

const pdf = vi.hoisted(() => ({ create: vi.fn(), download: vi.fn() }))
vi.mock('../lib/emergency-kit-pdf', () => ({ createEmergencyKitPdf: pdf.create, downloadEmergencyKit: pdf.download }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const kit = { email: 'user@example.com', secretKey: 'PSK2-AAAAAA-BBBBBB', qrPayload: 'palladin-kit:v1:a.b' }

function renderPanel(onContinue = vi.fn()) {
  render(<EmergencyKitPanel kit={kit} title="Save your Emergency Kit" onContinue={onContinue} />)
  return onContinue
}

beforeEach(() => {
  pdf.create.mockReset().mockResolvedValue(new Blob(['%PDF']))
  pdf.download.mockReset()
})

it('gates the saved acknowledgement on a downloaded PDF and completion on the acknowledgement', async () => {
  const user = userEvent.setup()
  const onContinue = renderPanel()
  const saved = screen.getByRole('checkbox', { name: /saved my emergency kit/i })
  expect(saved).toBeDisabled()

  await user.click(screen.getByRole('button', { name: /^continue$/i }))
  expect(onContinue).not.toHaveBeenCalled()
  expect(screen.getByRole('alert')).toHaveTextContent(/download the emergency kit first/i)

  await user.click(screen.getByRole('button', { name: /download pdf/i }))
  expect(pdf.create).toHaveBeenCalledWith(expect.objectContaining({
    email: kit.email, secretKey: kit.secretKey, qrPayload: kit.qrPayload, signInAddress: window.location.origin,
  }))
  expect(pdf.download).toHaveBeenCalledOnce()
  expect(saved).toBeEnabled()

  await user.click(screen.getByRole('button', { name: /^continue$/i }))
  expect(onContinue).not.toHaveBeenCalled()
  expect(screen.getByRole('alert')).toHaveTextContent(/confirm that your emergency kit is saved/i)

  await user.click(saved)
  await user.click(screen.getByRole('button', { name: /^continue$/i }))
  expect(onContinue).toHaveBeenCalledOnce()
})

it('stays gated when the PDF cannot be created', async () => {
  pdf.create.mockRejectedValueOnce(new Error('canvas unavailable'))
  const user = userEvent.setup()
  const onContinue = renderPanel()
  await user.click(screen.getByRole('button', { name: /download pdf/i }))
  expect(screen.getByRole('checkbox', { name: /saved my emergency kit/i })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: /^continue$/i }))
  expect(onContinue).not.toHaveBeenCalled()
  expect(pdf.download).not.toHaveBeenCalled()
})

it('copies the exact Secret Key', async () => {
  const user = userEvent.setup()
  const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  renderPanel()
  await user.click(screen.getByRole('button', { name: /copy secret key/i }))
  expect(writeText).toHaveBeenCalledWith(kit.secretKey)
})
