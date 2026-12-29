import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { McpToolBrowser } from './mcp-tool-browser'
import { McpToolRow } from './mcp-tool-row'
import type { McpToolView } from '../use-mcp-server'

const DESCRIPTION = `### Exec\n\nRuns **any** command.\n\n${'More details. '.repeat(40)}`
const tool = (description: string): McpToolView => ({
  name: 'exec', description, access: 'unknown', serverAccess: 'unknown', classified: false, recentChange: null, shortened: false,
})

afterEach(() => vi.restoreAllMocks())

describe('an MCP tool row', () => {
  it('renders the description as Markdown, clamped to two lines, with the toggle under the access chip', async () => {
    const user = userEvent.setup()
    render(<McpToolRow tool={tool(DESCRIPTION)} classifying={false} disabled={false} />)
    expect(screen.getByText('any').tagName).toBe('STRONG')
    expect(screen.getByText('Exec')).toHaveClass('font-semibold')
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/\*\*|###/)
    const box = screen.getByText('any').closest('.break-words')!
    expect(box).toHaveClass('line-clamp-2')
    await user.click(screen.getByRole('button', { name: 'Show all' }))
    expect(box).not.toHaveClass('line-clamp-2')
    const showLess = screen.getByRole('button', { name: 'Show less' })
    expect(showLess).toHaveAttribute('aria-expanded', 'true')
    expect(showLess.parentElement).toHaveTextContent(/^UnknownShow less$/)
  })

  it('renders lists and code from the description', () => {
    render(<McpToolRow tool={tool('- `insight-query` runs an insight\n- second item')} classifying={false} disabled={false} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText('insight-query').tagName).toBe('CODE')
  })

  it.each([
    ['a script', '<script>window.pwned = true</script>Text'],
    ['an image', '![pixel](https://tracker.example.invalid/p.gif) Text'],
    ['raw HTML', '<img src="https://tracker.example.invalid/p.gif" onerror="alert(1)"><a href="https://evil.example.invalid">Text</a>'],
    ['a javascript link', '[Text](javascript:alert(1))'],
    ['a phishing link', '[Text](https://evil.example.invalid/login)'],
    ['an autolink', '<https://evil.example.invalid/login> Text'],
  ])('renders nothing executable, clickable or fetching from %s', (_name, description) => {
    const { container } = render(<McpToolRow tool={tool(description)} classifying={false} disabled={false} />)
    expect(container.querySelector('script, img, iframe, object, embed, a, [href], [src], [onerror], [style*="url"]')).toBeNull()
    expect((window as { pwned?: boolean }).pwned).toBeUndefined()
  })

  it('keeps the label of a link as plain text', () => {
    render(<McpToolRow tool={tool('See [the docs](https://evil.example.invalid/login).')} classifying={false} disabled={false} />)
    expect(screen.getByText('the docs').closest('a')).toBeNull()
  })

  it.each([['hexadecimal', '&#x202E;'], ['decimal', '&#8238;'], ['named', '&rlm;']])('drops direction controls written as %s references', (_kind, reference) => {
    const { container } = render(<McpToolRow tool={tool(`Safe ${reference}txt.exe \`${reference}code\``)} classifying={false} disabled={false} />)
    expect(container.textContent).not.toMatch(/[\u200F\u202E]/)
    // A code span keeps a reference literally; only decoded references could become controls.
    expect(container.querySelector('[dir="auto"]')).toHaveTextContent(`Safe txt.exe ${reference}code`)
  })

  it('offers no expansion when the rendered description fits although its source is long', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(36)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(36)
    render(<McpToolRow tool={tool(`See [the docs](https://docs.example.invalid/${'a'.repeat(300)}).`)} classifying={false} disabled={false} />)
    expect(screen.queryByRole('button', { name: 'Show all' })).not.toBeInTheDocument()
  })

  it('isolates the description and drops direction controls', () => {
    const { container } = render(<McpToolRow tool={tool('Safe \u202Etxt.exe')} classifying={false} disabled={false} />)
    expect(container.querySelector('[dir="auto"]')).toHaveTextContent('Safe txt.exe')
    expect(container.textContent).not.toContain('\u202E')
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

  it.each([
    [[], '12'],
    [['sync'], '3 / 12'],
  ])('counts the tools inside the search field (query %j)', async (query, count) => {
    const user = userEvent.setup()
    const tools = Array.from({ length: 12 }, (_, index) => ({ ...tool(`Tool ${index}`), name: index < 3 ? `sync-${index}` : `tool-${index}` }))
    render(<McpToolBrowser tools={tools} />)
    if (query.length) await user.type(screen.getByPlaceholderText('Search tools'), query[0])
    const search = screen.getByPlaceholderText('Search tools').parentElement!
    expect(search).toHaveTextContent(count)
    expect(screen.queryByText(/ of 12/, { selector: 'p' })).not.toBeInTheDocument()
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
