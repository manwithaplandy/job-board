# Astryx and the Sunny side identity: proof (Task 1)

What Task 1 established by running it, for the tasks after it, with what Task 2 added. Where
this file and the plan disagree, this file wins. Every claim below is covered by
`npm run test:theme` (`tests/theme/theme-contract.spec.ts`, 43 tests over two projects,
against a production build) unless it says it was checked by hand.

Installed, pinned exactly: `@astryxdesign/core@0.7.20`, `@astryxdesign/theme-neutral@0.7.20`,
`@astryxdesign/cli@0.7.20` (dev), `@stylexjs/stylex@0.19.2` (newest in the peer range
`^0.19.0`), `lucide-react@1.88.0`.

## Theme build

- `--out` names the **stylesheet file**, not a folder. As scripted in the plan
  (`--out themes/sunny/built`) it wrote a CSS file called `built` (with a warning) and put
  `built.d.ts`, `sunny.js` and `sunny.d.ts` beside it in `themes/sunny/`. The scripts now pass
  `--out themes/sunny/built/sunnyTheme.css`.
- The JavaScript module is named after the **theme's `name`**, not the source file, whatever
  `--out` says. With `name: "sunny"` the outputs are:
  - `themes/sunny/built/sunnyTheme.css` (+ `sunnyTheme.css.d.ts`): import it from
    `app/globals.css`.
  - `themes/sunny/built/sunny.js` (+ `sunny.d.ts`, `sunny.variants.d.ts`), exporting
    `sunnyTheme`: import it as `@/themes/sunny/built/sunny` (not `built/sunnyTheme`, as the
    plan's interface says).
- `npm run theme:check` (`--check`) works as scripted: exit 0 when the five outputs match the
  source, exit 1 naming the stale file after a one-byte edit to the CSS. Since Task 2,
  `lib/theme/themeBuild.test.ts` runs it inside `npm test` (about 0.6s; a 120s timeout of its
  own), so a stale build fails the unit suite and CI's existing test job without a workflow
  edit.
- The built theme imports `@astryxdesign/theme-neutral` at runtime (for its icons), so that
  package stays a dependency, not a dev dependency.
- The theme source lives in `themes/sunny/`, not `src/themes/`; nothing needed it there.
  `astryx doctor` reports no errors (11 pass, 13 info, 1 warn: no Astryx section in
  CLAUDE.md, which we do not want).
- `next.config.mjs` has `experimental.optimizePackageImports: ["@astryxdesign/core"]`.
  `next build` (Turbopack) builds cleanly with it.
- `app/globals.css` imports, first: `@astryxdesign/core/reset.css`,
  `@astryxdesign/core/astryx.css`, `../themes/sunny/built/sunnyTheme.css`. These declare the
  layers `reset, astryx-base, astryx-theme`. **Any unlayered app rule beats every Astryx
  rule**, whatever its specificity. The old `input, textarea, select { background; color }`
  defaults did exactly that to Astryx fields (text came out in the old token colour), so
  they now sit inside `@layer reset { … }`. Keep any surviving element-level rule in that
  layer.
- Astryx's reset applies to the whole page, including screens not yet migrated (for
  example `ul`/`ol` lose list bullets, every border width is 0 unless set). The legacy
  screens looked right in a spot check (login, privacy, gallery, board and agent fixtures,
  no console errors), but expect small drifts in the visual baselines.

## Toggle

Mechanism, proven: the root layout reads the `rolefit-theme` cookie with `cookies()` and
`parseThemeChoice`. It renders `<html data-astryx-theme="sunny">`, plus `data-theme` and
`data-astryx-scheme` set to `light` or `dark` when the cookie says so, and passes the choice
to `Providers` as `initialChoice`, which gives it to the root `Theme` as `mode`. With no
cookie (or any other value) the mode is `system`: `<html>` has no `data-theme`, Astryx's
reset gives it `color-scheme: light dark`, and the theme's `light-dark()` values follow the
OS in CSS alone.

The facts the design only read from the source are true: the root `Theme` writes
`data-theme="light|dark"` (and `data-astryx-theme`, `data-astryx-scheme`) on `<html>` for a
forced mode and removes `data-theme` in `mode="system"`. Because the server renders the same
attributes, the client's writes never change a value.

Checked, all six cases (cookie light / dark / absent × OS light / dark):

- The server HTML alone, with JavaScript off, paints the same mode the hydrated page shows
  (primary button marigold or lilac as expected; `data-theme` as expected). Automated in
  the spec ("the rolefit-theme cookie picks the mode on the server").
- No console error or warning, in the production build (spec) and under `next dev` (by
  hand, same six cases): no hydration warning. `<html>` no longer needs
  `suppressHydrationWarning`, and it was removed.
- By hand, sampling the page on every task tick from document start: `data-theme`,
  `data-astryx-scheme` and the primary button's colour never take a wrong-mode value
  before or after hydration. Nothing flashes.

Cost, accepted by the spec: every page is now dynamic (the root layout reads a cookie).

### The toggle (Task 2)

`ThemeProvider` (`components/theme/ThemeProvider.tsx`, mounted by `app/providers.tsx`) holds
the choice, starting from the layout's `initialChoice`, and renders the root Astryx `Theme`
with `mode={choice}`. `useThemeChoice()` returns `{ choice, setChoice }`; the resolved light
or dark is Astryx's `useTheme().mode`. `setChoice` writes
`rolefit-theme=<choice>; Max-Age=31536000; Path=/; SameSite=Lax`, moves the `Theme` at once
(its effect writes `data-theme` on `<html>`, or removes it for System), and calls
`router.refresh()` so the layout re-renders for the new cookie: that is what keeps
`<meta name="theme-color">` in step (one tag, `THEME_COLOR[mode]`, for a forced mode; two
`media="(prefers-color-scheme: …)"` tags for System). The toggle is Astryx
`SegmentedControl` (a `radiogroup` named Theme with three radios). localStorage is no longer
read or written; `THEME_STORAGE_KEY`, `THEME_INIT_SCRIPT` and `resolveTheme` are gone.
Anything that sets the mode for a test sets the cookie (`context.addCookies`) before the
first request; the visual, sandbox and render-smoke specs and `scripts/agent-screens.ts` do.

**The sandbox frame follows the resolved mode (Task 2 fix round).** `SandboxFrame` no longer
reads or observes `<html data-theme>` (absent in System). It takes Astryx's
`useTheme().mode` (light or dark, with System resolved to the OS), sends it in `init`, and
posts one `{ type: "theme", theme }` when it changes, whether from a new choice or the OS
flipping under System (`SandboxFrame.test.tsx`).

**System on a dark OS** is in the spec: no cookie, a dark OS, and the proof page has no
`data-theme`, the aubergine page, the lilac primary, and Astryx resolves `dark` (the proof
page prints `useTheme().mode` as "Resolved mode: …").

Tested end to end (spec, "the appearance toggle"): Dark then System on the proof page moves
`data-theme`, the page and the primary fill, writes the cookie, swaps theme-color, and
survives a reload.

**Legacy bridge, until Task 13.** The old `--bg-*` tokens followed `data-theme` only, so with
System on a dark OS the old screens showed light text on their light page (1.10:1 on
`/login`, measured). `app/globals.css` now repeats the old dark block under
`@media (prefers-color-scheme: dark) { :root:not([data-theme]) { … } }`
(`globals.theme.test.ts` keeps the two blocks equal). The spec reads `/login`'s heading
against its background for cookie light, dark, system, garbage and absent, on a light and a
dark OS: at least 4.5:1 in all ten.

**Page background.** `body` is `var(--color-background-body)`: warm white / aubergine
(spec asserts `palette.page` per mode). Body text colour is still the old token, for the
unmigrated screens.

**Hydration (checked for Task 2).** No hydration warning or console error on the proof page
or `/login`, in any cookie and OS combination, in the production build (spec) and under
`next dev` (by hand: proof page and `/login`, cookie light / dark / absent × OS light / dark,
all clean). The production check alone could not prove it: production React does not report
attribute mismatches. The `--x-transform` mismatch seen once on the checkbox did not
reproduce; it needs a screenshot taken before hydration, so it looks like a Playwright
artefact.

## Override keys

Confirmed: selected cards, focused fields, the selected tab, checked checkboxes, the switch
and the progress bar all paint with `--color-accent` (the main fill), so in light they came
out marigold. The theme re-points each at a theme-local token,
`--color-interaction` (= `palette.focus`: plum / lilac), with `--color-on-interaction`
(= `palette.onFocus`: white / `#22123a`) for the check mark on it. Keys, all in
`themes/sunny/sunnyTheme.ts`:

