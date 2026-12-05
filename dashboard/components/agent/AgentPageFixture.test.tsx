// @vitest-environment jsdom
// The gallery's agent page fixtures (PR K1): every state renders the production page
// layout with its fixed data and no network.
import { cleanup, render, screen, within } from "@testing-library/react";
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
import { WORKSPACE_LIMITS } from "@/lib/agent/workspace/limits";
import { AGENT_PAGE_FIXTURE_STATES, ASK_PENDING_TEXT, CODE_CHART_STAGES, LONG_TAB_LABELS } from "./agentPageFixtureStates";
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

// The workspace states (spec 10 S10, S11; plan Task 1.9): every view is in the workspace pane,
// and the transcript keeps a receipt where each was made.
test("agent-page-workspace-one shows one tab's view in the pane and a receipt in the transcript", () => {
  const { container } = render(<AgentPageFixture state="agent-page-workspace-one" />);
  const views = container.querySelectorAll(".rf-view");
  expect(views).toHaveLength(1);
  expect(views[0].closest("aside.rf-workspace")).not.toBeNull();
  expect(container.querySelector(".rf-agent-transcript .rf-view")).toBeNull();
  expect(container.querySelectorAll(".rf-agent-transcript .rf-workspace-receipt")).toHaveLength(1);
  // One tab: its label is the title, no tab list.
  expect(screen.queryByRole("tablist")).toBeNull();
});

test("agent-page-workspace-updating keeps the tab and previews the new view under the updating status", () => {
  const { container } = render(<AgentPageFixture state="agent-page-workspace-updating" />);
  const reply = [...container.querySelectorAll(".rf-agent-transcript > li")].at(-1)!;
  expect(reply.querySelector(".rf-view--streaming")).toBeNull();
  const pane = container.querySelector("aside.rf-workspace")!;
  expect(pane.querySelector(".rf-view--streaming")?.textContent).toContain("Building view…");
  expect(pane.querySelector(".rf-workspace__header")?.textContent).toContain(WORKSPACE_UPDATING);
  expect(pane.querySelectorAll(".rf-workspace__panel .rf-view")).toHaveLength(1);
  expect(screen.getByRole("button", { name: /Building a view/ }).closest(".rf-steps--working")).not.toBeNull();
  expect(screen.queryByText("This reply was interrupted")).toBeNull();
});

test("agent-page-workspace-tabs shows three tabs, the newest selected and the second marked", () => {
  const { container } = render(<AgentPageFixture state="agent-page-workspace-tabs" />);
  const tabs = within(screen.getByRole("tablist", { name: "Workspace" })).getAllByRole("tab");
  expect(tabs.map((t) => t.firstChild?.textContent)).toEqual(["Two strong matches", "How your applications are going", "Search funnel diagnostic"]);
  expect(tabs.map((t) => t.getAttribute("aria-selected"))).toEqual(["false", "false", "true"]);
  expect(tabs.map((t) => t.querySelector(".rf-tablist__dot") !== null)).toEqual([false, true, false]);
  // Below 1100px the chat shows, so the switch carries the mark too.
  expect(screen.getByRole("radio", { name: /^Workspace/ }).querySelector(".rf-tablist__dot")).not.toBeNull();
  // Each view where it was made: text, receipt, text, receipt, text in the first reply.
  const replies = [...container.querySelectorAll(".rf-agent-transcript > li")];
  const order = [...replies[3].querySelectorAll(".rf-md, .rf-workspace-receipt")].map((el) => (el.classList.contains("rf-workspace-receipt") ? "receipt" : "text"));
  expect(order).toEqual(["text", "receipt", "text", "receipt", "text"]);
  // Only the shown tab's panel is mounted.
  expect([...container.querySelectorAll<HTMLElement>(".rf-view")].map((v) => v.getAttribute("aria-label"))).toEqual(["View: Search funnel diagnostic"]);
  expect(container.querySelector(".rf-agent-transcript .rf-view")).toBeNull();
});

