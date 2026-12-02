# Styling & Design Tokens

The styling guide for the web panel. **Core rule: never hardcode hex/rgba in components — always use `var(--cv-*)` tokens.** Tokens are defined in `src/index.css` (`:root` = light, `.dark` = dark) and resolve automatically per theme.

## How theming works

- `@custom-variant dark (&:is(.dark *))` — the Tailwind `dark:` prefix applies when an element is inside a `.dark` ancestor.
- The `ThemeSync` provider toggles `dark` on `document.documentElement` based on user preference.
- **Auth surfaces follow the persisted theme.** `/login`, `/unlock`, onboarding, recovery, and verification use `.auth-surface`; never put a nested `class="dark"` on them. This keeps logout and vault lock from visually resetting a light preference.
- `@theme { --font-sans: "Inter", … }` sets the app font (Inter).

Because every `--cv-*` token has both a `:root` and a `.dark` value, **using the token is what makes a component theme-correct** — you almost never need a `dark:` utility for color. Reach for `dark:` only for the rare structural difference (e.g. a shadow that exists only in dark mode).

## Token groups (`src/index.css`)

Every token has a light value in `:root` and a dark value in `.dark`. Use the token name; never the literal value.

### Text
| Token | Role |
|-------|------|
| `--cv-t1` | Primary text (highest contrast) |
| `--cv-t2` | Secondary text |
| `--cv-t3` | Tertiary / muted text |
| `--cv-label-text` | Form field labels |
| `--cv-icon-muted` | Muted glyph color |

### Surfaces
| Token | Role |
|-------|------|
| `--cv-page-bg` | Shared app-shell and auth background gradient; light uses the approved unlock palette and dark keeps the established anthracite gradient |
| `--cv-card-bg` | Opaque card, list-row, and sidebar surface; must never use alpha because its colour must not depend on the page gradient |
| `--cv-search-bg` | Search/filter chrome; aliases the card surface, not the form input surface |
| `--cv-card-hover` | Opaque card hover lift (used by `HOVERABLE_CARD_CLASSES`) |
| `--cv-card-footer` | Opaque card footer strip |
| `--cv-modal-bg` | Modal background |
| `--cv-bg-subtle` | Subtle fill / chip background |
| `--cv-empty-bg` | Empty-state dashed-box fill |
| `--cv-list-item-hover` | List-item hover background |

The dark card/sidebar surface is a solid approximation of the original black
tint over the app gradient. Keep it close to the gradient's darkest stop rather
than the lighter, blue-grey modal surface.

### Borders & dividers
| Token | Role |
|-------|------|
| `--cv-border` | Default border on cards/inputs |
| `--cv-divider` | Hairline divider between rows/sections |
| `--cv-empty-border` | Empty-state dashed border |

### Inputs
| Token | Role |
|-------|------|
| `--cv-input-bg` | Input background |
| `--cv-input-border` | Input border |
| `--cv-input-text` | Input text |
| `--cv-input-placeholder` | Placeholder text |

### Auth surfaces

| Token | Role |
|-------|------|
| `--cv-auth-bg` | Mobile-aligned pale-to-gray radial background in light; app-shell gradient in dark |
| `--cv-auth-logo-glow` | Mobile AuthBrandBackground white bloom at 50%/22%, shared by all auth routes in light |
| `--cv-auth-secondary` | Secondary auth text and back controls |
| `--cv-auth-muted` | Auth subtitles, helper links, and legal copy |
| `--cv-auth-divider` | Auth dividers and inactive progress dots |
| `--cv-password-strength-{track,medium}` | Theme-aware empty track and medium-score fill for `PasswordStrengthBar` |
| `--cv-auth-control-{bg,border,hover,shadow}` | Theme-specific secondary auth controls without layout movement; light controls are opaque white |
| `--cv-auth-tooltip-bg` | Provider-button tooltip surface |
| `--cv-google` | Google provider badge brand colour |

