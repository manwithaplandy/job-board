# Adaptive Hybrid Generative UI & Split Canvas Implementation Plan

> **For agentic workers:** Follow test-driven development task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the segregated 3-variant UI experiment (`Blocks` / `Layout` / `Code` switcher, `"Re-render as"` footer, dashed `"GENERATED VIEW"` boxes, static shimmers, and imperative DOM sandbox) with one unified **Adaptive Hybrid Generative UI**:
1. **`present` (Reactive Native Composite Kit):** Grounded, interactive React domain surfaces (`TradeoffMatrix`, `ApplicationWorkspace`, `FunnelDiagnostic`, `JobSpotlight`, plus streamlined `MemoProposal`, `IntakeForm`, `ProfileSummary`, `Callout`) with a 60fps client-side reactive state store and 0ms optimistic host actions.
2. **`present_visual` (Pre-Bundled Sandboxed Visualizer):** Token-backed Tailwind utility classes (`KIT_UTILITY_CSS`), `ui.mount` / `ui.h` / `ui.icon` declarative runtime, rounded/gridlined `host.chart` with reference lines, `//`-comment-safe static URL scanning, and 1-click host-rendered `hostActions`.
3. **Contextual Split-Pane Canvas + Progressive Streaming:** Flush inline views in chat, a desktop (`>= 1100px`) side-by-side Split Canvas (mobile sheet `< 1100px`) that preserves single-load sandbox iframes without DOM re-parenting, and progressive `StreamingSurfacePreview` during `input-streaming`.

**Tech Stack:** Next.js 16 (App Router), React 19, TypeScript 6, AI SDK 7 (`ai@7.0.163`, `@ai-sdk/react@4.0.167`), Recharts 3.9, Zod 4, Vitest + jsdom, Playwright 1.64.1 (`visual`, `sandbox`, `render-smoke`), Supabase Postgres (read/existing RPCs only — **zero SQL migrations**).

**Spec:** `docs/superpowers/specs/2026-11-30-adaptive-hybrid-genui-design.md` ("spec 09"), superseding the noted sections of `2026-11-19-agent-first-redesign-design.md` ("spec 05") and `2026-11-27-agent-inline-ui-design.md` ("spec 08"). Paths below are relative to `dashboard/` unless prefixed with `docs/` or `supabase/`.

---

## Global Constraints

1. **Git & Commits (`AGENTS.md`):**
   - **Never rewrite existing commits.** No `git commit --amend`, no `git rebase`, no `git reset`, no force-push. Reconcile forward with a new commit on top—even for a one-line fix. Hold any delegated subagents to the exact same rule.
   - Batch pushes per completed PR phase so Vercel preview builds are not throttled.
2. **Database & Migrations (`AGENTS.md`):**
   - **Zero database migrations.** `agent_threads.variant`, `agent_surfaces.variant` (`1 | 2 | 3`), and `agent_surfaces.payload` (`jsonb`) require no DDL changes (spec 09 §3.3). If any task appears to need schema changes, **stop and ask Andrew**.
   - Never apply SQL to production; never touch `migrations/archive/` or merged files in `supabase/migrations/`.
3. **UI Cohesion & Theme Guardrails (`lib/uiContract.ts`, `docs/ui-contracts.md`):**
   - Run `npm run test:ui-contract` from `dashboard/` after every UI task.
   - Use shared primitives (`Button`, `Badge`, `SegmentedControl`, `SelectField`, `TextField`, `Icon`). Never use raw `<button>`, `<input>`, `<select>`, `<textarea>`, or `<a>` except inside a narrowly scoped semantic composite (`data-ui-contract-composite`) with a documented reason and `44px` (`var(--target-size)`) minimum hit target.
   - Never embed raw Unicode control glyphs (`✓`, `✕`, `★`, `→`, `⚠`, `◐`, etc.) in `.tsx` files—use `<Icon name="..." />` from `components/ui/Icon.tsx`.
   - Never use raw hex/rgb colors outside `app/globals.css`; keep light/dark token parity green in `app/globals.theme.test.ts` and `app/no-raw-hex.test.ts`.
