import i18n from '../../../shared/lib/i18n'

const SUPPORTED_LANGUAGES = ['en', 'pl'] as const

/** The manual action stays hidden while a Vault carries the seeded name in any supported locale. */
export function isAgentTestsVaultName(name: string | null): boolean {
  return name !== null
    && SUPPORTED_LANGUAGES.some((lng) => i18n.t('vault.agentTests.name', { lng }) === name)
}