`.auth-surface` applies `--cv-auth-bg` and primary text for every full-screen
auth route. Its non-interactive screen-level pseudo-element adds the mobile white
bloom in light or static neutral grain at 18% opacity in dark. The local procedural
`public/textures/brand-grain.svg` is reused from the Palladin landing (Apache-2.0).
An eased radial mask and bottom fade prevent hard texture edges. `.auth-glass-button` owns the provider/secondary action treatment.
Both classes resolve from the root theme set by `ThemeSync`; neither creates a
nested theme scope.

Login and unlock add `auth-canvas-grain` as their default surface. It reuses the
workspace's local grain tile at 9rem (180px at comfortable density), with a
135-degree wash producing a broad band from the upper right to the lower left.
The light surface matches the workspace: white base, 92% centre-band coverage,
and the same 150-degree subtle background gradient, without an extra radial wash.
Dark retains its #191C20 base, 91% centre-band coverage and a radial wash centred
at 50%/45% behind the form. Both ends fade to 99% coverage. This replaces the old auth pseudo-element on these two routes only;
onboarding/recovery keep their existing surface. Form geometry stays unchanged.

Login and unlock use `AuthBrandHeader`: the same logo asset and rotating lines
as the landing hero, with a 112px-wide shield (96px at widths up to 640px),
32px wordmark (30px narrow), 24px shield-to-wordmark gap, 28px gap before the
13px tagline, and 32px before the next content. Scoped `--cv-auth-brand-*`
tokens normalize the panel's comfortable density so these brand proportions
match the landing; form-control density and other wordmark variants stay intact.

Public Entry reception uses centered `AppWordmark size="sharing"`, matching the
extension's system-font wordmark without changing the auth hero. The scoped
`--cv-share-{surface,shadow,data-bg,line}` tokens reproduce the approved landing
Founder Program gradient in dark and white card in light. The card has one framed
data stack, uniform 3.9rem minimum rows, and a joined product footer. Receiver-only
branding/type dimensions normalize comfortable density to match the approved
600 CSS-pixel preview. Other card/modal tokens remain unchanged. The scoped
accent shadow increases on hover; reduced-motion disables arrow movement.

### Buttons
Per-variant tokens consumed by `button.tsx`:
- Subtle: `--cv-btn-subtle-{bg,text,border,hover}`
- Outline: `--cv-btn-outline-{text,border,hover}`
- Ghost: `--cv-btn-ghost-{text,hover}`
- Accent interaction: `--cv-btn-accent-bg`, `--cv-btn-accent-hover`, `--cv-btn-accent-shadow`, `--cv-btn-accent-shadow-hover`
- Subtle elevation: `--cv-btn-subtle-shadow`
- Premium: `--cv-premium` (`#D4820A` light / `#F0C040` dark) + the `.btn-premium` sweep-fill effect.

Buttons use stationary colour and shadow feedback plus a primary-colour focus
outline. Hover and active states must not translate the control because even a
one-pixel movement makes dense action rows appear misaligned. Accent and subtle
buttons use restrained, theme-specific elevation without increasing it on
hover; outline, ghost, danger, positive, and premium keep their semantic
treatments without a default shadow.

Accent / danger / positive variants reuse the state tokens below.

### State / semantic colors
Each has a solid value and an `-rgb` triplet for alpha tints via `rgb(var(--cv-x-rgb) / 0.12)`.

| Token | Value | Role |
|-------|-------|------|
| `--cv-primary` / `-hover` / `-rgb` | `#E54645` / `#D43E3E` / `229 70 69` | Brand red / danger |
| `--cv-success` / `-rgb` | `#10B981` / `16 185 129` | Success / approved |
| `--cv-info` / `-rgb` | `#60A5FA` / `96 165 250` | Info |
| `--cv-pending` / `-rgb` | `#FFAB87` / `255 171 135` | Pending / request access |
| `--cv-neutral` / `-rgb` | `#8A95A6` / `138 149 166` | Neutral |
| `--cv-premium` | `#D4820A` / `#F0C040` | Premium / upgrade |

