# Astryx and the Sunny side identity: design

Date: 2026-12-07. Status: approved by Andrew on 2026-12-07, after one builder-check pass. Phase: spec (brainstorm is done; no plan, no code yet).

Grounding: code on branch `t3/astryx-brand-ui` at `2704fd66`; Astryx read from `facebook/astryx` HEAD (npm `@astryxdesign/core` 0.7.20, beta). Nothing was installed or run. The approved look is in [`2026-12-07-astryx-sunny-side-reference.html`](2026-12-07-astryx-sunny-side-reference.html) (open it in a browser).

How to read this doc:

- **Decided (Andrew):** his words or his pick from options shown to him on 2026-12-07.
- **Proposal:** mine. He has not rejected these, but most he has only seen in passing. Section 12 lists the ones most worth checking.
- **Builder's call:** left to whoever plans and builds this.
- **[Unverified]** is a fact about Astryx I read in its source but nobody has run.

---

## 1. Intent

### Why

Decided (Andrew): "It should feel accessible and inviting. Job searching is stressful and frustrating for so many users; I want this website to feel welcoming and simple so people don't get that overwhelmed and frustrated feeling with this website."

He also asked for "a more consistent, modern design with a unique brand identity", built on the Astryx design system.

Today the dashboard is a hand-written system: about 2,800 lines of CSS, `rf-*` classes, shared primitives in `dashboard/components/ui`, and a cool blue-grey palette in Hanken Grotesk. It is tidy but looks like any SaaS tool, and every component is ours to maintain.

### Goals

- G1. One look across every screen, in light and dark, that reads as warm, simple and unmistakably this product.
- G2. One component system. Controls, navigation, dialogs, toasts and the chat come from Astryx, styled by one theme file.
- G3. Accessibility at least as good as today: WCAG AA text contrast, 3:1 for outlines and focus rings, 44px minimum targets, visible focus, nothing conveyed by colour alone.
- G4. The model-facing contracts of the agent's generated UI keep working without retraining prompts or rewriting eval fixtures.

### Non-goals

- Restructuring screens, flows or features. Screens keep their current layout and content. Making individual screens simpler is a later project.
- A copy rewrite. Wording changes only where a component swap forces it.
- The rename. "Rolefit" stays; the rebrand remains parked.
- The résumé PDF (`lib/rolefit/resumePdf.ts`). It is the user's document, not our brand.
- Favicon and social-share images (none exist today).
- Moving charts off recharts. Astryx's chart package has no stable release.
- Any database or pipeline change.

### Anti-goals (failure even if it works)

- It looks like stock Astryx. The neutral theme with a yellow button is not an identity.
- Marigold used as text or thin lines on a light background. It fails contrast.
- So much of the main colour on screen that the main action no longer stands out.
- Dark mode that falls back to grey.
- "Warning" becoming indistinguishable from the brand colour.
- The agent's sandboxed UI or its evals breaking because class or token names changed under them.

---

## 2. The identity

### Decided (Andrew)

- Light mode: **Sunny side.** Warm white page, white cards, marigold buttons with dark text, rounded shapes.
- Dark mode: **Aubergine.** Deep purple page and surfaces.
- Second colour in light mode: **plum**, for links, the selected-card outline and focus rings.
- Main colour in dark mode: **lilac**, not marigold, for buttons, links, the selected-card outline and focus rings. The logo stays marigold in both modes.

He chose Sunny side over five other directions because "I like the bright colors", and asked that dark mode not "lose that feeling". He chose Aubergine over grey, brown, navy, green, teal and wine backgrounds. He then proposed changing the dark-mode main colour, after seeing that marigold buttons, outlines and progress bars made yellow fit scores read as part of the brand, and picked lilac over sky blue and cream.

### Starting values (Proposal, from the approved mockups)

These are the values in the reference file. The builder may tune any of them to meet G3, but the result must still match the reference by eye, with one known exception: input borders (below the table).

