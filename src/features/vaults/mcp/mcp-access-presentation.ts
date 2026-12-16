import type { McpToolAccess } from '../../../shared/crypto/mcp-server'

export const MCP_ACCESS_COLOR: Record<McpToolAccess, string | undefined> = {
  read: 'var(--cv-neutral)',
  write: 'var(--cv-change)',
  destructive: 'var(--cv-primary)',
  unknown: undefined,
}

export const MCP_CHANGE_COLOR: Record<'added' | 'changed', string> = {
  added: 'var(--cv-info)',
  changed: 'var(--cv-change)',
}