4. **Data Parsing & Security:**
   - Never `as`-cast JSONB or tool inputs/outputs; use Zod `safeParse` / `parseOrNull`.
   - Preserve every sandbox protection in `lib/agent/surfaces/v3/document.ts`, `kit.ts`, `SandboxFrame.tsx`, and `next.config.mjs` (`SANDBOX_HOST_PATHS` `frame-src 'none'`).
5. **Evals & Cost:**
   - **No paid OpenRouter calls or live eval runs** in any implementation task (`--dry-run` and mocked `LanguageModel` unit tests only). Stop and present cost estimates before any live pass.

### Verification Commands (from `dashboard/`)

- Targeted unit tests: `NODE_OPTIONS=--no-experimental-webstorage npx vitest run <files>`
- UI & visual inventory contracts: `npm run test:ui-contract`
- Full Vitest suite: `npm test`
- Typecheck: `npx tsc --noEmit`
- Per-file lint: `npx eslint <changed files>`
- Production build check: `npm run build`

---

## Phased PR Roadmap

Every PR leaves `main` deployable, keeps historical stored surfaces readable, and passes `npm test`, `npm run test:ui-contract`, `npx tsc --noEmit`, and `npm run build`.

| PR | Scope | Depends On |
|---|---|---|
| **PR 1: Reactive Native Schema, Ranking Engine & High-Craft Composites** | `lib/agent/surfaces/native/*` schema, validation, and deterministic `computeWeightedRank`; `components/agent/native/*` (`TradeoffMatrix`, `ApplicationWorkspace`, `FunnelDiagnostic`, `JobSpotlight`, flush section dividers, optimistic host actions); `Icon.tsx` additions; gallery fixture `agent-native-kit` | — |
| **PR 2: Upgraded Sandboxed Visualizer Kit, Static Scanner & `hostActions`** | `v3/document.ts` protocol-aware URL check (`//` comments allowed, protocol-relative URLs blocked) + `displayMode` & `hostActions` validation; `v3/kit.ts` `KIT_UTILITY_CSS` + `ui.mount`/`ui.h`/`ui.icon` + upgraded `host.chart` (rounded bars, gridlines, hover readout, `referenceLine`); host-rendered `hostActions` footer; `sandbox.spec.ts` cases | — |
| **PR 3: Unified Adaptive Tooling (`present` + `present_visual`) & Chrome Cleanup** | Add `present_visual` (`lib/agent/tools/presentVisual.ts`), upgrade `present` to Reactive Native v2 with 1-repair self-healing + shared 3-view cap; rewrite `context.ts` to `adaptiveUiRules`; retire `VariantSwitcher`, `RerenderTabs`, `/api/agent/rerender`; clean `SurfaceFrame` (drop `"GENERATED VIEW"` & dashed border); add `StreamingSurfacePreview` | PR 1, PR 2 |
| **PR 4: Contextual Split-Pane Canvas & Non-Reparenting Sandbox Dock** | Desktop (`>= 1100px`) Split-Pane Canvas (`Chat 5fr | Canvas 7fr`, collapsible thread popover) + narrow `< 1100px` sheet; auto-open for `displayMode: "canvas"`; inline `CanvasAnchorCard`; CSS-positioned non-reparenting dock for sandbox iframes (`canvas-dock-no-reload`); updated visual fixtures, `agent-page-widths.spec.ts`, and eval asserts/scenarios | PR 3 |

---

# PR 1: Reactive Native Schema, Ranking Engine & High-Craft Composites

**Goal:** Build and unit-test the new Reactive Native payload schema (`version: 2`), deterministic client-side ranking/filtering math over `GatheredData`, optimistic action state, and the four high-craft composite components—wired into `parseStoredSurface` and `SurfaceHost` alongside legacy `v1`/`v2` playback before changing model prompts.

### Task 1.1: Extend `Icon.tsx` with clean stroke icons needed by composites

**Files:**
- Modify: `dashboard/components/ui/Icon.tsx`
- Test: `dashboard/components/ui/Icon.test.tsx` (create if absent, or extend existing `components/ui/` tests)

