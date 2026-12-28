import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Tooltip } from './tooltip'

const bubbleWidth = (width: number) =>
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.getAttribute('role') === 'tooltip' ? width : 0
  })

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function hoverNearRightEdge() {
  vi.useFakeTimers()
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1520 })
  render(<Tooltip content="Explanation" always><span>Sandbox</span></Tooltip>)
  const trigger = screen.getByText('Sandbox').parentElement as HTMLElement
  trigger.getBoundingClientRect = () => ({ left: 1440, right: 1480, top: 300, bottom: 320, width: 40, height: 20, x: 1440, y: 300, toJSON: () => ({}) })
  fireEvent.mouseEnter(trigger)
  act(() => { vi.advanceTimersByTime(150) })
}

it('centres a short bubble on its own trigger near the edge', () => {
  bubbleWidth(80)
  hoverNearRightEdge()
  expect(screen.getByRole('tooltip').style.left).toBe('1460px')
})

it('keeps a wide bubble inside the viewport', () => {
  bubbleWidth(400)
  hoverNearRightEdge()
  expect(screen.getByRole('tooltip').style.left).toBe(`${1520 - 200 - 12}px`)
})

it('a clickable tooltip stays open after the pointer leaves until Esc', () => {
  vi.useFakeTimers()
  render(<Tooltip content={<strong>Roles</strong>} always clickable><button type="button">Info</button></Tooltip>)
  const trigger = screen.getByRole('button', { name: 'Info' }).parentElement as HTMLElement
  fireEvent.click(trigger)
  act(() => { vi.advanceTimersByTime(150) })
  fireEvent.mouseLeave(trigger)
  expect(screen.getByRole('tooltip')).toHaveTextContent('Roles')
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('tooltip')).toBeNull()
})
