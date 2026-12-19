import { listMcpTools, reduceMcpCatalog } from '@palladin/crypto'
import type { McpToolPages } from '../mcp-connector/protocol'
import type { McpSubmissionPayload } from './mcp-create'

const MAX_CATALOG_DOCUMENT_BYTES = 1_000_000
/** The rest of the document; a full list of removed tools is the largest part of it. */
const OTHER_FIELDS_BYTES = 100_000
const DIGEST_AND_CHANGE_BYTES = 128

export class McpToolPagesError extends Error {
  readonly tooLarge: boolean
  constructor(tooLarge: boolean) {
    super(tooLarge ? 'mcp-catalog-too-large' : 'mcp-tools-invalid')
    this.tooLarge = tooLarge
  }
}

/** The core alone decides what the raw `tools/list` answers contain; the connector only fetched them. */
export function readMcpToolPages({ messages, protocolVersion }: McpToolPages): McpSubmissionPayload['content']['catalog'] {
  try {
    const list = listMcpTools(messages)
    const limit = MAX_CATALOG_DOCUMENT_BYTES - OTHER_FIELDS_BYTES - DIGEST_AND_CHANGE_BYTES * list.tools.length
    return { protocolVersion, tools: reduceMcpCatalog(list, limit), skippedToolCount: list.skippedToolCount }
  } catch (error) {
    throw new McpToolPagesError(String(error).includes('mcp-catalog-too-large'))
  }
}