- [ ] **Step 1: Failing test.** Assert `Icon` renders valid `<svg aria-hidden="true">` paths for `sliders`, `sparkles`, `git-branch`, `layers`, `check-circle`, `alert-triangle`, and `panel-right` (the Split Canvas toggle icon).
- [ ] **Step 2: Run Vitest** on the icon test file; confirm failure on new icon names.
- [ ] **Step 3: Implement** crisp `24x24` stroke paths in `Icon.tsx` matching existing stroke width and round caps.
- [ ] **Step 4: Verify** Vitest + `npm run test:ui-contract` + `npx tsc --noEmit`.
- [ ] **Step 5: Commit** `feat(ui): add stroke icons for adaptive agent surfaces and split canvas`.

### Task 1.2: Reactive Native schema, validator, and deterministic client ranking (`lib/agent/surfaces/native/`)

**Files:**
- Create: `dashboard/lib/agent/surfaces/native/schema.ts`
- Create: `dashboard/lib/agent/surfaces/native/validate.ts`
- Create: `dashboard/lib/agent/surfaces/native/ranking.ts`
- Test: `dashboard/lib/agent/surfaces/native/native.test.ts`

**Interfaces:**
- `ReactiveSurfacePayloadSchema`: strict discriminated union over `TradeoffMatrix`, `ApplicationWorkspace`, `FunnelDiagnostic`, `JobSpotlight`, `MemoProposal`, `IntakeForm`, `ProfileSummary`, `Callout`, with optional `state: ReactiveSurfaceState` and `displayMode?: "inline" | "canvas"`.
- `resolveDefaultDisplayMode(payload: ReactiveSurfacePayload): "inline" | "canvas"`: returns `payload.displayMode` when set, `"canvas"` when `sections` contains `ApplicationWorkspace` or a `TradeoffMatrix` with `>= 4` jobs, else `"inline"`.
- `validateNativeSurface(raw: unknown, gathered: GatheredData): { ok: true; payload: ReactiveSurfacePayload } | { ok: false; errors: string[] }`: validates schema (without tuples in JSON Schema export—reuse `withoutTuples`), checks every `jobId` in `gathered.jobs`, every `metricRef` in `gathered.metrics`, and `proposalId` UUID format.
- `computeWeightedRank(jobs, reviews, weights, options)`: pure deterministic scorer returning sorted rows with `compositeScore` (`0..100`), `metCount`, `totalReqs`, `salaryBandPct`, and `significantShift: boolean` (`>= 25` points from initial weights). Never alters or fabricates `payMin`, `payMax`, or stored `fitScore`.

- [ ] **Step 1: Failing tests** in `native.test.ts`:
  - valid payloads for all 8 section types pass; unknown keys or un-gathered `jobId`s return actionable single-line repair strings;
  - `resolveDefaultDisplayMode` defaults `ApplicationWorkspace` to `"canvas"` and `JobSpotlight` to `"inline"`;
  - `computeWeightedRank` ranks a remote `$190k` role first when `weights.remote = 80` and a hybrid `$245k` role first when `weights.pay = 80`, while keeping displayed `payMin`/`payMax` identical to `gathered.reviews`;
  - `withoutTuples(z.toJSONSchema(ReactiveSurfacePayloadSchema, { io: "input", target: "draft-7" }))` produces Anthropic-compatible JSON Schema with zero array-form `items`.
- [ ] **Step 2: Run Vitest**; confirm module-missing failure.
- [ ] **Step 3: Implement** `schema.ts`, `validate.ts`, and `ranking.ts`.
- [ ] **Step 4: Verify** Vitest + `npx tsc --noEmit` + `npx eslint lib/agent/surfaces/native/*.ts`.
- [ ] **Step 5: Commit** `feat(agent): add reactive native surface schema, validator and weighted ranker`.

### Task 1.3: High-craft Reactive Native components & optimistic action wrapper (`components/agent/native/`)

