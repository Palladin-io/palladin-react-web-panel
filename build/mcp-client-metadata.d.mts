import type { Plugin } from 'vite'
export const MCP_MOBILE_CALLBACK_PATH: string
export function mcpClientMetadata(environment: Record<string, string | undefined>): Record<string, unknown> | null
export function mcpClientMetadataPlugin(environment: Record<string, string | undefined>): Plugin