| Role | Light | Dark |
|---|---|---|
| Page | `#fff8e8` | `#1f1431` |
| Card and panel surface | `#ffffff` | `#2c1d42` |
| Input background | `#ffffff` | `#251839` |
| Muted fill (chips, avatars) | `#f6ecd5` | `#3c2b57` |
| Border | `#efe2c5` | `#3c2b57` |
| Strong border (inputs, secondary buttons) | `#d8c79f` | `#5f4a86` |
| Text | `#2a2417` | `#f7f2fb` |
| Secondary text | `#685d45` | `#bdb1cf` |
| Main fill (main buttons) | `#f5b83d` | `#c8a9ff` |
| Text on the main fill | `#2a2100` | `#22123a` |
| Soft highlight (current tab, your chat message) | `#fdebc6` | `#43305f` |
| Links | `#6b3f86` | `#dcc8ff` |
| Focus ring and selected outline | `#6b3f86` | `#c8a9ff` |
| Logo mark (disc / centre) | `#f5b83d` / `#2a2100` | `#f5b83d` / `#2a2100` |
| Good-fit chip (background / text) | `#e3efd6` / `#3d5c1f` | `#1f4336` / `#9fe0b8` |

Where 3:1 applies (Proposal). The boundary of a text field, select, checkbox, radio or switch must reach 3:1 against what is behind it, because the border is the only thing that shows where the control is. The reference's strong border does not (about 1.7:1 in light, 2.1:1 in dark), so those borders get darker than the mockup shows. Card borders and secondary-button outlines may stay as soft as the reference, since their content identifies them. Focus rings and selected outlines must reach 3:1 everywhere.

Rules that go with the colours:

- In light mode marigold is a **fill only**: never text, an icon or an outline. In both modes the solid main fill (marigold in light, lilac in dark) is reserved for the main action in a view.
- Plum has no status meaning anywhere in the product, which is why it is safe as the second colour.
- The interaction colour (plum in light, lilac in dark) is the colour of **every interaction state**, not only the three Andrew saw: links, focus rings, selected outlines, checked checkboxes and radios, the current-tab underline, progress bars, spinners and indicator dots. Proposal, by extension of his pick.
- "Info" is neutral: a muted surface with an icon, no hue. The old "accent" badge becomes the soft highlight (the same tint as the current tab).
- Warning moves toward orange so it cannot be confused with the brand, and always carries an icon and words. Success stays green, danger stays red.

### Fit scores

Proposal, inferred: Andrew chose lilac so that the existing score colours would stop clashing, but did not say outright that the scores stay as they are.

- Fit scores keep today's red, yellow, green scale from `lib/rolefit/fit.ts`, and today's label ("92 fit"). No bands, no new wording.
- Its tint-lightness values move into the theme and are retuned for the aubergine surface.
- Known overlaps, shown to Andrew and accepted by this choice: in light mode a score in the low 70s is the same yellow as the main button; a score near 60 is close to the warning colour; a score near 50 is close to the red of "Reject".
- Two alternatives were shown and not taken: one green that fades with the score (he found the steps too hard to tell apart), and signal bars.

### Shape, type and size (Proposal)

- **Typeface:** Outfit for everything, weights 400 to 700, loaded with `next/font`. Headings are 700 with slightly tight tracking. It replaces Hanken Grotesk.
- **Shapes:** buttons, inputs, chips and tabs are fully rounded. Cards have 18px corners. Chat bubbles have 20px corners with one tight corner. Avatars and company badges are circles.
- **Sizes:** 44px minimum height for every control, at every pointer type. Astryx's defaults are 28/32/36px, so the theme sets its size tokens.
- **Depth:** flat. Borders and tints separate surfaces; shadows only on things that float (menus, dialogs, toasts).
- **Logo mark:** a marigold disc with a dark centre in both modes, as in the reference, replacing the blue square.

---

## 3. Approaches

Three were put to Andrew.