**Files:**
- Create: `dashboard/components/agent/native/NativeSurfaceRenderer.tsx`
- Create: `dashboard/components/agent/native/TradeoffMatrixSection.tsx`
- Create: `dashboard/components/agent/native/ApplicationWorkspaceSection.tsx`
- Create: `dashboard/components/agent/native/FunnelDiagnosticSection.tsx`
- Create: `dashboard/components/agent/native/JobSpotlightSection.tsx`
- Create: `dashboard/components/agent/native/native.css`
- Modify: `dashboard/app/globals.css` (import `native.css`)
- Modify: `dashboard/lib/agent/surfaces/host.ts` (`SurfaceView` gains `| { kind: "reactive"; reactive: ReactiveSurfacePayload }`; `loadBlockRows` / `payloadKeys` extracts `jobIds`, `memo`, and `clock` from `ReactiveSurfacePayload` as well as legacy `SurfacePayloadV1`)
- Modify: `dashboard/components/agent/SurfaceHost.tsx` (dispatch `view.kind === "reactive"` to `NativeSurfaceRenderer`, passing optional lifted `state` + `onStateChange` for Split Canvas sync)
- Test: `dashboard/components/agent/native/NativeSurfaceRenderer.test.tsx`

- [ ] **Step 1: Failing component tests:**
  - `TradeoffMatrixSection`: dragging `Remote` slider re-orders the rendered job rows in place without firing `onIntent`; toggling `Remote only` hides non-remote rows; clicking `Shortlist` immediately flips optimistic button state to `Shortlisted` and calls `onIntent` with `{ name: "shortlist.set", ... }`; shifting a slider by `30` points reveals the `"Ask agent to save these priorities"` prompt button;
  - `ApplicationWorkspaceSection`: switches cleanly across `Tailored Résumé`, `Evidence Map`, `Cover Letter`, and `ATS Answers` tabs; displays grounded requirement count; clicking a steering chip calls `onSteer(text)`;
  - `FunnelDiagnosticSection`: clicking the `Applied` vs `Interviewing` KPI card filters the displayed application follow-up rows immediately;
  - Flush multi-section layout: two sections in one `NativeSurfaceRenderer` render separated by `.rf-native-divider` without nested card borders;
  - Legacy `v1` (`blocks`) and `v2` (`tree`) rows still parse and render identically through `parseStoredSurface` and `SurfaceHost`.
- [ ] **Step 2: Run Vitest**; confirm failure.
- [ ] **Step 3: Implement** components + `native.css` using semantic tokens, `Button`, `Badge`, `SegmentedControl`, `Icon`, `data-ui-contract-composite` on the `44px`-tall range slider wrapper, and `data-ui-contract-geometry` only on data-driven bar fill elements.
- [ ] **Step 4: Verify** `VT components/agent/native/NativeSurfaceRenderer.test.tsx lib/agent/surfaces/host.test.ts components/agent/SurfaceHost.test.tsx` + `npm run test:ui-contract` + `npx tsc --noEmit`.
- [ ] **Step 5: Commit** `feat(agent): render reactive native composites with local state and optimistic actions`.

---

# PR 2: Upgraded Sandboxed Visualizer Kit, Static Scanner & `hostActions`

**Goal:** Make bespoke sandboxed visuals (`variant: 3`) look modern and respond in one click by adding `KIT_UTILITY_CSS`, `ui.mount`/`ui.h`/`ui.icon`, upgraded `host.chart`, `//`-safe static URL checks, and server-validated `hostActions` rendered on host chrome—without weakening any CSP or sandbox invariant.

### Task 2.1: Protocol-aware URL check & `hostActions` / `displayMode` on `SurfacePayloadV3`

**Files:**
- Modify: `dashboard/lib/agent/surfaces/v3/document.ts`
- Modify: `dashboard/lib/agent/surfaces/v3/document.test.ts`
- Modify: `dashboard/lib/agent/surfaces/v1/validate.ts` (pass `gathered` into `validateSurfaceV3` so `hostActions` job IDs are verified against `gathered.jobs`)

- [ ] **Step 1: Failing tests** in `document.test.ts`:
  - `<script>\n// calculate skill overlap\nconst x = 1;\n</script>` passes `checkV3Static`;
  - `//evil.com/path`, `src="//evil.com"`, `&#x2f;&#x2f;evil.com`, `https://evil.com`, `ws://evil.com`, `javascript:alert(1)`, and `<a href="/foo">` all still fail `checkV3Static`;
  - `SurfacePayloadV3Schema` accepts optional `displayMode: "inline" | "canvas"` and `hostActions` (`0..4` strict `ActionIntent`s, rewritten with `withoutTuples` for tool schema export), and `validateSurfaceV3` rejects a `hostActions` entry referencing a `jobId` absent from `gathered.jobs`.
