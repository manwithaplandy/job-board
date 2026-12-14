import { describe, expect, test } from "vitest";
import { VISUAL_ROUTES } from "@/tests/visual/routes";
import { AGENT_PAGE_FIXTURE_STATES } from "@/components/agent/agentPageFixtureStates";
import {
  ESTABLISHED_STATE_PATH,
  ONBOARDING_STATE_PATH,
  VISUAL_AUTH_DIR,
} from "@/tests/visual/auth";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

// The agent page fixture states after plan Task 1.9 (each "agent-page-" plus the name). Removed:
// surface, canvas-prep, views-multi, view-updated, view-building, view-degraded, code,
// code-expanded, view-expanded, blocks and layout. Plan Task 3.9 added workspace-legacy.
const AGENT_PAGE_STATES = [
  "empty", "conversation", "failed", "steps-working", "steps-done", "steps-open", "ask-pending", "code-chart",
  "tradeoff-matrix", "funnel-diagnostic", "visual-pivot",
  "workspace-one", "workspace-tabs", "workspace-updating", "workspace-degraded", "workspace-code", "pane-workspace",
  "chat-cards", "workspace-long-tabs", "workspace-legacy",
] as const;

function pages(directory = "app", output: string[] = []): string[] {
  for (const name of readdirSync(directory)) {
    const entry = path.join(directory, name);
    if (statSync(entry).isDirectory()) pages(entry, output);
    else if (name === "page.tsx") output.push(entry);
  }
  return output;
}

