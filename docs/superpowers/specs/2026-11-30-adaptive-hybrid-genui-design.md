# Adaptive Hybrid Generative UI & Contextual Split Canvas: Design Spec

Date: 2026-11-30. Status: approved architectural direction; formal implementation spec ("spec 09").

Grounding: `main` at `ebb421cd` (after PR #81), `docs/superpowers/specs/2026-11-19-agent-first-redesign-design.md` ("spec 05"), `docs/superpowers/specs/2026-11-27-agent-inline-ui-design.md` ("spec 08"), `docs/ui-contracts.md`, `dashboard/lib/uiContract.ts`, `dashboard/app/visual-regression-contract.test.ts`, and `supabase/migrations/20261125040000_agent_core.sql` + `20261125070000_agent_workspaces.sql`. Paths below are relative to `dashboard/` unless they start with `supabase/`, `docs/`, or `schema.sql`.

Decisions confirmed by Andrew (2026-11-30):

1. **Unified Adaptive UI:** Retire the user-facing `Blocks | Layout | Code` switcher (`VariantSwitcher`) and `"Re-render as"` footer (`RerenderTabs`). The agent automatically routes between **Reactive Native Surfaces** (`present`) for structured domain workflows and **Sandboxed Micro-Visualizers** (`present_visual`) for bespoke visual explanations.
2. **Contextual Split-Pane Canvas:** Keep inline views compact and flush inside the chat stream, while opening multi-tab Application Prep workspaces and deep comparisons in a side-by-side **Split Canvas** on desktop (`>= 1100px`) and a full-height sheet on narrower viewports.
3. **Spec + Plan First:** Land the formal specification and phased implementation plan under `docs/superpowers/` before modifying `dashboard/` production code.

---

## 1. Goals and Non-Goals

### 1.1 Goals

- **G1. End the 3-variant user split and chrome clutter.** Remove `VariantSwitcher`, `RerenderTabs`, `/api/agent/rerender`, the `"GENERATED VIEW"` uppercase badge, and dashed outer frames. Every surface renders in clean, single-border (or flush) chrome without nested box-in-a-box wrappers or repeated titles.
- **G2. Upgrade domain UI into a Reactive Native Composite Kit (`present`).** Unify the best of Variant 1 (grounded React domain polish) and Variant 2 (composition) with a **client-side reactive state store** (priority weight sliders, remote/pay filters, stage selectors, surgical diff toggles) that updates at 60fps with zero model round-trips and zero hallucinated numbers.
- **G3. Upgrade open-ended code views into a Pre-Bundled Sandboxed Visualizer (`present_visual`).** Give the sandboxed iframe a vendored local **Tailwind-token utility stylesheet + `ui` reactive state/DOM/SVG helper + stroke-consistent icon set + upgraded chart renderer**, fix `checkV3Static` so standard JS `//` comments no longer fail validation, and move mutations into a **host-rendered `hostActions` footer** so routine actions run in one click without the 700ms `"The view wants to:"` chip banner.
- **G4. Contextual Split-Pane Canvas (`>= 1100px` desktop split, `< 1100px` sheet).** Inline views stay scannable (`<= 440px` target) in the chat column. Multi-tab workflows (`ApplicationWorkspace` with tailored résumé surgical diffing, requirement-to-evidence map, cover letter editor, and ATS prefill; or 3+ job comparison matrices) dock into a persistent right-hand Canvas pane alongside the live chat composer so users can steer edits conversationally while viewing the artifact.
- **G5. Progressive Streaming Preview.** Replace the static 320px `"Building a view…"` box during `input-streaming` with a live structured preview that renders the streaming title, resolved job monograms/titles from `GatheredData`, and section-matched skeletons as tool arguments stream in.
- **G6. Zero SQL migrations and lossless historical playback.** Existing rows in `agent_threads`, `agent_surfaces`, and `agent_settings` remain 100% readable without schema alterations.

### 1.2 Non-Goals

- Any weakening of spec 05 §10 or spec 08 §10 security boundaries: `srcdoc`, `sandbox="allow-scripts"` only, dual meta CSP (`default-src 'none'`, nonce + salted SHA-256 script/style hashes, Trusted Types `"default"` policy), `MessageChannel` handshake + liveness pings, self-navigation teardown, `frame-src 'none'` on `/agent`, `sandboxSnapshot` contact/EEO stripping, `view-` message write-tool stripping, and non-generative `ConfirmCard`s for spending/high-risk mutations all remain mandatory.
- Any database migration (`supabase/migrations/` or `schema.sql`). Section 3.3 proves none is required.
- Any paid OpenRouter eval pass without explicit operator sign-off.
- Changes to `/shortlist`, `/applications`, `/looking-for`, `/documents`, or `/analytics` standalone workspace pages.

---

## 2. What This Supersedes in Spec 05 and Spec 08

| Earlier Section | Superseded Rule | New Rule in Spec 09 |
|---|---|---|
| Spec 05 §7.1–7.3 | Three user-selectable variants (`1: Blocks`, `2: Layout`, `3: Code`), `VariantSwitcher`, and `"Re-render as"` tabs | One unified Adaptive UI. Two complementary tools in `buildTools`: `present` (Reactive Native Kit, stored with `variant = 1`) and `present_visual` (Sandboxed Visualizer, stored with `variant = 3`, gated by `agentVariant3Enabled`). Legacy stored rows of variants 1, 2, and 3 continue to render via `parseStoredSurface`. |
| Spec 08 §4.1, §6 | No second column at any width; `Expand` is always a `100dvh` fixed full-viewport takeover | Inline views render in the conversation stream; opening a view in Canvas (`displayMode: "canvas"` or user pressing `Open in Canvas`) opens a **side-by-side Split Canvas** at `>= 1100px` (`Chat 5fr | Canvas 7fr`) and a full-screen sheet with docked composer below `1100px`. |
| Spec 08 §5 | `ViewFrame` shows `"GENERATED VIEW"` uppercase badge, dashed border on code views, version tabs, and `"Re-render as"` footer | Clean `SurfaceFrame`: solid `1px solid var(--border)` card (or compact Canvas anchor pill when docked in Split Canvas), header with title + `Open in Canvas` / `Close` action, body, optional host-rendered `hostActions` bar, and optional pending `ask` strip. |
| Spec 08 §7.3 | Static shimmer box (`"Building a view…"`) for all `input-streaming` present calls | `StreamingSurfacePreview` parses partial tool input (`parsePartialSurfacePreview`) and shows progressive header, resolved job pills, and section skeletons; falls back to the quiet shimmer before keys arrive. |
| Spec 08 §9 | Variant 3 kit provides only `jb-*` bespoke classes, imperative `host.el`, flat `host.chart`, and bans `//` comments | Sandbox kit adds token-backed utility classes (`KIT_UTILITY_CSS`), reactive `ui.mount(root, initialState, render)` + `ui.h` + `ui.icon` (24 stroke icons matching `Icon.tsx`), upgraded `host.chart` (rounded bars, gridlines, hover readout, threshold line), and protocol-aware URL scanning in `checkV3Static` that permits normal JS `//` comments. |

Everything else in spec 05 and spec 08 (turn persistence via `after()`, `StepsRow` summarization, `maxViewsPerTurn = 3`, `repairsLeft = { n: 1 }`, `ask` bridge rate limits and `view-` write-stripping, RLS, `ConfirmCard`, `UndoToast`) stands.

---

## 3. Unified Adaptive Tooling & Zero-Migration Storage

### 3.1 Tool Split: `present` vs. `present_visual`

`lib/agent/tools/index.ts` (`attendedInteractiveTools`) exposes:

1. **`present` (`lib/agent/tools/present.ts`)** — Primary UI tool (~85–90% of visual turns).
   - Accepts `{ surfaceId?: string, payload: SurfacePayloadNative }`.
   - Used whenever the turn displays, compares, filters, ranks, triages, or edits domain entities: reviewed jobs, shortlist items, application prep packages, search memo proposals, profile readbacks, intake questions, or pipeline metrics.
   - Validation: `validateNativeSurface(payload, ctx.gathered)` checks strict Zod schema, verifies all referenced `jobId`s / `metricRef`s / `proposalId`s exist in `ctx.gathered`, and validates initial reactive state keys. One repair attempt (`ctx.repairsLeft`) is granted on validation error (upgraded from V1's immediate fallback so minor schema slips self-heal cleanly); if repair fails, stores `fallbackSurface(ctx.gathered)` with `outcome: "fallback"`.
   - Stored in `agent_surfaces` with `variant = 1`.

2. **`present_visual` (`lib/agent/tools/presentVisual.ts`)** — Secondary bespoke visualizer tool (~10–15% of visual turns), included in `attendedInteractiveTools` **only when `ctx.variant3Enabled === true`**.
   - Accepts:
     ```ts
     export interface PresentVisualInput {
       surfaceId?: string;
       payload: {
         variant: 3;
         title: string;                      // 1..80 chars
         displayMode?: "inline" | "canvas";  // default "inline"
         html: string;                       // 1..60_000 UTF-8 bytes
         hostActions?: ActionIntent[];       // 0..4 validated closed-enum intents rendered on host chrome
       };
     }
     ```
   - Used **only** when the user asks an open-ended visual, conceptual, or simulation question that the native composite catalog cannot express: e.g., career-pivot skill-transfer maps, compensation/equity tradeoff calculators, interview preparation roadmaps, or custom multi-axis scatter/diagram explorations.
   - Validation: `validateSurfaceV3` validates `title`, `displayMode`, `html` (`checkV3Static`), and validates every entry in `hostActions` against `ActionIntentSchema` and `ctx.gathered` job ownership (`intentJobIds` must exist in `ctx.gathered.jobs`). Uses the shared `ctx.repairsLeft` one-repair path, falling back to `fallbackSurface(ctx.gathered)` on second failure.
   - Stored in `agent_surfaces` with `variant = 3`.

3. **Shared Turn Cap (`ctx.views`):**
   - Both `present` and `present_visual` call the shared slot reservation helper `claimViewSlot(ctx, step)` (`AGENT_LIMITS.maxViewsPerTurn = 3`). Parallel calls across both tools in the same step share the counter synchronously before the first `await`.

### 3.2 Routing Guidance in `lib/agent/context.ts`

`fixedRules` and `scenarioRules` drop `"Layout variant: N"` and `EARLIER_STYLE_NOTE` (kept only as a no-op-safe historical parser if needed) and replace `variantGrammar` with `adaptiveUiRules({ variant3Enabled })`:

- **Rule A (Tool selection):** Use `present` for all job cards, multi-job comparisons, interactive weight/filter rankings, shortlist triage, application prep workspaces, résumé/cover-letter previews, intake forms, memo diffs, and pipeline funnels. Use `present_visual` (when enabled) only for bespoke visual explanations, skill-bridge diagrams, custom calculators, or conceptual timelines that `present` composites do not cover.
- **Rule B (Display mode selection):** Set `displayMode: "inline"` (the default) for focused, scannable views (`<= 4` items or a single chart/comparison). Set `displayMode: "canvas"` when opening an `ApplicationWorkspace`, comparing `3+` jobs across full criteria, or building a multi-tab workspace the user will iterate on across turns.
- **Rule C (Anti-redundancy & prose restraint):** Never repeat the surface `title` as an `<h1>`/`<h2>` inside the surface, and never restate table rows, scores, or salary figures in prose below the view—write at most a 1–2 sentence takeaway or recommendation.

### 3.3 Storage Compatibility (Why Zero SQL Migration Is Required)

Checked against `supabase/migrations/20261125040000_agent_core.sql` and `20261125070000_agent_workspaces.sql`:

- `agent_threads.variant` (`CHECK (variant IN (1, 2, 3))`, `DEFAULT 1`): new threads always write `1`. Existing threads with `variant` `1`, `2`, or `3` load normally; `loop.ts` ignores `thread.variant` and uses the unified adaptive toolset (respecting `appSettings.agentVariant3Enabled` for `present_visual`).
- `agent_surfaces.variant` (`CHECK (variant IN (1, 2, 3))`): `present` writes `1`; `present_visual` writes `3`.
- `agent_surfaces.payload` (`jsonb NOT NULL`):
  - Legacy Variant 1 rows (`{ variant: 1, title?, blocks: [...] }`) continue to match `LegacySurfacePayloadV1Schema`.
  - New Reactive Native rows write `{ variant: 1, version: 2, title?, displayMode?, state?, sections: [...] }` (`ReactiveSurfacePayloadSchema`).
  - Legacy Variant 2 rows (`{ variant: 2, title?, root: {...} }`) continue to parse in `parseStoredSurface` via `validateSurfaceV2` and render through `TreeRenderer` (kept strictly as a read-only legacy renderer until historical dev threads are cleared, or mapped cleanly).
  - Variant 3 rows (`{ variant: 3, title, displayMode?, html, hostActions? }`) are backward-compatible with `SurfacePayloadV3Schema` because `displayMode` and `hostActions` are optional fields.

---

## 4. Reactive Native Composite Kit (`present`)

### 4.1 Schema & Reactive State Model (`lib/agent/surfaces/native/`)

Every `ReactiveSurfacePayload` may declare initial local UI state and an ordered list of `1..6` sections:

```ts
export interface ReactiveSurfaceState {
  /** Priority weights (0..100) for client-side re-ranking in TradeoffMatrix. */
  weights?: {
    fit?: number;
    remote?: number;
    pay?: number;
    requirements?: number;
  };
  /** Boolean quick-filters toggled in place. */
  remoteOnly?: boolean;
  hideFlagged?: boolean;
  /** Active stage filter in FunnelDiagnostic ("all" | ApplicationStage). */
  activeStage?: string;
  /** Active tab in ApplicationWorkspace ("resume" | "evidence" | "cover" | "answers"). */
  activePrepTab?: "resume" | "evidence" | "cover" | "answers";
}

export interface ReactiveSurfacePayload {
  variant: 1;
  version: 2;
  title?: string;                        // 1..80 chars
  displayMode?: "inline" | "canvas";     // default: "canvas" if sections includes ApplicationWorkspace, else "inline"
  state?: ReactiveSurfaceState;
  sections: ReactiveSection[];           // 1..6 sections
}
```

### 4.2 High-Craft Native Sections (`components/agent/native/`)

All sections render using Rolefit's semantic tokens (`globals.css`), shared primitives (`Button`, `Badge`, `SegmentedControl`, `SelectField`, `TextField`, `Icon`), and `Recharts` (`data-ui-visual="data-viz"`):

1. **`TradeoffMatrix`** (`{ type: "TradeoffMatrix", jobIds: string[] (2..8), criteria?: CriterionKey[], showWeightSliders?: boolean, payFloor?: number, verdict?: string }`)
   - **Replaces:** static 2-job `JobComparison` + flat `ShortlistQueue` walls.
   - **Visuals & Reactivity:**
     - Optional compact top control strip with interactive sliders (`Fit`, `Remote`, `Compensation`, `Requirements Met`) + `Remote only` toggle (`data-ui-contract-composite` range control with `44px` hit height and tabular value readout).
     - Deterministic client-side scoring formula (`computeWeightedRank` in `lib/agent/surfaces/native/ranking.ts`) computed strictly from `GatheredData` (`review.fitScore`, `job.remote`, `review.payMin`/`payMax` vs. `payFloor`, `requirements` met ratio). Numbers displayed for pay, base fit score, location, and posting age remain exact DB values; the live weighted rank badge updates at 60fps as sliders move.
     - Each ranked row shows: company monogram avatar (`--logo-1`..`--logo-16` hash palette from `globals.css`), rank badge, job title + `PostingLink`, horizontal salary band bar plotted against `payFloor`, requirement pills (`Icon name="check"` met, warning gap pills with hover/focus tooltip), and **one-click optimistic `Shortlist` / `Skip` / `Open Prep`** host actions.
     - **Contextual Memo Bridge:** When the user adjusts sliders significantly away from neutral (>= 25pt shift) and no memo proposal is pending, a quiet inline footer prompt offers *"Ask agent to save these priorities to your Search Memo"* (sends a normal user message on click, never mutates the memo silently).

2. **`ApplicationWorkspace`** (`{ type: "ApplicationWorkspace", jobId: string, defaultTab?: "resume" | "evidence" | "cover" | "answers", highlights?: Array<{ section: string, rationale: string }>, evidenceRows?: Array<{ requirementIndex: number, evidence: string, gap: boolean }> }`)
   - **Replaces:** separate stacked `PrepChecklist` + `EvidenceMap` + `DocumentPreview` boxes.
   - **Visuals & Reactivity:**
     - Defaults to `displayMode: "canvas"` so on desktop it opens automatically in the right-hand Split Canvas!
     - Segmented header tabs: **Tailored Résumé** | **Evidence Map (X/Y)** | **Cover Letter** | **ATS Answers**, plus status pill (`Generating…` live-polled via `GenerationToastProvider` / `reloadSurfaceRowsAction`, or `Grounded` check badge) and primary `Apply on {ATS}` link + `Mark applied` button.
     - **Tailored Résumé tab:** Clean document sheet styling (`--bg-surface`, typographic hierarchy), optional agent `highlights` callout banner explaining what angle was emphasized, quick conversational steering chips (*"Emphasize platform scale"*, *"Tighten summary"* -> pre-populates or sends a user refinement request with one click), and PDF download button.
     - **Evidence Map tab:** Coverage summary meter + requirement rows grounded against `gathered.reviews[jobId].requirements` with green/amber semantic indicators.
     - **Cover Letter & ATS Answers tabs:** Inline editable cover letter draft (wired to existing `coverLetterEdits` action) and copyable prefilled screening answers.

3. **`FunnelDiagnostic`** (`{ type: "FunnelDiagnostic", stageMetricRef?: number, trendMetricRef?: number, responseRateMetricRef?: number, takeaway?: string }`)
   - **Replaces:** disconnected `StatRow` + `MetricChart` + `StaleList` blocks.
   - **Visuals & Reactivity:**
     - Interactive 4-up stage KPI cards (`Preparing`, `Applied`, `Interviewing`, `Offer`) + proportional stacked pipeline bar. Clicking any stage card sets `state.activeStage` locally in 0ms!
     - Below the chart/bar, the filtered application list updates immediately from `gathered.applications` (highlighting stale `> 10d` items with amber status dots and direct `Update stage` / `Open tracker` buttons), plus `Pin to Analytics`.

4. **`JobSpotlight`** (`{ type: "JobSpotlight", jobId: string, pitch?: string, watchout?: string }`)
   - Compact single-job card (`<= 220px` tall) with monogram tile, fit ring (`data-fit-score-ring`), pay & arrangement metadata, two concise `pitch` / `watchout` lines, and direct `Shortlist` / `Skip` / `Prep in Canvas` buttons.

5. **Preserved Streamlined Sections:** `MemoProposal` (inline diff card with `Approve` / `Edit` / `Decline`), `IntakeForm` (interactive multi-choice/location/text form), `ProfileSummary` (compact 2-column parsed résumé facts), and `Callout` (compact contextual banner). All stripped of double outer borders when rendered inside a multi-section `SurfaceFrame` (separated by hairline `1px solid var(--border)` dividers instead of nested cards!).

### 4.3 Optimistic Host Actions

When a user clicks a reversible low-risk intent (`shortlist.set`, `application.set_stage`, `analytics.pin`, `memo.resolve`) inside a Reactive Native surface:
1. The button immediately reflects optimistic pending/completed state locally in `SurfaceHost` (0ms perceived latency, no external chip!).
2. `executeIntentAction` runs on the server, logs to `agent_actions`, and pops `UndoToast`. On failure, local optimistic state rolls back and shows the error toast.
3. High-risk / allowance-spending intents (`application.prepare`) still return `{ kind: "confirm" }` and render `ConfirmCard` right in the active dock.

---

## 5. Upgraded Sandboxed Visualizer (`present_visual`)

### 5.1 Security Invariants Preserved

All browser isolation controls from spec 05 §10 and spec 08 §10 remain unchanged:
- `iframe` with `sandbox="allow-scripts"` only (opaque origin), `referrerPolicy="no-referrer"`, `srcdoc` assigned before mount.
- Dual `<meta http-equiv="Content-Security-Policy">`: Policy 1 (`default-src 'none'; img-src data:; script-src 'nonce-…'; style-src 'nonce-…'`) + Policy 2 (salted SHA-256 hashes of every inline `<script>` and `<style>`, `require-trusted-types-for 'script'; trusted-types default`).
- `SANDBOX_HOST_PATHS` `frame-src 'none'` header on `/agent/:path*`, `/ui-gallery/sandbox-harness`, and `/ui-gallery/surface-replay`.
- `MessageChannel` port handshake (`ready` -> `init` -> `inited`), 1s heartbeat `ping`/`pong`, second-load and `navigating` teardown, `sandboxSnapshot` (no job descriptions, no contact details, no EEO), and `ask` 280-char normalization + `view-` write-tool stripping.

### 5.2 Fixing `checkV3Static` False Rejections (`lib/agent/surfaces/v3/document.ts`)

**Problem today:** `URL_PATTERNS` contains `[/\/\//, '"//" (a URL, or a // comment: use /* */ comments)']`, which rejects ordinary JS `//` comments that LLMs emit by habit, burning the turn's single repair slot on harmless comments.

**Fix:** Replace the bare `/\/\//` pattern with protocol-relative URL detection:
- Reject scheme URLs (`/(?:https?|ftp|ws|wss|javascript|vbscript|blob|file):/i` and `data:` document MIME types) on raw and HTML-entity-decoded text.
- Reject protocol-relative URLs matching `/(?:^|[\s"'(=,`])\/\/[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+/i` (e.g., `//example.com`, `src="//evil.io"`) on raw and decoded text, while `scanStartTags` continues to reject `href`, `xlink:href`, `src`, `target`, `form`, `iframe`, `link`, `meta`, `base`, etc.
- Update `kit.test.ts` and `document.test.ts`: verify `// single-line comment` in `<script>` passes `checkV3Static`, while `//evil.com/leak`, `https://evil.com`, `&#x2f;&#x2f;evil.com`, and `<a href="//evil.com">` all still fail `checkV3Static` AND remain blocked by CSP in `sandbox.spec.ts`.

### 5.3 Vendored Token-Utility CSS + `ui` Reactive Helper (`lib/agent/surfaces/v3/kit.ts`)

To align with LLM post-training priors without external CDNs or `unsafe-eval`:

1. **Flush Body & Token Utility Classes (`KIT_UTILITY_CSS`):**
   - Body defaults to `padding: var(--space-4); background: transparent; color: var(--text-primary);` (no double background clash inside `SurfaceFrame`).
   - Utility classes mapped 1-to-1 to Rolefit's `KIT_TOKENS` (light & dark automatic sync):
     - Layout: `flex`, `inline-flex`, `flex-col`, `flex-wrap`, `items-start`, `items-center`, `items-baseline`, `justify-between`, `justify-end`, `grid`, `grid-cols-1`..`grid-cols-4`, `sm:grid-cols-2`, `sm:grid-cols-3`, `gap-1`..`gap-6`, `space-y-1`..`space-y-4`, `w-full`, `min-w-0`, `shrink-0`, `flex-1`.
     - Surfaces & Borders: `card` (`bg-surface`, `1px solid var(--border)`, `radius-card`, `p-4`), `card-muted` (`bg-muted`), `border`, `border-t`, `border-b`, `rounded-md`, `rounded-lg`, `rounded-xl`, `rounded-full`, `p-2`..`p-5`, `px-2`..`px-4`, `py-1`..`py-3`.
     - Semantic Tints: `pill`, `pill-accent`, `pill-success`, `pill-warning`, `pill-danger` (using `--accent-bg`/`--accent`/`--accent-border`, etc.).
     - Typography: `text-xs`, `text-sm`, `text-base`, `text-lg`, `text-xl`, `font-medium`, `font-semibold`, `font-bold`, `font-mono`, `tabular-nums`, `uppercase`, `tracking-wide`, `truncate`, `text-primary`, `text-secondary`, `text-muted`, `text-accent`, `text-success`, `text-warning`, `text-danger`.

2. **Declarative State & Icon Helpers on `host` (`ui` alias exposed as `window.ui` and `host.ui`):**
   - `ui.mount(rootOrSelector, initialState, (state, setState) => Node | Node[])`: tiny (~60-line) reactive state container that re-renders cleanly on `setState(patchOrUpdater)`, preserving focus by `id`/`name` on active inputs (`<jb-slider>`, `<jb-select>`, `<jb-segmented>`, `<jb-field>`, `<button data-key>`), and automatically notifying the resize observer.
   - `ui.h(tag, attrs, ...children)` & `ui.svg(tag, attrs, ...children)`: concise declarative Hyperscript builders (allowing `onClick`, `onInput`, `onChange` functions wired automatically via `addEventListener`, `class`, `dataset`, `aria-*`, and text children via `textContent`).
   - `ui.icon(name, size?)`: returns an inline `<svg>` from a curated 20-icon stroke set (`check`, `alert`, `sparkles`, `arrow-right`, `sliders`, `briefcase`, `map-pin`, `dollar`, `clock`, `layers`, `git-branch`, `target`, `trending-up`, `file-text`, `shield`, `star`, `filter`, `search`, `chevron-right`, `info`), matching `components/ui/Icon.tsx` (`stroke-width="1.75"`, `aria-hidden="true"`).
   - **Upgraded `host.chart(el, spec)`:** Rounded bar corners (`rx="4"`), subtle dashed horizontal gridlines (`--border`), optional `referenceLine?: { value: number, label: string, tone?: ChartTone }` (e.g., `$180k floor`), and an interactive hover/focus value readout header above the SVG so charts feel alive without cluttered button strips unless `onSelect` is explicitly requested.

3. **One-Click Host Footer Actions (`hostActions`):**
   - `present_visual` encourages putting mutations (`shortlist.set`, `application.prepare`, `open`, `compare`) in `payload.hostActions` rather than inside iframe HTML.
   - `SurfaceFrame` renders `hostActions` directly in a clean host-drawn footer bar using `Button` + `describeIntent` labels—giving 0ms one-click execution with zero clickjacking surface!
   - `host.action(...)` inside the iframe remains supported as a fallback (retaining `CHIP_ARM_MS` arming in `SandboxFrame`), and `host.ask(text)` remains the up-channel for clicking nodes in a diagram to propose a conversational follow-up.

---

## 6. Spatial Layout: Flush Inline + Contextual Split-Pane Canvas

### 6.1 Layout Modes on `/agent`

`AgentPageView` and `AgentChat` coordinate `canvasChainId: string | null`:

| Viewport | Canvas Closed (`canvasChainId === null`) | Canvas Open (`canvasChainId !== null`) |
|---|---|---|
| **Desktop (`>= 1100px`)** | Sidebar `220px` + Conversation column `minmax(0, 860px)` centered inside `1440px` wrap. | Page wrap expands to `min(100%, 1600px)`. Thread list collapses into a `Conversations` popover button in `.rf-agent-toolbar`. Main area splits into **`Chat (minmax(380px, 5fr))` + `Canvas Pane (minmax(480px, 7fr))`**, with Canvas `position: sticky; top: var(--space-4); max-height: calc(100dvh - 96px)`. |
| **Narrow / Tablet (`< 1100px`)** | Single column (as spec 08 §12). | Full-viewport non-modal dialog sheet (`position: fixed; inset: 0; z-index: 50`) with the chat composer docked at the bottom (`useExpandedDock` from spec 08 §6.2), `Escape` and `Back` (`popstate`) closing back to inline. |

### 6.2 Auto-Open & Manual Toggle Rules

1. **Auto-open:** When a newly arrived surface in the active turn has `displayMode === "canvas"` (default for `ApplicationWorkspace`, or explicitly set by the model for deep 3+ job comparisons / complex visualizers), `AgentChat` sets `canvasChainId` to that surface's `chainId` automatically. If a newer turn updates that same chain (`supersedes`), `canvasChainId` stays pinned on that chain and updates in place!
2. **Inline Anchor Card (when docked in Desktop Split Canvas):**
   - For **Reactive Native surfaces (`kind: "reactive"` / `kind: "blocks"`)**: while `chain.chainId === canvasChainId` on desktop (`>= 1100px`), the inline slot in the message renders a compact 56px **Canvas Anchor Card** (`title`, `"Open in Canvas"` active badge, `"Focus Canvas"` / `"Move inline"` toggle), while `<CanvasPane>` renders the full `SurfaceHost` sharing the lifted reactive state (`surfaceStates[chainId]`).
   - **Critical Iframe Non-Reparenting Invariant (`kind: "sandbox"`):** As established in spec 08 §6.1, moving a mounted `<iframe>` in the DOM reloads it and trips `self_navigation`. Therefore, for a `sandbox` surface opened in Canvas at `>= 1100px`, we apply the split-pane docking via CSS positioning (`position: fixed` right-half dock track aligned with `.rf-agent-canvas-slot` geometry written via CSS custom properties `--rf-canvas-left`, `--rf-canvas-top`, `--rf-canvas-w`, `--rf-canvas-h` measured by `ResizeObserver`, while leaving a placeholder anchor card in the transcript flow!). The `<section class="rf-view">` DOM node **never moves**, `iframe` load count stays `1`, and `expand-no-reload` passes in Chromium, Firefox, and WebKit!

### 6.3 Clean `SurfaceFrame` Chrome (Replacing Cluttered `ViewFrame`)

```
<section class="rf-view" data-chain-id data-canvas-open aria-label="View: {title}">
  <header class="rf-view__header">
    <h3 class="rf-view__title">{title}</h3>
    <Button variant="ghost" size="sm">{open ? "Close" : "Canvas"}</Button>
  </header>
  <div class="rf-view__body">  SurfaceHost (flush sections, no nested outer border)  </div>
  <div class="rf-view__host-actions">  optional hostActions buttons (present_visual)  </div>
  <div class="rf-view__requests">  optional pending ask / legacy frame chip  </div>
</section>
```

- Removed from `ViewFrame`: `GENERATED_VIEW_LABEL` (`"Generated view"`), `data-frame="dashed"`, `VersionTabs`, and `RerenderControls` (`"Re-render as Blocks | Layout | Code"`).
- `DEGRADED_CAPTION` (`"Shown in simplified layout."`) appears quietly in `.rf-view__header` only when `showsDegradedCaption(surface)` is true.

---

## 7. Progressive Streaming Preview (`StreamingSurfacePreview`)

In `AgentChat.tsx`, when a `tool-present` or `tool-present_visual` part has `state === "input-streaming"` or `state === "input-available"` (before `loadSurfaceAction` resolves):

1. `parsePartialSurfacePreview(toolName, part.input, gatheredHints)` (pure, total-parsed, never throws) extracts whatever partial fields have streamed so far:
   - `title?: string`
   - `displayMode?: "inline" | "canvas"`
   - `sectionTypes: string[]` (for `present`, e.g. `["TradeoffMatrix"]`)
   - `jobIds: string[]` (up to 6 valid `JOB_ID_RE` strings spotted so far)
2. `StreamingSurfacePreview` renders inside `.rf-view` chrome immediately:
   - Header shows the streamed `title` (or `"Preparing view…"` before `title` arrives) with a subtle pulse indicator (`prefers-reduced-motion` safe).
   - Body renders tailored skeleton rows matching `sectionTypes[0]` (e.g., comparison slider bar + 2–3 card skeletons for `TradeoffMatrix`; 4-tab document skeleton for `ApplicationWorkspace`; chart bar skeleton for `FunnelDiagnostic` or `present_visual`).
   - Once `output-available` arrives and `loadSurfaceAction` resolves, `SurfaceFrame` swaps smoothly in place without layout jump.

---

## 8. UI Contracts, Accessibility, Testing & Evals

### 8.1 Static UI Contract (`npm run test:ui-contract`)

Every `.tsx` and `.css` file under `app/` and `components/` must pass `auditProductionUi()` (`lib/uiContract.ts`) with **zero broad file allowlists**:
- No raw `<button>`, `<input>`, `<select>`, `<textarea>`, or `<a>` outside shared primitives (`components/ui/*`), except narrowly marked semantic composite wrappers (`data-ui-contract-composite` on the `TradeoffMatrix` weight-slider control, preserving `min-height: var(--target-size)` = `44px`).
- No Unicode control glyphs (`✓`, `✕`, `★`, `→`, `⚠`, `◐`, etc.) in `.tsx` files—use `<Icon name="..." />` from `components/ui/Icon.tsx` (adding any needed icon paths cleanly to `Icon.tsx` with unit tests).
- Dynamic data-driven widths on salary range bars and proportional funnel bars use a small CSS custom property or a narrowly marked `data-ui-contract-geometry` attribute on that exact bar fill element, with a unit test in `ui-contract.test.ts` proving unmarked inline geometry still fails.
- All colors use semantic `var(--...)` tokens from `globals.css` (light + dark parity enforced by `globals.theme.test.ts` and `no-raw-hex.test.ts`).

### 8.2 Accessibility

- Split Canvas (`>= 1100px`) is a `<aside aria-label="Canvas: {title}">` landmark beside `<section aria-label="Conversation">`, so both regions remain keyboard-reachable simultaneously without `inert` trapping desktop co-editing!
- Narrow Sheet (`< 1100px`) keeps `role="dialog"`, `aria-modal="false"`, `inertOthers([sheetEl, dockEl])`, `Escape` (from host and sandbox `escape` port message), and `popstate` Back handling.
- All interactive sliders, stage filter cards, and tabs meet `44×44px` minimum target size and announce values via `aria-valuetext` / `aria-pressed` / `role="tablist"`.

### 8.3 Visual Regression & Sandbox Suites

- Update `AGENT_PAGE_FIXTURE_STATES`, `AgentPageFixture.tsx`, `tests/visual/routes.ts`, `tests/visual/agent-page-widths.spec.ts`, and `app/visual-regression-contract.test.ts`:
  - Remove obsolete variant-switcher states (`page-blocks`, `page-layout`, `page-code`).
  - Update existing states (`page-surface`, `page-views-multi`, `page-view-building`, `page-view-updated`, `page-view-degraded`, `page-ask-pending`, `page-code-chart`) to the clean `SurfaceFrame` + new Reactive Native & Visualizer fixtures.
  - Add new states:
    - `agent-page-tradeoff-matrix`: `TradeoffMatrix` with priority sliders, salary range bars, requirement pills, and one-click actions.
    - `agent-page-canvas-prep`: Desktop Split-Pane Canvas (`>= 1100px`) / Mobile Sheet (`390px`) showing `ApplicationWorkspace` alongside conversation.
    - `agent-page-funnel-diagnostic`: Interactive `FunnelDiagnostic` with stage selector cards and filtered stale follow-ups.
    - `agent-page-visual-pivot`: `present_visual` skill-bridge diagram using the new `KIT_UTILITY_CSS` + `ui.mount` + `hostActions` footer.
- `tests/sandbox/sandbox.spec.ts`: all existing security & `ask-*` cases stay green; add `comments-allowed-urls-blocked`, `kit-ui-mount-reactive`, `host-actions-footer`, and `canvas-dock-no-reload` across Chromium, Firefox, and WebKit.

### 8.4 Evals (`lib/agent/evals/`)

- Update `scenarios.ts`, `asserts.ts`, `misstatements.ts`, and `measures.ts` so deterministic asserts verify both `present` (Reactive Native v2) and `present_visual` (`hostActions` + rendered DOM fact parity).
- Retire the 3-variant A/B matrix runner defaults in favor of evaluating the unified Adaptive agent across all 4 golden scenarios (`a_resume_upload`, `b_compare`, `c_prep`, `d_weekly`) + a new `e_career_pivot` scenario exercising `present_visual`. **No paid OpenRouter eval runs execute during implementation PRs.**