- [ ] **Step 2: Run Vitest** on `document.test.ts`; confirm failure.
- [ ] **Step 3: Implement** protocol-aware URL regexes and `hostActions` / `displayMode` validation in `document.ts` and `validate.ts`. Keep `kit.ts` itself free of `//` so `kit.test.ts` remains strict.
- [ ] **Step 4: Verify** `VT lib/agent/surfaces/v3/document.test.ts lib/agent/surfaces/v1/validate.test.ts` + `npx tsc --noEmit`.
- [ ] **Step 5: Commit** `feat(sandbox): allow JS line comments while blocking protocol-relative URLs and validate hostActions`.

### Task 2.2: `KIT_UTILITY_CSS`, `ui.mount` / `ui.h` / `ui.icon`, and upgraded `host.chart`

**Files:**
- Modify: `dashboard/lib/agent/surfaces/v3/kit.ts`
- Modify: `dashboard/lib/agent/surfaces/v3/kit.test.ts`
- Modify: `dashboard/lib/agent/surfaces/v3/kit.behaviour.test.ts`

- [ ] **Step 1: Failing tests** in `kit.test.ts` and `kit.behaviour.test.ts`:
  - `KIT_CSS` sets `background: transparent` on `body` and includes utility classes (`flex`, `grid`, `gap-3`, `rounded-xl`, `pill-success`, `tabular-nums`, etc.) referencing only tokens in `KIT_TOKEN_NAMES`;
  - `ui.mount(el, { lane: "devtools" }, (state, setState) => ...)` mounts declaratively, re-renders when `setState({ lane: "data" })` is called, preserves focus on an active control with `name="filter"` or `data-key`, and triggers height resize notification;
  - `ui.icon("git-branch")` returns an `<svg>` element with `aria-hidden="true"` and rejects unknown icon names cleanly with an empty span;
  - `host.chart` renders rounded bars (`rx`), horizontal dashed gridlines, and an optional `referenceLine: { value: 180, label: "$180k floor", tone: "amber" }` without breaking existing 320px/responsive label-spacing tests;
  - All native globals used by `ui.*` are captured before model script runs, `Object.isFrozen(window.host)` and `Object.isFrozen(window.ui)` are `true`, and `kit.ts` still contains zero URLs and exactly one `parent.postMessage`.
- [ ] **Step 2: Run Vitest**; confirm failure.
- [ ] **Step 3: Implement** in `kit.ts`.
- [ ] **Step 4: Verify** `VT lib/agent/surfaces/v3/kit.test.ts lib/agent/surfaces/v3/kit.behaviour.test.ts` + `npx tsc --noEmit`.
- [ ] **Step 5: Commit** `feat(sandbox): add token utility CSS, declarative ui.mount helper, icons and chart reference lines`.

### Task 2.3: Host-rendered `hostActions` bar & browser sandbox enforcement cases

**Files:**
- Modify: `dashboard/lib/agent/surfaces/host.ts` (resolve server-built button labels via `describeIntent` for `document.hostActions` on load so host buttons display DB-grounded job titles, never model strings!)
- Modify: `dashboard/components/agent/ViewFrame.tsx`, `dashboard/components/agent/agent.css`
- Modify: `dashboard/app/ui-gallery/sandbox-harness/fixtures.ts`, `dashboard/tests/sandbox/sandbox.spec.ts`
- Test: `dashboard/components/agent/ViewFrame.test.tsx`

