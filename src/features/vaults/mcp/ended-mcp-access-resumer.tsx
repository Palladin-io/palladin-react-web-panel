import { useEffect } from 'react'
import { useAuthStore } from '../../auth'
import { useMemberSyncStore } from '../sync/member-sync-store'
import { resumeEndedMcpAccess } from './mcp-state-key-rotation'

/** Once per unlock, after the first sync: rotations a revocation from this browser still needs. */
export function EndedMcpAccessResumer() {
  const session = useAuthStore((state) => (state.privateKey ? state.cryptoSessionGeneration : null))
  const ready = useMemberSyncStore((state) => state.status === 'ready')
  useEffect(() => {
    if (session !== null && ready) void resumeEndedMcpAccess()
  }, [session, ready])
  return null
}