1. **Recolour only.** Change colours, font and corner shapes in today's CSS; no Astryx. Cheapest; delivers the look and none of G2.
2. **Theme first, then migrate in stages.** Build the Astryx theme, point today's CSS at its tokens so everything changes colour at once, then swap components group by group. Small reviewable PRs; two systems side by side for a while. This was my recommendation.
3. **Replace everything at once.** One branch that rebuilds every screen on Astryx. Cleanest end state soonest; one very large change in which every screenshot baseline and UI rule changes together.

**Decided (Andrew): approach 3.** "Let's go with 3. yolo." The product has no users, so a single large cut-over risks only our own time.

What follows from that choice: there is no bridge period and no compatibility layer. When the branch merges, the old system is gone.

---

## 4. What "everything" means

In scope, all in `dashboard/`:

- All 33 pages under `app/`, including auth, onboarding, board, agent, the four workspaces, profile, analytics, admin, billing and the UI gallery.
- Everything in `components/`, including the shell, the board, the agent chat and workspace pane, analytics and admin.
- The agent's generated-UI renderers (blocks, native, tree). See section 7 for the sandbox, which is handled differently.
- The invite email's colours (`lib/inviteEmail.ts`), so the first thing an invited person sees matches the product. Proposal.

End state:

- No `rf-*` class remains. `components/ui/ui.css` and the other eleven hand-written stylesheets are deleted or reduced to layout that Astryx's layout components cannot express.
- No legacy token name (`--accent`, `--bg-surface` and so on) remains outside the sandbox kit.
- Any CSS that survives uses Astryx tokens only, has no colour literals, and lives beside the component it styles.
- The 427 inline `style={{}}` uses are replaced by Astryx layout components and props wherever those can express the layout. Data-driven geometry (chart sizes, the fit ring, virtual-list offsets) may stay inline.

---

## 5. The theme

- One custom theme, written with Astryx's `defineTheme`, extending the neutral theme. It is built to a stylesheet with `astryx theme build` and the built files are committed, so first paint is styled on the server and the CLI is not needed at `next build`.
- The theme is the **only** place colour, radius, type and control-size decisions live.
- App-specific colour families that Astryx has no slot for move into the theme as local tokens: the sixteen company-badge colours, the status dots, and the fit-tint lightness values that `lib/rolefit/fit.ts` reads.
- Chart colours come from Astryx's data-colour tokens, retuned by the theme so six series stay distinguishable on both the warm-white and the aubergine surface. recharts keeps receiving them as `var(--…)` strings.
- Plum in light mode needs more than one token. Links have their own token and the focus ring has its own token, but selected cards, focused fields and the selected tab read the accent fill directly **[Unverified]**, so they need per-component overrides in the theme. The builder confirms the exact override keys with `astryx theme targets`.
- Dependencies are pinned to exact versions. Astryx ships a stable release every few days and allows breaking changes in minors while it is 0.x. After any upgrade the theme is rebuilt and the built files committed together.

Builder's call: where the theme source lives (Astryx's CLI assumes `src/themes/`, which this app does not have, but a built theme can be imported from anywhere **[Unverified]**), and how its build is checked in CI.

---

## 6. Light, dark and the toggle

Requirements:

- The user's choice of System, Light or Dark keeps working and persists, as today.
- No flash of the wrong mode on load, and no hydration warning.
- A server-rendered mode read from a cookie is allowed. 25 of the 33 pages are already dynamic, the board included. The cost is that the few static pages (privacy, terms, the UI gallery) become dynamic; that is acceptable.
- The browser's `theme-color` follows the mode (`#fff8e8` / `#1f1431`).

Known facts the builder must design around:

- Astryx's root `Theme` writes `data-theme="light|dark"` on `<html>`, the same attribute and values our pre-paint script writes. In its default `system` mode it **removes** that attribute **[Unverified]**.
- Astryx colours are CSS `light-dark()` values that follow `color-scheme`, so "System" can be honoured in CSS alone, with no script.

