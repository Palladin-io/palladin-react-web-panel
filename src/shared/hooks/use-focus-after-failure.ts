import { useEffect, useRef } from 'react'

/** Returns focus to the field after a failed submit; a disabled field loses it while the request is pending. */
export function useFocusAfterFailure(failed: boolean, isPending: boolean) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (failed && !isPending) ref.current?.focus()
  }, [failed, isPending])
  return ref
}
