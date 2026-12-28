import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { McpToolBrowser } from './mcp-tool-browser'
import { McpToolRow } from './mcp-tool-row'
import type { McpToolView } from '../use-mcp-server'

const DESCRIPTION = `### Exec\n\nRuns **any** command. <img src=x onerror=alert(1)>\n${'More details. '.repeat(40)}`
const tool = (description: string): McpToolView => ({
  name: 'exec', description, access: 'unknown', serverAccess: 'unknown', classified: false, recentChange: null, shortened: false,
})

afterEach(() => vi.restoreAllMocks())

describe('an MCP tool row', () => {
  it('shows a long description as two lines of plain text that expand', async () => {
    const user = userEvent.setup()
    const { container } = render(<McpToolRow tool={tool(DESCRIPTION)} classifying={false} disabled={false} />)
    const text = screen.getByText(/Runs \*\*any\*\* command/).closest('.break-words')!
    expect(text).toHaveClass('line-clamp-2', 'whitespace-normal')
    expect(text.textContent).toContain('### Exec')
    expect(container.querySelector('img, h3, strong')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Show all' }))
    expect(text).not.toHaveClass('line-clamp-2')
    expect(text).toHaveClass('whitespace-pre-wrap')
    expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true')
  })

  it('offers no expansion for a description that fits', () => {
    render(<McpToolRow tool={tool('Run a query')} classifying={false} disabled={false} />)
    expect(screen.queryByRole('button', { name: 'Show all' })).not.toBeInTheDocument()
  })

  it('offers expansion for a short description that wraps beyond two lines', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(60)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(36)
    render(<McpToolRow tool={tool('Run a query against the project and return every row of the result')} classifying={false} disabled={false} />)
    expect(screen.getByRole('button', { name: 'Show all' })).toBeInTheDocument()
  })

  it('keeps the full description readable while choosing tools, without toggling the tool', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<McpToolBrowser tools={[tool(DESCRIPTION)]} selection={{ selected: [], onChange }} />)
    await user.click(screen.getByRole('button', { name: 'Show all' }))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Show less' })).toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: 'exec' }))
    expect(onChange).toHaveBeenCalledWith(['exec'])
  })
})
