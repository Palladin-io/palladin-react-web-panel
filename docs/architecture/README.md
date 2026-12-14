# Architecture Reference

Per-feature and shared-component reference for the Palladin web panel. These docs are the contract for *what already exists* so new work reuses it instead of reinventing it.

## Reuse-first philosophy

**Before building any control, check the catalog.** If a shared component covers the use case, use it. If a pattern (skeleton, empty-state, tab strip, split-view, select…) appears **2+ times**, extract it into `src/shared/components/` rather than copy-pasting markup.

- Never inline raw `<input>`/`<textarea>` styling — use `FormInput` / `SecretInput` / `FormTextarea`.
- Never inline hover classes on cards/rows — use `HOVERABLE_CARD_CLASSES`.
- Never hand-roll a modal footer — use `DialogFooter`.
- Never hardcode hex colors — use `var(--cv-*)` tokens.

**Before working on a feature, read its doc in `docs/architecture/features/<feature>.md` first.** It tells you the existing components, hooks, queries, patterns, and cross-feature dependencies so you extend rather than duplicate.

## Index

| Doc | Scope |
|-----|-------|
| [component-catalog.md](component-catalog.md) | Every shared/reusable control: name, path, purpose, props. Controls still to extract. Reuse rules. |
| [dialogs.md](dialogs.md) | Modals: `ModalShell` + `DialogFooter`, button ratios. |
| [forms-and-validation.md](forms-and-validation.md) | Shared field components, 3-layer validation/notification model, raw-input class, inline-edit pattern. |
| [styling.md](styling.md) | Full `--cv-*` token set, `styles.ts` helpers, dark-mode mechanics, radius/spacing conventions, adding a token. |
| [key-flows.md](key-flows.md) | Client-side crypto / zero-knowledge flows (unlock, entry encryption, grant approval). Keep in sync with `shared/crypto/`. |
| [shared-unlock-deployment.md](shared-unlock-deployment.md) | Matching Web/extension build configuration and staging release checks. |
| [api-response-validation.md](api-response-validation.md) | Inventory and trust-boundary decisions for runtime validation of authenticated Palladin API responses. |
| [member-directory.md](member-directory.md) | Shared, organization-scoped current/former member identity cache for Audit and immutable history attribution. |

### Feature docs

| Feature | Doc |
|---------|-----|
| Auth (login, session) | [features/auth.md](features/auth.md) |
| Onboarding | [features/onboarding.md](features/onboarding.md) |
| Unlock | [features/unlock.md](features/unlock.md) |
| Recovery | [features/recovery.md](features/recovery.md) |
| Vaults & Entries | [features/vaults.md](features/vaults.md) |
| Agents | [features/agents.md](features/agents.md) |
| Grants | [features/grants.md](features/grants.md) |
| Audit | [features/audit.md](features/audit.md) |
| API Keys | [features/api-keys.md](features/api-keys.md) |
| Notifications | [features/notifications.md](features/notifications.md) |
| Agent submissions | [features/submissions.md](features/submissions.md) |
| Settings | [features/settings.md](features/settings.md) |
| Permissions | [features/permissions.md](features/permissions.md) |
| Extension connect | [features/extension-connect.md](features/extension-connect.md) |

### Other feature areas

`dashboard/` and `teams/` contain active feature implementations. `billing/`
is currently a placeholder. `dev/` holds `ToastsShowcase`, a development-only
visual test page for Sonner toast variants that is not routed in production.