Builder's call: the mechanism. The sandbox iframe is told about mode changes by a message sent when `data-theme` changes (section 7); whatever replaces that trigger must still fire.

---

## 7. The agent's generated UI

This is where a wholesale swap is most likely to break something, because the contract is with the model, not with our components.

### Sandbox (variant 3)

The sandbox renders model-written HTML in an isolated iframe that cannot load the app's stylesheet or React. It has its own kit (`lib/agent/surfaces/v3/kit.ts`, about 2,800 lines) of `jb-*` classes and custom elements, and its own hard-coded copy of the colour tokens. The system prompt in `lib/agent/context.ts` names 26 classes, 8 elements and about 10 token names, and tests and eval fixtures pin every one of them.

**Proposal: the kit is reskinned, not rebuilt on Astryx.**

- The `jb-*` vocabulary and the token **names** the model writes stay exactly as they are. The prompt, the eval fixtures and `measures.ts` do not change.
- The token **values** and the kit's CSS change so that sandbox output matches the new identity: same palette, pill shapes, 44px controls.
- The sandbox keeps the system font stack. Its content-security policy forbids loading fonts (`font-src 'none'`), and that policy is not loosened for this. Generated views will therefore sit in a slightly different typeface from the chat around them.
- The model writes `--accent` freely and the kit uses it as a text colour, so in the sandbox `--accent` maps to the link colour (plum in light, light lilac in dark), which is safe as text. The kit's primary button uses the main fill (marigold in light, lilac in dark) with its dark text.
- There is one source of truth. The parity test that today compares the kit's tokens with `app/globals.css` instead compares them with the theme, through an explicit name map.

Rebuilding the kit on Astryx's no-build bundle would put React inside the sandbox and rewrite the model-facing contract. That is a separate project if it is ever wanted.

### Tree (variant 2), blocks and native elements

The model names generic or domain parts (Stack, Card, Badge with a tone, Button with a variant, TradeoffMatrix and so on). Those names and enums are the contract and do not change. Only the renderers change: each maps onto Astryx components. Stored surfaces from before the change must still render.

### Chat

The chat page moves to Astryx's chat components, driven by the existing `useChat` state. They are presentational and take external state **[Unverified]**. Uploads, dictation, tool-call steps, the conversation list and the workspace pane all keep working as today.

---

## 8. Third-party UI libraries

| Library | Decision |
|---|---|
| `sonner` (toasts, four call sites) | Proposal: replace with Astryx's toast. It has only `info` and `error` types and a hook-only API **[Unverified]**, so action toasts (Undo, View) must be checked first. If one cannot be expressed, keep sonner styled from theme tokens and say so. |
| `react-markdown` + `remark-gfm` (agent replies) | Builder's call. Use Astryx's Markdown if it renders everything the agent emits today, tables included; otherwise keep `react-markdown` and map its elements to Astryx typography. |
| `recharts` | Stays. Colours from theme tokens (section 5). |
| `@tanstack/react-virtual` | Stays. |
| Icons (25 hand-drawn in `components/ui/Icon.tsx`) | Proposal: replace with Lucide through the theme's icon registry, which the neutral theme already uses. One icon family for our icons and Astryx's built-in ones. |

---

## 9. Guardrails and tests

The current guardrails are written against the old system and must be rewritten, not deleted. The protections stay; what they look for changes.

