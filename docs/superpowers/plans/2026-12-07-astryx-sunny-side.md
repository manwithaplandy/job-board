# Astryx and the Sunny side identity: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the dashboard's hand-written UI layer with Astryx components styled by one custom theme (Sunny side in light, Aubergine in dark), in a single branch and a single PR.

**Architecture:** One palette module is the source of every colour. An Astryx theme built from it is committed as a stylesheet. Screens are migrated one surface at a time inside the branch, each behind a scanner ratchet that forbids the old system in directories already migrated; the last tasks delete the old system, rewrite the guardrails and regenerate every screenshot. The sandboxed agent kit keeps its own vocabulary and takes its values from the same palette.

**Tech Stack:** Next.js 16 App Router, React 19.3, `@astryxdesign/core` 0.7.20 with `@astryxdesign/theme-neutral` and `@astryxdesign/cli`, `lucide-react`, `next/font` (Outfit), vitest with jsdom, Playwright 1.64.1.

**Spec:** [`docs/superpowers/specs/2026-12-07-astryx-sunny-side-design.md`](../specs/2026-12-07-astryx-sunny-side-design.md), with the visual reference beside it. Read both before any task.

## Global Constraints

- All paths are under `dashboard/` unless they start with `docs/` or `.github/`. Run every command from `dashboard/` with `PATH=$HOME/.nvm/versions/node/v26.14.0/bin:$PATH` (Node 26). A fresh worktree needs `npm ci` first.
- Pin exactly (`npm install -E`): `@astryxdesign/core@0.7.20`, `@astryxdesign/theme-neutral@0.7.20`, `@stylexjs/stylex` (the version npm resolves for the peer range `^0.19.0`), `lucide-react`; dev: `@astryxdesign/cli@0.7.20`.
- Never rewrite a commit. No amend, rebase or force-push. Bring `main` in with `git merge origin/main`.
- Do not edit anything under `.github/workflows/`. A workflow edit turns the PR into a `pipeline-change`.
- No database change, no migration.
- Colour literals (hex, `rgb()`, `hsl()`, `oklch()` with fixed numbers) may appear only in `themes/sunny/palette.ts`, `lib/rolefit/fit.ts` (the existing score scale), `lib/rolefit/resumePdf.ts` and `lib/inviteEmail.ts`.
- Every interactive control is at least 44px tall and wide at every pointer type. Fix a short control in the theme, never with per-page CSS.
- In light mode marigold (`#f5b83d`) is a fill only: never text, an icon or an outline.
- **Frozen model-facing contract.** Do not change: the class, element and token names in `lib/agent/context.ts`; anything under `lib/agent/evals/fixtures/`; `lib/agent/evals/measures.ts`; the enums and node names in `lib/agent/surfaces/v2/tree.ts`, `lib/agent/surfaces/v1/blocks.ts`, `lib/agent/surfaces/native/schema.ts` and `lib/agent/workspace/schema.ts`; the content-security policy string in `lib/agent/surfaces/v3/document.ts`.
- Fit scores keep the scale in `lib/rolefit/fit.ts` and the label "92 fit". No bands, no new wording. No copy changes anywhere unless a component swap forces one.
- Screens keep their current layout, content and behaviour. This is a new look, not a restructure.

## Live check after every task

Decided (Andrew, 2026-12-07): "after each area, a separate subagent reviews and tests it with a live browser test to make sure everything is functional."

After a task's commit and before the next task starts, a subagent that did not write the task:

- starts the app (`npm run dev`) and opens, in a real browser, every route and gallery state the task touched, in light and dark, at 1440 and 390 wide;
- uses everything the task changed: clicks each button and link, types into and submits each form, opens and closes each menu, dialog and toast, switches tabs, and walks the tab order with the keyboard to see the focus ring;
- watches the browser console and the dev server log for errors and hydration warnings;
- reads the task's diff against the spec, the Global Constraints and the task's own steps;
- reports each failure with the route, the mode, what was done, what happened and a screenshot.

Failures are fixed in a new commit and the check is rerun. A task is not done until its check passes.

Local sign-in does not work (the local environment has no real auth key), so locally the check covers public pages and the gallery states under `/ui-gallery/states/`, which render the production components with fixed data. Signed-in pages with no gallery state are listed in the report as "not checked live" and are covered on the preview in Task 14.

## Review Focus

Failure modes the spec implies that no task's own tests would otherwise exercise, most likely first. Each has a test in the task named.

1. **Forms that post to server actions.** Astryx inputs are controlled and its selector is not a native `<select>`. Every migrated form must still submit each value under the same `name`. Tested in Tasks 1, 4 and 5.
2. **Agent surfaces stored before the change.** Saved v1, v2 and native surfaces must still render. Tested in Task 10.
3. **Long content at 390px.** A long job title, company name or button label inside pill-shaped controls must wrap or truncate, not overflow or clip. Tested in Task 12.
4. **Theme choice edge cases.** A missing or garbage cookie, "System" on a dark OS, and switching mode while a sandbox frame is open. Tested in Tasks 2 and 11.
5. **Focus visibility.** The focus ring must be present and reach 3:1 on every control type in both modes, including on the main fill and inside a selected card. Tested in Tasks 1 and 2.

---

## File structure

Created:

| File | Responsibility |
|---|---|
| `themes/sunny/palette.ts` | Every colour as a `[light, dark]` pair. The only place brand colours are written. |
| `themes/sunny/sunnyTheme.ts` | `defineTheme` source: tokens, type, radius, sizes, component overrides, local tokens. |
| `themes/sunny/built/*` | Output of `astryx theme build`, committed. |
| `app/providers.tsx` | Client wrapper: Astryx `Theme`, `LinkProvider`, the theme-choice context, toasts. |
| `lib/theme/contrast.ts` | `contrast(a, b)` WCAG ratio, used by tests. |
| `components/ui/useAppToast.ts` | The one toast interface the app calls. |
| `app/ui-gallery/theme-proof/page.tsx` | One of every control, for the theme contract spec. |
| `tests/theme/theme-contract.spec.ts`, `playwright.theme.config.ts` | Computed-style checks in both modes. No screenshots, so it runs on macOS. |
| `docs/superpowers/plans/2026-12-07-astryx-sunny-side-proof.md` | Task 1's findings, read by later tasks. |

