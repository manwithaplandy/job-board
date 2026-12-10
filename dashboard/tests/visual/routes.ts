export type VisualAccess = "public" | "authenticated";
export type VisualShell = "none" | "app" | "board" | "entry";
export type VisualFamily = "entry" | "legal" | "system-states" | "board" | "companies" | "analytics" | "billing" | "profile" | "admin" | "onboarding" | "feedback" | "agent" | "workspaces";

export interface VisualRoute {
  id: string;
  path: string;
  access: VisualAccess;
  family: VisualFamily;
  state: string;
  shell: VisualShell;
  source?: string;
  fixtureFor?: VisualFamily;
  authState?: "normal" | "onboarding";
  /** Operator-only route. The established visual identity is deliberately not an admin, so
   *  the matrix asserts it is denied (404) rather than screenshotting operator data; the
   *  admin surfaces' visuals come from the deterministic admin fixture. */
  adminOnly?: true;
  /** Preview deployments read the production database, so these regions change between
   *  runs. `hide` removes data-dependent or conditional regions from layout during the
   *  screenshot (keeping page geometry data-independent); `mask` paints over fixed-size
   *  live values in place. Runtime contracts still run on the full, unmodified page, and
   *  the hidden bodies are covered pixel-for-pixel by the gallery fixtures. */
  live?: { hide: string[]; mask: string[] };
  /** A test driver rather than a product surface: declared so the inventory stays complete,
   *  and skipped by the screenshot matrix (no baseline). The value says which suite drives it. */
  harness?: string;
  /** Screenshot the viewport, not the full page: for a route fixed to the viewport with the
   *  page's scrolling off, where a full-page capture would lay it out again at the document's
   *  height. No route uses it since the expanded agent views went (spec 10, plan Task 1.9). */
  viewportOnly?: true;
}

const fixture = (family: VisualFamily, state: string): VisualRoute => ({
  id: `${family}-${state}-fixture`, path: `/ui-gallery/states/${family}-${state}`,
  access: "public", family, state, shell: "none", fixtureFor: family,
});