- **Source scanner** (`lib/uiContract.ts`, ten rules). Each rule keeps its purpose with new targets. Examples: "no raw controls" becomes "controls come from Astryx"; "no raw theme values" becomes "no colour literals outside the theme source"; icon provenance means Astryx's `Icon`. The fifty-odd per-function geometry exemptions should mostly disappear with the inline styles. Add one rule: no `rf-*` class and no legacy token name outside the sandbox kit. Every rule keeps a purpose-built failing fixture.
- **Runtime checks** (`tests/visual/runtime-contracts.ts`). Keep all of them: no page overflow, no browser-default controls, 44px targets, icon provenance. Update the selectors.
- **Component tests.** Forty-two test files assert on `rf-` class names. They are rewritten to query by role and label, so they stop depending on class names at all.
- **Theme tests.** The token-parity, pre-paint-script and no-raw-hex tests are replaced by equivalents for the new setup, including the sandbox parity test from section 7.
- **Screenshot baselines.** All 626 are regenerated in the pinned Linux container through the existing `Visual baselines` workflow, for both the public and authenticated scopes. `Public visual` and `Authenticated visual` are the required checks on `main`.
- **Review of baselines.** Nobody can usefully inspect 626 images. Proposal: the runtime checks are the gate for all of them, and Andrew reviews a named sample by eye in both modes and both widths: login, onboarding, board (default and selected), agent (empty, conversation, surface), one workspace, profile, analytics, one admin page.
- **Docs.** `docs/ui-contracts.md` is rewritten to describe the new rules. Astryx's `init` writes its usage guide into `CLAUDE.md` and `AGENTS.md`; run it for `dashboard/` so future agents build with Astryx.

Constraints from the repo's own rules:

- No rewriting commits. Bring `main` into the branch by merging, never rebasing.
- A CI workflow edit makes the PR a `pipeline-change`, which merges only with Andrew's say-so.

---

## 10. Done means

- Every route in `tests/visual/routes.ts` renders in both modes at both widths and passes the runtime checks.
- `npm run typecheck`, `lint`, `test`, `test:ui-contract`, `test:sandbox` and `test:render-smoke` pass.
- The agent eval fixtures are unchanged and their deterministic tests pass.
- `astryx doctor` reports no problems and the committed theme build is current.
- Text contrast meets AA and outlines meet 3:1 in both modes, measured on the real pages.
- Andrew has looked at the sample in section 9 and says it matches the reference.

---

## 11. Risks

- **Size.** About 190 component files, 751 distinct class names and 626 baselines change in one PR. It cannot be reviewed line by line; the tests and the visual sample are the review.
- **Astryx is beta.** Several facts above are read from source and marked unverified. The first task in the plan should be a short proof on this branch: install, build the theme, render the main controls at 44px in both modes, and confirm the plum overrides and the toggle wiring. If any of those fail, stop and come back before building further.
- **Layer order.** Unlayered CSS beats every Astryx layer regardless of specificity. Any old global rule left behind will silently override components, which is one more reason the old stylesheets go completely.
- **Bespoke screens.** The board, the résumé and application panels and the analytics cards are dense custom layouts with no Astryx equivalent. They are rebuilt from Astryx's layout and card pieces; expect these to take most of the time.

---

## 12. Calls I made that are worth checking

1. The sandbox kit is reskinned and keeps its `jb-*` vocabulary, rather than being rebuilt on Astryx (section 7).
2. Our 25 hand-drawn icons are replaced with Lucide (section 8).
3. sonner is replaced with Astryx's toast if action toasts survive (section 8).
4. The invite email is recoloured; the résumé PDF is not (sections 1 and 4).
5. The logo mark becomes a marigold disc with a dark centre (section 2).
6. Warning shifts toward orange to stay clear of the brand colour (section 2).
7. No copy changes, although the mockups used gentler wording such as "Draft my résumé" (section 1).
8. Baselines are reviewed by sample, not one by one (section 9).
9. Input, checkbox and switch borders are darker than the mockups, to reach 3:1 (section 2).
10. Plum (lilac in dark) colours every interaction state, and "info" is neutral (section 2).
11. The sandbox stays on system fonts and maps `--accent` to the link colour (section 7).
12. Fit scores keep today's colours and label, with the overlaps listed in section 2.

## 13. Left to the builder

- Every component-to-component mapping not named above.
- The exact token values, within the reference and G3.
- The theme-toggle mechanism, within section 6.
- The order of work inside the branch.
- Which hand-written layout CSS, if any, survives.
