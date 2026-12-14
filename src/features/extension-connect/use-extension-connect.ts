export type ExtensionConnectStatus = 'detected' | 'connecting' | 'connected' | 'failed'

export interface DetectedExtension {
  browser: string
  version: string
}

export interface ExtensionConnect {
  status: ExtensionConnectStatus | null
  extension: DetectedExtension | null
  connect(): void
  dismiss(): void
}

export function useExtensionConnect(): ExtensionConnect {
  throw new Error('Extension connect is not implemented in this design revision')
}
