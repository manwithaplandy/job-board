// @vitest-environment jsdom
// The home page (plan Task 3.6). Signed in, it is the agent page: with no conversation open
// (PR I3b review I4, spec 5(a) step 1) a new user lands on the fixed empty state with the
// composer and an upload target, and the render creates nothing. With no session it is the
// public board, and none of the agent page's reads run.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const knobs = vi.hoisted(() => ({
  plan: { tier: "pro" } as unknown,
  budget: { ok: true } as { ok: true } | { ok: false; reason: string },
  profile: null as Record<string, unknown> | null,
  newThread: vi.fn(),
  thread: null as { id: string; title: string } | null,
  surfacesFail: false,
  loadWorkspaceAction: vi.fn(),
  claims: { id: "11111111-1111-4111-8111-111111111111", email: "user@example.com" } as { id: string; email: string } | null,
  listThreads: vi.fn(async () => []),
  getViewerPlan: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getUserClaims: async () => knobs.claims }));
vi.mock("@/app/board/page", () => ({ default: () => <div data-testid="public-board" /> }));
vi.mock("@/lib/admin", () => ({ isAdmin: () => false }));
vi.mock("@/lib/subscriptions", () => ({ getViewerPlan: knobs.getViewerPlan }));
vi.mock("@/lib/queries", () => ({ getProfile: async () => knobs.profile }));
vi.mock("@/lib/catalogClock", () => ({ catalogNow: async () => ({ now: new Date("2026-11-25T00:00:00Z"), frozen: false }) }));
vi.mock("@/lib/agent/budget", () => ({ checkBudget: async () => knobs.budget }));
vi.mock("@/lib/agent/approvalSecret", () => ({ approvalSecret: () => null, CONFIRMATIONS_UNAVAILABLE: "Confirmations aren't available yet." }));
vi.mock("@/lib/agent/surfaces/host", () => ({
  loadThreadSurfaces: async () => {
    if (knobs.surfacesFail) throw new Error("db down");
    return [];
  },
  memoRows: () => null,
}));
// The stored workspace read (Task 3.4): no thread here has a workspace row, so the page falls
// through to the projection above. No database is opened.
vi.mock("@/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db")>()),
  withUserSql: async (_userId: string, fn: (tx: unknown) => Promise<unknown>) => fn({}),
}));
vi.mock("@/lib/agent/workspace/store", () => ({ readWorkspaceHead: async () => null }));
vi.mock("@/lib/workspaces/memo", () => ({ getMemo: async () => null }));
vi.mock("@/lib/agent/threads", () => ({ listThreads: knobs.listThreads, getThread: async () => knobs.thread, loadMessages: async () => [] }));
vi.mock("@/lib/workspaces/activity", () => ({ readActivity: async () => [] }));
vi.mock("@/app/actions/agent", () => ({
  newThread: knobs.newThread,
  renameThreadAction: vi.fn(),
  undoAgentAction: vi.fn(),
  executeIntentAction: vi.fn(),
  confirmIntentAction: vi.fn(),
  loadWorkspaceAction: knobs.loadWorkspaceAction,
  describeApprovalAction: vi.fn(),
  describeFrameIntentAction: vi.fn(),
  reportSurfaceFailure: vi.fn(),
  setThreadVariantAction: vi.fn(),
  setDefaultVariantAction: vi.fn(),
}));
vi.mock("@/lib/appSettings", () => ({ loadAppSettings: async () => ({ agentEnabled: true, agentVariant3Enabled: true }) }));
vi.mock("@/lib/agent/settings", () => ({ getDefaultVariant: async () => 1 }));
vi.mock("@/app/actions/shortlist", () => ({ refreshSuggestedAction: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/generation/GenerationToastProvider", () => ({ useGenerationTracker: () => null }));
vi.mock("@/components/shell/AppHeader", () => ({ AppHeader: () => <div /> }));
vi.mock("@/components/shell/AppShell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const { default: HomePage, maxDuration } = await import("./page");
const { EMPTY_SENTENCE } = await import("@/components/agent/EmptyState");
const { WORKSPACE_LOAD_FAILED, WORKSPACE_RETRY } = await import("@/components/agent/workspace/WorkspacePane");

afterEach(cleanup);
beforeEach(() => {
  knobs.plan = { tier: "pro" };
  knobs.budget = { ok: true };
  knobs.profile = null;
  knobs.newThread.mockReset();
  knobs.thread = null;
  knobs.surfacesFail = false;
  knobs.loadWorkspaceAction.mockReset().mockResolvedValue(null);
  knobs.claims = { id: "11111111-1111-4111-8111-111111111111", email: "user@example.com" };
  knobs.listThreads.mockClear();
  knobs.getViewerPlan.mockReset().mockImplementation(async () => knobs.plan);
});

const route = async (sp: Record<string, string> = {}) => render(await HomePage({ searchParams: Promise.resolve(sp) }));

test("a visitor with no session gets the public board, and nothing of the agent page is read", async () => {
  knobs.claims = null;
  const { container } = await route({ t: "33333333-3333-4333-8333-333333333333" });
  expect(screen.getByTestId("public-board")).toBeTruthy();
  expect(container.querySelector('[data-agent="shell"]')).toBeNull();
  expect(knobs.listThreads).not.toHaveBeenCalled();
  expect(knobs.getViewerPlan).not.toHaveBeenCalled();
});

test("a signed-in user gets the agent page, read as that user", async () => {
  const { container } = await route();
  expect(container.querySelector('[data-agent="shell"]')).toBeTruthy();
  expect(screen.queryByTestId("public-board")).toBeNull();
  expect(knobs.listThreads).toHaveBeenCalledWith("11111111-1111-4111-8111-111111111111");
  expect(knobs.getViewerPlan).toHaveBeenCalledWith("11111111-1111-4111-8111-111111111111", "user@example.com");
});

test("a user with no profile and no threads sees the empty state (no redirect): its sentence, the composer and an upload target", async () => {
  const { container } = await route();
  const empty = container.querySelector('[data-agent="empty"]') as HTMLElement;
  expect(empty).toBeTruthy();
  expect(empty.querySelectorAll('p[data-agent="empty-sentence"]')).toHaveLength(1);
  expect(screen.getByText(EMPTY_SENTENCE.noProfile)).toBeTruthy();
  expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" })).toBeTruthy();
  expect((screen.getByLabelText("Attach a file") as HTMLInputElement).type).toBe("file");
  expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
  expect(knobs.newThread).not.toHaveBeenCalled();
});

test("with a profile the sentence asks about their jobs", async () => {
  knobs.profile = { resume_text: "x" };
  await route();
  expect(screen.getByText(EMPTY_SENTENCE.profile)).toBeTruthy();
});

test("a blocking notice shows instead of a composer that could not send", async () => {
  knobs.budget = { ok: false, reason: "daily_ceiling" };
  const { container } = await route();
  expect(container.querySelector('[data-agent="empty"]')).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
  expect(screen.getByText("Start a new conversation, or pick one from the list.")).toBeTruthy();
});

// Stage 1 fix F2: a workspace read that throws is not a thread with no views. The page passes the
// failure on, so the pane shows the load failure with Retry and tries again once by itself.
test("a failed workspace read opens the pane on the load failure with Retry, and retries once", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    knobs.thread = { id: "33333333-3333-4333-8333-333333333333", title: "A thread" };
    knobs.surfacesFail = true;
    const { container } = await route({ t: knobs.thread.id });
    const aside = container.querySelector('aside[data-agent="workspace"]');
    expect(aside?.textContent).toContain(WORKSPACE_LOAD_FAILED);
    expect(screen.getByRole("button", { name: WORKSPACE_RETRY })).toBeTruthy();
    expect(knobs.loadWorkspaceAction).toHaveBeenCalledTimes(1);
  } finally {
    logged.mockRestore();
  }
});

test("a thread whose read succeeded with no views has no pane and no retry", async () => {
  knobs.thread = { id: "33333333-3333-4333-8333-333333333333", title: "A thread" };
  const { container } = await route({ t: knobs.thread.id });
  expect(container.querySelector('aside[data-agent="workspace"]')).toBeNull();
  expect(knobs.loadWorkspaceAction).not.toHaveBeenCalled();
});

test("the page's function runs for 300 seconds, which an approved application prep needs", () => {
  expect(maxDuration).toBe(300);
});
