import { ENTRY_TYPE_PASSKEY, ENTRY_TYPE_UNSUPPORTED, normalizeEntryType } from '../types'
import type { ExportFormat } from '../use-export-entries'

/** CSV has no column for a passkey; a type from a newer client cannot be opened here at all. */
export function isExportable(entryType: unknown, format: ExportFormat): boolean {
  const type = normalizeEntryType(entryType)
  return type !== ENTRY_TYPE_UNSUPPORTED && !(type === ENTRY_TYPE_PASSKEY && format === 'csv')
}