/** Canonical route/state inventory; every entry runs in both themes at both viewports. */
export const VISUAL_ROUTES: VisualRoute[] = [
  { id: "login-default", path: "/login", access: "public", family: "entry", state: "default", shell: "entry", source: "app/login/page.tsx" },
  { id: "login-error", path: "/login?error=Something%20went%20wrong.%20Please%20try%20again.", access: "public", family: "entry", state: "error", shell: "entry", source: "app/login/page.tsx" },
  { id: "signup-default", path: "/signup", access: "public", family: "entry", state: "default", shell: "entry", source: "app/signup/page.tsx" },
  { id: "reset-password", path: "/reset-password", access: "public", family: "entry", state: "reset", shell: "entry", source: "app/reset-password/page.tsx" },
  { id: "reset-password-update", path: "/reset-password/update", access: "authenticated", family: "entry", state: "update", shell: "entry", source: "app/reset-password/update/page.tsx", authState: "normal" },
  { id: "privacy", path: "/privacy", access: "public", family: "legal", state: "default", shell: "none", source: "app/privacy/page.tsx" },
  { id: "terms", path: "/terms", access: "public", family: "legal", state: "default", shell: "none", source: "app/terms/page.tsx" },
  { id: "primitive-and-state-gallery", path: "/ui-gallery", access: "public", family: "system-states", state: "interaction-contracts", shell: "none", source: "app/ui-gallery/page.tsx" },
  // The variant 3 sandbox enforcement harness (plan Task 2.7): hostile frames that make
  // requests to a local canary, driven only by tests/sandbox/sandbox.spec.ts.
  { id: "agent-sandbox-harness", path: "/ui-gallery/sandbox-harness", access: "public", family: "agent", state: "sandbox-harness", shell: "none", source: "app/ui-gallery/sandbox-harness/page.tsx", harness: "tests/sandbox/sandbox.spec.ts" },
  { id: "agent-sandbox-harness-baseline-csp", path: "/ui-gallery/sandbox-harness/baseline-csp", access: "public", family: "agent", state: "sandbox-harness-baseline-csp", shell: "none", source: "app/ui-gallery/sandbox-harness/baseline-csp/page.tsx", harness: "tests/sandbox/sandbox.spec.ts" },
  // The Astryx theme proof page (Astryx plan Task 1): one of every control, read for computed
  // styles in both modes by tests/theme/theme-contract.spec.ts. Task 14 gives it baselines.
  { id: "theme-proof", path: "/ui-gallery/theme-proof", access: "public", family: "system-states", state: "theme-proof", shell: "none", source: "app/ui-gallery/theme-proof/page.tsx", harness: "tests/theme/theme-contract.spec.ts" },
  // The production profile settings forms with fixed data and a stubbed save action (Astryx plan Task 5),
  // driven by tests/theme/profile-forms.spec.ts: the first edit to each kind of field is kept, saved and reset.
  { id: "profile-forms-harness", path: "/ui-gallery/profile-forms", access: "public", family: "profile", state: "forms-harness", shell: "none", source: "app/ui-gallery/profile-forms/page.tsx", harness: "tests/theme/profile-forms.spec.ts" },
  // The production board with fixed rows and stubbed actions (Astryx plan Task 6), driven by
  // tests/theme/board.spec.ts: card selection, the filter menus, the pay slider, the virtualized list, typing.
  { id: "board-harness", path: "/ui-gallery/board", access: "public", family: "board", state: "harness", shell: "board", source: "app/ui-gallery/board/page.tsx", harness: "tests/theme/board.spec.ts" },
  // The production job detail with fixed data and stubbed actions (Astryx plan Task 7), driven by
  // tests/theme/board.spec.ts: real typing in its forms, each generation panel's states, 44px controls.
  { id: "board-detail-harness", path: "/ui-gallery/board/detail", access: "public", family: "board", state: "detail-harness", shell: "none", source: "app/ui-gallery/board/detail/page.tsx", harness: "tests/theme/board.spec.ts" },
  // The production workspace and companies pages' bodies in the app shell, with fixed sample data and stubbed
  // actions (Astryx plan Task 8), driven by tests/theme/workspaces.spec.ts: each row action, the memo's typing,
  // status changes, failure and Undo, no overflow at 390px, every control 44px, every chip 4.5:1.
  { id: "workspaces-harness", path: "/ui-gallery/workspaces", access: "public", family: "workspaces", state: "harness", shell: "none", source: "app/ui-gallery/workspaces/page.tsx", harness: "tests/theme/workspaces.spec.ts" },
  // The agent page's harness (Astryx plan Task 10): the real page tree from a server component with stubbed routes,
  // driven by its browser spec (every state, both modes, 320 to 1440, focus after each action, long content).
  { id: "agent-harness", path: "/ui-gallery/agent", access: "public", family: "agent", state: "harness", shell: "none", source: "app/ui-gallery/agent/page.tsx", harness: "tests/theme/agent.spec.ts" },
  { id: "secondary-harness", path: "/ui-gallery/secondary", access: "public", family: "analytics", state: "harness", shell: "none", source: "app/ui-gallery/secondary/page.tsx", harness: "tests/theme/secondary.spec.ts" },
  // The render smoke's replay page (plan Task 2.11): one recorded or hand-written agent
  // surface by name, rendered only when the server sets SURFACE_REPLAY=1.
  { id: "agent-surface-replay", path: "/ui-gallery/surface-replay", access: "public", family: "agent", state: "surface-replay", shell: "none", source: "app/ui-gallery/surface-replay/page.tsx", harness: "tests/sandbox/render-smoke.spec.ts" },
  { id: "board-default", path: "/", access: "authenticated", family: "board", state: "default", shell: "board", source: "components/rolefit/RolefitBoard.tsx",
    // Pipeline-health operator strip, the review-now panel and the list/detail workspace
    // all track live pipeline/review state; the role counts sit in fixed-width slots.
    live: { hide: [".board-header__operator", "[data-board-shell] .board-filters ~ *"], mask: [".board-filters__count", ".board-filters__summary-count"] } },
  // The ISR twin of the anon board (proxy rewrites anon GET / here) — same RolefitBoard
  // render as board-default, public access, no operator strip.
  { id: "board-public-isr", path: "/board", access: "public", family: "board", state: "default", shell: "board", source: "app/board/page.tsx" },
  { id: "companies-default", path: "/companies", access: "authenticated", family: "companies", state: "default", shell: "app", source: "app/companies/page.tsx",
    // The credit banner follows the shared discovery pipeline; the 200-card corpus list
    // (tens of thousands of px) and its count line change as companies are classified.
    live: { hide: ["[data-company-credit]", "[data-company-toolbar] ~ *"], mask: ["[data-company-tabs]"] } },
  { id: "analytics-default", path: "/analytics", access: "authenticated", family: "analytics", state: "default", shell: "app", source: "app/analytics/page.tsx",
    // KPI deltas and the summary sentence appear/wrap with the data; every section below
    // the section nav is live aggregates (covered by the analytics data-viz fixture).
    live: { hide: [".analytics-kpi-delta", ".analytics-summary", ".analytics-nav ~ *"], mask: [".analytics-kpi-value"] } },
  { id: "agent-default", path: "/agent", access: "authenticated", family: "agent", state: "default", shell: "app", source: "app/agent/page.tsx" },
  // Workspace pages (plan Tasks 1.5 to 1.11) render the user's own rows from the
  // production database below a fixed page header; the gallery fixtures cover the bodies.
  { id: "shortlist-default", path: "/shortlist", access: "authenticated", family: "workspaces", state: "default", shell: "app", source: "app/shortlist/page.tsx",
    live: { hide: ["[data-workspace-live]"], mask: [] } },
  { id: "applications-default", path: "/applications", access: "authenticated", family: "workspaces", state: "applications", shell: "app", source: "app/applications/page.tsx",
    live: { hide: ["[data-workspace-live]"], mask: [] } },
  { id: "looking-for-default", path: "/looking-for", access: "authenticated", family: "workspaces", state: "looking-for", shell: "app", source: "app/looking-for/page.tsx",
    live: { hide: ["[data-workspace-live]"], mask: [] } },
  { id: "documents-default", path: "/documents", access: "authenticated", family: "workspaces", state: "documents", shell: "app", source: "app/documents/page.tsx",
    live: { hide: ["[data-workspace-live]"], mask: [] } },
  { id: "feedback-default", path: "/feedback", access: "authenticated", family: "feedback", state: "default", shell: "app", source: "app/feedback/page.tsx" },
  { id: "billing-default", path: "/billing", access: "authenticated", family: "billing", state: "default", shell: "app", source: "app/billing/page.tsx" },
  { id: "profile-hub", path: "/profile", access: "authenticated", family: "profile", state: "default", shell: "app", source: "app/profile/layout.tsx" },
  { id: "profile-job-preferences", path: "/profile/job-preferences", access: "authenticated", family: "profile", state: "job-preferences", shell: "app", source: "app/profile/layout.tsx" },
  { id: "profile-resume", path: "/profile/resume", access: "authenticated", family: "profile", state: "resume", shell: "app", source: "app/profile/layout.tsx" },
  { id: "profile-application-details", path: "/profile/application-details", access: "authenticated", family: "profile", state: "application-details", shell: "app", source: "app/profile/layout.tsx" },
  { id: "profile-personalization", path: "/profile/application-personalization", access: "authenticated", family: "profile", state: "personalization", shell: "app", source: "app/profile/layout.tsx" },
  { id: "profile-advanced", path: "/profile/advanced", access: "authenticated", family: "profile", state: "advanced", shell: "app", source: "app/profile/layout.tsx" },
  { id: "profile-account", path: "/profile/account", access: "authenticated", family: "profile", state: "account", shell: "app", source: "app/profile/layout.tsx" },
  { id: "admin-tenants", path: "/admin/tenants", access: "authenticated", family: "admin", state: "default", shell: "app", source: "app/admin/tenants/page.tsx", adminOnly: true },
  { id: "admin-invites", path: "/admin/invites", access: "authenticated", family: "admin", state: "invites", shell: "app", source: "app/admin/invites/page.tsx", adminOnly: true },
  { id: "admin-classification", path: "/admin/classification", access: "authenticated", family: "admin", state: "classification", shell: "app", source: "app/admin/classification/page.tsx", adminOnly: true },
  { id: "onboarding", path: "/onboarding", access: "authenticated", family: "onboarding", state: "default", shell: "entry", source: "app/onboarding/page.tsx", authState: "onboarding" },
  ...["selected", "filter-empty", "rejected", "applied", "loading", "error-retry", "generation", "application-package"].map((state) => fixture("board", state)),
  // Long content (Astryx plan Task 12, Review Focus 3): a job card and detail with a long title, a long company and a long
  // primary label, so a pill-shaped control that does not wrap or truncate shows up at 390px. The path is the bare state name.
  { id: "board-long-content-fixture", path: "/ui-gallery/states/long-content", access: "public", family: "board", state: "long-content", shell: "none", fixtureFor: "board" },
  fixture("companies", "empty"), fixture("analytics", "data-viz"), fixture("billing", "current"),
  fixture("profile", "error"), fixture("profile", "disabled"), fixture("profile", "destructive"),
  fixture("admin", "empty"), fixture("agent", "empty"), fixture("agent", "budget"), fixture("agent", "disabled"),
  fixture("agent", "blocks-jobs"),
  fixture("agent", "blocks-prep"),
  fixture("agent", "tree-sample"),
  // The agent page itself (PR K1): the production page layout and chat with fixed threads
  // and messages (components/agent/AgentPageFixture.tsx). The conversation, failed, steps,
  // workspace and chat card states also run at 375, 768, 1024, 1280, 1440 and 2000 wide in
  // agent-page-widths.spec.ts.
  // The steps row (spec 08 section 14.2): a turn in progress with a frozen timer, and a
  // finished turn's eight steps collapsed and open.
  ...["empty", "conversation", "failed", "steps-working", "steps-done", "steps-open"].map((state) => fixture("agent", `page-${state}`)),
  // A view's ask (spec 08 S10.2): the code view's 280-character ask pending on host chrome
  // under the view, wrapping inside its unbroken second half at 375.
  fixture("agent", "page-ask-pending"),
  // Kit chart text (polish wave, item A): a code view's bar chart of the six application
  // stages, whose labels must stay at their CSS size and keep apart at every width.
  fixture("agent", "page-code-chart"),
  // Spec 09: Reactive Native composites, and present_visual with hostActions.
  ...["tradeoff-matrix", "funnel-diagnostic", "visual-pivot"].map((state) => fixture("agent", `page-${state}`)),
  // The workspace pane (spec 10 S10, S11; plan Tasks 1.9 and 3.9), each a stored workspace with
  // native elements: one tab; three tabs with the second marked; an edit being written, its tab
  // pending under "Updating…"; a code view shown as blocks with its caption; a code view; below
  // 1100px the workspace pane shown first; ten tabs at the label limit; an old view kept as a
  // LegacyView tab beside a native one; and the question and memo cards that stay in the chat (S9.2).
  ...["workspace-one", "workspace-tabs", "workspace-updating", "workspace-degraded", "workspace-code", "pane-workspace", "workspace-long-tabs", "workspace-legacy", "chat-cards"].map((state) =>
    fixture("agent", `page-${state}`),
  ),
  fixture("workspaces", "empty"), fixture("workspaces", "agent-marker"), fixture("workspaces", "memo-diff"),
  fixture("system-states", "focus"), fixture("system-states", "destructive"),
];
