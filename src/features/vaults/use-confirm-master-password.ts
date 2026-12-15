import { useMutation } from '@tanstack/react-query'

export class IncorrectMasterPasswordError extends Error {
  constructor() {
    super('Incorrect master password')
    this.name = 'IncorrectMasterPasswordError'
  }
}

/** Re-checks the master password of the unlocked account before a passkey private key is shown or copied. */
export function useConfirmMasterPassword() {
  return useMutation<void, Error, string>({
    mutationFn: async () => {
      throw new Error('Not implemented in this design revision')
    },
    gcTime: 0,
  })
}
