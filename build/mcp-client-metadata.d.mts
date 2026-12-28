import type { Plugin } from 'vite'
export const MCP_MOBILE_CALLBACK_PATH: string
export function mcpClientMetadata(environment: Record<string, string | undefined>): Record<string, unknown> | null
export function mcpClientMetadataPlugin(environment: Record<string, string | undefined>): Plugin
export const MCP_WEB_CALLBACK_PATH: string
export interface McpConnectorConfiguration { connectorOrigin: string; panelOrigin: string; clientMetadataUrl: string; clientName: string; tunnelUrl: string | null }
export function mcpConnectorConfiguration(environment: Record<string, string | undefined>): McpConnectorConfiguration | null
export function mcpConnectorHeaders(configuration: Pick<McpConnectorConfiguration, 'panelOrigin' | 'tunnelUrl'>): string