- [ ] **Step 1: Failing tests** in `ViewFrame.test.tsx`: a `variant: 3` surface carrying `hostActions` renders native `<Button>` controls in `.rf-view__host-actions` that fire `onIntent(surfaceId, intent, "host")` immediately on click with zero `CHIP_ARM_MS` delay.
- [ ] **Step 2: Implement** `resolvedHostActions` in `host.ts` + footer rendering in `ViewFrame.tsx`, plus new Playwright sandbox fixtures (`comments-allowed-urls-blocked`, `kit-ui-mount-reactive`) in `fixtures.ts` and `sandbox.spec.ts`.
- [ ] **Step 3: Verify** Vitest + `npm run test:ui-contract` + `npx tsc --noEmit`.
- [ ] **Step 4: Commit** `feat(sandbox): render server-described hostActions on host chrome`.

---

# PR 3: Unified Adaptive Tooling (`present` + `present_visual`), Streaming Preview & Chrome Cleanup

**Goal:** Expose `present` (Reactive Native v2) and `present_visual` (Sandboxed Visualizer) side-by-side in `buildTools`, rewrite `context.ts` to `adaptiveUiRules`, retire `VariantSwitcher` / `RerenderTabs` / `/api/agent/rerender`, strip `"GENERATED VIEW"` and dashed borders from `ViewFrame`, and replace the static `"Building a view…"` box with `StreamingSurfacePreview`.

### Task 3.1: Dual tools (`present` + `present_visual`) with shared slot & repair accounting

**Files:**
- Create: `dashboard/lib/agent/tools/presentVisual.ts`
- Create: `dashboard/lib/agent/tools/viewSlots.ts` (shared `claimViewSlot` and 1-repair state across `present` and `present_visual`)
- Modify: `dashboard/lib/agent/tools/present.ts`, `dashboard/lib/agent/tools/index.ts`, `dashboard/lib/agent/loop.ts`, `dashboard/lib/agent/config.ts`, `dashboard/lib/agent/toolLabel.ts`
- Test: `dashboard/lib/agent/tools/present.test.ts`, `dashboard/lib/agent/tools/presentVisual.test.ts`, `dashboard/lib/agent/toolLabel.test.ts`

- [ ] **Step 1: Failing tests:**
  - `buildTools` includes both `present` and `present_visual` when `ctx.variant3Enabled === true` and `ctx.unattended === false`, and omits `present_visual` when `ctx.variant3Enabled === false`;
  - `present` validates against `ReactiveSurfacePayloadSchema`, grants 1 repair attempt on validation error, stores `variant = 1` on success, and stores `fallbackSurface` on second failure;
  - `present_visual` validates against `SurfacePayloadV3Schema` + `hostActions`, shares the 3-view turn cap (`ctx.views.used`) and 1-repair budget with `present`, and stores `variant = 3`;
  - `outputTokensFor` allows `8000` output tokens on interactive attended turns when `variant3Enabled` is true (or `6000` when false) so rich multi-section native specs and visualizers never truncate mid-JSON;
  - `toolLabel.test.ts` covers `present_visual` (`"Built an interactive visual"`, `"Building an interactive visual"`, `"Could not build an interactive visual"`).
- [ ] **Step 2: Run Vitest**; confirm failures.
- [ ] **Step 3: Implement** `viewSlots.ts`, `presentVisual.ts`, updated `present.ts`, `tools/index.ts`, `loop.ts`, and `toolLabel.ts`.
- [ ] **Step 4: Verify** Vitest + `npx tsc --noEmit`.
- [ ] **Step 5: Commit** `feat(agent): unify adaptive present and present_visual tools with shared view cap`.

### Task 3.2: Rewrite `context.ts` instructions for Adaptive UI & anti-slop visual craft

**Files:**
- Modify: `dashboard/lib/agent/context.ts`
- Modify: `dashboard/lib/agent/context.test.ts`

- [ ] **Step 1: Failing tests** in `context.test.ts`:
  - `buildInstructions` is byte-identical across two turns for the same user/memo/settings (preserving prompt cache hits);
  - When `variant3Enabled` is `true`, instructions include both `present` composite rules and `present_visual` utility/reactive kit + anti-slop design rules (no repeated titles, tabular numerals, `hostActions` for mutations, `displayMode: "canvas"` for `ApplicationWorkspace` / deep comparisons);
  - When `variant3Enabled` is `false`, instructions omit `present_visual` rules completely.