Usage: `text-[var(--cv-primary)]`, `bg-[rgb(var(--cv-primary-rgb)/0.12)]`. In inline JS styles: `'var(--cv-primary)'`, `'rgb(var(--cv-primary-rgb) / 0.12)'`.

> **Audit-log colors** (which event maps to which semantic role) are documented in `docs/architecture/features/audit.md` — that is the canonical taxonomy. The state tokens above are the underlying palette.

### Toasts
Sonner toasts wear the theme surface with a variant color as a left-border + icon accent (not a full color fill). `.cv-toast[data-type='success'|'error'|'warning'|'info']` set `--cv-toast-accent`. Sonner forces `padding:16px` + `border-radius:8px` on the toast — overrides for those don't win, so compute any footer/line bleed against 16/8.

## `styles.ts` helpers (`src/shared/lib/styles.ts`)

| Export | Use |
|--------|-----|
| `HOVERABLE_CARD_CLASSES` | Shared hover/focus class string for cards and list rows: `rounded-2xl`, `--cv-border`, `--cv-card-bg`, hover → `--cv-card-hover` (background lift, no shadow, no border change), focus-visible → `--cv-t1` border. **Edit here to change hover everywhere.** Never inline `hover:border-*` / `hover:bg-*` / `shadow-*` on card-like elements. |
| `METADATA_BADGE_CLASSES` | Canonical compact pill geometry (`h-5`, `px-2`, `text-micro`, semibold). Use for owner/type/status badges in list and detail headers; callers add only semantic colours and optional icon. In two-line card identities, place the badge in the first-line flex row beside the primary label — never as a sibling centered against both lines. |
| `INTERACTIVE_BADGE_CLASSES` | Hover/focus for a metadata badge that is a button (audit Reason and linked Agent/Entry/Vault chips): `--cv-card-hover` background lift and pointer, no underline or icon. Combine with `METADATA_BADGE_CLASSES`. |
| `SELECTED_NAVIGATION_CARD_CLASSES` | Shared selected navigation card: primary-text border/text, preserving the ordinary card surface without a selected fill. Used by Vaults, Entries, Grants, API Keys, team members, invitations and roles. |

Button class exports for `<Link>` elements that must look like footer buttons: `PREMIUM_BUTTON_SM_CLASS`, `POSITIVE_BUTTON_SM_CLASS` (from `button.tsx`).

## Helper CSS classes (`index.css`)
- `.secret-mask` — masks a `type=text` input with a disc font (used by `SecretInput`) so password managers never offer to save vault credentials. No real `type=password`.
- `Icon` renders bundled Lucide SVGs through the central `icon-glyphs.ts` mapping. Stored Material-style names remain compatible; unknown names use a local question-mark SVG. SVG dimensions honor `--cv-density-scale`, color inherits `currentColor`, and decorative icons stay hidden from assistive technology. No icon-font CSS or remote font request is required.
- `.step-enter` / `@keyframes step-enter` — wizard step entrance animation (fade + translateY).
- `.auth-surface` — full-screen auth background and foreground that follow the persisted app theme.
- `.auth-logo-glow` — legacy login/unlock positioning wrapper; decoration is owned by `.auth-surface::before` so registration and the other auth steps share the same background.
- `.auth-glass-button` — theme-aware glass treatment for auth provider and secondary actions.
- `.btn-premium` — premium-button sweep-fill hover.
- `.tab-strip-scroll` — keeps detail tabs horizontally scrollable without exposing an overlay scrollbar thumb beside the last tab.

## Radius, spacing & type conventions

Tailwind utilities, applied consistently (no radius/spacing tokens exist — these are conventions, follow the prevailing values):