test("agent-page-workspace-degraded shows a layout view stored as blocks with the caption", () => {
  const { container } = render(<AgentPageFixture state="agent-page-workspace-degraded" />);
  const view = container.querySelector(".rf-view")!;
  expect(view.closest("aside.rf-workspace")).not.toBeNull();
  expect(view.getAttribute("data-variant")).toBe("2");
  expect(screen.getByText("Shown as blocks because the view could not be built.")).toBeTruthy();
});

test("agent-page-workspace-code shows a variant 3 view in the pane", () => {
  const { container } = render(<AgentPageFixture state="agent-page-workspace-code" />);
  const view = container.querySelector<HTMLElement>(".rf-view")!;
  expect(view.closest("aside.rf-workspace")).not.toBeNull();
  expect(view.dataset.variant).toBe("3");
  expect(view.querySelector("iframe.rf-sandbox__frame")).not.toBeNull();
});

test("the code view's document passes the variant 3 checks and is static: no script, action or request", () => {
  expect(validateSurfaceV3(CODE_FIXTURE_DOCUMENT).ok).toBe(true);
  expect(CODE_FIXTURE_DOCUMENT.html).not.toMatch(/<script|host\.|action=|fetch|https?:/i);
});

// jsdom has no matchMedia, so these render the small-screen layout (plan Task 1.6).
describe("which pane shows first below 1100px", () => {
  test("agent-page-workspace-one starts on the chat: the workspace pane is the only inert element, never the dock", () => {
    const { container } = render(<AgentPageFixture state="agent-page-workspace-one" />);
    const pane = container.querySelector("aside.rf-workspace");
    expect(container.querySelector(".rf-agent-conversation")?.getAttribute("data-pane")).toBe("chat");
    expect([...container.querySelectorAll("[inert]")]).toEqual([pane]);
    expect(container.querySelector(".rf-agent-dock")?.contains(screen.getByLabelText(/^Message/))).toBe(true);
  });

  test.each(["agent-page-pane-workspace", "agent-page-ask-pending", "agent-page-code-chart", "agent-page-workspace-long-tabs"] as const)(
    "%s starts on the workspace pane: the chat is the only inert element",
    (state) => {
      const { container } = render(<AgentPageFixture state={state} />);
      expect(container.querySelector(".rf-agent-conversation")?.getAttribute("data-pane")).toBe("workspace");
      expect([...container.querySelectorAll("[inert]")]).toEqual([container.querySelector("section.rf-agent-chat")]);
      expect(container.querySelector(".rf-agent-dock")?.closest("[inert]")).toBeNull();
    },
  );
});

test("agent-page-workspace-long-tabs shows ten tabs, each label at the 40-character limit", () => {
  render(<AgentPageFixture state="agent-page-workspace-long-tabs" />);
  expect(LONG_TAB_LABELS).toHaveLength(10);
  for (const label of LONG_TAB_LABELS) expect(Array.from(label)).toHaveLength(WORKSPACE_LIMITS.labelMax);
  expect(within(screen.getByRole("tablist", { name: "Workspace" })).getAllByRole("tab").map((t) => t.textContent)).toEqual([...LONG_TAB_LABELS]);
});

test("agent-page-chat-cards shows a live question card and a memo card in the chat, and no workspace", () => {
  const { container } = render(<AgentPageFixture state="agent-page-chat-cards" />);
  const reply = [...container.querySelectorAll(".rf-agent-transcript > li")].at(-1)!;
  expect(within(reply as HTMLElement).getByLabelText("Where do you want to work?")).toHaveProperty("disabled", false);
  expect(within(reply as HTMLElement).getByRole("button", { name: "Send answers" })).toBeTruthy();
  for (const name of ["Approve", "Edit", "Decline"]) expect(within(reply as HTMLElement).getByRole("button", { name })).toBeTruthy();
  expect(container.querySelector("aside.rf-workspace")).toBeNull();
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