| Key | Style key | Sets |
|---|---|---|
| `selectable-card` | `selected:true` | `borderColor`, `boxShadow: inset 0 0 0 2px` (the selection ring; `--_card-ring` is private) |
| `checkbox-indicator` | `checked` | `backgroundColor`, `borderColor`, `color` (`--color-on-interaction`) |
| `switch` | `checked` | `backgroundColor` (the track) |
| `tab-indicator` | `selected` | `backgroundColor` (the underline) |
| `progress-bar-fill` | `variant:accent` | `backgroundColor` |
| `selector-check` | `base` | `color` (the check on the chosen option) |
| `text-input`, `text-area`, `selector` | `base` → `':focus-within'` | `borderColor`, `boxShadow: inset 0 0 0 1px` (Astryx draws a field's focus as its border in the accent plus an inner ring in `--color-accent-muted`, too faint on white) |
| `radio-list`, `slider` (Task 2) | `base` | `--color-accent: var(--color-interaction)`, `--color-on-accent` likewise. The checked radio and the slider's fill and thumb paint from the accent, and the slider's fill is an unnamed element with no key, so the accent is re-pointed inside each control |
| `spinner` (Task 2) | `base` | `--spinner-color` (the arc) |
| `status-dot` (Task 2) | `variant:accent` | `backgroundColor` |

**Marigold sweep (Task 2).** In light mode the spec reads `color`, every `border-*-color`,
`outline-color`, `fill`, `stroke`, `background-color`, `caret-color` and
`text-decoration-color` of every element and its `::before`/`::after` on the proof page, at
rest, with each control hovered, at each of 60 Tab stops and with the selector open. Only a
primary button's background may be marigold. Before the two rows above it found the checked
radio (border and fill) and the slider's fill and thumb; nothing else.

Other Task 2 keys:

| Key | Style key | Sets |
|---|---|---|
| `button` | `variant:secondary` | transparent fill, `1px solid var(--color-border-emphasized)` (the reference's outline pill; Astryx's is a grey 6% fill with no border) |
| `text-input`, `text-area`, `selector` | `base` | `backgroundColor: var(--color-field)` (a local token: `palette.field`) |
| `badge` | `variant:highlight` (new variant) | the soft highlight: `--color-accent-muted` fill, primary text. Replaces the old "accent" badge |
| `card` | `base` | `boxShadow: none` (flat) |
| `chat-message-bubble` | `base`, `sender:user` | 20px corners with the bottom sender-side corner 6px (logical properties); your own message on the soft highlight. This replaces Astryx's grouped-corner tightening |
| `radio-list-item`, `slider-control` | `base` | `minHeight: var(--size-element-md)` (both were 24px / 20px) |
| `checkbox-input`, `switch-field`, `radio-list-item` (fix round) | `base` → `:where(*) [data-astryx-press-box] > input` (checkbox, radio), `:where(*) input[role="switch"]` (switch) | the hidden native input becomes a 44px square centred on the box or track: `top/left: 50%`, `translate(-50%, -50%)`, `appearance: none`, `border-radius: 0` (see Short controls) |
| `checkbox-indicator-check`, `checkbox-indicator-dash` (fix round) | `base` | `color` / `backgroundColor`: `--color-on-interaction` (the check was `#2a2100` on plum, 2.04:1) |
| `switch` (fix round) | `base`, `checked` | off track `var(--color-track)` (= `fieldBorder`; was `#d8c79f`, 1.67:1 on the card); on track the interaction colour |
| `switch-thumb` (fix round) | `checked` | `backgroundColor: var(--color-on-interaction)` |
| `button` (fix round) | `variant:destructive` → `:focus-visible` | `outlineColor: var(--focus-outline-color)`: one focus ring for every control (Astryx gave the destructive button a red one) |
| `dropdown-menu-item` (Task 3 fix round) | `base` | `minHeight: var(--size-element-md)` (Astryx's rows are 36px). The proof page has an account-style menu (`dropdown-trigger`); the spec opens it, measures its rows and checks it opens by key and closes on Escape (focus back on the trigger) and on an outside press |
| `button` (Task 3 fix round 2) | `variant:avatar` (new variant) | the account trigger as in the reference: `--color-background-muted` fill, `--color-text-secondary` ink, no border (a 44px circle; the reference draws 36px). The spec checks fill, ink and border in both modes |
| `top-nav-item` (Task 3) | `base`, `selected` | pill (`--radius-full`), `minHeight: var(--size-element-md)` (Astryx draws it from padding, 32px); the current item on the soft highlight (`--color-accent-muted`, as in the reference; Astryx's is the neutral grey). The spec measures it (`top-nav`) and checks the colour |

Also confirmed:

- A token value may be a `[light, dark]` tuple; it compiles to `light-dark(light, dark)`.
- `--focus-outline-color` is the focus ring of buttons, links, tabs, segmented items, the
  token's remove button, the selectable card, and (painted on the visible indicator or track
  beside the hidden native input) checkboxes and switches. Offset is 3px everywhere, so the
  ring stands clear of a same-coloured fill. The destructive button takes the same ring (Task 2
  fix round 1: `button` `variant:destructive` → `:focus-visible`; Astryx gave it a red one).
- Component overrides compile to plain single-class rules in the `astryx-theme` layer, so
  any standard CSS property works on a key, and a theme override beats Astryx's own hover
  tints for the same property (the checked checkbox and the switch no longer darken on
  hover).
- `typography` in a child theme replaces the base's whole config, so the theme restates
  neutral's scale (`base: 14, ratio: 1.2`). `family: "var(--font-outfit)"` works:
  `--font-family-body` becomes `var(--font-outfit), …fallbacks`, and the body's computed
  font is `Outfit, "Outfit Fallback", …`.
- The `field` colour (`#ffffff` / `#251839`) has no Astryx token; Task 2 maps it through the
  local token `--color-field` (above). Toasts keep neutral's inverse colours (near-black in
  light, white in dark).

## Palette and tokens (Task 2)

Fix round: every `--color-*` token the core or the neutral base defines is now either
derived from the palette or on a documented leave-alone list, checked by
`lib/theme/themeTokens.test.ts` over the built theme. Newly mapped: `--color-track`
(`fieldBorder`: slider and progress tracks, the switch's off track), `--color-neutral` and
`--color-skeleton` (`muted`), `--color-text-disabled` and `--color-icon-disabled` (new
`disabled`: `#a89a7c` / `#7a6c93`), `--color-icon-primary` (`text`), `--color-icon-secondary`
(`textSecondary`), `--color-background-inverted` (`text`; toasts and tooltips draw the
surface colour on it), `--color-background-error-inverted` (`error`), `--color-on-light`
(`text` light). Left alone, with reasons in the test: the syntax colours, the named-hue
families (`--color-{background,border,icon,text}-{red,…,gray}`, unused by the app), the
sequential data scales, `--color-data-neutral`, the categorical colours beyond the six
series, and the translucent scrims and state layers (`--color-overlay*`, `--color-shadow`,
`--color-tint-hover`).

Values chosen for the keys Task 2 added (`themes/sunny/palette.ts`), with WCAG ratios
(`lib/theme/contrast.test.ts` holds the floors):

| Key | Light | Dark | Measured |
|---|---|---|---|
| `fieldBorder` | `#9c8758` | `#7d6aa3` | light 3.49 on field, 3.30 on page; dark 3.52 on field, 3.71 on page, 3.28 on surface |
| `success` / `successMuted` | `#3d5c1f` / `#e3efd6` | `#9fe0b8` / `#1f4336` | 6.40 / 7.22 |
| `warning` / `warningMuted` | `#a3320e` / `#fde4d6` | `#ffb49a` / `#4a2318` | 5.71 / 7.93; light hue 14.5°, marigold 40.1° |
| `error` / `errorMuted` | `#b3261e` / `#fbe3e0` | `#ffaeb0` / `#4d1d27` | 5.34 / 7.85 |
| `data1`–`data6` | `#7a4fa0` `#1f8577` `#c96a12` `#3d6fc2` `#c0456c` `#5e7d22` | `#c8a9ff` `#5fcfbf` `#f5b83d` `#8fb2ff` `#f58fae` `#b3d46a` | light 3.57–6.08 on page/surface, dark 6.9–9.2 on surface |

Status maps onto Astryx's `--color-{success,warning,error}`, `-muted`, `--color-on-*`,
`--color-on-*-muted`, `--color-text-*`, `--color-icon-*`, `--color-border-*`; the ink on a
solid status fill is white in light, `page` in dark. Info is neutral: muted fill, secondary
ink, the strong border. `data1`–`data6` are `--color-data-categorical-{purple,teal,orange,
blue,pink,green}`. `--color-border-control` is `fieldBorder`.

Local tokens, under the names the app already reads: `--logo-1`…`--logo-16` (unchanged),
`--logo-disc`, `--logo-centre`, `--status-{ok,warn,running,failed,stale}`,
`--status-running-{bg,text}`, `--status-failed-{bg,text}` (unchanged), `--content-*`, and
the fit tints. **`light-dark()` holds colours only**: a `[light, dark]` tuple of numbers
compiles to an invalid `light-dark(0.975, 0.36)`. So each fit-tint lightness is two tokens
(`--fit-tint-l` 0.975 and `--fit-tint-dark-l` 0.36; `-vivid-` 0.95 / 0.42; `-border-` 0.905
/ 0.52), and `lib/rolefit/fit.ts` picks the colour with
`light-dark(oklch(var(--fit-tint-l) C H), oklch(var(--fit-tint-dark-l) C H))`. The score
scale itself is unchanged. These local tokens share names with the old `:root` tokens in
`globals.css`; the old ones win on `<html>` (unlayered), the theme's win inside the Theme
wrapper, which is every rendered screen.

## The ratchet (Task 2)

`lib/uiContract.ts` exports `MIGRATED_ROOTS` (now `themes`, `app/ui-gallery/theme-proof`) and
`LEGACY_TOKENS`. Under a migrated root, code `legacy-ui` reports: a class token starting
`rf-`, `app-shell` or `settings-` (in `className`, or a CSS class selector); `var(--x)` for a
legacy token; an import of `sonner` or of `components/ui/{Button,Action,Chip,FormControls,
Icon,Panel}` (alias or relative path); `Tabs`, `SegmentedControl` or `TabList` imported from
`components/ui/Navigation`. Fixtures always get the rule; the production walk skips
`app/__fixtures__/ui-contract/`, and walks migrated roots outside `app/` and `components/`
(`themes/`) for this rule alone.

Task 3 added `components/shell`, `components/generation`, `components/ui/SystemStates.tsx`,
`components/ui/SubmitButton.tsx`, `components/ui/useAppToast.ts` and
`components/SupportLink.tsx` (a root may be a single file). `components/ui/Navigation.tsx` is
not listed while its old primitives remain. Task 3 also found that a relative import made from
inside `components/ui` (`./Button`) slipped past the primitive check, which only matched
paths containing `components/ui/`: relative paths are now resolved against the importing
file first (`app/ui-contract.test.ts` covers `./Button`, `../ui/Panel` and
`TabList` from `./Navigation`).

## Forms

`TextInput`, `TextArea` and `Selector` have **no `name` prop**: they post under **`htmlName`**.
`<TextInput htmlName="title" …>` renders `<input name="title">`, and `<Selector
htmlName="level" …>` submits its value as `level`. The proof form's
`Object.fromEntries(new FormData(form))` is exactly `{ title: "x", level: "senior" }`, with
no stray fields (spec). `CheckboxInput` and `Switch` also take `htmlName` (and post `on`).
`TextInput` and `TextArea` are controlled only (`value` is required). Mapping for the surface
tasks: old `name="…"` → `htmlName="…"`.

Data attributes: `data-proof` (any `data-*`) lands on the root for `Button`, `IconButton`,
`Link`, `Badge`, `Token`, `TabList`, `SegmentedControl`, `ProgressBar`, `Switch` (the field),
`SelectableCard` (the card); but on the **native control** for `TextInput` (the `<input>`),
`TextArea` (the `<textarea>`), `Selector` (the trigger button) and `CheckboxInput` (the
hidden `<input>`). Tests that use `data-testid` should expect the same.

## Toast

**`astryx`.** `useToast()` returns the show function; `showToast({ body, isAutoHide: false,
endContent: <Button label="Undo" variant="ghost" onClick={() => dismiss()} /> })` shows a
toast with a working Undo (44px tall) that dismisses it, inside a `role="region"` live
viewport. With `LayerProvider` mounted in `app/providers.tsx` there is no fallback-viewport
warning. Types are `info` and `error` only. Checked by hand in both modes; no console
output. `sonner` can go once `GenerationToastProvider` moves (Task 2 onwards).

## Markdown

**`astryx`.** `<Markdown>{string}</Markdown>` parsed and rendered the heading (`h2`), the
bulleted list (bullets drawn by Astryx; the reset's `list-style: none` does not hide them),
**bold**, a GFM table (header row and two body rows), inline code (monospace) and the link
(`href` kept, in the link colour). No plugin needed for tables. Checked by hand.
`react-markdown` and `remark-gfm` can go once their callers move. Note `contentWidth`
defaults to 680px for prose.

## Short controls

Astryx draws several controls below `--size-element-*` (which the theme sets to 44 / 44 / 48).
Raised in the theme, measured in the spec in both modes (height and width at least 44), and
again in the "touch" project (390px wide, `hasTouch`, `isMobile`; the spec asserts
`(pointer: coarse)` matches there, so Astryx's coarse-pointer adaptations are live). The
checkbox and switch are toggled by touchscreen taps there. Task 2 added `RadioList` rows and
the `Slider` control to the measured set:

| Control | Was | Fix |
|---|---|---|
| Standalone `Link` (a link used as a control, e.g. "Back to the gallery") | 20px | `link` `base[":not(:where(.astryx-text, .astryx-markdown, p, li, td, th) *)"] = { minHeight: var(--size-element-md), alignItems: center }` (Link is `inline-flex`, so the box grows and the text stays centred) |
| `Selector` popover options | 32px rows (measured with `offsetHeight`; the popover scales in from 95%) | `selector-option-row` `base.minHeight: var(--size-element-md)` |
| `SegmentedControl` item | 36px | `segmented-control-item` `base.minHeight: var(--size-element-md)` (the control's track grows around it) |
| `Token` | 36px | `token` `base.height: var(--size-element-md)`, `size:lg` → `--size-element-lg` |
| `Token` remove button | 16px (24px hit area) | see below |
| `CheckboxInput`, `Switch` | 24px row; the control's own target 24x24 (checkbox) and 40x24 (switch) | `checkbox-label`, `switch-label` `base: { minHeight: var(--size-element-md), display: flex, alignItems: center }`, and (fix round) the hidden native input grown to a 44px square centred on the box or track. That covers the checkbox's 8px gap to its label, but reaches only 2px past the switch's 40px track, so (fix round 2) the switch label's box reaches back across the gap: `marginInlineStart: calc(-1 * var(--spacing-2))`, `paddingInlineStart: var(--spacing-2)`. The spec clicks every 2px column along the centre line from the target's left edge to the end of the label text, for the checkbox, the switch and both radio rows, and every column must act (desktop). The spec presses each corner of a 44x44 box centred on the indicator and on the track, at a fine and a coarse pointer, and checks it toggles; it still clicks three corners of each label. The input's 44px square does not depend on the label, but a hidden label is untested: keep labels visible. |
| `RadioList` rows | 24px row, 24px input | `radio-list-item` `minHeight` and the same 44px input. The native radio is drawn round by Chrome whatever its `border-radius`, and hit-testing follows that shape, so the input takes `appearance: none` (it is invisible; Astryx paints the indicator) |
| `DropdownMenu` rows (Task 3 fix round) | 36px | `dropdown-menu-item` `base.minHeight`. Without it the spec failed four times (each project and mode) |
| `DropdownMenu` height (Task 3 fix round 2) | Astryx caps a menu at 300px (sized for 36px rows), so six 44px rows overflowed and scrolled | Not a theme key: Astryx puts the same literal cap on the popup layer, which has no key, and places the popup from it. `menuMaxHeight={MENU_MAX_HEIGHT}` (`components/ui/menuSize.ts`, ten 44px rows) raises both; the viewport still bounds them. **Every DropdownMenu with 44px rows passes it.** The spec checks that a six-row menu does not scroll and its last row ends inside it, and that a fourteen-row menu scrolls inside its own box, within the viewport and its popup. Astryx does not shrink a menu to the room below its trigger, so a tall menu opened low on a short screen can still run past the viewport edge (the header's menus open at the top) |
| `TopNavItem` (Task 3) | 32px (its padding and the label line) | `top-nav-item` `base.minHeight: var(--size-element-md)`; on the proof page as `top-nav`. The spec failed without it (6 failures: the height in every project, the highlight colour in both modes) |
| `Slider` | 20px control, 20px thumb | `slider-control` `minHeight: var(--size-element-md)`. The spec presses each corner of a 44x44 box centred on the thumb and drags outward: the value follows, with a mouse and with a finger (a finger beside the thumb grabs it rather than jumping) |

Already 44px or more with the size tokens: `Button` (every variant), `IconButton` (44×44),
`TextInput`, `Selector`, `TextArea`, `Tab`, `SelectableCard`, the toast's Undo button.
Not raised: `Badge` (not interactive).

**The link rule: a standalone link is 44px; a link inside running text is exempt.** Link
reflects no attribute for `isStandalone` (only `data-color`), so the theme keys on where the
link sits: a pseudo-class block (`:not(...)`, a documented kind of override) raises every
`Link` that is not inside an Astryx `Text`, a `Markdown` block, or a `p`, `li`, `td` or `th`.
So: put a link inside a sentence in `Text` (or Markdown) and it keeps the line's height; put
it on its own (in a stack, a toolbar, a header) and it is a 44px control. Pass `isStandalone`
on those anyway, for its type size. The spec measures the standalone link and checks that
the inline link and the Markdown link stay within one line's height.

**Markdown links' focus ring.** Markdown draws links as plain `<a>`s with no target class,
so they took the browser's ring (`rgb(0, 95, 204)` light, `rgb(153, 200, 255)` dark, 1px,
offset 1px). The theme gives them the focus ring with
`markdown.base[":where(*) a:focus-visible"] = { outlineStyle: solid, outlineWidth/Color/Offset:
var(--focus-outline-*) }`: the same undocumented descendant key as the remove button below.
The spec's focus walk now tabs to the Markdown link and the inline link and checks colour,
2px width and offset for every control.

**The token's remove button has no theme key.** Astryx's own docs say a theme key cannot
carry a descendant scope. It is raised anyway with a nested block whose key starts with a
pseudo-class: `token.base[":where(*) > [data-astryx-token-remove]"] = { minWidth, minHeight }`.
The pipeline appends that key to `.astryx-token` as written, giving
`.astryx-token:where(*) > [data-astryx-token-remove]`. This works in 0.7.20 but is not a
documented use; if a later Astryx stops compiling it, the spec's remove-button measurement
fails. The fallback is to not use `Token`'s `onRemove` and put an `IconButton` beside the
token instead.

## The shell, toasts and composites (Task 3)

**Composition.** `AppShell({ header, children, className, height })` is Astryx `AppShell` with
`topNav={header}`, `variant="wash"` (the page colour behind the header and the content, as in
the reference), `mobileNav={false}` and `data-testid="app-shell"`. `height` is new and
optional: `"auto"` (default; the page scrolls with the window and Astryx makes the header
sticky) or `"fill"` (the shell is the viewport and the content scrolls inside). The root
carries it as `data-height`. The agent page and its fixture pass `height="fill"` with
`className="agent-page-frame"`, and `components/agent/agent.css` keeps the old rule: below
900px with no workspace open (`.rf-agent-conversation[data-workspace-open="true"]`), the
frame's height goes back to `auto` (min `100dvh`) and the document scrolls; at 900px and up,
or with a workspace open, it fills the viewport. `AppHeader` is one
`TopNav` labelled **Primary**: `heading` is the brand (an Astryx `Link` to `/`, named
"Rolefit board", `aria-current="page"` on the board, the logo mark plus the wordmark),
`startContent` the six `TopNavItem`s, `centerContent` the page's `center`, `endContent` the
page's `actions`, the menu button and the `AccountMenu`. So the brand link is inside the
Primary nav now (tests expect it first). `compact` is still accepted and does nothing: the
TopNav wraps by width.

**Why Astryx's own mobile bar is off.** The board composes `AppHeader` without `AppShell`
(its BOARD_SHELL_COMPOSITE_EXCEPTION), and `MobileNavToggle` renders nothing outside an
AppShell, so the board would have lost its menu on narrow screens. Instead `AppHeader` owns
the collapse, in CSS, at the old breakpoint: below 1280px the links (`.shell-nav-wide`) hide
and `AppNavMenu` (`.shell-nav-narrow`) shows. CSS rather than `useMediaQuery`, so the server's
first paint is right at every width. `AppNavMenu` is an `IconButton` named **Open navigation**
(Astryx's own default label for this toggle; the old button had the same name) controlling a
`MobileNav` (`isOpen`/`onOpenChange`, `side="end"`, `label="Navigation"`) of `SideNavItem`s. The
old menu was `role="menu"` with arrow keys; the drawer is a modal dialog with a navigation
landmark (focus held inside, Escape closes, focus back on the button), 44px rows. The
drawer renders after the TopNav (AppHeader returns both), not inside it, so its navigation
landmark is a sibling of Primary; the button stays in the TopNav. Both sit in
`.shell-nav-narrow` wrappers, so above 1280px the duplicate link set is `display: none`.

**AccountMenu** (`components/rolefit/AccountMenu.tsx`, pulled forward from Task 6 in the
fix round, in `MIGRATED_ROOTS`) is an Astryx `DropdownMenu`: `renderTrigger` gives an
`IconButton` (secondary, the initial as its icon, named `Account: <email>`); the rows sit in
a `DropdownMenuGroup` titled with the email (a DropdownMenu `header` would make the popup a
dialog: `aria-haspopup="dialog"`), then a divider and Sign out. Same entries and order:
Profile, Billing, Feedback, Invite, Admin (admins only), Sign out; `aria-current="page"`
reaches the rows. Sign out submits a hidden same-origin `<form method="post"
action="/auth/signout">` with `requestSubmit()`, a native form POST as before (the CSRF
guard needs it). Behaviour in jsdom: Astryx moves focus to a row a tick after opening, and a
closing menu stays mounted while it animates out, so tests wait and read `aria-expanded`. A
mouse-opened menu closes on an outside press through the native `popover="auto"` light
dismiss, which jsdom does not run: the theme spec checks it in a browser.

**main.** Astryx's AppShell renders the page's `role="main"` (and the skip link and the
`role="banner"` header). The pages under it still render their own `<main>` (18 files after Task 4, which dropped `app/feedback/page.tsx`:
`app/{admin/*,applications,billing,companies,documents,looking-for,shortlist}/page.tsx`,
the six `app/profile/*/page.tsx`, `components/analytics/PipelineDashboard.tsx`,
`components/profile/ProfileHub.tsx`, `components/agent/AgentPageView.tsx`), so until each page's
task runs there are two nested main landmarks. **Each surface task: render the page's content
without `<main>`** (a `VStack`/`Layout`); the shell already provides it.

**ProfileSectionNav** is an Astryx `TabList` of link `Tab`s (a navigation landmark, "Profile
settings") above 760px and one `Selector` ("Profile section") below it, switched in CSS. Astryx
marks the current link tab `aria-current="true"`, deliberately and not overridably (the old
links said `"page"`); tests assert `"true"`.

**Toasts.** `useAppToast()` (`components/ui/useAppToast.ts`) is the app's one interface:
`info(body, action?)` and `error(body, action?)` (an optional action on `error` too, because the
failed-generation toast keeps its View). An action is a ghost `Button` in the toast's end slot
that runs once and dismisses the toast; an action toast stays 10 seconds (as sonner's did;
Astryx pauses it on hover and focus); an error stays until dismissed (Astryx's default).
Astryx has no success or warning type: `GenerationToastProvider` sends a success and a partial
(warning) ready as `info`, a failure as `error`, and one line of text, `"<title>. <note>"`.
Sonner's `<Toaster />` moved from `GenerationToastProvider` to `app/providers.tsx`, unchanged,
for its three remaining callers.

**Composites.** `Alert` is a `Banner` (`danger` → `status="error"` with `role="alert"`, which
Banner puts on the message alone; the other tones `role="status"` on the frame); the title is
an `h2` in the banner's type, the children its description (or its message, with no title).
`EmptyState` is Astryx's (`headingLevel={2}`; `compact` → `isCompact`; title and description
render ReactNodes although typed as strings, so the composite widens the type once).
`LoadingState` is an `HStack` status with a decorative `Spinner` beside the label. `ErrorState`
is an error `Banner` (`role="alert"`, the action at its end, the reference below,
`collapsible={false}`). `EntryShell`/`ReadingShell` are a `VStack as="main"` with one `Card`
(`EntryShell` carries `data-testid="entry-shell"`, which `tests/visual/ui-cohesion.spec.ts`
counts). `PageHeader` is an `HStack as="header"` (eyebrow `Text`, `Heading level={1}`,
description, actions); the eyebrow is no longer upper-cased (Text has no transform).
`FormActions` is an `HStack role="group"`. `BackLink` is a standalone `Link` with
`ArrowLeft`. `SubmitButton` is a primary `Button` with `isLoading` from `useFormStatus` (busy,
blocked and still focusable, where the old one was natively disabled). `SupportLink` is a
`Link`.

**Testing with Astryx in jsdom** (for later tasks):
- Astryx keeps shared, empty live regions in `document.body` (a `role="status"` and a
  `role="alert"`) once anything announces, and every `Button` carries its own
  `role="status"` region. A test that did `getByRole("status")` or `getByRole("alert")`
  must pick the element holding its text (`getAllByRole(...).filter(textContent)`).
- Popover layers (the toast viewport, a Selector's options) are never shown by jsdom, so
  their contents count as hidden: query with `{ hidden: true }`, or scope to the row.
- `MobileNav` is a `<dialog>`: jsdom has no `showModal()`. The shell tests stub it (set
  `open`). Its close waits for the slide-out, so wait for `open` to go.
- Astryx `Tab` repeats its label in a hidden width-keeping copy: compare `href`s or
  accessible names, not `textContent`.
- Classes that later tests may key on are Astryx's documented ones
  (`.astryx-empty-state[data-variant="compact"]`, `.astryx-banner[data-status]`).

## Surviving CSS

Task 1 kept every legacy stylesheet. Task 3 deleted `components/shell/shell.css` and moved what
outlived it:

- `components/shell/shell-layout.css` (Astryx tokens only): the logo mark (a 28px disc in
  `--logo-disc` with a 10px centre in `--logo-centre`); the header's collapse below 1280px
  (`.shell-nav-wide` / `.shell-nav-narrow`); the profile section switch below 760px
  (`.shell-section-links` / `.shell-section-select`). Breakpoints in CSS so the first paint
  is right without JavaScript.
- `components/ui/system-states.css`: deleted in Task 4. The entry footer is Astryx `Link`s in `EntryFooterLinks` (each a 44px standalone link through the theme) and the legal pages are Astryx `Heading`, `Text`, `List` and `Link`; nothing of it survives.
- `components/rolefit/resume-upload.css` (Astryx tokens only): the visually hidden file input and its
  label drawn as the secondary pill (44px, outline `--color-border-emphasized`, theme focus ring when the
  input is focused). On the proof page as `file-upload`; the spec measures the pill and its ring. The
  input carries `data-ui-contract-composite` (the scanner's per-node mechanism) for `raw-control`.
- `components/agent/agent.css`: deleted in Task 10. Its `.agent-page-frame` rule (below 900px with no workspace open,
  the agent page's conditional fill; see "Composition" above) lives on in `components/agent/agent-layout.css`.
- `components/agent/agent-layout.css` (Astryx tokens only, Task 10; in `MIGRATED_ROOTS`): the agent page's layout.
  The page frame's conditional fill (`.agent-page-frame` below 900px unless the workspace is open); the shell's two
  columns (the conversation list at 268px, a 56px rail when collapsed, from 900px; a compact list capped at 148px
  above the chat below it); the list's footer (one hairline above the test-data chip and the activity, the activity
  list capped at 30dvh); the conversation's grid (toolbar, pane switch, panes, dock) by `[data-agent]` hooks; the
  transcript's 780px reading column (`.agent-transcript > div`) and its scrolling from 900px; the user's plain text
  (`pre-wrap`, long words wrapped); the assistant's markdown (long words wrapped, a wide table scrolling inside
  itself, Astryx's code block wrapping its lines) and its code block's syntax colours from the theme's text tokens
  (`--color-syntax-*`: the theme sets none, and Astryx's own were off the palette and a near-black block in dark);
  the dock; the expanded status line; the steps row's panel; the composer (the text area's own border dropped, the
  box drawing the theme's focus ring with `:focus-within`); the attach control (the visually hidden file input and
  its 44px paperclip label with the theme's ring when the input is focused); the confirm card; the swipe track of
  the two panes below 1100px and the two columns from 1100px.
- `components/agent/workspace/workspace-layout.css` (Astryx tokens only, Task 10): the workspace pane (a column whose
  panels scroll inside it, the `workspace` container its views size against), the header's wrapping row, an
  unselected tab's hover (Astryx's tab has none), the Updated highlight, the view frame's spacing, the preview
  skeleton's grids, the marked dot, the sideways-touch rules.
- `components/agent/blocks/blocks-layout.css` (Astryx tokens only, Task 10): the variant 1 blocks' rules no Astryx
  part can say: stored text's line breaks and long words, the hairlines of labelled parts and list rows, the
  comparison table scrolling inside its block (with row headers), the evidence rows' 3px tone rule, list bullets,
  the résumé facts' two columns (one in a narrow pane), headline figures' auto-fit columns, a document page's box.
- `components/agent/native/native-layout.css` (Astryx tokens only, Task 10): the Reactive Native sections' container
  query on the pane, the weight sliders' grid, the ranked rows' hairlines, the company monogram's sixteen logo
  colours, the pay band's and the funnel bar's tracks (widths and colours from the data, inline), the evidence rows'
  tone rule, a scrolling document box, the funnel tiles' two-line buttons.
- `components/agent/tree/tree-layout.css` (Astryx tokens only, Task 10): the variant 2 tree's Grid stacking at 760px,
  a Card's tone as a 3px start rule, a Text's tone colour, shrinking children and wrapped agent text, the stat's `dd`.
- `components/workspaces/workspace-layout.css` gains `.workspace-proposal-card` (Task 10): a pending memo proposal's
  accent border (`--color-accent`), lost in Task 8.
- `components/profile/profile-layout.css` (Astryx tokens only, Task 5): the profile page's padding
  (32 / 20 / 64px, tighter below 720px; the shell moved the old `.profile-settings-page` padding
  away), the two-column `.profile-grid` (one column below 720px), and the sticky save bar
  (`.profile-action-bar`, static below 720px, its buttons stacked save-above-cancel). Astryx layout
  components have no breakpoints, so these stay as rules the server's first paint follows.
- `components/billing/billing-layout.css` (Task 5): the billing page padding and the two-plan grid,
  at the old 560px / 700px breakpoints.
- `app/globals.css`: `.sr-only`, still used by the old primitives and unmigrated screens.
- `components/rolefit/board-layout.css` (Astryx tokens only, Task 6; in `MIGRATED_ROOTS`): the
  board's list side. The frame (a full-height column with its panes scrolling inside it above
  760px; `height: auto` and the document scrolling at 760px and below), the 400px list pane and
  the detail pane, the header's search width (460px) and the operator status hidden at 1280px
  and below, the filter bar (strip, active trigger on `--color-accent-muted`, the 128px count
  slot, the phone summary and two triggers a row at 760px and below), the job card's logo
  disc, fit badge, chips row and Reject slot, the arrival animation, the upsell's floating
  card, the résumé dialog's upload area and the invite dialog's lists, and the gallery's board
  stories; and (Task 7 fix round 2) the landmarks' rules: `.board-banner`, `.board-main` keeping
  the frame's column, and the `.board-skip-link` kept off screen until it is focused. The phone search row is still `.astryx-top-nav > :has(.board-search)` with `order:
  1` (TopNav keeps its regions as direct children; no documented class names them):
  `tests/theme/board.spec.ts` now checks the search sits below the brand at 390px, so a TopNav
  change that breaks it fails the suite.
- `components/ui/range-slider.css` (Astryx tokens only, Task 6 fix round 2; in `MIGRATED_ROOTS`):
  `RangeSlider` (`components/ui/RangeSlider.tsx`, the pay filter and the proof page's two-thumb
  slider) clips each thumb at the midpoint between the two (`--range-half-gap`, set from the
  values) on the side facing the other, so a press on a thumb's own disc is that thumb's at any
  separation and, where the discs overlap, the nearer centre wins, by hit-testing (mouse, finger
  and pen alike). It reads Astryx's travel geometry (`100cqi - 20px`, THUMB_SIZE 20): if a later
  Astryx changes how thumbs travel, the board and theme specs' drag tests fail. No Astryx prop or
  theme key could do it: the split depends on both thumbs' positions.
- `components/rolefit/board.css`: deleted in Task 7.
- `components/rolefit/job-detail.css` (Astryx tokens only, Task 7; under `components/rolefit` in
  `MIGRATED_ROOTS`): the detail pane's column (880px, centred, `overflow-wrap: anywhere`, 30/36/70px
  padding, 20/16/48px at 760px and below), the header wrapping and the action row starting at the
  left at 760px and below, the company disc and the fit ring's centre label, the generation rows'
  tints (muted / success / error), the generated artifact's surface box (a 260px scroll for the
  letter), the résumé score's grid (`minmax(0,150px) repeat(5,44px)`, five equal columns under its
  label at 520px and below) with the pressed score on the soft highlight and the interaction ring,
  the generation rows and action rows stacking full width at 520px and below, the review-now card's
  gutter, the stable-width button labels, and (fix round 2) one keyboard focus ring for every
  element in the pane that takes focus but is not a control (`.job-detail :where(div, p, span,
  section, article, pre):focus-visible`). That covers the cover letter's scroll box, which Chrome
  makes focusable and drew with its own 1px blue ring, and a busy generation row that has been
  given focus. Breakpoints in CSS, as before. (The native `<summary>` rule went in fix round 1.)
 The only change to `app/globals.css` beyond
the three imports: the element defaults for `input`, `textarea`, `select` and placeholders
moved into `@layer reset` (see "Theme build"), the body font is `var(--font-family-body)`,
and the old `html { color-scheme }` rules are gone (Astryx sets `color-scheme`). Later tasks
add entries here as they move layout rules beside components.

## Entry and reading pages (Task 4)

- **Server pages and Astryx fields.** `TextInput`/`TextArea` are controlled, so a server-rendered page
  cannot hold their state. `components/ui/FormFields.tsx` (client) exports `TextField` and
  `TextAreaField`: the old `name` / `defaultValue` shape on Astryx's field (`htmlName`, state inside).
  Use them from any server page that posts to a server action. They also pass the native `required` and
  `minLength` through (Astryx sets only `aria-required`), so the browser still blocks an empty or
  short value; `entryFormData.test.tsx` checks both.   Astryx drops `name` from a disabled input, as a native disabled field does not post either.
- **FormData keys are unchanged** (tests: `app/entryFormData.test.tsx`, `components/OnboardingForm.test.tsx`,
  `components/feedback/FeedbackForm.test.tsx`): login `email,password`; signup `email,password,invite_code`;
  reset `email`; new password `password`; onboarding `resume_text,preferred_locations,instructions,resume_pdf`;
  feedback posts `{kind,message}` to its action, not FormData.
- **Field-level errors** (`status={{type:"error",message}}`) set `aria-invalid` and `aria-describedby` on the
  field and do not carry `role="alert"`; page-level messages use the shared `Alert`.
- **LocationPicker** is an Astryx `Typeahead` that never holds a value (a pick is added to the list and the
  field empties) over removable `Token`s; the hidden JSON input and its bubbling `input` event are as before
  (`JobPreferencesForm` relies on them). Typeahead has no `name`, `htmlName` or `menuMaxHeight`; its popup
  caps itself at about nine 44px rows and scrolls. Results arrive a tick after focus or typing, so tests
  `await findByRole("option")` and pick with `mouseDown` then `click`.
- **Theme keys added:** `typeahead` (pill, field fill, interaction-coloured focus: the focused field was
  marigold), `typeahead-option` (`minHeight` 44, rows were 32), and standalone `link` gained
  `minWidth: var(--size-element-md)` and `justifyContent: center` (a one-word link, "Terms", was 39px
  wide). On the proof page as `typeahead` and `link-short`; the spec measures both and the typeahead's
  results, and checks its background and focus ring with the other fields.
- **ResumeUploadField** (pulled into Task 4 in fix round 1) is on Astryx and works only through its
  callback: `onExtracted(markdown)` is required, `textareaId` is gone, and nothing touches the DOM, so
  the field it feeds can be a controlled `TextArea`. Astryx `FileInput` could not post the file (it
  clears its native input after each pick and keeps the `File` in state), and an `onClick` Button cannot
  open a hidden input without JavaScript. So it is a native `<input type="file" name="resume_pdf"
  accept="application/pdf">`, visually hidden (not `hidden`: it stays focusable and posted), with a
  real `<label htmlFor>` after it drawn as the secondary pill; it works from server-rendered HTML alone
  and keeps the form's `name:size` dirty-check. Filename ("No file chosen"), status line (polite `role="status"`) and every message are
  unchanged. The profile résumé page only lost its `textareaId` prop.
- **Required markers.** Required fields show Astryx's own "Required" marker (`isRequired`, which
  `FormFields` sets from `required`). Do not wrap fields in `<FormLayout defaultOptionality="required">`:
  it hides the marker. Tests read the label (`*` before, "Required" now). Field names then end in
  "Required", so tests match labels with a regular expression.
- **Field-level errors are announced.** `status={{type:"error", message}}` renders a status box without a
  role, but Field also sends the message to Astryx's shared assertive live region (a body-level
  `role="alert"`), so `getAllByRole("alert")` finds it once it appears.
- **Links in running text are underlined** (theme: `link` `:where(.astryx-text *, .astryx-markdown *,
  p *, li *, td *, th *)` and `markdown` `:where(*) a`, `text-decoration-line: underline`, 3px offset). A
  standalone link stays plain. The spec checks the inline and Markdown links and both standalone links.
- **Focus after a token is removed** goes to the picker's input (the Remove button unmounts).
- **Reading width:** `ReadingShell` is a 720px card (`--content-reading`) with a 672px column, as the old
  page was (the old baseline measures 720 and about 670). Outfit is narrower than the old face, so the
  first line of the privacy intro holds 110 characters where the old one held 99; the paragraph still
  wraps to 4 lines (about 94 characters a line on both). The spec pins the 720px card and at most 100
  characters a line.
- **Left for later tasks:** the `.rf-picker-*` rules in `app/globals.css` and
  `app/profile/profile-settings.css` now serve only `ModelPicker`; the `.rf-entry-*`, `.rf-reading-*`
  rules in `components/ui/ui.css` are dead (Task 13). `tests/visual/runtime-contracts.ts` exempts links
  inside `.astryx-text`, `.astryx-markdown`, `p`, `li`, `td`, `th` from the 44px check (was
  `.reading-prose`, `.rf-entry-consent`).

## Profile, account and billing (Task 5)

- **`SectionFormShell` is the profile forms' one save pattern.** Astryx fields are controlled, so
  the shell now offers `useSectionValue(initial, fromBaseline, name)` (a control whose value lives in
  state: it returns to the last saved values when the form is cancelled, and tells the form to
  re-check "dirty" once a new value is on the page) and a context with `resetVersion`,
  `baselineValues` and `notifyChange`. Used by `Field`, `TriStateField`, the company-filter
  checkboxes, `ModelPicker` and `ReasoningEffortSelect`; outside a shell they are plain controls.
  This also fixes `ModelPicker` showing a stale selection after Cancel.
- **Save and Cancel are announced as unavailable (aria-disabled), not natively disabled**, so focus
  stays on them after a save. Tests read `aria-disabled`. Because an aria-disabled submit button no
  longer blocks implicit submission, the form's `onSubmit` refuses to run while pristine or saving.
- **Status messages:** "Changes saved" is a `role="status"` region that is always present; "Saving…"
  is the save button's label; the error summary is the shared `Alert` (a `role="alert"` Banner holding
  the message, the links to each field and the upgrade button). Field errors are Astryx `status`
  messages (announced through the body-level alert region); tests that look for "the summary" pick the
  alert that contains a link.
- **Astryx `CheckboxInput` can only post "on".** The company filters need `getAll(name)` to be the
  ticked values, so each box takes `htmlName={name}` and a ref callback sets the DOM `value` to the
  option's value. The FormData test pins it. (`CheckboxList` posts nothing.)
- **`ModelPicker` is an Astryx `Typeahead`.** The saved id shows as the field's value (a token, so
  `combobox.value` is empty: tests read the token and the hidden field); the clear action is our own
  `IconButton` "Clear model (use default)" (Typeahead's own reads "Clear selection"), shown while
  something is selected, and focus goes to the field after it. The result-count announcement is
  Astryx's own wording now; "No matching models" is kept. Enter in an open list never submits the form.
- **`ReasoningEffortSelect` is an Astryx `Selector`** (`""` is a real option value and posts `""`).
  Options that need Pro are `disabled` and say "(Pro)"; a stored Pro level is clamped to Low as before.
- **Theme-checked outside jsdom:** none added. Everything measured at 44px came from existing theme
  keys (Selector, CheckboxInput, Button, standalone Link, Typeahead). The collapsible's trigger
  (demographic section) was not measured in a browser.
- **A file download is not a routed link.** `DangerZone`'s export Button renders a plain anchor
  (`as={PlainAnchor}`) so Next's `Link` neither prefetches nor soft-navigates to `/api/account/export`.
- **`LocationPicker` gained an optional `error` prop** (message under the field, announced, marks it
  invalid); `JobPreferencesForm` uses it instead of its own paragraph.
- **`BillingOverview`** is the billing page's content, extracted so it can be rendered with sample data
  (and tested); the page keeps the data loading and `AppShell`.
- Left for Task 13: `.rf-billing-*`, `.rf-secondary-page/-wrap/-stack/-header` and `.rf-action-error`
  in `components/secondary-surfaces.css` (billing no longer uses them; admin and others do). The
  `.rf-picker-*` and `.resume-upload-*` rules in `app/globals.css` are deleted.

### Task 5, fix round 1

- **A native listener that sets state loses the first edit to a controlled field.** `SectionFormShell`
  tracked dirtiness with a native `input` listener on the form. A trusted (real keyboard) event gets a
  microtask checkpoint between its listeners, so the shell re-rendered (dirty = true) after the form's
  listener and before React's own `onChange` read the typed character; the controlled field wrote its
  old value back and `onChange` then saw no change. Playwright's `fill` is untrusted and does not show
  it: the spec types with the keyboard. Dirty is now set from the form's React `onInput`; a native
  `change` listener stays (it fires after the value settles and covers hidden inputs). **Any state set
  in a native listener on an ancestor of an Astryx field has this hazard: use React handlers.**
- **A browser guard for the profile forms:** `/ui-gallery/profile-forms?form=hub|details|personalization|job|filters|advanced`
  (`components/profile/ProfileFormsHarness.tsx`; `&slow=1` holds each save 700ms) renders the production
  forms with fixed data and a stub action that writes its FormData into the page. The forms take an optional
  `action` prop for this. `tests/theme/profile-forms.spec.ts` (run by `npm run test:theme`, against the
  production build): for each kind of field the first edit after load, after a save and after Cancel is
  kept and posted; the save bar does not move while saving; the overview's readiness line stacks at 720px.
- **The demographics disclosure is an h2 holding a button** (own state, `aria-expanded`, `aria-controls`),
  not Astryx `Collapsible`: Collapsible's trigger is itself a button, and a heading inside a button is
  invalid. The fields are hidden, not removed. The theme still raises `collapsible-trigger` to 44px
  (it was 17px) for the next user; on the proof page as `collapsible`, measured by the spec.
- **A chosen Typeahead value is a token whose label is a button, 20px tall inside the 44px token.**
  `token` gained `":where(*) > button"` (min 44x44), measured on the proof page as `typeahead-selected`.
  Typeahead's own clear button (`hasClear`, 20px) is not used anywhere in the app (`ModelPicker` and
  `LocationPicker` pass `hasClear={false}`; ModelPicker draws a 44px `IconButton`); do not turn it on.
- **Danger zone:** a plain card with an error `Badge` as its label (the old label was a div in the danger
  colour). The red Card variant put the confirmation field's border at 2.3:1.
- **Save button:** its width is set from the longer of its two labels (`ch`), and the save message's room is
  reserved, so the bar does not move while saving.
- **`aria-current="page"` on the current profile tab is not possible**: Astryx's `Tab` writes
  `aria-current="true"` after spreading caller props, by design (see the Task 3 note). Left as is.


### Task 5, fix round 2

- **`hidden` on an Astryx layout component does nothing.** A stack's class sets `display: flex`, which beats the browser's `[hidden]` rule, so `<VStack hidden>` stayed visible and focusable. The demographics fields are now inside a plain `<div hidden>` (a plain element is hidden by the browser; the inputs inside still post, as the old collapsed `<details>` did). The one use in `app/profile`, `app/billing` and the profile, account and billing components was that one; no global rule was added. **Never put `hidden` on a Stack, Card or other Astryx layout component; wrap the content in a plain element.**
- **The disclosure's whole header row is its hit area.** The Button is a pill, so a press in the row's corners hit the heading behind it; the toggle handler is on the h2 (a click on the button bubbles to it), and the spec presses 4px in from each corner.
- **The save message's room is 28px tall (`--spacing-7`) and 120px wide**, so the bar does not move at any pointer type (a coarse pointer makes the status line 24px; 20px was reserved). The spec runs under the touch project and compares every edge of both buttons before, during and after a save.
- **The harness covers every migrated surface:** `form=` `hub`, `account` (settings and danger zone), `resume`, `billing`, `details`, `personalization`, `job`, `filters`, `advanced`; `&slow=1` holds each stubbed save 700ms; `&fail=1` makes each stubbed save (and deletion) fail. `DangerZone`/`AccountSettings` take an optional `deleteAction`, `ResumeSettingsForm` an optional `action`. Billing is the real component; the spec answers its Stripe requests with `page.route`, so nothing leaves the page.
- **Danger zone, measured:** the confirmation field's border against its card surface is at least 3:1 and the "Danger zone" badge text at least 4.5:1 on its fill, in both modes, computed from the rendered colours. The Delete button was never disabled until the word is typed (the server action is the gate, as before); the spec asserts the action receives `confirm` once.

## Board, list side (Task 6)

- **The frame.** `RolefitBoard` renders `div.board-frame[data-board-shell]` (the shell contract
  and `tests/visual/runtime-contracts.ts` count `[data-board-shell]`; `.app-shell--board` is
  gone), then the `Header`, the lifecycle row, the `FilterBar`, the review panel and
  `div.board-workspace` holding `div.board-list-pane` (the virtualizer's scroll element, via
  `listScrollRef`) and `div.board-detail-pane` (`tabIndex=-1`, the focus-return target, via
  `detailRef`). The detail task renders inside `.board-detail-pane` and should keep both refs
  and the `isNarrow` branches (list or detail at 760px and below, with the Back button in
  `.board-detail-pane__back`). The full-height frame is CSS now (it was inline and keyed on
  `isNarrow`), so the server's first paint is right on a phone too.
- **Job cards are Astryx `SelectableCard`s**: a card over a visually hidden checkbox named
  "<title>, <company> · <location>, 92% fit" (or "Not yet reviewed"), checked when selected, so
  tests read `getByRole("checkbox", { checked })`. Clicks on the card's surface select it (a
  pointer cannot reach the hidden input itself: click the title text). A standalone card
  toggles, so `onChange` always selects; pressing the selected card keeps it. The root carries
  `data-job-card` (the board's keys) and `data-arrival` (the live-arrival entrance). The board's
  own j/k/arrow/Escape keys treat a focused card checkbox as a card, not a field. The Reject
  button sits inside the card at the end of the chips row (a 44px secondary Button in a slot
  that is always there, `opacity: 0` until the card is hovered or focused within); Tab goes
  card, its Reject, next card.
- **The fit badge** is a span with `fitColor(fit).strong` / `.textOn` inline, the number only
  (aria-hidden; the card's name carries the fit). Company initials are white on `--logo-N`
  through a new local token, `--logo-ink` (`palette.logoInk`), with a 3:1 floor in
  `lib/theme/contrast.test.ts` (the old tiles' colours, unchanged; the lowest is 3.2:1).
- **Filter menus** are Astryx `DropdownMenu`s with `renderTrigger` (a secondary `Button`, the
  soft highlight while its filter is on): checkbox rows (`DropdownMenuCheckboxItem`, the menu
  stays open) for the six facets, a `DropdownMenuRadioGroup` for Match and Sort (closes on
  choosing). Roles changed with the swap: `listbox`/`option` became `menu`/`menuitemcheckbox`/
  `menuitemradio`, and a menu is named by its trigger. Each is controlled (`isMenuOpen`), and
  the board records open and close explicitly (`onMenuOpenChange(name, isOpen)`), not as a
  toggle: a radio choice closes the menu and then Astryx reports the close, which a toggle
  would have turned back into an open. The board's document click-outside listener is gone
  (Astryx light-dismisses). **Theme keys added:** `dropdown-menu-radio` and `dropdown-menu-item`
  re-point `--color-accent` at the interaction colour (the chosen radio dot and the checkbox
  indicator's colour came out marigold); the proof page has a "Filter menu" with both row
  kinds and the marigold sweep opens it.
- **Pay** is an Astryx `Popover` (a dialog named "Filter by pay range") holding a range
  `Slider` ($0k to $400k, $10k steps, `valueDisplay="none"`, `formatValue` giving "No minimum",
  "$120k", "No maximum"). A range slider names its thumbs from Astryx's catalogue ("Minimum
  value", "Maximum value"); an `InternationalizationProvider` with `overrides` around it keeps
  the old names, "Minimum pay" and "Maximum pay". The thumbs are `div[role=slider]`, so jsdom
  tests drive them with keys, not `change` events.
- **Dialogs** (`ProfileModal`, `InviteModal`) are Astryx `Dialog` + `DialogHeader` (the title
  is the name and takes focus on open). jsdom needs `stubNativeDialog()`
  (`components/rolefit/nativeDialogStub.ts`: `showModal`, `close`, `CSS.escape`). **Escape and
  tooltips:** passing keyboard focus over the header's Close button shows its tooltip, and while
  a tooltip is up Escape closes the tooltip first (Astryx's rule, WCAG 1.4.13); a second Escape
  closes the dialog. The résumé form posts `resume_text` (a controlled `TextArea`, `htmlName`)
  and `resume_pdf` (a native, visually hidden file input labelled by the drop area), as before.
- **Toasts.** The Rejected / Applied Undo toast and the action errors are `useAppToast()` now
  (the board's own pills are gone). `useAppToast().info/error` return a dismiss function and take
  options `{ durationMs, onHide }` (small changes to `components/ui/useAppToast.ts`): the Undo
  toast stays 5s as before (an action toast is 10s by default); a newer Undo takes the previous
  one down; a failed mark-applied takes down its own Undo. Errors stay until dismissed. **Focus:**
  Astryx's toast does not put focus anywhere when it closes, so when the focused Undo or close
  button unmounts, focus falls to `<body>` (and the board's focus-return effect has already run
  while focus was still in the toast). Undo now takes focus to the restored card at once; any
  other close (the close control, an error toast) waits for the toast to go and, if focus fell
  to `<body>`, puts it on the job's card or the detail pane. A toast holding focus never times
  out (Astryx pauses it on hover and focus). The upsell notice stays the board's own floating
  card, with an always-mounted status region.
- **The browser guard:** `/ui-gallery/board` (`components/rolefit/BoardHarness.tsx`) renders the
  production board with forty fixed rows (one very long title), signed in, with stubbed actions;
  the résumé form's posts and the invite dialog's sends land in `[data-testid=posted]`. The invite
  dialog's three server actions come from `InviteActionsContext` (exported by `InviteModal`,
  defaulting to the real actions), which the harness fills with stubs for a user with a plan.
  `tests/theme/board.spec.ts` (run by `npm run test:theme`) answers `/api/jobs/*` with 404 itself.

### Task 6, fix round 1

- **Theme keys added** (each on the proof page and measured by the theme spec in both projects):
  `segmented-control-item` `minWidth: 44px` (a one-word "All" segment was 31px wide; proof
  `segmented-short`); `slider-thumb` `::before` as each thumb's target under a mouse (12px all
  round on a single thumb; on a range, 16px away from the other thumb and 8px towards it, so both
  are 44px and a thumb's target reaches the other thumb only once fewer than 8px separate them).
  Under a finger Astryx draws the same `::before` from `--_slider-hit-*` insets it sets inline;
  the theme's values are those variables' fallbacks, so the touch geometry is Astryx's (proof
  `slider-range`, a two-thumb slider). `popover` `":where(*) [data-astryx-popover-fallback-close]
  button": { minWidth: max-content }` (the hidden Close a Popover shows on keyboard focus was
  26px wide; the wrapper shrinks to fit; an undocumented descendant key, like the token's remove
  button; proof `popover-trigger`).
- **The header between 1281 and 1440px matches the old one.** Measured with the same harness on
  `cd489066`: the old header was two rows (106px) from 1281 to 1358px and one row (62px) from 1359px;
  the new one is two rows (104px) to 1352px and one row (60px) from 1353px. The spec holds one row
  from 1360px and no overlapping parts from 1281px.
- **The role count** keeps the end of whichever strip row it lands on (`margin-inline-start: auto`),
  with Sort after it. Measured on `cd489066`, the old count sat at the start of the second row at
  1281px and 1440px with "Rejected · 1" showing; the reviewer asked for it right-aligned in every
  status view, so this is a deliberate change from that.
- **The virtual list's row estimate** is the mean of the rows measured so far (re-measuring once
  when it moves by a pixel or more), not 116px: the scroll height holds within 1% top to bottom.
- **Menu names:** the triggers are named "Category", "Pay", … as before; each popup is named as the
  old listbox was ("Filter by category", "Filter by minimum match", "Sort roles", …) through the
  DropdownMenu's `aria-label`.
- **`components/admin/CopyButton.tsx`** is on Astryx (in `MIGRATED_ROOTS`): a small secondary
  `Button` named "Copy <text>", showing "Copy" or "Copied" (1.5s) with the Copy / Check icon. Used
  by the board's invite dialog, `components/admin/InviteGenerator.tsx` and `/admin/invites`.

### Task 6, fix round 2

- **Focus after a card Reject on a phone.** The list-only view has no detail pane to take stranded
  focus, so it fell to `<body>`. `focusFallback` (RolefitBoard): the detail pane when it is on screen
  (unchanged above 760px); otherwise the next card after a card Reject (`selectionAfterRemoval`), or
  the list pane itself (`tabIndex=-1`) when there is none. Toast closes use the same fallback. After
  Undo the restored card takes focus, also when Astryx has already put focus back where it was
  before the toast (it does: often the next card).
- **Dialogs in short viewports.** Dialog content now sits in Astryx `Layout` with the `DialogHeader`
  as its header and a `LayoutContent` (scrollable by default) for the rest: the title and Close stay
  put and the content scrolls by wheel or swipe, inside Astryx's `75dvh` cap. No local CSS. The spec
  (`dialogs in a 390x300 / 1024x400 viewport`) scrolls with the wheel only, since `scrollIntoView`
  also scrolls a container that clips without letting a user scroll it.
- **Close range thumbs:** see `range-slider.css` under Surviving CSS. The theme's `slider-thumb`
  targets (round 1) are unchanged; the clip trims them at the midpoint. The specs press each thumb's
  centre and drag at 40, 20, 12, 8 and 4px apart and at 0 (proof page, 0 to 1000 in single steps, mouse
  and finger; pay popover, $10k steps of about 6px, so the nearest reachable separations, mouse).


## Board, detail side (Task 7)

- **The whole of `components/rolefit` is in `MIGRATED_ROOTS`** (the individual file entries,
  `AccountMenu.tsx` and `ResumeUploadField.tsx` included, are gone). `board.css` is deleted;
  `job-detail.css` (Surviving CSS) is imported from `app/globals.css` in its place.
- **One main fill in the detail pane:** "Apply on {ATS}" (an Astryx primary `Button` with `href`,
  `target="_blank"`); "Prefill application" is primary only when the job has no apply url (as
  before), and the not-yet-reviewed fallback "Apply" is primary. Everything else that was primary
  before (Generate résumé / cover letter, Download PDF, Retry, Save, Save edit, Save score, Save
  correction, the two Sign in links) is secondary now. "Reject" is `destructive`. Unit test:
  `ApplicationPanel.test.tsx` reads `data-variant`; browser: the board spec compares every button's
  background with `--color-accent` in four states.
- **Sub-scores** are Astryx `ProgressBar`s (`label` = "Skills match" etc., `isLabelHidden`), between
  a visible label and percentage that are `aria-hidden` (the bar's name and `aria-valuenow` carry
  both). The bar paints in the interaction colour (the theme's `progress-bar-fill` key).
- **Generation instructions** is an Astryx `Collapsible` (controlled; its trigger is the full-width
  44px header row; `chevronPosition="start"`). The old title was a button, not a heading, so it
  stays a button. Closed, the content is not rendered at all (the text lives in the board's
  state), so nothing hidden stays focusable. The textarea's name is now
  "Generation instructions for the résumé / cover letter" (a label is required; hidden). "Saved" is
  in an always-mounted `role="status"`. The Application questions panel is a `Collapsible` too.
- **Saving buttons keep their width** (fix round 1): Save / Save edit / Save score / Save correction /
  Prefill / Review my board now / the Copy buttons draw their words with `StableLabel`
  (`components/rolefit/detailControls.tsx`): every label they can show in one grid cell, the others
  `visibility: hidden` and `aria-hidden`, so the button is exactly as wide as its longest words (the
  first version's `ch` widths overestimated and squeezed the Application header). The Button's
  `label` is always the shown words, so its accessible name is what it shows; "Copied!" is
  announced from a visually hidden live region beside the button, not inside it.
- **The corrections form:** taxonomy selects are Astryx `Selector`s (`"—"` is the option `""`,
  saved as `null`, as before); scores are `NumberInput`s (0–100, `description="0–100"`,
  `hasClear`: clearing commits `null`, as the old empty field did). A NumberInput commits on blur
  or Enter, not per key, and clamps a number outside 0–100 as it commits (150 → 100, -5 → 0).
  **Fix round 1:** text that is not a number ("a7") was kept on show with Astryx's error while the
  form held the previous value. Now (`entryErrorBehavior="blur-or-enter"`, `onEntryErrorChange`)
  the field is redrawn from the form's value (a new key) and "Skills must be a number from 0 to
  100." is announced; it keeps focus after Enter or a move to its own clear button. So the field
  always shows what Save posts. Posted object otherwise unchanged.
- **Theme key changed (fix round 1):** `collapsible-trigger` is a pill (`--radius-full`), so its
  focus ring follows a rounded shape (it was a square box). The theme spec focuses the proof
  page's collapsible by keyboard and checks the ring and the radius.
- **Disclosures (fix round 1):** the saved application description, the current application
  questions and the saved review description were native `<details>` (no marker, the browser's
  focus ring). They are `DetailDisclosure`s now (a controlled `Collapsible`, chevron, 44px pill
  trigger row, content not rendered when closed), closed by default. Their titles were `<summary>`
  text, not headings, so they stay so.
- **Action row (fix round 1):** Reject, Mark as applied, Un-reject and the applied chip's Undo are
  `ArmedButton`s: a press counted as part of a multi-click (`event.detail > 1`), or one within
  400ms of the previous press on any of them, is ignored. Without it a double tap on Mark as
  applied at 390px landed its second tap on the Undo that took its place. Unit tests that press
  two of them mock `performance.now`.
- **Focus (fix round 1):** Cancel during a generation and "Reset to generated" unmount
  themselves; focus goes to the control that replaces them (Generate / Regenerate / Retry, via
  `useFocusReplacement`; "Edit letter").
- **Layout (fix round 1):** the meta line joins with a no-break space before each "·", so no line
  starts with one; at 520px and below the Application header stacks with Prefill and Apply full
  width (`.generation-header`); a generated artifact's row has the old spacing (12px to the
  artifact, 13px to the actions; `.generation-done`), so a closed instructions disclosure is
  followed by 27px, not 39px.
- **Theme key added:** `input-clear-button` (a field's 20px clear button) is a 44px square pulled
  back into the field's padding (`marginBlock: calc((44px - 20px) / -2)`), so the field stays 44px.
  On the proof page as `number-input`; the theme spec measures the field and its clear button.
- **Status messages are announced:** the cover-letter editor's and résumé score's save results and
  the instruction "Saved" are now in `role="status"` regions (before, the editor's and the score's
  were plain text). Wording unchanged.
- **Actions context:** `DetailActionsContext` (`components/rolefit/DetailActions.ts`) holds the four
  server actions the detail pane's own forms call (correction, cover-letter save and reset, résumé
  score), defaulting to the real ones. Unit tests still `vi.mock` the action modules.
- **The browser guard:** `/ui-gallery/board/detail?state=idle|generating|done|failed|partial`
  (`&fail=1`: every stub fails; `&noapply=1`, `&unreviewed=1`, `&saved=1`: no apply link, no
  review, saved snapshots and current questions; `/ui-gallery/board?fail=1` makes the board
  harness's reject / un-reject / mark applied / un-apply fail) renders the production `JobDetail` with fixed data (a very long
  title, company name and unbroken token), signed in, stub actions recording into
  `[data-testid=posted]`. `tests/theme/board.spec.ts` covers: selection shows the fit ring (arc =
  the card badge's colour) and three named progress bars; Reject in the detail pane then Undo at
  1440 and 390 with focus never on `<body>`; Back at 390; the instructions disclosure (whole row,
  hidden when closed, out of the tab order, real typing kept and posted, "Saved" announced); the
  cover-letter editor with real typing, `insertText` and Backspace; the corrections form; each
  generation state; one main fill; no overflow at 1440/390; every control 44×44 (touch project
  too).
- **jsdom notes:** an Astryx `Selector`'s options for every selector on the page are in the
  document; scope to the popup via the trigger's `aria-controls`. `NumberInput` commits on
  `blur`: `fireEvent.focus` / `change` / `blur`.

### Task 7, fix round 2 (signed-in preview check)

- **Landmarks on the board.** The board composes its own frame (BOARD_SHELL_COMPOSITE_EXCEPTION),
  so it had no `main` and no banner. `RolefitBoard` now renders a "Skip to content" `Link` first
  (off screen until focused; it moves focus to the main landmark), the `Header` inside a `<header>`
  (the banner) and everything after it (lifecycle row, filters, review-now card, the list and
  detail panes) inside one `<main id="board-main" tabIndex={-1}>`. No nav sits in another nav.
  The live-hide selector in `tests/visual/routes.ts` became `[data-board-shell] .board-filters ~ *`.
- **One main fill on the board:** the header's "Résumé" / "Set up profile" and the Review-now
  card's action are secondary, so the detail pane's application action is the only main fill.
  The signed-out header's "Sign up" stays primary: the ruling named only "Résumé" and the
  Review-now action, and was not asked about.
- **Focus never falls to `<body>` in the pane:** every control that unmounts itself hands focus
  to whatever replaces it (`useFocusReplacement`):
  - opening the correction form, the cover-letter editor or the résumé score moves focus to its
    first field;
  - Cancel, and a Save that collapses its form, move it back to the opener;
  - Generate, Regenerate and Retry move it to Cancel or, when there is none (the board passes
    none), to the busy row (`tabIndex=-1`);
  - when a busy row settles, `useRefocusWhenSettled` puts focus on the panel's first control if it
    fell to `<body>`.
- **Chips show their whole text.** Astryx's `Badge` is one line at a fixed height with an
  ellipsis; the full text is only in a `title`. The theme's `badge` key now sets `whiteSpace:
  normal`, `overflowWrap: anywhere` and `height: auto`, so a long chip wraps inside itself. This
  applies app-wide.
- **Hover and press on buttons (theme `button`).**
  - Secondary: the muted fill and a darker outline on hover, the border tint when pressed.
  - Ghost: the same fills.
  - Destructive and avatar, whose fills carry their label's contrast: an inner ring, 1px on hover
    and 2px pressed.
  - None of these apply to an aria-disabled button, and none use marigold. The theme spec checks,
    in both modes, that each variant's hover and press differ from rest and that its label keeps
    4.5:1 on the hovered fill.
- **Switching the status view keeps the selected job.** Checked against `cd489066`: the old board
  did the same (it selects by id across every pool, and changing the view never changed the
  selection), so this is unchanged.

### Task 7, fix round 3

These supersede the round-1 and round-2 notes above where they differ.

- **Virtual list with rows of two heights** (`JobList`). `virtualizer.measure()` (needed to apply
  a new mean estimate) empties TanStack's size cache, so rows measured earlier fell back to the
  mean and shifted the rows on screen: cards overlapped by 1–3px after a scroll down and back,
  and the scroll height moved by 1.3%. The list now keeps every measured height by job id (its own
  `measureElement` wraps TanStack's) and `estimateSize` returns a row's own height when it has
  one, the mean of all measured rows otherwise. The board spec scrolls a mixed list
  (`/ui-gallery/board?mixed=1`) down and back twice, checking that rows abut at every step and
  the scroll height holds within 1%.
- **Badges (theme `badge`)**, replacing round 2's: `overflowWrap: break-word` with `minWidth:
  min(100%, min-content)` (a badge breaks a word only when the word alone cannot fit its box, and
  stays on one line wherever it fits); `paddingBlock: 2px` around a 16px line, with `minHeight` 20px
  (one line is 20px as before; several lines clear the edges by 2px); radius `calc(--spacing-5 / 2)`
  (a pill on one line, a rounded rectangle on several). On the proof page as `badge-wide`,
  `badge-word-room`, `badge-word-tight`, `badge-wrapped` and `badge-row`, measured by the theme spec
  in both modes.
- **Disclosure trigger (theme `collapsible-trigger`)**, replacing round 1's pill: the trigger
  stays a rectangle (radius 0), so a press anywhere in its row, corners included, is its own, and
  it toggles exactly once. Its keyboard focus ring is a pill drawn on `:focus-visible::after`; its
  own outline is none. The board spec presses four corners and the centre of every disclosure in
  the pane; the theme spec checks the ring.
- **Buttons' hover and press (theme `button`)**, replacing round 2's:
  - primary: new palette roles `mainHover` / `mainPress` (local tokens `--color-main-hover` /
    `--color-main-press`; label contrast 7.7 / 6.5 in light and 7.2 / 5.8 in dark, held at 4.5
    by `lib/theme/contrast.test.ts`);
  - secondary and ghost: the muted fill on hover and the strong border tint on press (the plain
    border tint equalled the muted fill in dark);
  - destructive: a 1px ring on hover and 2px pressed;
  - avatar: a 1px ring on hover; its press is the open menu (`aria-expanded`), a 2px ring, because
    the menu opens on pointer down and `:active` never shows;
  - the press selector (`:hover:active…`) outranks the hover; none of these apply to an
    aria-disabled (or loading) button or to a toggle that is on (`aria-pressed="true"`).
  - The Upload PDF pill (`resume-upload.css`) has the secondary button's hover and press.
  - The theme spec checks rest, hover and press for every variant and the pill in both modes:
    each different, label contrast at least 4.5:1, no marigold in light mode except a primary's
    own fills, and no hover change on a loading button.
- **Busy states are announced outside their buttons** ("Starting…", "Saving…", "Prefilling…
  ~60s"), from `Announce` regions mounted beside each button.
- **`useFocusReplacement` is armed for one commit only:** `arm()` schedules a render of its owner,
  batched with the action's own update, and the owner's layout effect disarms after that commit.
  A press that never leads to a replacement (a plan gate) no longer leaves it armed.
- **Signed out:** the detail pane's "Apply on …" (and the unreviewed fallback "Apply") are
  secondary, so the header's "Sign up" is the board's one main fill (`?anon=1` on the board
  harness; spec with and without a role open).
- **The score refusal** ("Skills must be a number from 0 to 100.") has its own status region,
  outside the form, so a Save pressed straight away neither replaces it nor closes it away.

## Workspaces and companies (Task 8)

- **Roots in `MIGRATED_ROOTS`:** `components/workspaces`, `components/companies`, `app/{shortlist,applications,documents,looking-for,companies}`, `app/ui-gallery/workspaces`. `workspaces.css` is deleted.
- **Surviving CSS (Astryx tokens only):** `components/workspaces/workspace-layout.css` (page padding 32/20/64 and 20/16/48 at 560px; Browse all's filter row, a tracked application's three-column controls, the memo's two-column grid and a proposal's before/after pair, each one column at 760px; plain-text wrapping, history rail, hairlines, the focus ring on a row taken to by keyboard, scroll box for résumé text, upload row) and `components/companies/companies-layout.css` (a card's meta line on its own line and Include/Exclude sharing the width at 560px, the highlighted "on" toggle).
- **Page shape:** pages render `WorkspaceScreen` (`WorkspaceParts.tsx`: header, `[data-workspace-live]` content, activity panel) or `CompaniesView`; no `<main>` (the shell has it). Visual routes hide `[data-workspace-live]`, `[data-company-credit]`, `[data-company-toolbar] ~ *` and mask `[data-company-tabs]` (were `.rf-` classes).
- **Disclosures:** closed content is not rendered. Skipped is `HeadingDisclosure` (h2 holding the button); "Show text", "Show résumé text" and "Agent activity" are `DetailDisclosure`.
- **Focus:** `useRestoreFocus(version)` in `components/workspaces`: `remember(rowId, ...fallbackSelectors)` as an action starts; when the page's data changes and focus is on `<body>`, focus goes to the row (an article, tabIndex -1, `data-workspace-row`) or the first fallback. It stays armed 4s because a change can arrive in two renders (confirmation closes, then the row is gone).
- **Harness:** `/ui-gallery/workspaces?page=shortlist|applications|documents|looking-for|companies[&fail=1][&empty=1]` renders the production bodies in `AppShell` with stubs from `WorkspaceActionsContext` (a partial override; each component uses `actions.x ?? realX` so existing `vi.mock` tests still work). Stubs record into `[data-testid=posted]` and update the harness's own data. Spec: `tests/theme/workspaces.spec.ts`.
- **One main fill:** Start preparing, Approve, Upload are secondary; Save / Approve with edits, Compare (when two are checked) and empty-state links are the only primaries. Include/Exclude are toggles (`aria-pressed`, check icon, highlight; Exclude on is destructive).
- **ArmedButton** is on every control whose press moves a row away (triage, Start preparing, Add to shortlist, Move, Add note, Save date, confirmations). `MemoDiffCard` does not use it: the agent's tests (not changeable here) press Approve and Decline back to back; `MemoEditor` guards with an in-flight flag instead.
- **Astryx notes:** `FileInput` draws a script-opened button over a hidden native `<input type=file>` (the upload is a `fetch`, so nothing worked without script before). `TextInput` has no `maxLength` prop; the skip note passes it as a plain attribute (as `FormFields` does for `minLength`). `DateInput` is used with `format="system_date"` so the next-step date still reads `2026-12-09`. `Text` cannot render `dt`/`dd`; use the elements with `Text` inside.
- **Outside the roots (forced):** `components/agent/blocks/blocks.test.tsx` (one selector, `article.rf-ws-memo-diff` to `article[aria-labelledby]`), `app/secondary-surfaces-ui-contract.test.ts`, `components/analytics/SecondarySurfaceFixes.test.tsx`, `app/EntryAndSystemStates.test.tsx` (they read companies sources for old primitives), `app/visual-regression-contract.test.ts` and `tests/visual/routes.ts` (harness, selectors), `lib/uiContract.ts`. **For the agent task:** `components/agent/agent.css` lines 46 to 47 target `.rf-ws-activity` and `.rf-ws-disclosure[open] .rf-ws-activity__list`, which no longer exist: the activity panel in the agent's thread footer now shows its own top rule and no 30dvh scroll. Retarget them to `.workspace-activity` and `.workspace-activity__list` (the list is always rendered inside `DetailDisclosure` when open).

### Task 8, fix round 1

- **Theme keys added** (on the proof page, measured in `tests/theme/theme-contract.spec.ts`): `number-input` and `date-input` (pill, field fill, interaction-coloured focus border and ring: Astryx paints a number or date field's focus in the marigold accent, as it did for the text input; every field the app uses is now covered: text input, text area, selector, typeahead, number, date; the spec focuses each and waits out the border transition). `date-input` also raises the calendar button (`:where(*) button[aria-label='Open calendar']`, 16px) to a 44px square pulled back into the field's padding, so the field stays 44px; the calendar's day cells and navigation were already 44px and inside the viewport at 390 (spec opens it by key, Tabs to the grid, arrows and Enter). `app-shell` raises the skip link (`:where(*) [data-testid='skip-to-content']`, 36px when focused) to 44px. `button` `variant:secondary` gained `[aria-pressed="true"]` (the soft highlight, the interaction colour's border, held under the pointer); a pressed destructive button keeps its error fill. The companies page's own unlayered `.company-toggle[aria-pressed]` rule is gone (it beat the destructive fill).
- **Links in a `li` are inline to the theme (20px).** A list of links that are controls uses `role="list"` / `role="listitem"` on divs (documents' "Generated for jobs").
- **File input:** documents upload uses the résumé upload's pattern (native hidden input, label as the pill, classes `resume-upload__input` / `resume-upload__pill`); Astryx `FileInput` is no longer used anywhere.
- **Minimum fit:** `NumberInput` (0 to 100, whole numbers, step 1, with a clear button) over a hidden `minFit` input that carries only the accepted value; the form does not submit while the field holds refused text.
- **Focus restore** keys on rows and stages (`useRestoreFocus`), so Start preparing (whose row only gains a stage badge) is covered.
- **`MemoDiffCard`** takes `emphasis="main"` (only the memo page sets it, on the first approvable proposal; Save is then secondary). The agent's renderers leave it at the default.
- **Agent page activity panel:** `components/agent/agent.css` lines 46 to 47 now target `.workspace-activity` and `.workspace-activity__list` (30dvh, scrolls inside itself, one top rule). Harness `?page=agent` renders `AgentPageView` with 25 entries; the spec checks it.
- **Short chips** (`.workspace-chip`, no wrapping) are used at the call sites for fit, Closed, Résumé, Cover letter, Outdated and the verdict chips. The agent's renderers draw their own chips with the old Badge, which this class does not reach.

### Task 8, fix round 2

- **Warning is an orange between marigold and red.** `palette.warning` light is `#a03a00` (hue 21.7 degrees; marigold 40.1, error 3.2; 5.56:1 on its muted fill and the surfaces). `lib/theme/palette.test.ts` now asserts at least 15 degrees from BOTH the main fill and the error colour in both modes, and 4.5:1 on the muted fill, page and card (it replaces the 25-degree rule against marigold, which had pushed warning into red). Dark warning (`#ffb49a`, 15.4 degrees) already cleared both.
- **Neutral-theme colours hid in component rules** (the token test reads only the root block). `lib/theme/builtStylesheet.test.ts` reads every declaration of the built theme and of Astryx's stylesheet and fails on a colour literal outside the palette, and on `color-mix()` with a literal or named colour, except a short documented leave-alone list (syntax colours, named-hue and sequential data scales, scrims and the shadow colours, `--color-tint-hover` (black, darkens what lies under it), `--shadow-low/med/high`, Astryx's overlay scrim and its contrast-violation fixture). It found, and the theme now maps: the neutral grey `#474747` / `#c6c6c6` / `#b9b9b9` secondary text that `segmented-control-item`, `item`, `tree-list-item`, `file-input` (dropzone), `citation` and every `card` colour variant re-pointed (each now `--color-text-secondary: inherit`, the palette's), the `progress-bar-fill` neutral and disabled fills (now `--color-text-secondary`), the blue `--shadow-inset-hover/-selected/-success/-warning/-error` rings (the interaction and status colours at 30 to 50%), and the blue neutral `--astryx-theme-neutral-color-status-fill-accent` (interaction).
- **Segmented control:** track `--color-background-muted`; the selected segment `--color-accent-muted` with primary text and weight 700 (so it does not rest on colour alone); the others read in the secondary text.
- **Pressed toggles, every variant:** secondary (soft highlight, interaction border), ghost (soft highlight), primary (an inner ring in the fill's ink); destructive keeps its error fill. Primary now has a 1px transparent border so a button that changes variant (Save, when a proposal is waiting) does not change size.
- **Whole-box fields:** the number and date inputs, the selector's trigger and the typeahead's input are 44px tall over the box's padding (negative margin), so a click anywhere in the box focuses the field. The spec clicks 3px in from the top and bottom edges of every field kind.
- **The checkbox that was drawn in the old colour:** it was an Astryx `CheckboxInput` all along. The page's default fill for text inputs (`input, textarea, select { background: var(--bg-surface) }`, in `@layer reset`) also matched the native input behind every checkbox and radio (a 44px square, `appearance: none`), painting the old surface colour over the box in dark mode. The reset now leaves out checkbox, radio, file and hidden inputs, the theme gives that input `background: transparent`, `app/globals.theme.test.ts` pins the exclusion, and the specs check the native input's fill and the drawn box on the proof page and the board harness in both modes. The scanner could not see it: nothing raw or legacy was in the source, only a cascade.
- **`ArmedButton`** now also cancels the default of an ignored press (a submit button no longer submits, a link no longer navigates). It guards Skip, the reasons, Undo, Refresh suggestions and Apply filters as well.
- **Harness:** `?slow=1` holds each stub 700ms; `?page=agent` as before.

### Task 8, fix round 3

- **Date field, whole box (mouse).** On a fine pointer the date field's typed-text `input` is laid over the whole 44px box (`position: absolute`, full width and height, 8px + the 44px button + 8px of padding each side keeps its text where it was) and the two buttons sit above it (`position: relative; z-index: 1`; the clear button is pushed to the end with `margin-inline-start: auto`). The padding, the gaps beside the calendar button and before the clear button, and the right end are the input itself, so a click there focuses it. Override keys: `date-input` base `:where(*) input[role='combobox']`, `:where(*) button[aria-label='Open calendar']`, `:where(*) .astryx-input-clear-button`. The touch field (the native `<input type="date">` inside a relative span) is not changed; Chromium's touch adjustment finds its input.
- **What "Open calendar" does on the native date input (touch).** Astryx's `NativeDateField` calls `input.focus()` and then `input.showPicker()` (in a try/catch, since `showPicker` throws without transient activation), so it does raise the OS picker; headless Chromium has no picker UI, which is why nothing shows in a test browser. Nothing for us to fix; `theme-contract.spec.ts` ("the calendar button of the touch date field raises the native picker") spies on `showPicker` and checks one call on the `date` input and focus on it. No limitation to report to Andrew beyond: headless Chromium cannot show the OS picker.
- **Neutral badge.** The neutral Badge reads `--color-background-gray` and `--color-text-gray` (Astryx's `.astryx-badge[data-variant="neutral"]` rule), which the built theme still carried as the neutral theme's `#e2e2e2` / `#1b1b1b` (dark `#303030` / `#d4d4d4`). `lib/theme/builtStylesheet.test.ts` did not fail on them because its leave-alone list exempted the whole named-hue family (`--color-{background,border,icon,text}-gray` among them) as "variants the app does not use", and the neutral Badge is the one that every default badge uses. The theme now sets the four gray tokens to the muted surface, the primary text, the border and the secondary icon colour (13:1 on the badge in light, 11:1 in dark); gray is out of the leave-alone list; the other named hues stay on it (the app uses status tones and `highlight`).
- **Popup layers.** A popover, menu or tooltip root (`[data-astryx-layer-root]`, a `[popover]` element) takes the browser's own text colour (`CanvasText`: black in light, white in dark) and passes it to any text without a colour of its own. `app/globals.css` gives it `color: var(--color-text-primary)`. (Every row of the account menu already had the palette's primary text; the black was the layer root's.)
- **The sweep.** `tests/theme/paletteSweep.ts` reads what the browser paints: the text colour of every element that holds text and of every popover or dialog root, every background, drawn border and outline, every box-shadow colour, and every svg part's fill and stroke, and fails on any that is not a palette colour of the current mode. Allowed without a palette entry: a colour with no alpha (nothing painted), a palette colour at any alpha (the hover, press and focus tints), and translucent black or white in a box-shadow (the drop shadow of a floating layer). Not sampled: elements at opacity 0 or without a box (the native inputs behind a checkbox, radio and switch have their own spec), and hover and focus states. It runs on the proof page (every component, the six badge tones and the four alert tones), with each popup open (account menu, filter menu, popover, selector list, calendar, toast), on each of the five workspace pages with every selector open, and on the board with the account menu, a filter menu and a role open, in light and dark.
- **Pressed toggles, one treatment.** Secondary and ghost toggles that are on take the soft highlight, the interaction colour as border colour and a 2px inner ring in the interaction colour (plum `#6b3f86` light, lilac `#c8a9ff` dark; 6:1 or better on the fill and on the page), the look of the résumé score's chosen button, held under the pointer. The primary toggle keeps its marigold (or lilac) fill with the inner ring in its ink; the destructive toggle (Exclude) is the destructive fill. The theme spec asserts for secondary, ghost and primary that the pressed boundary (ring and border colour) differs from the same toggle at rest and from it under the pointer.
- **Failure alerts.** A failed action's alert is `InlineAlert` (the shared `Alert`, error tone, `role="alert"`, same words) placed after the action row of the row, form section or card it belongs to, never above it: a shortlist or browse row (`RowCard`'s `failure`), the Refresh suggestions row, a tracker row's Move, Add note and Save date groups, the agent marker (its parts sit in the row that holds it through `display: contents`, the alert wraps to its own line), a documents upload, a version's Restore, an upload row's confirmation, a memo proposal, the Save row and a memo version's Restore. Successes stay at the top of the page. The browser spec asserts for each failing action, at 1440 and 390 touch, that the alert is inside the viewport, at most 48px from the control (the layouts put it one 8 to 12px gap away), that the pressed control did not move, and that focus is still on it.
- **Board focus on load.** `returnFocusIfStranded` now acts only when the element that held focus has just been removed or hidden (it remembers the last element that took focus and checks that it is gone or has no box); a fresh load, or a click on empty page, leaves focus on `<body>`, so the first Tab reaches "Skip to content".
- **Hidden file inputs.** `.profile-upload__input` (the board's résumé dialog, in `board-layout.css`) now sets `outline: none` on focus as `.resume-upload__input` does; the area draws the ring. (The input the preview named is this one, in `ProfileModal.tsx`; `ResumeUploadField.tsx` has the documents input's class and was already fixed.)


### Task 8, fix round 4

- **Tooltip text (regression from round 3).** The rule that gave the popover layer the primary text colour was unlayered, so it beat Astryx's own `color: var(--color-background-surface)` on the tooltip (a layered rule) and put `#2a2417` on the `#2a2417` inverse fill (1.00:1, both modes). It now sits in `@layer reset` (`app/globals.css`), below Astryx's layers: parts that set their own colour keep it, parts that set none still take the palette text instead of the browser's `CanvasText`.
- **A reading sweep.** `unreadableText` in `tests/theme/paletteSweep.ts` compares every text element's computed colour with the nearest opaque background behind it (4.5:1, 3:1 for large text; disabled controls and the fit scale left out). The theme spec runs it on the proof page at rest and with a tooltip, a slider's value tooltip, the account menu, a filter menu, a select list, a popover, the calendar, a dialog and a toast open, in both modes, and asserts it read at least one tooltip. The proof page gained a tooltip and a dialog for it.
- **Clear filters and stranded focus.** `clearFilters` moves focus to the search field before the no-match state (and its button) goes. A `MutationObserver` on the document now runs the stranded-focus check after any removal or hiding, so no control that removes itself depends on a watched state changing (`returnFocusIfStranded`: acts only when focus is on `<body>` and the element that held it is gone or has no box; a toast's controls stay with `returnFocusAfterToast`). The detail harness (`/ui-gallery/board/detail`) is a standalone `JobDetail` with no `RolefitBoard` around it, so it has no focus return at all; the real board path passes.
- **Every failure is announced.** The press clears the old alert before the transition starts (state set inside an async transition commits only with the transition's end, so clearing it there never unmounted the node); the failure then inserts a new one. Applies to the workspaces pages, the company card and the credit banner's Refresh.
- **Alert in view.** `InlineAlert` scrolls itself into view (`block: "nearest"`, no animation, `scroll-margin-block` of 16px) when it mounts partly outside the window. Scrolling does not move focus. The company card and the credit banner use it too.
- **Pressed destructive toggle (Exclude).** `variant:destructive` with `aria-pressed="true"`: border and a 2px inner ring in `--color-border-error` (the palette's error colour, 3:1 or better on its fill and the page), held under the pointer. `aria-pressed` is used by: the company card's Include and Exclude, the board's History toggle, the résumé score buttons, the agent intake, shortlist-queue and funnel and trade-off blocks (secondary and ghost: round 3's treatment), and the proof page; Exclude is the only destructive one.
- **Popup row highlight.** `--color-overlay-hover` is the muted surface and `--color-overlay-pressed` the soft highlight. The row under the pointer and the chosen row of a select list (which the list highlights when it opens) share the muted fill; text on it reads.
- **Credit banner announcements.** The list's standing count ("6 companies") is plain text; only what a search returns (`N matches`) is a live region. The refresh sequence is exactly "Refreshing…", "Refreshed.".

## Analytics and admin (Task 9)

- **Roots in `MIGRATED_ROOTS`:** `components/analytics`, `components/admin`, `app/analytics`, `app/admin`, `app/ui-gallery/secondary`. `components/secondary-surfaces.css` is deleted (its `@import` in `app/globals.css` too).
- **Surviving CSS (Astryx tokens only):** `components/analytics/analytics-layout.css` (the page column and its padding at the old 560px width; the sticky section nav the scroll-spy reads; chart cards and the custom legend; the delta tones; the funnel's four-column row and the ranked lists' bars, whose widths come from the data; the health cards' stat grid; the info button raised to a 44px target) and `components/admin/admin-layout.css` (the page column at the theme's `--content-standard` (1200px, as the old `--admin` wrap), each form capped at `--content-form` (720px) with its button where the old layout put it, one column at 760px; the jobs table's failure-notice row; the mode control's labels that wrap between words and its stacking in a narrow form; the room a number field keeps under it for its refusal where its button is below (`NumberSlot`); the inline editors' wrapping row; the monospace code; the error text tone; the jobs table's box taking programmatic focus without a ring).
- **Page shape:** no page-level `<main>` (the shell has the one). `AdminPage`/`AdminSection` (`components/admin/AdminPage.tsx`) hold the sub-nav, the page column and the compact density: `SizeProvider value="sm"` once per page (analytics sets it in `PipelineDashboard`). Admin pages hand client tables plain, server-formatted rows (`TenantsTable`, `InvitesTable`), so the first paint and the hydrated one agree.
- **Tables:** Astryx `Table` (data-driven, `density="compact"`, fixed `pixel()` widths, `aria-label`). Its scroll region is `role="group"`, named by the table's label, `tabindex=0` and focusable with the theme's ring; at 390px the page does not scroll sideways and the arrow keys scroll the region (tested on all three admin tables). Rows with editors use `verticalAlign="top"`, so a failure alert that grows a row does not move the controls.
- **Charts:** recharts stays. Series colours are `var(--color-data-categorical-*)` through `chartColors.ts` (six series, six distinct palette colours, drawn and tested in the browser on a six-series harness card); axis text `--color-text-secondary`, grid and axis lines `--color-border`; the hovered band and cursor use `--color-background-muted` / `--color-border` (recharts' own `#ccc` cursor and the active dot's white ring were off-palette and are replaced); `Chart.tsx` keeps `data-ui-visual="data-viz"`; each chart is a `role="img"` with a name that says what kind of chart it is.
- **Info tips:** Astryx `InfoTip`, named `<term>. <definition>`. It previews on hover and focus, pins on a press, Enter and Space, and closes on Escape or a second press. Its button is Astryx's 20px box; `analytics-layout.css` raises it to 44px with a negative margin so the line keeps its height (the theme has no key for it).
- **Admin forms:** Astryx `Selector`, `NumberInput` (integers; commits on blur or Enter), `TextInput` (no `maxLength` prop: the value is cut at 200 in `onChange`), `DateInput`, `CheckboxInput`, `SegmentedControl`. `useNumberField` (see fix round 1) owns every number field: it reads what the field shows when a button or Enter is pressed and refuses what is empty, not a number, a fraction where a whole number is required, or out of range, with nothing sent. `useMirroredState` keeps a ref beside each value so a form's submit, which can run in the same key press that committed a number field, always sends what the field committed. Every action is a prop (`action`, `launchAction`, `cancelAction`, `loadJobs`, `allowanceAction`, `overrideAction`) that defaults to the real server action, so the harness and tests hand in stubs and nothing reaches a backend.
- **Failures and announcements:** every failure is an `InlineAlert` after the action row it belongs to; the press clears the old one first, so each failure mounts a new node and is announced again. A failure is shown once, by that alert: the launcher raises no toast (the old page's `toast.error`, and the doubled toast of the first Task 9 commit, covered the Runs table on a phone). Sonner is out of `ClassificationLauncher`; the Toaster stays mounted until Task 13. A failed Cancel's alert is a full-width row under the run's row (a Table plugin's `afterRow`), kept at the left of a table that scrolls sideways, and the Cancel button is described by it. A busy state and a success are announced from an always-mounted `Announce` outside the button. Buttons keep their width while busy (`StableLabel`). A double press runs one call (an in-flight ref). Focus: the custom-code field takes focus when it replaces its button; the Cancel that goes when a run is canceled hands focus to the jobs table's region (or its box).
- **Classification chips:** `Badge` variants `neutral|info|success|warning|error`, from the theme's palette; the spec measures every badge on the admin pages and the analytics page at 4.5:1 in both modes.
- **Harness:** `/ui-gallery/secondary?view=analytics|tenants|invites|classification[&fail=1][&slow=1]` (public; fixtures in `app/ui-gallery/secondary/fixtures.ts`; no database, no real action) driven by `tests/theme/secondary.spec.ts`: one main and banner, targets of 44px (the `@size` touch run too), typed values and what the stubs received, announcements, failure placement and re-announcement, focus (with and without `fail=1`), double presses, tables at 390, chart colours, the palette and reading sweeps at rest and with every popup, tooltip, menu, calendar and disclosure open, and no marigold as text, border, outline, ring, stroke or chart part in light.
- **`paletteSweep.ts`:** `offPaletteColours` now skips an svg's grouping and non-drawing elements (their computed `fill` is only the black default they pass on) and recharts' off-screen measuring span.
- **Outside the roots (forced):** `app/secondary-surfaces-ui-contract.test.ts` and `app/EntryAndSystemStates.test.tsx` (source-string checks for the old primitives), `app/visual-regression-contract.test.ts` and `tests/visual/routes.ts` (the new harness route; the analytics selectors now name `.analytics-kpi-delta`, `.analytics-summary`, `.analytics-nav ~ *`, `.analytics-kpi-value`).
- **Left behind, outside the roots:** `components/agent/workspace/workspace.css` still carries `.rf-workspace .rf-secondary-table-scroll`, a rule for a class nothing renders now; `lib/uiContract.ts` still names `rf-secondary-density--compact` in a message; the agent's blocks still use the `--chart-*` variables from `app/globals.css` and `components/ui/ui.css`.

### Fix round 1 (Task 9)

- **Numbers:** in every number field of the roots a value that is empty, not a number, not whole where a whole number is required, or outside the range is never changed into another number and never sent. On a press (button or Enter) nothing is sent, the field shows its error in the field's error style with the words "Enter a whole number from 0 to 1000." (the range of that field), the error is announced once by the field, a second refusal of the same text is announced again, focus stays in or returns to the field, and no "Saved." is announced. The field shows what was typed (no clamp on blur). Arrow keys stay within the range, as the shortlist's Minimum fit. A deliberate change from the old behaviour (the old "Invites left" saved 0 when emptied, the others sent NaN or out-of-range numbers for the server to refuse); the server actions' own validation is untouched. The Astryx field is given no `min`, `max` or `isIntegerOnly` (it would clamp or snap back) and `hasClear`; a Clear button now appears in these fields. Enter submits where it did before (the launcher is not a form, and still does not launch on Enter).
- **Layout:** the admin column is `--content-standard` and each form `--content-form`, from the theme's tokens; fields line up at the top and the buttons carry a label-sized blank above them, so a field's own error (which opens under the field) moves no button. The launcher keeps room under its fields for its error, so a click on Launch that blurs the field does not move the button away. The old `app/admin/adminWrap.test.ts` is replaced by the browser spec's "the admin pages' column and forms".
- **Navigation:** `components/ui/SectionLinks.tsx` (with `section-links.css`): a `nav` of Astryx link Buttons with `aria-current="page"`, the tab look drawn from tokens; used by the analytics section nav and `AdminNav`. No `tablist` or `tab` roles (there are no panels).
- **Smaller:** the mode control's labels wrap (never cut); "Saved." is one announcement (the visible banner has no live role of its own); `CopyButton` announces "Copied!" from outside the button at a fixed size; the three tables' region names are the old ones ("... table, horizontally scrollable"); chart empty states match the old chart's (the same `data.length === 0` branches; rows of zeros drew bare axes before too), pinned in `Chart.test.tsx`.
- **Outside the roots (forced):** `components/ui/SectionLinks.tsx`, `components/ui/section-links.css` and `components/ui/SectionLinks.test.tsx` (new, shared by the two roots); `components/admin/CopyButton.tsx` is also used by the board's invite dialog, which now gets the announcement too.

### Fix round 2 (Task 9)

- **Focus after a refusal at 390:** the cause was not focus. In a one-column form the button is below the field; pressing it moves focus off the field first, the field's refusal opens in the flow, and the button moves down before the press ends, so the press was lost and focus stayed on the button. `NumberSlot` (`components/admin/NumberSlot.tsx`) keeps room under a number field whose button is below (a form under 760px; the launcher always) for exactly its message, as invisible generated text of the same words (`::after` from `data-reserve`), and lays the real message over it. The two `setTimeout(0)` focus calls of round 1 are gone: focus is set once, in the press.
- **One parser:** a press reads the text as it was typed (an `input` listener), not the text Astryx rewrote on blur (it turned "1e3" into 1000), and the refused text is put back in the field. "1e3" is refused by the button and by Enter.
- **Mode control:** words wrap between words only; under a 440px container (a container query on the control's own box) the three segments stack, full width, 44px or more. Arrow keys unchanged.
- **Invites left in the tenants table:** 136px field (four digits, beside Clear); the refusal is a row of its own under the tenant's row (`components/admin/RowNotices.tsx`, the same plugin as the failed Cancel), `aria-describedby` on the field, announced once, gone when corrected; the Set button does not move. The cancel notice now uses the same hook.
- **Spacing:** the generator's grid is the form's full width at 390 (`align-self: stretch` under 760px); the launcher keeps room for the one message (one line at 1440, as many lines as the message needs at 390 and 320), not 65 to 90px; a focused section link is scrolled fully into its strip (`scrollIntoView({ inline: "nearest" })` on focus, `scroll-padding-inline`).
- **Surviving CSS against `.astryx-*` classes (all in `components/admin/admin-layout.css`):** `.admin-segments .astryx-segmented-control-item` (height, and 100% width when stacked) and `.admin-segments .astryx-segmented-control-item > span` (wrap between words; Astryx's label truncates); `.admin-slot .astryx-field` (positioning context) and `.admin-slot .astryx-field-status` (laid over the kept room; the status has no option to leave the flow). Why not the theme: a theme key takes no container query or media query and cannot reach the label's span (tried: the build drops `@container` and ` > span` as invalid declarations), and a theme rule would change every segmented control in the app. Why not a component option: SegmentedControl has only `layout` 'hug' or 'fill' (always horizontal, labels truncate); `statusVariant` 'attached' or 'detached' are both in the flow, 'tooltip' hides the message. Everything else in the roots' stylesheets names only the app's own classes.

### Fix round 3 (Task 9)

- **The server/client boundary (the critical one):** round 2 put `onFocus` on the `<nav>` of `SectionLinks`, which had no `"use client"` and is rendered from the server component `AdminNav`, so all three admin pages returned an error page (a request-time failure: `next build`, jsdom and a client-only harness all pass). `SectionLinks` is now a client component. Its `onClick` item option is for client callers only (noted in the type).
- **The rule for harnesses:** a harness renders the page from a SERVER component, composed exactly as the real page is. `app/ui-gallery/secondary/page.tsx` is a server component (`AppShell`, `AdminPage`, `AdminNav`, the sections and headings on the server); only the leaves that need state or a stubbed action are client components (`Leaves.tsx`), and they take their stubs from `HarnessStubs.tsx` (a client provider that also holds `[data-testid=posted]`), never as function props from the server. A harness that is one big client component hides every boundary mistake. The browser spec loads every view (and `fail=1`) and asserts 200, one h1, no error page, no console error. `app/serverBoundary.test.ts` walks the imports of each real page and the harness page, stops at every `"use client"` module, and fails on a hook, a context, an event handler or a function prop in any module of the server part.
- **Refusal messages move nothing at any width:** `NumberSlot` always keeps one message of room under its field (the message's own words, invisible, where the form is one column; one line where the fields sit side by side) and lays the message over it, as wide as its words need (up to 420px) beside other fields. The page does not grow, no control moves, and a press on any other control straight after a bad value lands on the first press.
- **Tenants Invites left:** the field's own message is announced by the field once per refusal (the zero-width alternation re-announces a repeat) and visually hidden in the cell; the notice row is a plain error Banner, no live role. Astryx's own "Invalid number" no longer follows it.
- **Mode control:** stacked, the container's radius is the theme's container radius (not a pill); Up and Down move the selection like Left and Right, from a key handler on the control's own wrapper.
- **Surviving CSS against `.astryx-*`:** as in round 2, plus `.admin-inline-editor .astryx-field-status` (visually hidden in the table's cell; the status has no option to leave the flow).


### Fix round 4 (Task 9)

- **One notice row for every tenants-table notice:** a refused Invites left, a failed Invites left save and a failed plan override are all reported to `TenantsTable` (`onNotice(userId, kind, entry)`, kinds `refusal`, `allowance`, `override`) and worded on one sticky notice row under the tenant's row (`useRowNotices`, container-sized, stuck left), stacked when a tenant has more than one. The failed saves no longer render in their cells (they were clipped at 320 and 390 by the scroller). The row's column count is now the table's real count (it was 12; the table has 13, which let the sticky box run 36px off at the far end of the scroll). Each notice begins with the tenant the row already names in its first column (the email, or the short id where there is none): the only words added are "<tenant>: ".
- **One announcement, one description:** the Astryx status of the table's editor is `display:none` (it still announces through Astryx's own 1x1 alert and still is the field's described-by target); the visible notice for a refusal is `aria-hidden`; a failed save is an alert that mounts anew with each failure (a per-failure key). Astryx always adds its own status id to the field's description and offers no option to drop or replace it, so the field is described once by that status, not by a second id of ours.
- **Room under a number field:** the room kept equals the message (one 20px line, 8px above and below, and 4px before it: 40px at every width, one line at 320 and 390 too). What stacked on top of it in the one-column forms was the buttons' label-sized spacer: hidden under 760px, where the button is under the field, not beside it.
- **Info tips:** each stays 44x44; the tip's line is now as tall as the target (the negative top and bottom margin let the targets of stacked rows overlap by up to 44x20px); only the side margin stays negative.

### Fix round 5 (Task 9)

- **R1, the parser judges the text:** `parseNumberText` checks the fraction digits on the text before converting (whole-number rules refuse any non-zero digit after the point; a rule with a `step` allows no more digits than the step has, trailing zeros aside). `ruleMessage` for a stepped rule says "..., with up to 2 decimal places." everywhere it is shown or asserted.
- **R2, a refusal is the notice row's alert:** in the tenants table the banner in the notice row is the alert (as for a failed save), begins with the tenant, and is announced once per press, repeats included (its key changes). The field is `aria-invalid` and `aria-describedby` points at that alert. Astryx speaks a status message through its own live region (a second announcement) and shows "Invalid number" when a status has no message, so the field's status carries a zero-width space. Each field of a tenants row is named with its tenant ("Invites left for <email or short id>", likewise the plan override, expiry and note); the visible label and layout are unchanged.
- **R3:** a press on Set clears the editor's last failed-save notice first, refused or not.
- **R4:** the tenant at the start of a notice takes one line (ellipsis); the full address stays in the notice's text.
- **R5:** where any row of a stat list or funnel panel has an info tip, every row (or the funnel row's label) is at least 44px, centred.
- **R6:** the jobs panel's notice row spans `columns.length`, not a literal 8.
- **R7, Tab focus in a table:** `components/admin/keepFocusInView.ts`, a `focusin` handler on the three tables' boxes that moves the scroll region by what is still hidden. Browser behaviour, not the app's CSS: the harness at 320, 330 and 360 leaves stops partly outside the region (a Set button 26px past the right edge); the cell's `overflow: hidden` was ruled out, and the same control focused directly from scroll 0 is scrolled to.

## Agent chat and generated-UI renderers (Task 10)

- **Roots in `MIGRATED_ROOTS`:** `app/agent`, `components/agent` and `app/ui-gallery/agent`, with `MIGRATED_EXCEPT =
  ["components/agent/sandbox"]` (Task 11's). `components/agent/agent.css`, `workspace/workspace.css`,
  `blocks/blocks.css`, `native/native.css` and `tree/tree.css` are deleted, and their `@import`s in `app/globals.css`
  (`sandbox.css` stays). Surviving CSS: see "Surviving CSS" above.
- **Chat:** Astryx `ChatMessageList` (the transcript: a polite `role="log"`, `aria-busy` while a reply streams),
  `ChatMessage` and `ChatMessageBubble` (a message sent from a view carries its "From the view" line in the bubble's
  metadata slot), and `ChatComposer` holding an Astryx `TextArea` (a real textarea: native `maxlength`, Enter sends,
  Shift+Enter adds a line), the attach control in its footer and a submit `Button`. `ChatLayout`,
  `ChatComposerInput` and `ChatToolCalls` are not used: the dock serves both panes, the text box keeps its native
  limits, and the steps row keeps its own disclosure. The model's markdown is Astryx `Markdown` with raw HTML dropped.
- **Page shape:** no `<main>` of its own (the shell has the one) and no second banner (the workspace pane's header row
  is a plain element). Thread links are Astryx link `Button`s with `aria-current="page"` and a tooltip for the full
  title; the toolbar title truncates to one line with a tooltip.
- **Toasts:** every agent toast goes through `useAppToast` (sonner is out of `components/agent`). `useAppToast`'s
  `info` and `error` take one action or several (`AppToastActions`); a toast's actions run once between them, so
  Undo and View sit side by side and the first pressed wins.
- **Failures and focus:** a failed send is one Astryx `Alert` (danger) above the composer with Retry; a refused
  upload is one `InlineAlert` after the attach control; neither raises a toast. Focus is never dropped to the page:
  `useFocusRescue` (in `AgentChat.tsx`) moves it to the composer when an answered approval card or a Retry goes, to
  Show workspace when Hide hides the pane, and into the pane's selected tab when Show workspace goes; the file input
  says it is off with `aria-disabled` (not the native `disabled`, which dropped focus) and is cleared in place, and
  Remove hands focus to it.
- **Renderers:** blocks, native and tree renderers draw with Astryx `Card`, `Heading`, `Text`, `Badge`, `Button`,
  `Table`, `Slider` and the analytics `Chart` cards; chips use the Astryx `Badge` through the `TONES` mapping; data
  colours are `var(--color-data-categorical-*)` (no `--chart-*` left under `components/agent` outside the sandbox).
  The node names and enums the renderers accept are unchanged.
- **Harness:** `/ui-gallery/agent?state=<state>[&fail=1]` (public; a SERVER component composed as `app/agent/page.tsx`
  is; plain-module fixture data in `components/agent/agentPageFixtureData.ts`; the client stubs in
  `app/ui-gallery/agent/AgentHarnessStubs.tsx` answer the chat, upload and review routes in the browser, so nothing
  reaches a model or a database). States: every `agent-page-*` gallery state plus `agent-page-long` (every message
  kind and renderer family, a 300-character token, a wide table, a long code block), `agent-page-streaming` and
  `agent-page-approval`. Driven by `tests/theme/agent.spec.ts`.
- **`paletteSweep.ts`:** `READING_ALLOWED`'s company-badge ruling (3:1 floor) also names `.native-logo`, the same
  monogram in the trade-off matrix (3.95:1 and 4.24:1 seen).
- **Left behind:** no dictation or Stop control exists in the agent today (`useChat`'s `stop` is unused), so there is
  none to restyle or test; a code view's sandboxed iframe paints its own dark fill (`#1a1f2a`, from
  `lib/agent/surfaces/v3/kitTokens.ts`) and the kit inside the frame still uses `--chart-*` (Task 11's);
  `components/ui/ui.css`'s `.rf-visual-bars` still reads `--chart-stage` (Task 13's).

## Sandbox kit reskin (Task 11)

- **Where the kit's colours come from:** `lib/agent/surfaces/v3/kitTokens.ts` builds the kit's light and dark token blocks from
  `themes/sunny/palette.ts`: `KIT_TOKEN_SOURCES` (a token and the palette entry it is, in both modes; `--accent` is `link`,
  the primary fill `main` on `onMain`, `--border-strong` the palette's `fieldBorder`, the `--chart-*` tokens the categorical
  data colours in `components/analytics/chartColors.ts`'s pairing), `KIT_TOKEN_DERIVED` (the focus halo and the popup
  shadow: a palette entry's channels at an alpha) and `KIT_LITERAL_TOKENS` (type sizes, spacing, radii, targets, motion; no
  colour). Each of the 55 names (the brief says 56; the list had 55) is in exactly one. `kit.test.ts` holds it.
- **How theme values reach the frame:** both blocks ship inside `KIT_CSS` (`:root` for light, `:root[data-theme="dark"]` for
  dark); the host sends the page's resolved mode (`useTheme().mode`) in `init`, then a `{ type: "theme", theme }` message
  when it changes, and the kit sets `data-theme`. Nothing is read from the page's CSS, and the document's own fill is the
  palette surface, so the frame's dark fill is the Aubergine surface (it was the literal `#1a1f2a`).
- **Shapes:** every control (`jb-button`, `jb-field`, `jb-select`, `jb-toggle`, `jb-segmented`, `jb-tabs`, the chart picks, the
  table's "more") is a pill at 44px; `--radius-card` is 18px and a card is flat; `jb-badge` is a pill but not 44px (it is a
  label, not a control, and the theme keeps badges at one line's height). Selected, checked and progress states (slider,
  switch, meter, timeline dot, tab underline) take the interaction colour (`--focus-ring`), never the marigold fill. The
  focus ring is the outline alone (Astryx has no halo).
- **Host:** `components/agent/sandbox/SandboxFrame.tsx` is on Astryx `Card`, `HStack`, `Text` and `Button`; its hooks are
  `data-sandbox-*` attributes (holder, frame, requests, request, ask, ask text), no `rf-` class. A disabled ask Send is
  `aria-disabled` (Astryx keeps it focusable), not the native `disabled`.
- **Surviving CSS (Astryx tokens only):** `components/agent/sandbox/sandbox-layout.css`: the imperative iframe's own box (it is
  created with `document.createElement`, so no prop can style it) and the ask text's dashed outline and anywhere-wrapping.
  `sandbox.css` and its `@import` in `app/globals.css` are gone; its rule for an expanded view's frame is not carried, since
  no view is expanded any more (`ViewFrame` passes `expanded: false`).
- **CSP `webrtc` console error:** left, and justified: the frame's policy string (`document.ts`, frozen) carries
  `webrtc 'block'`, which this Chromium reports as "Unrecognized Content-Security-Policy directive 'webrtc'." `tests/theme/agent.spec.ts`
  now lets through exactly that text, and fails if it comes from a page with fewer than half as many code views.
