// @vitest-environment jsdom
// The gallery's agent page fixtures (PR K1): every state renders the production page
// layout with its fixed data and no network.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/app/actions/agent", () => ({
  newThread: vi.fn(),
  renameThreadAction: vi.fn(),
  undoAgentAction: vi.fn(),
  executeIntentAction: vi.fn(),
  confirmIntentAction: vi.fn(),
  loadWorkspaceAction: vi.fn(async () => null),
  describeApprovalAction: vi.fn(),
  describeFrameIntentAction: vi.fn(),
  reportSurfaceFailure: vi.fn(),
  setThreadVariantAction: vi.fn(),
  setDefaultVariantAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/agent",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./ReviewProgress", () => ({ ReviewProgress: () => null }));

import { validateSurfaceV3 } from "@/lib/agent/surfaces/v3/document";
import { AgentPageFixture, agentPageFixtureMessages, CODE_CHART_FIXTURE_DOCUMENT, CODE_FIXTURE_DOCUMENT } from "./AgentPageFixture";
import { normalizeAskText } from "@/lib/agent/surfaces/v3/bridge";
import { AGENT_PAGE_FIXTURE_STATES, ASK_PENDING_TEXT, CODE_CHART_STAGES } from "./agentPageFixtureStates";
import { WORKSPACE_UPDATING } from "./workspace/WorkspacePane";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ status: null })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test.each(AGENT_PAGE_FIXTURE_STATES)("%s renders the agent page with its composer", (state) => {
  render(<AgentPageFixture state={state} />);
  expect(screen.getByRole("heading", { name: "Agent", level: 1 })).toBeTruthy();
  expect(screen.getByRole("navigation", { name: "Conversations" })).toBeTruthy();
  expect(screen.getByLabelText(/^Message/)).toBeTruthy();
});

test("agent-page-steps-working shows the working row with its frozen timer", () => {
  const { container } = render(<AgentPageFixture state="agent-page-steps-working" />);
  const toggle = screen.getByRole("button", { name: /Searching your reviewed jobs/ });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(container.querySelector(".rf-steps--working .rf-steps__timer")?.textContent).toBe("1:05");
  expect(screen.queryByText("This reply was interrupted")).toBeNull();
});

test("agent-page-steps-done shows eight steps collapsed, one of which did not work", () => {
  render(<AgentPageFixture state="agent-page-steps-done" />);
  const toggle = screen.getByRole("button", { name: /Worked through 8 steps/ });
  expect(toggle.textContent).toContain("Worked through 8 steps, 1 did not work");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
});

test("agent-page-steps-open shows the same steps expanded, with a grouped count and the failed step", () => {
  const { container } = render(<AgentPageFixture state="agent-page-steps-open" />);
  const toggle = screen.getByRole("button", { name: /Worked through 8 steps/ });
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  const panel = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
  expect(panel?.hidden).toBe(false);
  expect(panel?.textContent).toContain("Searched your reviewed jobs (5 times)");
  expect(container.querySelector(".rf-steps__item--failed")?.textContent).toBe("Could not read a job review");
});

// PR 2 (spec 08 S14.2): the view states, with the views in the workspace pane since plan Task
// 1.5 (Task 1.9 renames and reworks them).
test("agent-page-view-building shows the streaming preview in the workspace pane while the turn works", () => {
  const { container } = render(<AgentPageFixture state="agent-page-view-building" />);
  const reply = [...container.querySelectorAll(".rf-agent-transcript > li")].at(-1)!;
  expect(reply.querySelector(".rf-view--streaming")).toBeNull();
  const pane = container.querySelector("aside.rf-workspace")!;
  expect(pane.querySelector(".rf-view--streaming")?.textContent).toContain("Building view…");
  expect(pane.querySelector(".rf-workspace__header")?.textContent).toContain(WORKSPACE_UPDATING);
  expect(screen.getByRole("button", { name: /Building a view/ }).closest(".rf-steps--working")).not.toBeNull();
  expect(screen.queryByText("This reply was interrupted")).toBeNull();
});