Rewritten in place: `app/globals.css`, `app/layout.tsx`, `lib/theme.ts`, `components/theme/*`, `components/shell/*`, `lib/uiContract.ts`, `tests/visual/runtime-contracts.ts`, `lib/agent/surfaces/v3/kitTokens.ts`, `docs/ui-contracts.md`.

Deleted by the end: `components/ui/{Button,Action,Chip,FormControls,Icon,Panel}.tsx`, the primitive exports of `components/ui/Navigation.tsx`, all twelve hand-written stylesheets (unless Task 13 records a layout rule that must survive), `lib/theme.script.test.ts`, the `sonner` and (if the proof allows) `react-markdown`/`remark-gfm` dependencies.

`components/ui/` keeps only app composites built from Astryx parts: `PageHeader`, `FormActions`, `BackLink`, `SubmitButton`, `Alert`, `EmptyState`, `LoadingState`, `ErrorState`, `EntryShell`, `ReadingShell`, `VisualStateFixture`, `useAppToast`.

## Mapping reference

Every surface task uses these. Where Task 1's proof file disagrees, the proof file wins.

**Components**

| Old | New |
|---|---|
| `Button` `variant="primary\|secondary\|ghost\|destructive"` | Astryx `Button` with the same variant; text moves from children to `label`; `loading` → `isLoading`; `disabled` → `isDisabled` |
| `Button variant="outline"`, `"danger"` | `variant="secondary"`, `variant="destructive"` |
| `Button variant="text-link"`, `BackLink` | Astryx `Link` (or `Button variant="ghost"` when it is not navigation) |
| `ButtonLink` | Astryx `Button` with `href` |
| `IconButton` | Astryx `IconButton` (`label` and `icon` required) |
| `Badge tone=…`, `Chip` | Astryx `Badge`; `danger` → `error`; `accent` → the soft-highlight variant the theme defines |
| `Card`, `Panel` | Astryx `Card` |
| `TextField`, `TextArea` | Astryx `TextInput`, `TextArea` (controlled; keep `name`) |
| `SelectField` | Astryx `Selector` |
| `FileUpload` | Astryx `FileInput` |
| `Tabs`, `TabList` | Astryx `TabList` with `Tab` (`href` for link tabs) |
| `SegmentedControl` | Astryx `SegmentedControl` |
| `Icon name=…` | Astryx `Icon` with a `lucide-react` component |
| `toast(…)` from `sonner` | `useAppToast()` |