| Concern | Convention |
|---------|-----------|
| Card / list-row radius | `rounded-2xl` (matches `HOVERABLE_CARD_CLASSES`) |
| Smaller card / panel radius | `rounded-xl` |
| Input / button radius | `rounded-lg` |
| Avatars, pills, chips | `rounded-full` |
| Page container padding | `px-4 py-4` (the `panel-content` standard) |
| Body / control text | `text-ui` (15px) |
| Secondary / meta text | `text-meta` (14px) |
| Button label | `text-action` (14px, semibold) |
| Micro labels | `text-micro` (12px minimum) |
| Small heading | `text-heading-sm` (16px) |
| Section / card heading | `text-heading` (18px) |
| Page title | `text-page-title` (24px) |
| Auth title | `text-auth-title` (27.5px) |
| Display / hero | `text-display` (35px) |

The semantic type utilities above are generated from `--text-*` tokens in the
`@theme` block in `src/index.css`. The root `html` font size is 125%, matching
the panel's former comfortable browser-zoom working size. This scales standard
Tailwind spacing, radii and dimensions together; `--cv-density-scale` covers
numeric icon/avatar sizes that cannot inherit rem sizing.

Use semantic utilities instead of arbitrary `text-[Npx]` values. Inputs are
44px high (`h-control`), default buttons are 36px high (`h-action`) with
14px `text-action` labels, the sidebar
is 250px wide in the authenticated shell (`w-sidebar`), and no informational text renders below 12px.
Never add CSS `zoom` or `transform: scale()` to simulate density.

All list/search surfaces use the shared `SearchBar`: `h-control`, `text-ui`, a
16-design-pixel search icon, and `--cv-search-bg` (opaque white in light mode; translucent input surface in dark mode).
Form fields deliberately remain on `--cv-input-bg` so editable data stands out.

When in doubt, choose the token by semantic role rather than copying a nearby
pixel value. Monospace content (keys, hashes, script) uses the same size token
as its surrounding role; only the font family changes.

## Adding a new token

1. Add the variable to **both** `:root` and `.dark` in `src/index.css` — never light-only.
2. If it needs alpha tints, also add an `-rgb` triplet sibling (space-separated, e.g. `229 70 69`) and consume via `rgb(var(--cv-x-rgb) / <alpha>)`.
3. Name by **role, not appearance** (`--cv-empty-border`, not `--cv-grey-12`).
4. Document it in the matching table above.
5. Reach for a new token only when an existing one doesn't fit semantically — prefer reuse.

## Design reference

The binding reference is the owner-accepted interactive mockup in the Palladin
root's `design/workbench/`, backed by actual product React components and CSS.
Follow the mandatory mockup-first workflow in `AGENTS.md`: update the affected
flow before product integration and verify pixel-for-pixel fidelity afterwards.
Legacy HTML/Astro prototypes are historical, not design inspiration. If a component
is missing or the intended appearance is unclear, ask the owner before designing
an alternative. The current accepted component catalog and CSS tokens remain the
baseline for reusable controls.

## Authenticated panel — No. 2

`src/app/panel-theme.css` scopes the extension-inspired workspace to the
authenticated workspace through `:root:has(.app-shell)`, including body-portaled
pickers and menus. Auth/unlock keep their own styling. The sidebar remains
250px wide; brand and navbar headers are 76px high. Light surfaces are white,
dark surfaces are neutral charcoal, with a subtle wash behind detail cards.
The logo header and sidebar have no texture. Navbar texture stays subtle.
The main canvas uses the landing noise behind an opaque-to-translucent broad
diagonal wash (8% noise at the light center,7% in dark), feathering to1% at
the corners. This is a CSS background, so it cannot overlay controls or trap
modal stacking. Master titles align with the76px header band and bottom border,
with20px before search; the vertical Settings rail uses the same band. Detail cards use `DETAIL_SURFACE_CLASSES` for a modest
shadow, border and 12px radius at the current density.