- [ ] **Step 2: Implement** `adaptiveUiRules` in `context.ts`, removing `"Layout variant: N"` from `fixedRules`.
- [ ] **Step 3: Verify** `VT lib/agent/context.test.ts` + `npx tsc --noEmit`.
- [ ] **Step 4: Commit** `feat(agent): replace 3-variant grammar prompt with unified adaptive UI rules`.

### Task 3.3: Retire `VariantSwitcher` & `RerenderTabs`, clean `ViewFrame`, and add `StreamingSurfacePreview`

**Files:**
- Create: `dashboard/components/agent/StreamingSurfacePreview.tsx`, `dashboard/components/agent/StreamingSurfacePreview.test.tsx`
- Delete: `dashboard/components/agent/VariantSwitcher.tsx`, `dashboard/components/agent/VariantSwitcher.test.tsx`, `dashboard/components/agent/RerenderTabs.tsx`, `dashboard/components/agent/RerenderTabs.test.tsx`, `dashboard/app/api/agent/rerender/route.ts`, `dashboard/lib/agent/rerender.ts`, `dashboard/lib/agent/rerender.test.ts`
- Modify: `dashboard/components/agent/ViewFrame.tsx`, `dashboard/components/agent/AgentChat.tsx`, `dashboard/app/agent/page.tsx`, `dashboard/app/actions/agent.ts`, `dashboard/components/agent/agent.css`

- [ ] **Step 1: Failing tests:**
  - `StreamingSurfacePreview.test.tsx`: partial `input-streaming` payloads render streamed `title`, section-specific skeleton rows (`TradeoffMatrix` vs `ApplicationWorkspace` vs `present_visual`), and resolved job titles from `gathered` hints; malformed partial input never throws and renders the quiet fallback skeleton;
  - `ViewFrame.test.tsx` & `AgentChat.test.tsx`: no `"Generated view"` badge, no `data-frame="dashed"`, no `"Show answers as"`, and no `"Re-render as"` buttons render anywhere on `/agent`; both `tool-present` and `tool-present_visual` parts render inline in stream order.
- [ ] **Step 2: Implement** `StreamingSurfacePreview`, clean `ViewFrame` and `AgentChat`, and remove dead switcher/rerender modules.
- [ ] **Step 3: Verify** `npm test` + `npm run test:ui-contract` + `npx tsc --noEmit`.
- [ ] **Step 4: Commit** `feat(agent): retire variant switcher and rerender chrome; add progressive streaming preview`.

---

# PR 4: Contextual Split-Pane Canvas, Visual Baselines & Eval Updates

**Goal:** Add the desktop (`>= 1100px`) side-by-side **Split-Pane Canvas** (`Chat 5fr | Canvas 7fr`) + narrow `< 1100px` sheet, auto-opening for `displayMode: "canvas"` surfaces while keeping sandbox iframes non-reparented in the DOM, and update visual regression routes, width specs, and eval scenarios/asserts.

### Task 4.1: Desktop Split-Pane Canvas + Mobile Sheet + Non-Reparenting Sandbox Dock

**Files:**
- Create: `dashboard/components/agent/CanvasPane.tsx`, `dashboard/components/agent/CanvasAnchorCard.tsx`, `dashboard/components/agent/useCanvasLayout.ts`
- Modify: `dashboard/components/agent/AgentPageView.tsx`, `dashboard/components/agent/ThreadList.tsx`, `dashboard/components/agent/AgentChat.tsx`, `dashboard/components/agent/ViewFrame.tsx`, `dashboard/components/agent/agent.css`
- Test: `dashboard/components/agent/CanvasLayout.test.tsx`, `dashboard/tests/sandbox/sandbox.spec.ts` (`canvas-dock-no-reload`)

- [ ] **Step 1: Failing tests:**
  - Auto-open: when a surface with `displayMode: "canvas"` (such as `ApplicationWorkspace`) loads, `canvasChainId` automatically selects that chain;
  - State sync: changing a tab or slider in `<CanvasPane>` and clicking `"Move inline"` preserves the exact `ReactiveSurfaceState` for that chain;
  - Desktop accessibility (`>= 1100px`): neither the conversation column nor `<CanvasPane>` is marked `inert`, so the user can type in the composer and click controls in Canvas seamlessly;
  - Mobile sheet (`< 1100px`): opening Canvas marks background siblings `inert` (keeping sheet + docked composer active), and `Escape` / `popstate` closes it;
  - Non-reparenting sandbox invariant: toggling Canvas open and closed 3 times on a `variant: 3` sandbox surface keeps the exact same `HTMLIFrameElement` instance in the DOM (`loads === 1`, zero `self_navigation` fallback).