test("agent-page-view-updated shows a receipt at each part and the one view in the pane", () => {
  const { container } = render(<AgentPageFixture state="agent-page-view-updated" />);
  expect(container.querySelectorAll(".rf-agent-transcript .rf-workspace-receipt")).toHaveLength(2);
  const views = container.querySelectorAll(".rf-view");
  expect(views).toHaveLength(1);
  expect(views[0].closest("aside.rf-workspace")).not.toBeNull();
});

test("agent-page-view-degraded shows a layout view stored as blocks with the caption", () => {
  const { container } = render(<AgentPageFixture state="agent-page-view-degraded" />);
  const view = container.querySelector(".rf-view")!;
  expect(view.getAttribute("data-variant")).toBe("2");
  expect(screen.getByText("Shown as blocks because the view could not be built.")).toBeTruthy();
});

// PR 3 (spec 08 S6, S14.2): the former expanded states. Expand is gone (plan Task 1.5); their
// views show in the workspace pane until Task 1.9 replaces the states.
describe("the former expanded states", () => {
  test("agent-page-view-expanded shows the blocks view in the workspace pane, with the composer in the dock", () => {
    const { container } = render(<AgentPageFixture state="agent-page-view-expanded" />);
    const view = container.querySelector<HTMLElement>(".rf-view")!;
    expect(view.closest("aside.rf-workspace")).not.toBeNull();
    expect(view.querySelector(".rf-agent-surface")?.getAttribute("data-surface-view")).toBe("blocks");
    expect(container.querySelector(".rf-agent-dock")?.contains(screen.getByLabelText(/^Message/))).toBe(true);
    // jsdom has no matchMedia, so this is the small-screen layout: the chat pane shows, the
    // workspace pane is off screen and inert, and the dock never is (plan Task 1.6).
    expect([...container.querySelectorAll("[inert]")]).toEqual([view.closest("aside.rf-workspace")]);
    expect(container.querySelector(".rf-agent-dock")?.closest("[inert]")).toBeNull();
  });

  test("agent-page-code-expanded shows a variant 3 view in the workspace pane", () => {
    const { container } = render(<AgentPageFixture state="agent-page-code-expanded" />);
    const view = container.querySelector<HTMLElement>(".rf-view")!;
    expect(view.dataset.variant).toBe("3");
    expect(view.querySelector("iframe.rf-sandbox__frame")).not.toBeNull();
  });

  test("the code view's document passes the variant 3 checks and is static: no script, action or request", () => {
    expect(validateSurfaceV3(CODE_FIXTURE_DOCUMENT).ok).toBe(true);
    expect(CODE_FIXTURE_DOCUMENT.html).not.toMatch(/<script|host\.|action=|fetch|https?:/i);
  });
});

// Polish wave, item A: a code view whose document draws the six stages with the kit's bar chart.
test("agent-page-code-chart shows a code view whose valid document draws the six stages as a kit bar chart", () => {
  const result = validateSurfaceV3(CODE_CHART_FIXTURE_DOCUMENT);
  expect(result.ok).toBe(true);
  expect(CODE_CHART_FIXTURE_DOCUMENT.html).toContain('host.chart(document.getElementById("stages"), { viz: "bar"');
  for (const stage of CODE_CHART_STAGES) expect(CODE_CHART_FIXTURE_DOCUMENT.html).toContain(`"label":"${stage.label}"`);
  expect(CODE_CHART_FIXTURE_DOCUMENT.html).not.toMatch(/action=|host\.(action|ask)|fetch|https?:/i);
  const { container } = render(<AgentPageFixture state="agent-page-code-chart" />);
  const view = container.querySelector<HTMLElement>(".rf-view")!;
  expect(view.dataset.variant).toBe("3");
  expect(view.dataset.expanded).not.toBe("true");
  expect(view.querySelector("iframe.rf-sandbox__frame")).not.toBeNull();
  expect(view.getAttribute("aria-label")).toBe("View: Where your applications are");
});

// PR 4 (spec 08 S4.4): present's tool output carries no payload, so neither do the fixtures'.
test.each(AGENT_PAGE_FIXTURE_STATES)("%s: every present output is payload-free, as the tool returns it", (state) => {
  for (const message of agentPageFixtureMessages(state)) {
    for (const part of message.parts) {
      if (part.type !== "tool-present" || !("output" in part)) continue;
      expect(part.output).toEqual({ surfaceId: expect.any(String), variant: expect.any(Number), outcome: "valid" });
    }
  }
});