Entries, Agents and the split-view Vault list use `NAVIGATION_ROW_CLASSES`: flat rows,
framed icons, medium-weight labels and secondary metadata without footers.
`SELECTED_NAVIGATION_CARD_CLASSES` retains the neutral selected border.
`TAB_BUTTON_CLASSES` gives detail tabs and Inbox segments medium-weight labels
and a neutral outline, without an underline or full-width divider. Sidebar and
Settings use `SELECTED_NAVIGATION_LINK_CLASSES` for the same neutral selection.

Wide route-level `app-split-view` layouts extend the master column to the top.
The navbar sits only over `app-detail-panel`, with the welcome hidden. The detail
column reserves the header height outside its scroller. Settings extends its14rem section rail and nested master lists to the top from
1280px. Its navbar starts above the final detail column, after both rails.
Below1280px the section navigation is horizontal. `useWideScreen` switches at 1280 CSS pixels; master
width remains `clamp(18.75rem,22vw,25rem)` (375–500px at current density).
Narrow routes retain the regular navbar and route-driven list/detail navigation.

The brand shield is 44px, shifted 4px left, beside the 22px wordmark with a 17px
gap. Sidebar navigation has 12px top spacing, px-2/pb-2, gap-0.5 and px-3/py-2
links. Sidebar account controls retain their original layout.

Panel actions are 40px high and fields 44px. Light inputs/search are opaque
white; dark inputs/search use a 4% neutral translucent fill. Primary buttons use
`--cv-primary-hover` (#D43E3E) in both modes, darkened 10% on hover. Auth retains
its original controls. Inbox reserves a stable scrollbar gutter.

### Add/create affordance

Use `AddButton` for actions that open adding, creating, generating or inviting:
a square accent plus with a required localized accessible label and tooltip.
The shared wrapper owns icon, dimensions and padding. This applies to list
headers, detail-tab actions and empty states. Form submit/confirm/save buttons
keep their explicit action labels.

Positive approval buttons use the same neutral surface and border as subtle
buttons, keeping green text as the semantic confirmation signal. They do not
use a green-filled card treatment; explicit confirmation labels remain visible.

### Destructive and positive actions

Use shared `DangerZone` for Entry, Vault, Agent, Grant, API-key and role destructive
sections: neutral card, red border, sentence-case “Danger Zone | action” heading
and `mt-3` before the description. Its main action uses `Button variant="accent"`.
In lists and confirmation dialogs, `danger` uses a neutral surface/border with red
text. `positive` uses the same neutral surface/border with green text, including
Grant again. Preserve permission gates, pending states and confirmation flows.

### Chips and status badges — variant B

Use `MetadataBadge` for status labels, roles, methods, invitation status, history
revision markers, import outcomes and audit chips. Shared geometry is
`min-h-badge` (1.3rem / 26px at comfortable density), `rounded-md`, `px-2 py-0.5`,
`text-micro font-medium`. Longer labels may wrap rather than being clipped by a
fixed height. The surface and border stay neutral in both themes. Status is
expressed by semantic text colour, without a dot or coloured fill; roles, names,
methods and other descriptive metadata stay neutral. Light-mode semantic text
uses a darker shade of the same token for contrast; dark mode retains the token.
Never force uppercase. Decorative metadata icons inherit the text colour.

Grant filters are buttons with `aria-pressed`; selected filters use the neutral
primary-text outline, matching tabs. They are not static metadata badges.
Audit event-to-semantic-colour mapping is unchanged; the event label keeps its
semantic hue while Entry/Vault/method context uses neutral metadata chips.

Informational zones (for example protected organization ownership) use a neutral
card and border, `p-4`, a sentence-case `text-ui font-semibold` heading with an
inherited-colour icon, and `mt-3 text-meta` explanatory text. No warning tint or
danger border for a read-only explanation. `DangerZone` remains reserved for
actual destructive actions.

Grant cards show status once in the header chip. Their four detail rows are
Entry/Vault, actor, creation date and contextual reason; creation time is not
repeated next to the header chip. Creation dates use localized minutes/hours/days
ago; hovering or keyboard-focusing the time always shows the exact local date
and time through the shared `Tooltip`, even when the text is not truncated.
