# Feature: recovery

**Path:** `src/features/recovery/`

## What it does
Account recovery when the user has lost their master password but still holds the recovery phrase. Re-keys the account end-to-end and issues a fresh recovery key.

## How it's organized
A four-step flow inside the shared recovery-shell layout: enter the mnemonic, set a new master password, save the new Emergency Kit, then display the new recovery key. A single recovery hook decrypts the private key locally and uploads only fresh AuthCredential and wrapped ciphertext under CAS revisions (identity-kdf v3 `recovery`: new Secret Key, KDF salt and phrase; the Member key stays). Password-only accounts fail with `AccountRecreationRequiredError`.

## Key patterns
- **Auth-surface group:** theme-aware `.auth-surface`, `AuthSubmitButton`, recovery-shell layout. Every recovery step uses `AppWordmark size="hero"` with the shared `.auth-brand-header` dimensions, matching the logo and wordmark on login/unlock. The step title remains visible below the brand.
- **Crypto isolation:** all key work in the recovery hook, never in step JSX.
- **Proof of key possession:** before `PUT api/account/recovery` the hook fetches a fresh single-use challenge (`POST api/account/recovery/challenge`) and opens it with the unlocked private key via `shared/crypto/account-recovery-proof.ts`. The expected userId comes from the authenticated session, never from the challenge or account response; a mismatched or malformed challenge aborts before the PUT. `errors.backend.recovery-proof-invalid` (403) maps to `RecoveryProofInvalidError`.
- **Secret Key before commit:** the new Secret Key is stored in the device wrapper before the PUT, so a lost response never loses it. A storage failure aborts before the PUT; a 4xx refusal restores the previous Secret Key; an unknown outcome keeps the new one. Device writes are fenced to the client session that started recovery, so a sign-out in between is never undone.
- Mnemonic entry uses `FormTextarea`.

## Cross-feature deps
Shares the recovery-shell layout with `onboarding`.