describe("visual regression route inventory", () => {
  test("covers every route family and the required named state inventory", () => {
    const families = new Set(VISUAL_ROUTES.map((route) => route.family));
    expect([...families].sort()).toEqual([
      "admin", "agent", "analytics", "billing", "board", "companies", "entry", "feedback", "legal", "onboarding", "profile", "system-states", "workspaces",
    ]);
    const statesFor = (family: string) => new Set(VISUAL_ROUTES.filter((route) => route.family === family).map((route) => route.state));
    // The public board (plan Tasks 3.8 and 3.10): its page and the four states it can reach, plus
    // what the Astryx work added: the long-content stress state and the two test-driver pages
    // (harnesses, skipped by the screenshot matrix).
    expect([...statesFor("board")].sort()).toEqual(["default", "detail-harness", "error-retry", "filter-empty", "harness", "loading", "long-content", "selected"]);
    expect(VISUAL_ROUTES.filter((route) => route.family === "board" && !route.harness).map((route) => route.state).sort()).toEqual(["default", "error-retry", "filter-empty", "loading", "long-content", "selected"]);
    for (const state of ["default", "error", "disabled", "destructive"]) expect(statesFor("profile").has(state)).toBe(true);
    expect(statesFor("admin").has("empty")).toBe(true);
    expect(statesFor("companies").has("empty")).toBe(true);
    expect(statesFor("analytics").has("data-viz")).toBe(true);
    for (const state of ["default", "empty", "budget", "disabled", "blocks-jobs", "blocks-prep", "tree-sample"]) expect(statesFor("agent").has(state)).toBe(true);
    // The agent page fixtures (plan Task 1.9): exactly these states, views in the workspace pane.
    expect([...AGENT_PAGE_FIXTURE_STATES].sort()).toEqual(AGENT_PAGE_STATES.map((name) => `agent-page-${name}`).sort());
    expect([...statesFor("agent")].filter((state) => state.startsWith("page-")).sort()).toEqual(AGENT_PAGE_STATES.map((name) => `page-${name}`).sort());
    for (const state of ["default", "applications", "looking-for", "documents", "empty", "agent-marker", "memo-diff"]) expect(statesFor("workspaces").has(state)).toBe(true);
  });

  test("documents route-specific shell and exact SVG provenance contracts", () => {
    expect(VISUAL_ROUTES.find((route) => route.id === "onboarding")?.shell).toBe("entry");
    expect(VISUAL_ROUTES.find((route) => route.id === "onboarding")?.authState).toBe("onboarding");
    expect(VISUAL_ROUTES.find((route) => route.id === "reset-password-update")?.authState).toBe("normal");
    expect(readFileSync("components/rolefit/JobDetail.tsx", "utf8")).toContain("data-fit-score-ring");
    expect(readFileSync("components/analytics/Chart.tsx", "utf8")).toContain('data-ui-visual="data-viz"');
    expect(readFileSync("components/ui/SystemStates.tsx", "utf8")).toContain("<article data-reading");
    expect(readFileSync("app/signup/page.tsx", "utf8").match(/<Text as="p" data-consent/g)).toHaveLength(2);
    const runtime = readFileSync("tests/visual/runtime-contracts.ts", "utf8");
    for (const marker of [".astryx-icon", "[data-reading]", "[data-consent]", "data-fit-score-ring", 'data-ui-visual="data-viz"']) {
      expect(runtime).toContain(marker);
    }
    expect(runtime).not.toContain(".rf-");
  });

  test("renders deterministic board stories through production board components", () => {
    const fixture = readFileSync("components/rolefit/VisualBoardState.tsx", "utf8");
    expect(fixture).toContain('import { JobDetail');
    expect(fixture).toContain('import { JobList');
    for (const state of ["selected", "filter-empty", "loading", "error-retry"]) expect(fixture).toContain(`\"${state}\"`);
    // The signed-in board's stories went with it (plan Task 3.8).
    for (const state of ["rejected", "applied", "generation", "application-package"]) expect(fixture).not.toContain(`\"${state}\"`);
    const gallery = readFileSync("components/ui/VisualStateFixture.tsx", "utf8");
    expect(gallery).toContain("<VisualBoardState");
    expect(gallery).toContain("<HBarCard");
    expect(gallery).toContain("<AgentChat");
    expect(gallery).toContain("<AgentBlocksJobsFixture");
    expect(gallery).toContain("<AgentBlocksPrepFixture");
    expect(readFileSync("components/agent/blocks/AgentBlocksFixture.tsx", "utf8")).toContain("<BlockList");
    expect(gallery).toContain("<AgentTreeFixture");
    expect(readFileSync("components/agent/tree/AgentTreeFixture.tsx", "utf8")).toContain("<TreeRenderer");
    expect(fixture).toContain('state === "selected"');
    expect(fixture).toContain("jobs={[JOB]}");
    expect(fixture).toContain("selectedId={JOB.id}");
    expect(readFileSync("components/rolefit/JobList.tsx", "utf8")).toContain("<JobCard");
  });

  test("requires distinct disposable established-user and onboarding-user browser states", () => {
    const spec = readFileSync("tests/visual/ui-cohesion.spec.ts", "utf8");
    const authHelper = readFileSync("tests/visual/auth.ts", "utf8");
    expect(ESTABLISHED_STATE_PATH).not.toBe(ONBOARDING_STATE_PATH);
    expect(ESTABLISHED_STATE_PATH.startsWith(VISUAL_AUTH_DIR)).toBe(true);
    expect(ONBOARDING_STATE_PATH.startsWith(VISUAL_AUTH_DIR)).toBe(true);
    expect(authHelper).not.toContain("VISUAL_AUTH_STATE_JSON");
    expect(authHelper).not.toContain("VISUAL_ONBOARDING_AUTH_STATE_JSON");
    expect(spec).toContain('route.authState === "onboarding"');
  });

  test("ignores generated visual authentication state", () => {
    expect(readFileSync(".gitignore", "utf8")).toMatch(
      /^test-results\/visual-auth\/$/m,
    );
  });

  test("discovers visual contract tests without collecting Playwright files", () => {
    const vitestConfig = readFileSync("vitest.config.ts", "utf8");
    expect(vitestConfig).toContain('"tests/visual/**/*.test.ts"');
    expect(vitestConfig).not.toContain('"tests/visual/**/*.spec.ts"');
    expect(vitestConfig).not.toContain('"tests/visual/**/*.setup.ts"');
  });

  test("declares every real page route in the canonical visual inventory", () => {
    const declared = new Set(VISUAL_ROUTES.map((route) => route.path));
    const realPages = pages().filter((file) => file !== "app/ui-gallery/states/[state]/page.tsx").map((file) => {
      const segment = file.slice("app".length, -"/page.tsx".length);
      return segment || "/";
    });
    expect(realPages.filter((route) => !declared.has(route))).toEqual([]);
  });

  test("asserts admin routes are denied to the non-admin visual identity instead of screenshotting them", () => {
    // The established fixture is deliberately NOT in ADMIN_EMAILS (a CI secret must not
    // hold operator powers over prod tenants); admin visuals come from the admin fixture.
    const adminRoutes = VISUAL_ROUTES.filter((route) => route.path.startsWith("/admin"));
    expect(adminRoutes.length).toBeGreaterThan(0);
    for (const route of adminRoutes) {
      expect(route.access).toBe("authenticated");
      expect(route.adminOnly).toBe(true);
    }
    expect(VISUAL_ROUTES.filter((route) => route.adminOnly).every((route) => route.path.startsWith("/admin"))).toBe(true);
    const spec = readFileSync("tests/visual/ui-cohesion.spec.ts", "utf8");
    expect(spec).toContain("route.adminOnly");
    expect(spec).toMatch(/response\?\.status\(\)[^\n]*\)\.toBe\(404\)/);
  });

  test("declares live-data regions explicitly for routes rendered from the production database", () => {
    const live = VISUAL_ROUTES.filter((route) => route.live);
    expect(live.map((route) => route.id).sort()).toEqual(["analytics-default", "applications-default", "companies-default", "documents-default", "looking-for-default", "shortlist-default"]);
    for (const route of live) {
      expect(route.access).toBe("authenticated");
      expect(route.live!.hide.length + route.live!.mask.length).toBeGreaterThan(0);
    }
    const spec = readFileSync("tests/visual/ui-cohesion.spec.ts", "utf8");
    expect(spec).toContain("route.live");
    // Full page for every route. The expanded agent views were the only viewport-only routes, and
    // they are gone with Expand (spec 10, plan Task 1.9): no agent fixture is viewport-only.
    expect(spec).toContain("fullPage: !route.viewportOnly");
    expect(VISUAL_ROUTES.filter((route) => route.family === "agent" && route.viewportOnly).map((route) => route.id)).toEqual([]);
  });

  test("skips test-driver routes in the screenshot matrix, so they need no baseline", () => {
    const proof = VISUAL_ROUTES.find((route) => route.id === "theme-proof");
    expect(proof?.access).toBe("public");
    expect(proof?.harness).toBeUndefined();
    const harnesses = VISUAL_ROUTES.filter((route) => route.harness);
    expect(harnesses.map((route) => route.id)).toEqual(["agent-sandbox-harness", "agent-sandbox-harness-baseline-csp", "profile-forms-harness", "board-harness", "board-detail-harness", "workspaces-harness", "agent-harness", "secondary-harness", "agent-surface-replay"]);
    for (const route of harnesses) {
      expect(route.access).toBe("public");
      expect(route.path.startsWith("/ui-gallery/")).toBe(true);
      expect(statSync(route.harness!).isFile()).toBe(true);
    }
    const spec = readFileSync("tests/visual/ui-cohesion.spec.ts", "utf8");
    expect(spec).toContain("test.skip(Boolean(route.harness)");
  });

  test("screenshots every agent page fixture state, and the workspace states at the extra agent widths", () => {
    // Every gallery state AgentPageFixture renders is a public, screenshotted fixture route.
    const paths = new Set(VISUAL_ROUTES.filter((route) => route.access === "public" && !route.harness).map((route) => route.path));
    expect(AGENT_PAGE_FIXTURE_STATES.filter((state) => !paths.has(`/ui-gallery/states/${state}`))).toEqual([]);
    // The extra widths live in their own spec, picked up by the visual project (testMatch
    // /\.spec\.ts/) and so by test:visual:update; its snapshot names use -w<width>-, never
    // ui-cohesion's -desktop-/-mobile-.
    const spec = readFileSync("tests/visual/agent-page-widths.spec.ts", "utf8");
    // Spec 08 S12 and plan D10: one column at every width, from a phone to past the 1440px wrap.
    expect(spec).toContain("const WIDTHS = [375, 768, 1024, 1280, 1440, 2000] as const;");
    for (const state of [
      "agent-page-conversation",
      "agent-page-failed",
      "agent-page-steps-working",
      "agent-page-steps-done",
      "agent-page-steps-open",
      // Plan Task 1.9 (spec 10 S10, S11): the views in the workspace pane.
      "agent-page-workspace-one",
      "agent-page-workspace-tabs",
      "agent-page-workspace-updating",
      "agent-page-workspace-degraded",
      "agent-page-workspace-code",
      "agent-page-pane-workspace",
      "agent-page-workspace-long-tabs",
      // Plan Task 3.9: a LegacyView tab beside a native one.
      "agent-page-workspace-legacy",
      "agent-page-chat-cards",
      // PR 6 (spec 08 S10.2): a view's ask pending under the view.
      "agent-page-ask-pending",
      // Polish wave, item A: a code view's kit bar chart, its text at its CSS size at every width.
      "agent-page-code-chart",
    ]) expect(spec).toContain(`"${state}"`);
    expect(spec).toContain("assertChartText(page, width)");
    expect(spec).toContain("const CHART_FRAME_WIDTHS = [320, 768, 1000, 1440] as const;");
    expect(spec).toContain("assertAskPending(page, width)");
    // Fix wave I3: a phone-width element screenshot of the inline code view, once it has painted,
    // in both specs (a full-page shot leaves a below-the-fold frame blank).
    expect(spec).toContain("const PHONE_WIDTH = 375;");
    expect(spec).toContain("screenshotSandboxView(view, `${route!.id}-w${width}-${theme}-view.png`)");
    const cohesion = readFileSync("tests/visual/ui-cohesion.spec.ts", "utf8");
    expect(cohesion).toContain('viewport.id === "mobile"');
    expect(cohesion).toContain("screenshotSandboxView(view, `${route.id}-${viewport.id}-${theme}-view.png`)");
    const helper = readFileSync("tests/visual/sandbox-view.ts", "utf8");
    expect(helper).toContain("scrollIntoViewIfNeeded()");
    // A tall view can scroll inside its workspace. A clipped element shot can
    // otherwise contain the composer or the chat underneath the workspace.
    expect(helper).toContain("toBeInViewport({ ratio: 1 })");
    expect(helper).toContain("toHaveScreenshot(name)");
    // The surface column is gone (spec 08 S4.1): the spec asserts it is absent, never shown.
    expect(spec).not.toContain("SPLIT_FROM");
    expect(spec).toContain("-w${width}-${theme}.png");
    expect(spec).toContain("assertRuntimeContracts(page)");
    expect(spec).toContain("test.skip(AUTHENTICATED_ONLY");
    expect(spec).not.toContain("page.route(");
    expect(readFileSync("tests/visual/ui-cohesion.spec.ts", "utf8")).toContain('from "./runtime-contracts"');
    expect(readFileSync("playwright.config.ts", "utf8")).toContain("testMatch: /\\.spec\\.ts/");
  });

  test("the home page is the agent page for a signed-in user and the public board is /board", () => {
    const home = VISUAL_ROUTES.filter((route) => route.path === "/");
    expect(home.map((route) => [route.id, route.access, route.family, route.shell, route.source])).toEqual([
      ["agent-default", "authenticated", "agent", "app", "app/page.tsx"],
    ]);
    const board = VISUAL_ROUTES.filter((route) => route.family === "board" && !route.fixtureFor);
    // The one board page is the public one; the other two are the gallery's test drivers of it.
    expect(board.map((route) => [route.id, route.path, route.access])).toEqual([
      ["board-harness", "/ui-gallery/board", "public"],
      ["board-detail-harness", "/ui-gallery/board/detail", "public"],
      ["board-public-isr", "/board", "public"],
    ]);
    expect(board.filter((route) => !route.harness).map((route) => route.id)).toEqual(["board-public-isr"]);
    expect(VISUAL_ROUTES.some((route) => route.path === "/agent")).toBe(false);
  });

  test("has stable unique snapshot ids and explicit access policy", () => {
    const ids = VISUAL_ROUTES.map((route) => route.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(VISUAL_ROUTES.every((route) => route.path.startsWith("/"))).toBe(true);
    expect(VISUAL_ROUTES.filter((route) => route.access === "authenticated").length).toBeGreaterThanOrEqual(14);
  });
});