// PR 4 (spec 08 S4.1, S4.4): one reply with two views, each where it belongs in the text.
test("agent-page-views-multi shows text, receipt, text, receipt, text in one reply, each view its own tab", () => {
  const { container } = render(<AgentPageFixture state="agent-page-views-multi" />);
  const reply = [...container.querySelectorAll(".rf-agent-transcript > li")].at(-1)!;
  const order = [...reply.querySelectorAll(".rf-md, .rf-workspace-receipt")].map((el) => (el.classList.contains("rf-workspace-receipt") ? "receipt" : "text"));
  expect(order).toEqual(["text", "receipt", "text", "receipt", "text"]);
  expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Two strong matches", "How your applications are going"]);
  // The newest tab is shown; the other mounts when selected.
  expect([...container.querySelectorAll<HTMLElement>(".rf-view")].map((v) => v.getAttribute("aria-label"))).toEqual(["View: How your applications are going"]);
  expect(reply.querySelector(".rf-view")).toBeNull();
});

// PR 6 (spec 08 S10.2): a view's ask waits on host chrome in the view's request region.
test("agent-page-ask-pending shows the code view's 280-character ask pending under the view, armed, with Send and Dismiss", () => {
  expect(Array.from(ASK_PENDING_TEXT)).toHaveLength(280);
  expect(ASK_PENDING_TEXT.slice(140)).not.toMatch(/\s/);
  expect(normalizeAskText(ASK_PENDING_TEXT)).toBe(ASK_PENDING_TEXT);
  const { container } = render(<AgentPageFixture state="agent-page-ask-pending" />);
  const view = container.querySelector<HTMLElement>(".rf-view")!;
  expect(view.dataset.variant).toBe("3");
  expect(view.dataset.expanded).not.toBe("true");
  const pending = view.querySelector<HTMLElement>("[data-sandbox-ask]")!;
  expect(pending).not.toBeNull();
  expect(pending.closest(".rf-view__requests")).not.toBeNull();
  expect(pending.querySelector(".rf-ask__text")?.textContent).toBe(ASK_PENDING_TEXT);
  const send = screen.getByRole("button", { name: `Send: ${ASK_PENDING_TEXT}` });
  expect(send.hasAttribute("disabled")).toBe(false);
  expect(screen.getByRole("button", { name: `Dismiss: ${ASK_PENDING_TEXT}` })).toBeTruthy();
});

describe("Spec 09 adaptive hybrid fixtures", () => {
  test("agent-page-tradeoff-matrix renders Reactive Native TradeoffMatrix with sliders", () => {
    const { container } = render(<AgentPageFixture state="agent-page-tradeoff-matrix" />);
    expect(container.querySelector("[data-surface-view='reactive']")).not.toBeNull();
    expect(container.querySelectorAll('input[type="range"]').length).toBeGreaterThanOrEqual(3);
  });

  test("agent-page-canvas-prep shows ApplicationWorkspace in the workspace pane", () => {
    const { container } = render(<AgentPageFixture state="agent-page-canvas-prep" />);
    expect(container.querySelector('.rf-agent-conversation[data-workspace-open="true"]')).not.toBeNull();
    expect(container.querySelector("aside.rf-workspace [data-surface-view='reactive']")).not.toBeNull();
  });

  test("agent-page-funnel-diagnostic renders Reactive Native FunnelDiagnostic", () => {
    const { container } = render(<AgentPageFixture state="agent-page-funnel-diagnostic" />);
    expect(container.querySelector("[data-surface-view='reactive']")).not.toBeNull();
    expect(container.querySelector(".rf-view__title")?.textContent).toBe("Search funnel diagnostic");
  });

  test("agent-page-visual-pivot renders present_visual sandbox with hostActions", () => {
    const { container } = render(<AgentPageFixture state="agent-page-visual-pivot" />);
    expect(container.querySelector("iframe.rf-sandbox__frame")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Open shortlist" })).toBeTruthy();
  });
});
