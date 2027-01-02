# Component Catalog

Navigation inventory for shared controls and explicitly identified feature-local components in the web panel. Paths are relative to `src/`. Import shared components from `shared/components/` and shared helpers from `shared/lib/`.

Read this inventory before composing UI, then the source of the chosen control and
one current consumer. For styling load `styling.md`; forms and validation load
`forms-and-validation.md`; modal chrome loads `dialogs.md`; behavior loads the
affected `features/*.md`. The root `design/workbench/COMPONENTS.md` links the offline
preview. Proposed extractions below are not importable components.

## Shared components (`shared/components/`)

| Component | File | Purpose | Key props / variants |
|-----------|------|---------|----------------------|
| `MetadataBadge` | `shared/components/metadata-badge.tsx` | Status and descriptive chips | Neutral surface/border, shared `min-h-badge`, medium micro text; optional semantic CSS `color` affects text only. No status dot or tinted fill; metadata remains neutral. |
| `DangerZone` | `shared/components/danger-zone.tsx` | Destructive detail actions | Neutral card, red outline, inline localized zone/title, description spaced by `mt-3`, action slot; permission and confirmation logic stays in caller. Without an action it only warns, for example pinned above a dialog's own buttons. |
| `InfoZone` | `shared/components/info-zone.tsx` | Calm explanation that informs without alarming (e.g. Agent key protection at pairing) | `DangerZone` geometry with the neutral border and a plain-text inline `Information | title` heading; body paragraphs as `children`. Not for risks or confirmations. |
| `AddButton` | `shared/components/add-button.tsx` | Opens add/create/generate/invite flows with a square accent **+** | Required translated `label` supplies accessible name and tooltip; forwards normal button events/disabled state. Submit/confirm actions keep explicit text. |
| `Button` | `shared/components/button.tsx` | Primary interactive button | `variant` (accent / subtle / outline / ghost / danger / positive / premium), `size` (sm / md — **always sm**; sm = `h-action`, 36px high / `text-action`, 14px text), `icon` (stable local SVG name). Exports `PREMIUM_BUTTON_SM_CLASS`, `POSITIVE_BUTTON_SM_CLASS` for `<Link>` and `SUBTLE_ICON_BUTTON_SM_CLASS` (icon-only subtle trigger with `AddButton` geometry, e.g. a `PopoverMenu` trigger). |
| `FormInput` | `shared/components/form-field.tsx` | Labelled text input | `label`, `labelSuffix?` (muted adornment, e.g. "· visible to agents"), `labelClassName?` (e.g. `sr-only`), `id`, `borderClass`, `monospace`, `error`, `copyable?`, `trailingAction?` (`{icon,onClick,label,show?}` — e.g. open-URL) + passthrough `InputHTMLAttributes`. |
| `FieldFeedback` | `shared/components/form-field.tsx` | Fixed-height (`h-feedback`, 20px rendered) field-level error/success row, no layout shift | `visible`, `color` (red / teal), `children`. |
| `FeedbackSlot` | `shared/components/form-field.tsx` | Animated-height wrapper that slides content in below a field | `visible`, `color`, `children` (grid `0fr→1fr` reveal). |
| `SecretInput` | `shared/components/secret-input.tsx` | Secret field masked via `.secret-mask` font (never `type=password`) with show/hide toggle; `readOnly` keeps reveal/copy available for immutable history | `id`, `label`, `value`, `onChange`, `shown`, `onToggleShown`, `placeholder`, `disabled`, `readOnly`, `monospace`, `copyable`, `copyLabel`, `trailingAction?` (labelled inline icon action, e.g. native Share beside Copy/Reveal), `error`, `onBlur`, `appearance` (input default / display; display is read-only and separates actions from value). |
| `FormTextarea` | `shared/components/form-textarea.tsx` | Labelled textarea matching `FormInput` tokens | `label`, `id`, `labelClassName`, `borderClass`, `hasError`, `monospace`. |
| `FormSelect` | `shared/components/form-select.tsx` | Native `<select>` styled like `FormInput` with a chevron affordance | `id`, `label?`, `labelClassName?`, `children` (`<option>`s) + passthrough `SelectHTMLAttributes`. |
| `IconSelect` | `shared/components/icon-select.tsx` | Dropdown whose options carry an icon (e.g. Vaults), styled like `FormSelect`; optional search filters by label; the list portals to `document.body` so dialogs never clip it, and Escape closes only the list | `id`, `label`, `value`, `options` (`{ value, label, icon }`), `onChange`, `disabled?`, `searchPlaceholder?`, `emptyText?`. |
| `FormSection` | `shared/components/form-section.tsx` | Initially collapsed form group; current choice at the right, validation feedback visible while collapsed | `label`, `summary`, `error?`, `children`. Used by Entry sharing. |
| `SearchBar` | `shared/components/search-bar.tsx` | Canonical list/global search field; fixed `h-control`, `text-ui`, card-surface background | `value`, `onChange`, `placeholder?`, `className?`, `inputRef?`, `name?`, `autoFocus?`, `trailing?`. |
| `EncryptionNotice` | `shared/components/encryption-notice.tsx` | Success-tinted "encrypted on your device" callout (`--cv-success`) | `children` (caller's translated copy). Used by create-entry + import wizard. |
| `FileDropzone` | `features/vaults/components/file-dropzone.tsx` | Drag-and-drop + click-to-browse file picker (dashed target, first file only) | `onFile`, `accept?`, `disabled?`, `label`, `hint?`. (Feature-local; promote to `shared/` if a 2nd consumer appears.) |
| `EntryIcon` | `features/vaults/components/entry-icon.tsx` | Outlined entry avatar — renders a trusted public-catalog URL or locally decrypted `blob:` URL and otherwise falls back to the type glyph | `icon`, `type`, `color?`, `className?`. Exported via the vaults barrel; used by entries lists, dashboard recents, and global search. |
| `PopoverMenu` | `features/vaults/components/popover-menu.tsx` | Action menu (icon + label + right-hint, separators, danger items) portaled to `document.body` — safe inside overflow-clipped dialogs | `trigger`, `items` (`MenuItemSpec \| 'separator'`), `ariaLabel?`, `triggerClassName?`, `alignLeft?`, `openUp?`. Used by the entry-form field rows, type menus, and the 2FA card. Promote to `shared/` on a 3rd consumer. |
| `SectionHeader` | `features/vaults/components/section-header.tsx` | Small muted label + thin rule — the `[name ── line]` form-section divider; optionally exposes contextual help through an info tooltip | `children`, `hint?` (ReactNode), `hintLabel?` (required for a non-text hint), `clickable?` (pins the hint on click). |
| `EntryIconButton` | `features/vaults/components/entry-icon-button.tsx` | Inline entry-icon button that opens the icon/colour picker in a portaled popover (used next to the Label input) | `icon`, `color`, `type`, `onChange`, `onColorChange`, `onFileSelected`, `disabled?`. |
| `ScriptExecHint` | `features/vaults/components/script-exec-hint.tsx` | Calm `--cv-script` "runs on the agent via exec" annotation under the script editor (not a WarningZone) | none. |
| `DialogFooter` | `shared/components/dialog-footer.tsx` | Modal footer strip: edge-bleed negative margin, top border, tinted bg | `children` (buttons use `flex-1` / `flex-[2]`). |
| `DialogSurface` | `shared/components/dialog-surface.tsx` | Canonical compact header/body/footer chrome used by ModalShell; modal semantics and backdrop belong to the shell | `title?`, `footer?`, `footerClassName?`, `onClose?`, `width` (default 560), `children`, `surface` (modal default / auth / neutral opaque card). |
| `ModalShell` | `shared/components/modal-shell.tsx` | Modal scaffold: backdrop, Escape dismiss, body scroll lock, and (with `title`) the canonical header+divider / scroll body / divided footer chrome | `onClose?`, `ariaLabel`, `title?` (ReactNode → renders header + close + divider + scroll body), `footer?` (DialogFooter), `width` (default 480; 560 for forms), `fill?` (body becomes a column: a searchable list shrinks and scrolls between pinned chrome and the footer, the dialog grows with the rows), `children`. See `docs/architecture/dialogs.md`. |
| `Icon` | `shared/components/icon.tsx` | Bundled Lucide SVG wrapper with stable legacy names | `name`, `size` (default 18), `color`, `className`, `ariaHidden`, `style`. Unknown names render a local question-mark SVG. |
| `Tooltip` | `shared/components/tooltip.tsx` | 150ms-delay tooltip portaled to body; shows only when text is truncated (or always with `always`); centred on its trigger and kept on screen by its measured width | `content` (ReactNode), `children`, `className`, `delayMs`, `always?`, `clickable?` (a click pins it until the next click, a click elsewhere or Esc). |
| `FilterList` | `shared/components/filter-list.tsx` | Searchable selection list: filtered-out rows stay mounted (selection survives any search) and collapse with the `FormSection` transition | `items` (`{ id }`), `matches`, `className?`, `children(item)`. Always pair with a visible `SearchBar`. |
| `ExpandableText` / `useClampedText` | `shared/components/expandable-text.tsx`, `shared/hooks/use-clamped-text.tsx` | Long text clamped to its first lines with a "Show all"/"Show less" toggle only when the rendered text overflows (measured once laid out; source length only before layout). `ExpandableText` renders plain text with the toggle under it (Entry notes); `useClampedText` returns `attach` (callback ref), clamp `className` and `toggle` for layouts that place the toggle elsewhere (MCP tool rows put it under the access chip via `McpToolActions`). Keep the toggle outside a `<label>` | `text`, `lines` (2 / 6), `className?` (component only). |
| `WarningZone` | `shared/components/warning-zone.tsx` | `DangerZone` geometry with an amber outline and "Warning Zone \| title" heading; risky option or security trade-off | `title` (optional sentence-case heading), `children`. |
| `ErrorState` | `shared/components/error-state.tsx` | Red-tinted error card with Retry button | `message?`, `retryLabel?` (defaults to Reload), `onRetry`. Use an explicit retry label when a request retry preserves RAM state. |
| `EmptyState` | `shared/components/empty-state.tsx` | Canonical dashed empty-list state with optional guidance and action | `title`, `description?`, `action?`, `icon?`, `className?`. |
| `SkeletonBlock` | `shared/components/skeleton-block.tsx` | Theme-aware loading placeholder | `height?`, `rounded?` (`xl` / `2xl`), `className?`. |
| `AuditLogList` | `features/audit/components/audit-log-list.tsx` | Canonical Audit Log states, rows and cursor sentinel used on Home and every log scope | `presentation` is required and comes from `useAuditLogPresentation`; never pass resolver functions individually. |
| `TypeFilterDropdown` | `shared/components/type-filter-dropdown.tsx` | Multi-select filter dropdown (checkbox listbox + Clear row) | `options`, `selected` (Set\<string\>), `onChange`, `placeholder`, `ariaLabel?`, `triggerClassName?`, `optionPrefix?`. |
| `BankAccountFields` | `features/vaults/components/bank-account-fields.tsx` | IBAN, account holder, bank name and BIC inputs shared by Entry create and edit | `idPrefix`, `value`, `onChange`, `disabled`, `showErrors`. |
| `EntryTypeFilter` | `features/vaults/components/entry-type-filter.tsx` | Entry type filter beside the search of every Entry list; wraps `TypeFilterDropdown` | `selected` (`Set<EntryType>`, empty = all), `onChange`. |
| `DateTimePicker` | `shared/components/datetime-picker.tsx` | Anchored calendar popover replacing native `datetime-local`, portaled to body | `value` (datetime-local string), `min?`, `onChange`, `onClose`, `anchorRef`. Tested. |
| `PasswordStrengthBar` | `shared/components/password-strength-bar.tsx` | 4-segment strength bar (score 0–4), settings password change | `score: PasswordStrength`. |
| `PasswordStrengthZone` | `shared/components/password-strength-zone.tsx` | Strength zone under the auth card: border/label red → amber → success green, ✓/○ requirement checklist, breach warning | `password`, `score`, `breached?`. Pass as `AuthStepShell` `feedback`. |
| `ConfirmCheckbox` | `shared/components/confirm-checkbox.tsx` | Acknowledgement tile in the roles/permissions checkbox-row style | `id`, `label`, `checked`, `onChange`, `disabled?`, `hint?` (while disabled), `invalid?`. |
| `RecoveryKeySaveStep` | `shared/components/recovery-key-save-step.tsx` | Recovery phrase step (registration, setup, recovery) with Export .txt and the saved acknowledgement | `mnemonic`, `title`, `continueLabel`, `warning?`, `onBack?`, `onContinue`. |
| `EmergencyKitSummary` | `shared/components/emergency-kit-summary.tsx` | Account, Secret Key and QR card of the Emergency Kit | `kit`, `copyable?` (icon copy of the Secret Key). |
| `EmergencyKitPanel` | `shared/components/emergency-kit-panel.tsx` | Emergency Kit auth step: summary, `InfoZone`, footer Download PDF; the saved checkbox unlocks only after a successful download and gates Continue | `kit`, `title`, `warning?`, `onContinue`. |
| `AppNavbar` | `app/app-navbar.tsx` | Shared authenticated navigation header | Welcome greeting, one `GlobalSearchAutocomplete`, and Inbox link. Mounted outside scrolling page content. |
| `AppWordmark` | `shared/components/app-wordmark.tsx` | Palladin logo + wordmark | `size` (sm / lg / dialog / sharing), `subtitle?` (sm only); `sharing` is the horizontal lockup of public reception and the auth card header. |
| `RecoveryKeyConfirmationForm` | `shared/components/recovery-key-confirmation-form.tsx` | Three-word recovery-key challenge step; validates on submit | `mnemonic`, `progress`, `onConfirmed`, `onBack?`, `isSubmitting`, `error`, `onValidated?`. |
| `ErrorBoundary` | `shared/components/error-boundary.tsx` | Per-feature route error boundary | standard class-component boundary. |
| `ResponsiveMasterDetail` | `shared/components/responsive-master-detail.tsx` | Canonical responsive list/detail layout | `master`, `detail`, `hasSelection`, accessible panel labels; wide dual-column, narrow route-driven drill-in. |
| `DetailTabBar<T>` | `shared/components/detail-tab-bar.tsx` | Canonical pinned tab strip for detail panels | `tabs`, `active`, `onChange`, `ariaLabel`, `wide?`, `leading?`, `actions?`; uses a stable font weight to prevent tab shifts, hides the narrow-panel overflow thumb, and supports disabled tabs. On narrow route drill-in, pass the back control through `leading` so it shares the fixed-height tab row; never render a navigation-only row above the tabs. |
| `SettingsSectionPage` | `shared/components/settings-section-page.tsx` | Internally scrolling, left-aligned Settings content; optional screen-reader header when the child does not own its title | `title?`, `subtitle?`, `children`. |
| `ScrollArea` | `shared/components/scroll-area.tsx` | Internal scrolling below pinned chrome | `children`, `className?`, `scrollRef?`, `onScroll?`. |
| `ReadCard`, `ReadRow`, `ReadValueRow`, `ReadSecretRow` | `shared/components/read-rows.tsx` | Read-only label/value rows from Entry details: bordered card with divided rows, label above value, right-side actions (copy, reveal, icons) | `ReadRow`: `label`, `meta?`, `hideLabel?`, `actions?`, `actionsAlign?` (`center` for a switch), `stacked?`, `footer?` (full width below the row), `children`; `ReadValueRow`: `label`, `value`, `copyLabel?`, `copyValue?` (when the shown value is formatted), `multiline?`; `ReadSecretRow`: `label`, `value`, `copyLabel?`, `monospace?`, `display?`, `onShownChange?`. |
| `LoadMoreSentinel` | `shared/components/load-more-sentinel.tsx` | Infinite-list sentinel and explicit failed-page retry | `hasNextPage`, `isFetchingNextPage`, `isFetchNextPageError`, `onLoadMore`. |
| `CopyButton` | `shared/components/copy-button.tsx` | Clipboard action with secret lifecycle and optional feedback | `value`, `label?`, `size?`, `className?`, `secret?`, `feedback?`. |
| `ToggleSwitch` | `shared/components/toggle-switch.tsx` | Accessible boolean setting | `checked`, `label`, `onChange`, `disabled?`. |
| `PasswordGeneratorPopover` | `shared/components/password-generator-popover.tsx` | Existing password-generation control | Read its props and the current `SecretInput` consumer before wiring. |
| `AuthServerRoom` | `shared/components/auth-server-room.tsx` | Decorative background of `AuthStepShell` only | No props. Still SVG drawing plus a canvas: lamps switch on from the far end and port lights follow, once per page load (about 7 s), then the animation loop stops. Reduced motion shows the finished frame at once. |
| `AuthStepShell` | `shared/components/auth-step-shell.tsx` | Every full-screen auth step: centred card (brand header with title, gradient footer), footer row icon \| secondary \| primary, DangerZone issues and feedback under the card, animated height | `title`, `message?`, `children?`, `actions?`, `secondary?`, `links?`, `onBack?` / `method?` (footer icons), `issues?`, `error?`, `feedback?`, `below?`, `wide?`, `legal?`, `onSubmit?`. Also exports `AuthIconButton`, `AuthTextLink`, `AUTH_TEXT_LINK_CLASSES`, `AUTH_STEP_ERROR_ID`. |
| `AuthLegalNotice` | `shared/components/auth-legal-notice.tsx` | Terms and privacy line for sign-in and registration | none. |
| `PairingCard` | `shared/components/pairing-card.tsx` | QR sign-in/unlock and Secret Key pairing on `AuthStepShell`; QR and codes centred without frame | `title`, `children`, `actions?`, `secondary?`, `onBack?`, `method?`, `error?`. |
| `RecoveryMnemonicPanel` | `shared/components/recovery-mnemonic-panel.tsx` | Recovery phrase grid with icon copy and the `InfoZone` storage note; `RecoveryExportButton` is the footer export | `mnemonic`, `warning?`; never use real phrases in fixtures. |
| `QrCode` | `shared/components/qr-code.tsx` | Local QR rendering | `value`, `size?`, `alt`. |
| `StartupError` | `shared/components/startup-error.tsx` | Application startup failure | Use through the existing bootstrap error path. |

`CopyButton.feedback` opts into value-free Sonner copy success/error feedback.
`SecretInput.copyFeedback` forwards it; `clearCopiedSecret` defaults to true and
is explicitly false only for the owner-approved public receiver. Other consumers
retain their current clipboard lifecycle.

## Shared helpers (`shared/lib/`)

| Helper | File | Purpose |
|--------|------|---------|
| `HOVERABLE_CARD_CLASSES` | `shared/lib/styles.ts` | Single source for card/row hover lift (`--cv-card-hover`). Edit here to change hover everywhere. |
| `validation` | `shared/lib/validation.ts` | `required`, `validUrl`, `maxLen`, `firstError`. |
| `password-strength` | `shared/lib/password-strength.ts` | Password score (feeds `PasswordStrengthBar`). |
| `mnemonic` | `shared/lib/mnemonic.ts` | BIP39 recovery-phrase helpers. |
| `shorten-key` | `shared/lib/shorten-key.ts` | Prefix+suffix shortening for non-secret IDs/keys. |
| `analytics` | `shared/lib/analytics.ts` | `capture(module, event)` → auto-prefixes `fe:`; SDK-level URL/referrer fields are stripped and automatic page capture is disabled (see `security.md`). |
| `download-file` | `shared/lib/download-file.ts` | `downloadTextFile(filename, content, mime?)` — Blob → object-URL → click → revoke. |
| `permissions` / `jwt` | `shared/lib/permissions.ts`, `shared/lib/jwt.ts` | Permission-bit checks, JWT decode. |

## Controls to extract (missing shared components)

Historical candidates only: verify current consumers before proposing an extraction. A missing visual pattern requires owner agreement under AGENTS.md; do not create speculative controls.

| Proposed component | Proposed API | Duplication found |
|--------------------|-------------|-------------------|
| `InlineEditFooter` | Proposed shared inline-save footer, not implemented | Inspect current Agent and Vault edit forms before extracting; do not copy historical line-number recipes. |

## Reuse rules

Detail-tab primary actions belong in `DetailTabBar.actions`, on the same row as
the tabs (Create sharing link follows Add agent). Never add another toolbar under
the tab strip. Standalone public share reception is centered like an auth flow;
the left-aligned rule still applies to authenticated list/split panels.

1. **Fields** — use `FormInput` (text/url/email), `SecretInput` (password show/hide), `FormTextarea` (multi-line). Never inline-style raw `<input>`/`<textarea>`. Raw `<input>` is only for custom composites (combobox, search bar) and must use the canonical class string in `forms-and-validation.md`.
2. **Field feedback** — `FieldFeedback` (fixed height) or `FeedbackSlot` (animated) for inline validation only. API results go to Sonner toasts, never inline.
3. **Cards / rows hover** — route through `HOVERABLE_CARD_CLASSES`. Never inline `hover:bg-*` / `hover:border-*` / `shadow-*`.
4. **Modal footers** — always `DialogFooter` with the 1:2 (`flex-1` / `flex-[2]`) button ratio. Never a hand-rolled `<div className="mt-* flex">`.
5. **Glyphs** — `Icon` maps existing Material-style names to statically imported Lucide SVGs in `icon-glyphs.ts`. Add new names centrally; never load a remote icon font or render ligature spans.
6. **Filters** — `TypeFilterDropdown` for multi-select filter chips. Date pickers → `DateTimePicker`, never native `datetime-local`.
7. **Errors / retries** — `ErrorState` for failed query panels; `ErrorBoundary` at route level.
8. **Auth surfaces** — every step composes `AuthStepShell` (`.auth-shell` canvas, `card-brand-header`/`card-brand-footer`). Footer: `AuthIconButton` (back / other method) | one subtle secondary (`SUBTLE_BUTTON_SM_CLASS` for router links) | accent primary. Field errors under the field; strength, missing confirmations and flow errors under the card; `InfoZone` notes; `ConfirmCheckbox` acknowledgements. Never force a nested dark scope.
9. **Colors** — `var(--cv-*)` tokens only. Brand red via `--cv-primary` / `--cv-primary-rgb`. Audit colors via `tone()` in `audit-event-config.ts`.
10. **Skeletons / empty states / tabs / split-view / selects** — use `SkeletonBlock`, `EmptyState`, `DetailTabBar`, `ResponsiveMasterDetail` and `FormSelect` respectively; these already exist.
11. **Settings master headers** — use `SETTINGS_MASTER_HEADER_CLASSES` inside a panel with 16px top padding. The 40px title row + 16px bottom gap occupies the same 72px band as the Settings rail header, keeping Settings, Team, Permissions and API Keys on one baseline.

EntryIcon, AgentAvatar and VaultIconCircle render through the shared
`EntityIconFrame` (`shared/components/entity-icon-frame.tsx`): one size scale
(lists 32, detail headers 40 design px), 10px radius, neutral `--cv-card-bg` fill
and a 1.5px border in the glyph or initials colour. Uploaded images and favicons
fill the tile edge to edge without a border. The `bare` prop (on all three
wrappers) drops the frame and fill and halves the box for inline use inside a
`MetadataBadge` chip, as in Audit Log rows. Every icon picker (Agent, Entry,
Vault, including their "more" browsers) uses `IconChoiceTile`
(`shared/components/icon-choice-tile.tsx`) so a choice looks like its result;
selection is a neutral 2px outline, and choosing a preset also adopts that
glyph's own colour. AgentAvatar precedence and colours match the extension and
mobile: uploaded `public-asset:` image → glyph in `iconColor` or its
`AGENT_ICON_COLORS` default → initials (letters/digits only), then `smart_toy`,
tinted by `agentAvatarColor(agentId)`. Never tint the fill or add a second frame.
