import { useMemo } from 'react'
import { ENTRY_TYPE_KEY } from '../../../shared/types/entry-type'
import { buildMemberEntryList, type MemberEntryListItem } from '../sync/member-entry-list'
import { useMemberSyncStore } from '../sync/member-sync-store'

/** Key Entries header auth may refer to: active ones of the same Vault. */
export function useMcpKeyEntries(vaultId: string): MemberEntryListItem[] {
  const vault = useMemberSyncStore((state) => state.vaults.get(vaultId))
  return useMemo(() => buildMemberEntryList(vault)
    .filter((entry) => entry.type === ENTRY_TYPE_KEY && entry.state === 'active' && !entry.corrupt), [vault])
}