**Icons** (`lucide-react` export; use the installed version's spelling): `alert-triangle`, `warning` → `TriangleAlert`; `arrow-left` → `ArrowLeft`; `arrow-right` → `ArrowRight`; `check` → `Check`; `check-circle` → `CircleCheck`; `chevron-down/right/up` → `ChevronDown/Right/Up`; `close` → `X`; `copy` → `Copy`; `download` → `Download`; `edit` → `Pencil`; `git-branch` → `GitBranch`; `layers` → `Layers`; `menu` → `Menu`; `panel-right` → `PanelRight`; `plus` → `Plus`; `refresh` → `RefreshCw`; `search` → `Search`; `sliders` → `SlidersHorizontal`; `sparkle` → `Sparkle`; `sparkles` → `Sparkles`; `star` → `Star`; `upload` → `Upload`.

**Tokens** (`LEGACY_TOKENS` in Task 2 is the left column)

| Legacy | Astryx |
|---|---|
| `--bg-page`, `--bg-surface`, `--bg-muted` | `--color-background-body`, `--color-background-surface` (cards: `-card`), `--color-background-muted` |
| `--border`, `--border-strong` | `--color-border`, `--color-border-emphasized` (controls: `--color-border-control`) |
| `--text-primary`, `--text-secondary`, `--text-muted` | `--color-text-primary`, `--color-text-secondary`, `--color-text-secondary` |
| `--accent`, `--accent-hover` (as text) | `--color-text-accent` |
| `--accent-solid`, `--text-on-accent`, `--accent-bg` | `--color-accent`, `--color-on-accent`, `--color-accent-muted` |
| `--success`, `--warning`, `--danger` and their `-bg`, `-border` | `--color-text-{success,warning,error}`, `--color-{…}-muted`, `--color-border-{…}` |
| `--focus-ring`, `--focus-halo` | `--focus-outline-color` |
| `--space-N` | `--spacing-N` |
| `--radius-card`, `--radius-control`, `--radius-badge` | `--radius-container`, `--radius-element`, `--radius-full` |
| `--control-height*`, `--target-size` | `--size-element-md` (`-lg` for the large size) |
| `--chart-*` | `--color-data-categorical-*` |
| `--elevation-card`, `--shadow-*` | none on cards; `--shadow-med` / `--shadow-high` on floating layers |
| `--font-size-*` | the matching `--text-*-size` |

App-only families keep their names as theme local tokens: `--logo-1` to `--logo-16`, `--status-{ok,warn,running,failed,stale}`, `--status-running-*`, `--status-failed-*`, `--fit-tint-l`, `--fit-tint-vivid-l`, `--fit-tint-border-l`, `--content-*`, and two new ones for the logo mark, `--logo-disc` and `--logo-centre`.

## Surface procedure

Tasks 4 to 10 and 12 each migrate a set of directories and follow these steps. A task lists only its directories, its stylesheet and anything special.

- [ ] **S1. Make the surface's tests independent of class names.** In every `*.test.tsx` listed, replace assertions on `rf-`/`app-`/`settings-` class names and `container.querySelector(".…")` lookups with `getByRole`, `getByLabelText` and `getByText`. Do not change what is being asserted.
- [ ] **S2. Run them against the old code.** `npm test -- <the task's directories>`. Expected: PASS. A test that fails here was testing a class name, not behaviour; fix the test, not the component.
- [ ] **S3. Turn the ratchet.** Add the task's directories to `MIGRATED_ROOTS` in `lib/uiContract.ts`. Run `npm run test:ui-contract`. Expected: FAIL, listing `legacy-ui` violations in those directories.
- [ ] **S4. Migrate.** Replace components, icons and tokens using the mapping reference. Replace inline `style={{}}` and layout classes with Astryx `Stack`, `HStack`, `VStack`, `Grid`, `Layout` and component props. Data-driven geometry (chart sizes, the fit ring, virtual-list offsets) may stay inline. Remove the task's stylesheet and its `@import` from `app/globals.css`; if a layout rule cannot be expressed with Astryx parts, move it to a `.css` file beside the component, using Astryx tokens only, and note it in the proof file under "Surviving CSS".
- [ ] **S5. Verify.** `npm test -- <directories>`, `npm run test:ui-contract`, `npm run typecheck`, `npm run lint`. Expected: all PASS.
- [ ] **S6. Look.** `npm run dev`, open each of the task's routes in light and dark at 1440 and 390 wide, and compare with the reference: page and card colours, pill controls, 18px cards, one main-fill action per view.
- [ ] **S7. Commit.** One commit per task: `feat(ui): move <surface> to Astryx`.

---

### Task 1: Proof (gate)

Everything marked [Unverified] in the spec is settled here. **If any step cannot be made to pass, stop and report to Andrew; do not start Task 2.**

**Files:**
- Create: `themes/sunny/palette.ts`, `themes/sunny/sunnyTheme.ts`, `themes/sunny/built/*`, `app/providers.tsx`, `app/ui-gallery/theme-proof/page.tsx`, `tests/theme/theme-contract.spec.ts`, `playwright.theme.config.ts`, `docs/superpowers/plans/2026-12-07-astryx-sunny-side-proof.md`
- Modify: `package.json`, `app/layout.tsx`, `app/globals.css`, `next.config.mjs`, `tests/visual/routes.ts`

**Interfaces:**
- Produces: `palette` (`themes/sunny/palette.ts`), an object of `readonly [light: string, dark: string]` pairs with at least the keys `page`, `surface`, `field`, `muted`, `border`, `controlBorder`, `text`, `textSecondary`, `main`, `onMain`, `soft`, `link`, `focus`, `logoDisc`, `logoCentre`.
- Produces: `sunnyTheme` exported from `themes/sunny/built/sunnyTheme` and `themes/sunny/built/sunnyTheme.css`.
- Produces: `Providers({ initialChoice, children }: { initialChoice: ThemeChoice; children: React.ReactNode })` in `app/providers.tsx`.
- Produces: npm scripts `astryx`, `theme:build`, `theme:check`, `test:theme`.
- Produces: the proof file, with these headings filled in: "Theme build", "Toggle", "Override keys", "Forms", "Toast", "Markdown", "Short controls", "Surviving CSS".

- [ ] **Step 1: Install and add scripts.** Install the pinned packages. Add to `package.json`:

```json
"astryx": "node node_modules/@astryxdesign/cli/clients/cli/bin/astryx.mjs",
"theme:build": "npm run astryx -- theme build themes/sunny/sunnyTheme.ts --out themes/sunny/built",
"theme:check": "npm run astryx -- theme build themes/sunny/sunnyTheme.ts --out themes/sunny/built --check",
"test:theme": "next build && PLAYWRIGHT_NO_COPY_PROMPT=1 playwright test --config playwright.theme.config.ts"
```

Add `experimental: { optimizePackageImports: ["@astryxdesign/core"] }` to `next.config.mjs`.

- [ ] **Step 2: Write the palette** with the spec's starting values:

```ts
export const palette = {
  page: ["#fff8e8", "#1f1431"], surface: ["#ffffff", "#2c1d42"], field: ["#ffffff", "#251839"],
  muted: ["#f6ecd5", "#3c2b57"], border: ["#efe2c5", "#3c2b57"], controlBorder: ["#d8c79f", "#5f4a86"],
  text: ["#2a2417", "#f7f2fb"], textSecondary: ["#685d45", "#bdb1cf"],
  main: ["#f5b83d", "#c8a9ff"], onMain: ["#2a2100", "#22123a"], soft: ["#fdebc6", "#43305f"],
  link: ["#6b3f86", "#dcc8ff"], focus: ["#6b3f86", "#c8a9ff"],
  logoDisc: ["#f5b83d", "#f5b83d"], logoCentre: ["#2a2100", "#2a2100"],
} as const satisfies Record<string, readonly [string, string]>;
```

- [ ] **Step 3: Write the minimal theme.** `defineTheme({ name: "sunny", extends: neutralTheme, … })` with: the palette mapped onto `--color-background-*`, `--color-border*`, `--color-text-primary/secondary`, `--color-accent` = `main`, `--color-on-accent` = `onMain`, `--color-accent-muted` = `soft`, `--color-text-accent` and `--color-icon-accent` = `link`, `--focus-outline-color` = `focus`; `--size-element-sm: 44px`, `--size-element-md: 44px`, `--size-element-lg: 48px`; `--radius-container: 18px`; `typography.body` and `.heading` family `var(--font-outfit)`; `components` giving button, icon button, text input, selector, badge, token, tab and segmented control `borderRadius: 'var(--radius-full)'`. Run `npm run theme:build`.

- [ ] **Step 4: Wire the app.** In `app/layout.tsx` load Outfit with `next/font/google` (`weight: ["400","500","600","700"]`, `variable: "--font-outfit"`) and put its variable class on `<html>`. In `app/globals.css` add, above the existing imports, `@astryxdesign/core/reset.css`, `@astryxdesign/core/astryx.css` and `../themes/sunny/built/sunnyTheme.css`. Wrap the body's children in `Providers`. Leave the old theme script and provider in place for now; Task 2 replaces them.

- [ ] **Step 5: Build the proof page** at `/ui-gallery/theme-proof`, public like the other gallery pages, and add it to `tests/visual/routes.ts`. It renders, each with a `data-proof` attribute naming it: primary, secondary, ghost and destructive `Button`; `IconButton`; `Link`; `TextInput`; `TextArea`; `Selector`; `CheckboxInput` (checked); `Switch` (on); `SegmentedControl`; `TabList` with one selected; `SelectableCard` (selected); `Badge`; removable `Token`; `ProgressBar`; a button that shows a toast with an "Undo" action; a `Markdown` block containing a heading, a list, a table, inline code and a link; and a `<form>` with a `TextInput name="title"` and a `Selector name="level"` whose submit handler writes `JSON.stringify(Object.fromEntries(new FormData(form)))` into `[data-proof="form-output"]`.

- [ ] **Step 6: Write the failing theme contract spec.** `playwright.theme.config.ts`: `testDir: "./tests/theme"`, Chromium, `webServer` running `next start` on port 3202. The spec loads `/ui-gallery/theme-proof` once with `colorScheme: "light"` and once with `"dark"` and asserts, with the palette imported for expected values:

```ts
// both modes
expect(await height('[data-proof="button-primary"]')).toBeGreaterThanOrEqual(44);   // and every other control
expect(await css('[data-proof="button-primary"]', "background-color")).toBe(rgb(palette.main[m]));
expect(await css('[data-proof="button-primary"]', "color")).toBe(rgb(palette.onMain[m]));
expect(await css('[data-proof="button-primary"]', "border-radius")).toMatch(/^(9999|[1-9]\d{2,})px/);
expect(await css('[data-proof="link"]', "color")).toBe(rgb(palette.link[m]));
expect(await css("body", "font-family")).toContain("Outfit");
// focus: tab to each control, then
expect(await css(":focus-visible", "outline-color")).toBe(rgb(palette.focus[m]));
expect(parseFloat(await css(":focus-visible", "outline-offset"))).toBeGreaterThanOrEqual(2);   // the ring stands clear of a same-coloured fill
// selected and checked states use the interaction colour, never the main fill, in light
expect(await css('[data-proof="selectable-card"]', "border-color")).toBe(rgb(palette.focus[m]));
// forms
await page.fill('[data-proof="form"] input[name="title"]', "x"); /* choose "senior" in the selector */ await submit();
expect(JSON.parse(await text('[data-proof="form-output"]'))).toEqual({ title: "x", level: "senior" });
// no hydration or console errors in either mode
expect(consoleErrors).toEqual([]);
```

Run `npm run test:theme`. Expected: FAIL on the selected, checked and short-control assertions.

- [ ] **Step 7: Make it pass in the theme.** Run `npm run astryx -- theme targets` and add per-component overrides so that selected cards, focused fields, the selected tab, checked checkboxes, the switch and the progress bar use `focus` in light mode and `main` only where the spec's table says so. Raise any control still under 44px with a theme override. Rebuild and rerun until `npm run test:theme` passes. Record the keys used under "Override keys" and "Short controls".

- [ ] **Step 8: Prove the toggle.** In `app/layout.tsx` read a cookie named `rolefit-theme` with `cookies()`; pass `mode="light"` or `"dark"` to `Theme` when it holds that value, otherwise `mode="system"`. Check by hand with the cookie set to each value and with it absent, on a light and a dark OS setting: the first paint is the right mode, nothing flashes, and the console shows no hydration warning. Record the result under "Toggle". If it cannot be made clean, stop and report.

- [ ] **Step 9: Record the remaining decisions** in the proof file: whether `theme build --out` and `--check` behave as scripted ("Theme build"); whether `TextInput` and `Selector` post under `name`, and the workaround if not ("Forms"); whether an action toast works with Astryx's toast ("Toast": `astryx` or `sonner`); whether Astryx `Markdown` rendered the table, list, code and link correctly ("Markdown": `astryx` or `react-markdown`).

- [ ] **Step 10: Run `npm run astryx -- doctor`.** Expected: no errors. Then `npm run typecheck`, `npm run lint`, `npm test`. Expected: PASS.

- [ ] **Step 11: Commit.** `feat(ui): Astryx, the Sunny side theme and its proof page`

### Task 2: Complete theme, theme plumbing and the ratchet

**Files:**
- Create: `lib/theme/contrast.ts`, `lib/theme/contrast.test.ts`, `lib/theme/palette.test.ts`, `lib/theme/themeBuild.test.ts`, `app/__fixtures__/ui-contract/legacy-ui.tsx`
- Modify: `themes/sunny/palette.ts`, `themes/sunny/sunnyTheme.ts`, `themes/sunny/built/*`, `lib/theme.ts`, `lib/theme.test.ts`, `components/theme/ThemeProvider.tsx` and its test, `components/theme/AppearanceToggle.tsx` and its test, `app/providers.tsx`, `app/layout.tsx`, `lib/uiContract.ts`, `app/ui-contract.test.ts`
- Delete: `lib/theme.script.test.ts`

**Interfaces:**
- Produces: `contrast(a: string, b: string): number` (WCAG 2 ratio of two hex colours).
- Produces: `palette` extended with `success`, `successMuted`, `warning`, `warningMuted`, `error`, `errorMuted`, `fieldBorder`, and six `data1` to `data6` series colours.
- Produces from `lib/theme.ts`: `THEME_COOKIE = "rolefit-theme"`, `type ThemeChoice = "system" | "light" | "dark"`, `parseThemeChoice(raw: unknown): ThemeChoice`, `THEME_COLOR = { light: "#fff8e8", dark: "#1f1431" }`. `THEME_STORAGE_KEY`, `THEME_INIT_SCRIPT` and `resolveTheme` are removed.
- Produces from `components/theme/ThemeProvider.tsx`: `useThemeChoice(): { choice: ThemeChoice; setChoice(c: ThemeChoice): void }`. The resolved mode comes from Astryx's `useTheme().mode`.
- Produces from `lib/uiContract.ts`: `MIGRATED_ROOTS: string[]` (starts as `["themes", "app/ui-gallery/theme-proof"]`), `LEGACY_TOKENS: string[]`, and a new violation code `"legacy-ui"`.

- [ ] **Step 1: Write the failing contrast test** over the palette, for each mode `m`:

```ts
for (const bg of [palette.page[m], palette.surface[m], palette.muted[m]]) {
  expect(contrast(palette.text[m], bg)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(palette.textSecondary[m], bg)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(palette.link[m], bg)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(palette.focus[m], bg)).toBeGreaterThanOrEqual(3);
}
expect(contrast(palette.onMain[m], palette.main[m])).toBeGreaterThanOrEqual(4.5);
expect(contrast(palette.fieldBorder[m], palette.field[m])).toBeGreaterThanOrEqual(3);
expect(contrast(palette.fieldBorder[m], palette.page[m])).toBeGreaterThanOrEqual(3);
for (const s of ["success", "warning", "error"] as const)
  expect(contrast(palette[s][m], palette[`${s}Muted`][m])).toBeGreaterThanOrEqual(4.5);
```

and `palette.test.ts`: `palette.link.light` and `palette.focus.light` are not `palette.main.light`; `palette.warning` is not within 25 degrees of hue of `palette.main` in light mode; `contrast("#000000", "#ffffff")` is `21`. Run: FAIL (`contrast` undefined, keys missing).

- [ ] **Step 2: Implement `contrast` and extend the palette.** `fieldBorder` is new and darker than `controlBorder` (the spec's 3:1 rule for inputs, checkboxes and switches). Warning is orange-leaning. Pick values that pass Step 1 and still match the reference by eye.

- [ ] **Step 3: Complete the theme.** Map the status colours onto Astryx's `--color-{success,warning,error}*` families and make `info` neutral (muted surface, no hue); map `data1`–`data6` onto six `--color-data-categorical-*` tokens; set `--color-border-control` from `fieldBorder`; add a soft-highlight badge variant; declare the app-only local tokens listed in the mapping reference, with the sixteen logo colours unchanged and the three fit-tint lightness values retuned so score chips read on the aubergine surface; make cards flat (no shadow); give spinners and indicator dots the interaction colour (`focus`); set chat bubbles to 20px corners with one 6px corner. Rebuild.

- [ ] **Step 4: Add `lib/theme/themeBuild.test.ts`:** spawns `npm run theme:check` and expects exit code 0, so a stale build fails `npm test`.

- [ ] **Step 5: Write the failing theme-plumbing tests.** In `lib/theme.test.ts`: `parseThemeChoice` returns the value for `"light"`, `"dark"`, `"system"` and returns `"system"` for `undefined`, `""`, `"DARK"`, `"banana"`, `42` and `null`. In `ThemeProvider.test.tsx`: `setChoice("dark")` writes `document.cookie` containing `rolefit-theme=dark` and re-renders consumers with `choice === "dark"`; an `initialChoice` of `"system"` writes no forced mode. In `AppearanceToggle.test.tsx`: three options, queried by role, with the current one checked. Run: FAIL.

- [ ] **Step 6: Replace the plumbing.** Rewrite `lib/theme.ts`. `app/layout.tsx` reads the cookie, renders `<html data-theme=…>` only for a forced mode, renders `theme-color` as one tag for a forced mode or two `media="(prefers-color-scheme: …)"` tags for System, and passes `initialChoice` to `Providers`. Delete the inline script. `ThemeProvider` holds the choice, writes the cookie (`Max-Age` one year, `Path=/`, `SameSite=Lax`) and feeds `mode` to `Theme`. Rebuild `AppearanceToggle` on Astryx `SegmentedControl`. Run Step 5's tests: PASS.

- [ ] **Step 7: Write the failing ratchet test** in `app/ui-contract.test.ts`, with the fixture `legacy-ui.tsx` containing an `rf-button` class, a `var(--bg-surface)` and an import of `@/components/ui/Button`:

```ts
expect(auditFixtureFile("app/__fixtures__/ui-contract/legacy-ui.tsx").map((v) => v.code)).toEqual(["legacy-ui", "legacy-ui", "legacy-ui"]);
expect(auditSource("components/unmigrated/X.tsx", `export const X = () => <div className="rf-card" />`, false).map((v) => v.code)).not.toContain("legacy-ui");
expect(auditSource("themes/x.tsx", `export const X = () => <div className="rf-card" />`, false).map((v) => v.code)).toContain("legacy-ui");
```

- [ ] **Step 8: Implement the rule.** Under any root in `MIGRATED_ROOTS`, report `legacy-ui` for: a class token starting `rf-`, `app-shell` or `settings-`; `var(--<name>)` for a name in `LEGACY_TOKENS`; an import of `sonner` or of `@/components/ui/{Button,Action,Chip,FormControls,Icon,Panel}`; an import of `Tabs`, `SegmentedControl` or `TabList` from `@/components/ui/Navigation`. Run `npm run test:ui-contract`: PASS.

- [ ] **Step 9: `npm run test:theme`, `npm test`, `npm run typecheck`, `npm run lint`.** Expected: PASS. Commit: `feat(ui): complete the Sunny side theme, cookie-driven mode and the migration ratchet`

### Task 3: Shell, toasts and shared composites

**Files:**
- Create: `components/ui/useAppToast.ts`, `components/ui/useAppToast.test.tsx`
- Modify: `components/shell/{AppShell,AppHeader,AppNavMenu,ProfileSectionNav}.tsx` and tests, `components/ui/{Navigation,SystemStates,SubmitButton,VisualStateFixture}.tsx` and tests, `components/SupportLink.tsx`, `components/generation/GenerationToastProvider.tsx` and its test, `app/providers.tsx`, `app/error.tsx`
- Delete: `components/shell/shell.css`

**Interfaces:**
- Produces: `useAppToast(): { info(body: string, action?: { label: string; onAction(): void }): void; error(body: string): void }`, backed by whichever library the proof file's "Toast" heading names.
- Produces: `AppShell({ header, children, className })`, unchanged signature, still rendering `data-testid="app-shell"`, now on Astryx `AppShell` with `TopNav` and `MobileNav`. The logo mark is a disc filled `var(--logo-disc)` with a centre `var(--logo-centre)` (local tokens from `palette.logoDisc` and `palette.logoCentre`).
- Produces: the composites listed under "File structure", same export names and props as today, built from Astryx parts. `Alert` maps to Astryx `Banner`; `EmptyState` to Astryx `EmptyState`; `LoadingState` to `Spinner` with text.

Follow the surface procedure with roots `components/shell`, `components/generation`, `components/ui/SystemStates.tsx`, `components/ui/SubmitButton.tsx`, `components/SupportLink.tsx`. `components/ui/Navigation.tsx` is migrated for its composite exports (`BackLink`, `PageHeader`, `FormActions`) but is not added to `MIGRATED_ROOTS`, because its old `Tabs`, `SegmentedControl` and `TabList` must keep working until Task 13 removes them. Additional steps:

- [ ] **Before S3:** write `useAppToast.test.tsx`: `info("Saved", { label: "Undo", onAction })` shows text "Saved" and a button named "Undo" that calls `onAction` once when clicked; `error("Failed")` renders with `role="alert"`. Run: FAIL. Implement. Run: PASS.
- [ ] **In S1:** add to `AppShell.test.tsx` that the current route's nav item has `aria-current="page"` and that the mobile nav opens from a button named "Menu".
- [ ] **In S4:** `SubmitButton` keeps using `useFormStatus` and passes `isLoading` while pending.

### Task 4: Entry and reading pages

Roots: `app/login`, `app/signup`, `app/reset-password`, `app/onboarding`, `app/privacy`, `app/terms`, `app/feedback`, `components/feedback`, `components/OnboardingForm.tsx`, `components/LocationPicker.tsx`. Stylesheet: none of its own.

Follow the surface procedure. Additional steps:

- [ ] **In S1 (Review Focus 1):** for the login, signup, reset, onboarding and feedback forms, add a test that fills every field by label, submits, and asserts the `FormData` the action receives has exactly the keys it has today. Read the keys from the current server actions in `app/actions/` before migrating.
- [ ] **In S4:** `LocationPicker` moves to Astryx `Typeahead`; privacy and terms render through `ReadingShell` with Astryx `Heading` and `Text`, since the reset removes browser-default margins and list styles.

### Task 5: Profile, account and billing

Roots: `app/profile`, `components/profile`, `components/account`, `components/billing`, `app/billing`, `components/ModelPicker.tsx`, `components/ReasoningEffortSelect.tsx`. Stylesheet: `app/profile/profile-settings.css` (and its import in `app/profile/layout.tsx`).

Follow the surface procedure. Additional step:

- [ ] **In S1 (Review Focus 1):** the same `FormData`-keys test as Task 4 for every profile, account and billing form, plus one test that a save-status message ("Saved", an error) is announced with `role="status"` or `role="alert"`.

### Task 6: Board, list side

Roots: `app/board`, `app/page.tsx`, and in `components/rolefit`: `RolefitBoard`, `Header`, `SlimHeader`, `FilterBar`, `PayRangeSlider`, `JobList`, `JobCard`, `AccountMenu`, `InviteModal`, `ProfileModal`, `UpsellNotice`, `VisualBoardState`. Stylesheet: the list-side rules of `components/rolefit/board.css`.

Follow the surface procedure. Specifics:

- `JobCard` becomes an Astryx `SelectableCard`; the fit badge keeps `fitColor(fit)` from `lib/rolefit/fit.ts` for its background and text and still reads "92". The company badge is a circle using `--logo-N`.
- `FilterBar` menus become Astryx `DropdownMenu`/`Popover`; `PayRangeSlider` becomes Astryx `Slider`; `InviteModal` and `ProfileModal` become Astryx `Dialog`.
- `JobList` keeps `@tanstack/react-virtual`; its row offsets stay inline.
- [ ] **In S1:** add to `JobCard.test.tsx` that a card for a fit of 74 has an accessible name containing "74" and that the selected card has `aria-checked="true"` or `aria-selected="true"`.

### Task 7: Board, detail side

Roots in `components/rolefit`: `JobDetail`, `ReviewPanel`, `ReviewNowPanel`, `ApplicationPanel`, `ResumePanel`, `ResumeScorePanel`, `ResumeUploadField`, `CoverLetterEditor`, `GenerationInstructions`, `DetailErrorBoundary`. After this task add the whole of `components/rolefit` to `MIGRATED_ROOTS` and delete `components/rolefit/board.css`.

Follow the surface procedure. Specifics:

- The fit ring keeps its SVG, its `data-fit-score-ring` attribute and `fitColor(fit).strong` for the stroke.
- Sub-score bars become Astryx `ProgressBar`. "Reject" is `variant="destructive"`; the one main-fill button in the detail view is the application action.
- `GenerationInstructions` becomes Astryx `Collapsible`.
- These files hold most of the 427 inline styles. Expect the bulk of the layout work here.

### Task 8: Workspaces and companies

Roots: `components/workspaces`, `components/companies`, `app/shortlist`, `app/applications`, `app/documents`, `app/looking-for`, `app/companies`. Stylesheet: `components/workspaces/workspaces.css`.

Follow the surface procedure. `fitLabel` in `components/workspaces/ShortlistRowCard.tsx` keeps returning "92 fit". Undo toasts go through `useAppToast().info(body, { label: "Undo", … })`.

### Task 9: Analytics and admin

Roots: `components/analytics`, `components/admin`, `app/analytics`, `app/admin`. Stylesheet: `components/secondary-surfaces.css`.

Follow the surface procedure. Specifics:

- recharts stays. Series colours become `var(--color-data-categorical-*)`; axis and grid colours become `var(--color-text-secondary)` and `var(--color-border)`. `components/analytics/Chart.tsx` keeps its `data-ui-visual="data-viz"` wrapper.
- Tables become Astryx `Table`. The compact density of these two route families is set once per page with Astryx `SizeProvider`/`density`, replacing `rf-secondary-density--compact`. Rows stay at least 44px tall where they are interactive.
- [ ] **In S1:** add to the chart test that six series render with six distinct `fill`/`stroke` values.

### Task 10: Agent chat and generated-UI renderers

Roots: `app/agent`, all of `components/agent` except `components/agent/sandbox`. Stylesheets: `components/agent/agent.css`, `workspace/workspace.css`, `blocks/blocks.css`, `native/native.css`, `tree/tree.css`.

Follow the surface procedure. Specifics:

- The chat uses Astryx `ChatLayout`, `ChatMessageList`, `ChatMessage`, `ChatComposer` and `ChatToolCalls`, driven by the existing `useChat` state. Upload, dictation, stop, the conversation list and the workspace pane behave as today.
- `AgentMarkdown.tsx` uses Astryx `Markdown` or keeps `react-markdown`, as the proof file's "Markdown" heading says.
- Renderers in `blocks`, `native`, `tree` and `workspace` map the model's node names onto Astryx components. The names and enums are frozen (Global Constraints). `TONES` values map as `Badge` does; `BUTTON_VARIANTS` map one to one; `GAPS` 1–4 map to `--spacing-1` to `--spacing-4`.
- [ ] **In S1 (Review Focus 2):** add a test that renders every fixture under `lib/agent/evals/fixtures/surfaces/` named `v1-*` and `v2-*`, and every file in `lib/agent/workspace/__fixtures__/`, through its renderer and asserts no throw, no "unknown node" fallback, and that each fixture's first heading text is in the document.
- [ ] **In S5:** also run `npm test -- lib/agent`. Expected: PASS with no fixture file changed (`git status lib/agent/evals/fixtures` is clean).

### Task 11: Sandbox kit reskin

**Files:**
- Modify: `lib/agent/surfaces/v3/kitTokens.ts`, `lib/agent/surfaces/v3/kit.ts` (the `KIT_CSS` shape and size rules only), `lib/agent/surfaces/v3/kit.test.ts`, `lib/agent/surfaces/v3/themeTokens.ts`, `components/agent/sandbox/SandboxFrame.tsx` and its tests
- Delete: `components/agent/sandbox/sandbox.css`

**Interfaces:**
- Consumes: `palette` (Task 2), Astryx `useTheme().mode`.
- Produces: `KIT_TOKEN_SOURCES: Record<string, keyof typeof palette>` in `kitTokens.ts`, one entry per kit token name; the kit's light and dark token objects are derived from it.

- [ ] **Step 1: Rewrite the parity test to fail.** Replace the comparison with `app/globals.css` by: every kit token name has an entry in `KIT_TOKEN_SOURCES`; for each, the kit's light value equals `palette[source][0]` and its dark value equals `palette[source][1]`; `--accent` maps to `link`; the set of kit token **names** equals the set before this change (snapshot the 56 names into the test). Run: FAIL.
- [ ] **Step 2: Derive the tokens.** Build the two token objects from `KIT_TOKEN_SOURCES`. Kit names with no palette counterpart (spacing, radius) keep literal values in one clearly marked block.
- [ ] **Step 3: Reshape `KIT_CSS`.** `jb-button`, `jb-field`, `jb-select`, `jb-toggle`, `jb-segmented`, `jb-tabs`, `jb-badge`: fully rounded, 44px minimum height. `jb-card`: 18px corners, flat. The primary `jb-button` uses `main` with `onMain`. The font stack is unchanged (system fonts).
- [ ] **Step 4 (Review Focus 4): make the mode message follow Astryx.** `SandboxFrame` posts `{ type: "theme", theme }` when `useTheme().mode` changes, instead of observing `data-theme`. Add a test: render the frame under a provider in light, switch the provider to dark, expect exactly one posted message with `theme: "dark"`; with the choice on System, a change of the mocked OS preference posts one message.
- [ ] **Step 5: Verify.** `npm test -- lib/agent components/agent/sandbox`: PASS, including the unchanged `lib/agent/context.test.ts`. `git diff --stat lib/agent/context.ts lib/agent/surfaces/v3/document.ts lib/agent/evals` prints nothing. Then `npm run test:sandbox` and `npm run test:render-smoke` (the whole suites; they cannot be narrowed): PASS.
- [ ] **Step 6: Commit.** `feat(ui): reskin the sandbox kit from the shared palette`

### Task 12: UI gallery, long-content fixture and the invite email

Roots: `app/ui-gallery`, `app/__fixtures__` (the scanner's intentionally bad fixtures stay bad; only their wrappers migrate), `components/agent/AgentPageFixture.tsx`.

Follow the surface procedure. Additional steps:

- [ ] **(Review Focus 3) Add a gallery state `long-content`** to `app/ui-gallery/states/[state]` and to `tests/visual/routes.ts`: a job card and job detail for the title "Principal Staff Software Engineer, Developer Infrastructure and Build Systems (Platform)", the company "Consolidated International Holdings Group", and a primary button labelled "Generate a tailored résumé and cover letter". Add a jsdom test that the state renders those three strings.
- [ ] **Recolour `lib/inviteEmail.ts`.** Write the failing test first: the HTML contains `#fff8e8`, `#f5b83d` and `#2a2100`, contains none of `#3a6bcc`, `#f4f6fa`, `#12161e`, and its dark-mode block contains `#1f1431` and `#c8a9ff`. Email clients cannot read CSS variables, so the hex values are written out, copied from the palette.

### Task 13: Delete the old system and rewrite the guardrails

**Files:**
- Delete: `components/ui/{Button,Action,Chip,FormControls,Icon,Panel}.tsx` and their tests, `components/ui/ui.css`, any stylesheet from the old twelve still present, `app/globals.theme.test.ts`
- Modify: `components/ui/Navigation.tsx` (remove `Tabs`, `SegmentedControl`, `TabList`), `app/globals.css`, `lib/uiContract.ts`, `app/ui-contract.test.ts`, `app/__fixtures__/ui-contract/*`, `app/no-raw-hex.test.ts`, `app/visual-regression-contract.test.ts`, `tests/visual/runtime-contracts.ts`, `package.json`, `docs/ui-contracts.md`, `docs/architecture.md`, `CLAUDE.md` (in `dashboard/`)

- [ ] **Step 1: Make the ratchet global and watch it fail.** Set `MIGRATED_ROOTS` to `["app", "components", "themes"]`. Run `npm run test:ui-contract`. Expected: FAIL only in files no earlier task owned. Migrate those stragglers.
- [ ] **Step 2: Delete** the files listed. Reduce `app/globals.css` to: the three Astryx imports, `body { background: var(--color-background-body); }`, and imports of any stylesheet recorded under "Surviving CSS". Remove every legacy token block. Uninstall `sonner` and, if unused, `react-markdown` and `remark-gfm`.
- [ ] **Step 3: Rewrite the scanner rules, test first.** Keep all ten codes plus `legacy-ui`. For each rule, update its fixture and the assertion that the fixture yields exactly that code, then the rule:
  - `raw-control`: a raw `<button>`, `<input>`, `<select>`, `<textarea>` or `<a role="button">` anywhere outside `app/__fixtures__`. No class-based exemptions remain.
  - `unapproved-action`: an `<a>` or `next/link` `Link` styled as a control; navigation uses Astryx `Link` or `Button href`.
  - `raw-theme-value`: a colour literal outside the four files named in Global Constraints.
  - `unapproved-svg-icon`: `<svg>` in source outside `data-fit-score-ring` and `data-ui-visual` wrappers.
  - `inline-geometry`: unchanged in meaning. Delete every `GEOMETRY_SCOPES` entry whose function no longer has inline geometry; the test asserts the list has at most 12 entries.
  - `undersized-target`: a CSS `height`/`min-height` under 44px on an interactive selector in any surviving stylesheet.
  - `missing-shared-shell`, `overflow-risk`, `unicode-control-icon`: unchanged.
  - `undocumented-compact-density`: an Astryx `SizeProvider`/`density` set to compact outside `app/analytics`, `app/admin`, `components/analytics`, `components/admin`.
- [ ] **Step 4: Update the runtime checks** in `tests/visual/runtime-contracts.ts`: the raw-SVG check allows Astryx's icon element instead of `.rf-icon`; the 44px exemptions are re-pointed at the reading and consent content by `data-` attribute, not `rf-` class; the browser-default and overflow checks are unchanged. Update the pinned-attribute assertions in `app/visual-regression-contract.test.ts`.
- [ ] **Step 5: Update `app/no-raw-hex.test.ts`** to the allowlist in Global Constraints.
- [ ] **Step 6: Docs.** Rewrite `docs/ui-contracts.md` for the new rules, the theme files, the rebuild-after-upgrade rule and the icon mapping. In `docs/architecture.md` correct the line that says there are no required checks. Run `npm run astryx -- init` and keep the block it writes into `dashboard/CLAUDE.md`; delete any `AGENTS.md` it or Next creates.
- [ ] **Step 7: Verify.** `grep -rn "rf-" app components --include="*.tsx" --include="*.css"` prints only lines under `app/__fixtures__/ui-contract`. `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:theme`, `npm run build`, `npm run astryx -- doctor`: all PASS.
- [ ] **Step 8: Commit.** `refactor(ui): remove the hand-written UI layer and rewrite the guardrails for Astryx`

### Task 14: Baselines, PR and sign-off

- [ ] **Step 1: Merge `main`.** `git fetch origin && git merge origin/main`. Resolve, rerun Task 13 Step 7.
- [ ] **Step 2: Regenerate the public baselines locally.** `bash scripts/visual-baselines-docker.sh`. The runtime checks run before each comparison; fix any failure in the theme or the component, never by adding an exemption, and rerun. Commit the PNGs: `test(visual): regenerate public baselines for the Sunny side identity`.
- [ ] **Step 3: Run the remaining suites.** `npm run test:sandbox`, `npm run test:render-smoke`. Expected: PASS.
- [ ] **Step 4: Push and open the PR** against `main` (pass the base explicitly). Body: the spec link, the proof file's findings, the sample list below. Confirm the `CI` jobs started.
- [ ] **Step 5: Regenerate the authenticated baselines.** Dispatch the `Visual baselines` workflow from `main` for this branch, scope `authenticated`, with the branch's Vercel Preview URL. Its commit does not start CI: close and reopen the PR afterwards.
- [ ] **Step 6: Measure contrast on real pages.** On the preview, run axe (the render smoke's helper) over login, board, agent and profile in both modes. Expected: no `color-contrast` violations. Fix in the palette, rebuild the theme, repeat Steps 2 and 5 for affected screens.
- [ ] **Step 7: Signed-in live check on the preview.** A separate subagent signs in on the branch's preview and repeats the live check for every route earlier reports listed as "not checked live". The preview uses the production database and Andrew's real account: ask him for credentials through a secret card, say beforehand which actions cannot be undone (a real résumé generation uses a monthly allowance), undo every test write, and confirm the undo.
- [ ] **Step 8: Hand the sample to Andrew.** Light and dark, 1440 and 390: login, onboarding, board default, board selected, agent empty, agent conversation, agent surface, shortlist, profile, analytics, admin invites, and the `long-content` state. He compares them with the reference. Do not merge until he says they match and `Public visual` and `Authenticated visual` are green.
