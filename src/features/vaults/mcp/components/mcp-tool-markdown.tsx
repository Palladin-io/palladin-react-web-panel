import type { ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import { withoutBidiControls } from '../../../../shared/lib/isolated-text'

/**
 * A tool description is the MCP server's untrusted text. Only formatting elements are rendered: raw HTML is skipped,
 * images are dropped so nothing is fetched, and a link keeps only its label so a server cannot place a link in the panel.
 */
const ALLOWED = ['p', 'em', 'strong', 'code', 'pre', 'ul', 'ol', 'li', 'blockquote', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'a']

const heading = ({ children }: { children?: ReactNode }) => <p className="font-semibold text-[var(--cv-t2)]">{children}</p>

const COMPONENTS: Components = {
  p: ({ children }) => <p>{children}</p>,
  h1: heading, h2: heading, h3: heading, h4: heading, h5: heading, h6: heading,
  a: ({ children }) => <span>{children}</span>,
  ul: ({ children }) => <ul className="list-disc pl-4">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal pl-4">{children}</ol>,
  blockquote: ({ children }) => <blockquote className="border-l-2 border-[var(--cv-border)] pl-2">{children}</blockquote>,
  code: ({ children }) => <code className="rounded bg-[var(--cv-card-hover)] px-1 font-mono">{children}</code>,
  pre: ({ children }) => <pre className="whitespace-pre-wrap break-words [&>code]:block [&>code]:p-2">{children}</pre>,
}

export function McpToolMarkdown({ text }: { text: string }) {
  return (
    // `dir="auto"` isolates the server's text from the surrounding layout, as `<bdi>` does for inline text.
    <div dir="auto" className="flex flex-col gap-1">
      <Markdown allowedElements={ALLOWED} unwrapDisallowed skipHtml components={COMPONENTS}>{withoutBidiControls(text)}</Markdown>
    </div>
  )
}