- [ ] **Step 2: Implement** `useCanvasLayout`, `CanvasPane`, `CanvasAnchorCard`, collapsible thread-list popover in `.rf-agent-toolbar` when split, and CSS-variable slot docking (`--rf-canvas-left/top/w/h`) for sandbox frames at `>= 1100px`.
- [ ] **Step 3: Verify** Vitest + `npm run test:ui-contract` + `npx tsc --noEmit`.
- [ ] **Step 4: Commit** `feat(agent): add contextual split-pane canvas on desktop and sheet on mobile`.

### Task 4.2: Visual Fixtures, Width Matrix & Eval Suite Alignment

**Files:**
- Modify: `dashboard/components/agent/agentPageFixtureStates.ts`, `dashboard/components/agent/AgentPageFixture.tsx`, `dashboard/components/ui/VisualStateFixture.tsx`
- Modify: `dashboard/tests/visual/routes.ts`, `dashboard/tests/visual/agent-page-widths.spec.ts`, `dashboard/tests/visual/agent-page-interactions.spec.ts`, `dashboard/app/visual-regression-contract.test.ts`
- Modify: `dashboard/lib/agent/evals/scenarios.ts`, `dashboard/lib/agent/evals/asserts.ts`, `dashboard/lib/agent/evals/measures.ts`, `dashboard/lib/agent/evals/asserts.test.ts`, `dashboard/lib/agent/evals/measures.test.ts`

- [ ] **Step 1: Update fixtures & contract tests:**
  - Replace obsolete `page-blocks` / `page-layout` / `page-code` states with `page-tradeoff-matrix`, `page-canvas-prep`, `page-funnel-diagnostic`, and `page-visual-pivot` across `agentPageFixtureStates.ts`, `AgentPageFixture.tsx`, `routes.ts`, `agent-page-widths.spec.ts`, and `visual-regression-contract.test.ts`;
  - Add width assertions in `agent-page-widths.spec.ts`: at `>= 1100px` (`1280`, `1440`, `2000`), `page-canvas-prep` renders `.rf-agent-conversation` and `.rf-agent-canvas` side-by-side with zero bounding-box overlap; at `375`, `768`, and `1024`, Canvas opens as the full-screen sheet with the composer visible at the bottom;
  - Update `evals/asserts.ts` and `evals/scenarios.ts` to validate Reactive Native v2 payloads, `present_visual` `hostActions` grounding, and add scenario `e_career_pivot`.
- [ ] **Step 2: Run full local verification gate:**
  - `npm test`
  - `npm run test:ui-contract`
  - `npx tsc --noEmit`
  - `npm run build`
- [ ] **Step 3: Commit** `test(agent): update visual fixtures, split-canvas width contracts and eval asserts`.

### Task 4.3: Linux Visual Baselines & CI Gate (Stop Points Respected)

- [ ] **Step 1:** Push branch and dispatch `.github/workflows/visual-baselines.yml` (`scope=public`) so Linux Playwright (`mcr.microsoft.com/playwright:v1.64.1-noble`) renders the updated PNGs under `dashboard/tests/visual/__screenshots__/`.
- [ ] **Step 2:** `git pull` (fast-forward/merge, never rebase) and visually inspect every new/updated light & dark PNG at mobile (`375`/`390`) and desktop (`1280`/`1440`/`2000`) with `read_file` to verify spacing, contrast, chart legibility, and split-canvas alignment.
- [ ] **Step 3:** Confirm CI workflows (`Dashboard tests`, `Public visual`, `Sandbox enforcement`, `Render smoke`) are green.
- [ ] **Step 4: Stop for Andrew** before running any authenticated preview turns or paid OpenRouter eval passes.
