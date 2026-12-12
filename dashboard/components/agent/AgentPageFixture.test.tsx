// @vitest-environment jsdom
// The gallery's agent page fixtures (PR K1): every state renders the production page
// layout with its fixed data and no network.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./ReviewProgress", () => ({ ReviewProgress: () => null }));

import { validateSurfaceV3 } from "@/lib/agent/surfaces/v3/document";
import { CODE_KIT_FIXTURE_DOCUMENT } from "@/lib/agent/surfaces/v3/galleryDocuments";
import {
  AGENT_PAGE_FIXTURE_PAYLOADS,
  AgentPageFixture,
  agentPageFixtureMessages,
  agentPageFixtureWorkspace,
  CODE_CHART_FIXTURE_DOCUMENT,
  CODE_FIXTURE_DOCUMENT,
} from "./AgentPageFixture";
import { WorkspacePayloadSchema } from "@/lib/agent/workspace/schema";
import { figureIn } from "@/lib/agent/evals/asserts";
import { normalizeAskText } from "@/lib/agent/surfaces/v3/bridge";
import { WORKSPACE_LIMITS } from "@/lib/agent/workspace/limits";
import { AGENT_HARNESS_ONLY_STATES, AGENT_PAGE_FIXTURE_STATES, APPROVAL_TITLE, ASK_PENDING_TEXT, CODE_CHART_STAGES, LONG_TAB_LABELS, LONG_TOKEN } from "./agentPageFixtureStates";
import { WORKSPACE_UPDATING } from "./workspace/WorkspacePane";
import { labelsNotInName } from "@/lib/testing/labelInName";

// A tab's shown label: its text without the parts hidden from view or from assistive technology
// (an Astryx tab draws its label twice, once hidden, to hold its width when bold).
const shownLabel = (el: Element) => {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('[aria-hidden="true"], .sr-only').forEach((n) => n.remove());
  return (copy.textContent ?? "").trim();
};
// A tab or segment marked as changed: its name ends with the visually hidden "updated".
const markedDot = (el: Element | null | undefined) => (el && /\bupdated$/.test((el.textContent ?? "").trim()) ? el : null);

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
  expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" })).toBeTruthy();
});

// The harness-only states (app/ui-gallery/agent): drawn by the same page, with what each is for.
test.each(AGENT_HARNESS_ONLY_STATES)("%s renders the agent page with its composer", (state) => {
  render(<AgentPageFixture state={state} />);
  expect(screen.getByRole("heading", { name: "Agent", level: 1 })).toBeTruthy();
  expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" })).toBeTruthy();
});

test("agent-page-long holds every message kind and every renderer family", () => {
  const { container } = render(<AgentPageFixture state="agent-page-long" />);
  const transcript = container.querySelector('[data-agent="transcript"]')!;
  expect(transcript.querySelector('[data-message-role="user"] [data-part="text"]')).not.toBeNull();
  expect(transcript.querySelector('[data-from-view="true"] [data-part="from-view"]')).not.toBeNull();
  expect(transcript.querySelector('[data-part="markdown"] table')).not.toBeNull();
  expect(transcript.querySelector('[data-part="markdown"] pre')).not.toBeNull();
  expect(transcript.textContent).toContain(LONG_TOKEN);
  expect(transcript.querySelector('[data-steps="done"]')).not.toBeNull();
  expect(transcript.querySelectorAll("[data-receipt]").length).toBeGreaterThanOrEqual(6);
  expect(screen.getByRole("button", { name: "Send answers" })).toBeTruthy();
  expect(container.querySelector("[data-workspace-proposal]")).not.toBeNull();
  const pane = container.querySelector('[data-agent="workspace"]')!;
  expect(pane.querySelector("[data-native-element]")).not.toBeNull();
  // A tab's panel mounts when it is first shown.
  for (const [tab, kind] of [["Blocks: two strong matches", "blocks"], ["Tree: side by side", "tree"], ["Two developer tooling matches", "sandbox"]]) {
    fireEvent.click(within(pane as HTMLElement).getByRole("tab", { name: tab }));
    expect(pane.querySelector(`[data-surface-view="${kind}"]`), kind).not.toBeNull();
  }
});

test("agent-page-streaming shows the reply's text so far under the working row", () => {
  const { container } = render(<AgentPageFixture state="agent-page-streaming" />);
  expect(container.querySelector('[data-steps="working"]')).not.toBeNull();
  expect(screen.getByText(/The closest is/)).toBeTruthy();
});

test("agent-page-approval shows the approval's confirm card in the dock", () => {
  const { container } = render(<AgentPageFixture state="agent-page-approval" />);
  const card = screen.getByRole("group", { name: APPROVAL_TITLE });
  expect(container.querySelector('[data-agent="dock"]')!.contains(card)).toBe(true);
  expect(within(card).getByRole("button", { name: "Start preparing" })).toBeTruthy();
  expect(within(card).getByRole("button", { name: "Cancel" })).toBeTruthy();
});

test("agent-page-steps-working shows the working row with its frozen timer", () => {
  const { container } = render(<AgentPageFixture state="agent-page-steps-working" />);
  const toggle = screen.getByRole("button", { name: /Searching your reviewed jobs/ });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(container.querySelector('[data-steps="working"] [data-steps-part="timer"]')?.textContent).toBe("1:05");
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
  expect(container.querySelector('[data-step="failed"]')?.textContent).toBe("Could not read a job review");
});

// The workspace states (spec 10 S10, S11; plan Tasks 1.9 and 3.9): each is a stored workspace, its
// native elements drawn by the app, every view in the workspace pane, and the transcript keeps a
// receipt where each edit was made.
const WORKSPACE_STATES = Object.keys(AGENT_PAGE_FIXTURE_PAYLOADS) as Array<keyof typeof AGENT_PAGE_FIXTURE_PAYLOADS>;

test("the workspace states are the workspace-* states and pane-workspace, workspace-legacy included", () => {
  expect([...WORKSPACE_STATES].sort()).toEqual(
    AGENT_PAGE_FIXTURE_STATES.filter((s) => s.startsWith("agent-page-workspace-") || s === "agent-page-pane-workspace").sort(),
  );
  expect(WORKSPACE_STATES).toContain("agent-page-workspace-legacy");
});

test.each(WORKSPACE_STATES)("%s: its stored payload passes the stored workspace schema, and the pane gets it as a stored head", (state) => {
  const parsed = WorkspacePayloadSchema.safeParse(AGENT_PAGE_FIXTURE_PAYLOADS[state]);
  expect(parsed.error?.issues ?? []).toEqual([]);
  const ws = agentPageFixtureWorkspace(state).workspace;
  expect(ws?.surfaceId).toBe("00000000-0000-4000-8000-0000000000e1");
  expect(ws?.rev).toBe(AGENT_PAGE_FIXTURE_PAYLOADS[state].rev);
  // Every view element resolved to its own row, none to the missing-row fallback (degraded).
  for (const e of ws?.tabs.flatMap((t) => t.elements) ?? []) {
    if (e.kind === "stored") expect(e.surface.degraded, `${state} ${e.id}`).toBe(false);
  }
  // Native elements are drawn by the app (Task 3.5): at least one in every state but a code view's.
  const natives = ws?.tabs.flatMap((t) => t.elements).filter((e) => e.kind === "native") ?? [];
  expect(natives.length > 0, state).toBe(state !== "agent-page-workspace-code" && state !== "agent-page-workspace-degraded");
});

test("the fixtures' element text follows the agent's own rule: no figures (spec 10 S8.5)", () => {
  for (const payload of Object.values(AGENT_PAGE_FIXTURE_PAYLOADS)) {
    for (const e of payload.tabs.flatMap((t) => t.elements)) {
      for (const text of Object.entries(e).flatMap(([k, v]) => (["verdict", "pitch", "watchout", "takeaway", "text"].includes(k) && typeof v === "string" ? [v] : []))) {
        expect(figureIn(text), `${e.id}: ${text}`).toBeNull();
      }
    }
  }
});

test("agent-page-workspace-one shows its tab's native elements in the pane and a receipt in the transcript", () => {
  const { container } = render(<AgentPageFixture state="agent-page-workspace-one" />);
  const views = container.querySelectorAll("[data-view]");
  expect(views).toHaveLength(2);
  for (const v of views) expect(v.closest('aside[data-agent="workspace"]')).not.toBeNull();
  expect([...container.querySelectorAll<HTMLElement>("[data-native-element]")].map((e) => e.dataset.nativeElement)).toEqual(["matches-compare", "matches-note"]);
  // The matrix draws its live rows: both jobs, with sliders.
  expect(container.querySelectorAll('[role="slider"]').length).toBeGreaterThanOrEqual(3);
  expect(container.querySelector('[data-agent="transcript"] [data-view]')).toBeNull();
  const receipts = container.querySelectorAll('[data-agent="transcript"] [data-receipt]');
  expect(receipts).toHaveLength(1);
  expect(receipts[0].textContent).toContain("Added tab Two strong matches");
  // One tab: its label is the title, no tab list.
  expect(screen.queryByRole("tablist")).toBeNull();
});

test("agent-page-workspace-updating keeps the tab, shows the tab being added as pending and the updating status", () => {
  const { container } = render(<AgentPageFixture state="agent-page-workspace-updating" />);
  const reply = [...container.querySelectorAll('[data-agent="transcript"] [data-message-id]')].at(-1)!;
  expect(reply.querySelector("[data-preview-kind]")).toBeNull();
  const pane = container.querySelector('aside[data-agent="workspace"]')!;
  // An edit streaming over a workspace changes nothing until it is stored: no skeleton.
  expect(pane.querySelector("[data-preview-kind]")).toBeNull();
  expect(pane.querySelector('[data-workspace-part="header"]')?.textContent).toContain(WORKSPACE_UPDATING);
  const tabs = within(screen.getByRole("tablist", { name: "Workspace" })).getAllByRole("tab");
  expect(tabs.map(shownLabel)).toEqual(["Two strong matches", "How your applications are going"]);
  expect(pane.querySelectorAll('[role="tabpanel"] [data-view]')).toHaveLength(2);
  expect(screen.getByRole("button", { name: /Updating the workspace/ }).closest('[data-steps="working"]')).not.toBeNull();
  expect(screen.queryByText("This reply was interrupted")).toBeNull();
});

test("agent-page-workspace-tabs shows three tabs, the newest selected and the second marked", () => {
  const { container } = render(<AgentPageFixture state="agent-page-workspace-tabs" />);
  const tabs = within(screen.getByRole("tablist", { name: "Workspace" })).getAllByRole("tab");
  expect(tabs.map(shownLabel)).toEqual(["Two strong matches", "How your applications are going", "Acme in focus"]);
  expect(tabs.map((t) => t.getAttribute("aria-selected"))).toEqual(["false", "false", "true"]);
  expect(tabs.map((t) => markedDot(t) !== null)).toEqual([false, true, false]);
  // Below 1100px the chat shows, so the switch carries the mark too.
  expect(markedDot(screen.getByRole("radio", { name: /^Workspace/ }))).not.toBeNull();
  // Each edit's receipt where it was made: text, receipt, text, receipt, text in the first reply.
  const replies = [...container.querySelectorAll('[data-agent="transcript"] [data-message-id]')];
  const order = [...replies[3].querySelectorAll('[data-part="markdown"], [data-receipt]')].map((el) => (el.hasAttribute("data-receipt") ? "receipt" : "text"));
  expect(order).toEqual(["text", "receipt", "text", "receipt", "text"]);
  // Only the shown tab's panel is mounted: the spotlight, drawn by the app.
  expect([...container.querySelectorAll<HTMLElement>("[data-native-element]")].map((e) => e.dataset.nativeElement)).toEqual(["focus-acme"]);
  expect(container.querySelector('[data-agent="transcript"] [data-view]')).toBeNull();
  // The funnel tab draws its definitions' live results (the workspace's metric list, in order).
  fireEvent.click(tabs[1]);
  const funnel = container.querySelector<HTMLElement>('[data-native-element="applications-funnel"]')!;
  expect(funnel).not.toBeNull();
  expect(funnel.textContent).toMatch(/interviewing/i);
});

test("agent-page-workspace-degraded shows a code view whose row fell back as blocks with the caption", () => {
  const { container } = render(<AgentPageFixture state="agent-page-workspace-degraded" />);
  const view = container.querySelector("[data-view]")!;
  expect(view.closest('aside[data-agent="workspace"]')).not.toBeNull();
  expect(view.getAttribute("data-variant")).toBe("3");
  expect(view.querySelector("iframe")).toBeNull();
  expect(screen.getByText("Shown as blocks because the view could not be built.")).toBeTruthy();
});

test("agent-page-workspace-code shows a code view element in the pane", () => {
  const { container } = render(<AgentPageFixture state="agent-page-workspace-code" />);
  const view = container.querySelector<HTMLElement>("[data-view]")!;
  expect(view.closest('aside[data-agent="workspace"]')).not.toBeNull();
  expect(view.closest<HTMLElement>("[data-workspace-element]")?.dataset.elementId).toBe("tooling-view");
  expect(view.dataset.variant).toBe("3");
  expect(view.querySelector("iframe[sandbox]")).not.toBeNull();
});

test("agent-page-workspace-legacy shows the old view as a LegacyView tab beside a native tab, each with its receipt", () => {
  const { container } = render(<AgentPageFixture state="agent-page-workspace-legacy" />);
  const tabs = within(screen.getByRole("tablist", { name: "Workspace" })).getAllByRole("tab");
  expect(tabs.map(shownLabel)).toEqual(["Two strong matches", "Weigh the two"]);
  expect(tabs.map((t) => t.getAttribute("aria-selected"))).toEqual(["true", "false"]);
  expect(tabs.map((t) => markedDot(t) !== null)).toEqual([false, true]);
  const view = container.querySelector<HTMLElement>('aside[data-agent="workspace"] [data-view]')!;
  expect(view.getAttribute("aria-label")).toBe("View: Two strong matches");
  expect(view.dataset.variant).toBe("1");
  expect(container.querySelector("[data-native-element]")).toBeNull();
  // The old present call's receipt and the later edit's, each where it was made.
  expect(container.querySelectorAll('[data-agent="transcript"] [data-receipt]')).toHaveLength(2);
});

test("the code view's document passes the variant 3 checks and is static: no script, action or request", () => {
  expect(validateSurfaceV3(CODE_FIXTURE_DOCUMENT).ok).toBe(true);
  expect(CODE_FIXTURE_DOCUMENT.html).not.toMatch(/<script|host\.|action=|fetch|https?:/i);
});

// jsdom has no matchMedia, so these render the small-screen layout (plan Task 1.6).
describe("which pane shows first below 1100px", () => {
  test("agent-page-workspace-one starts on the chat: the workspace pane is the only inert element, never the dock", () => {
    const { container } = render(<AgentPageFixture state="agent-page-workspace-one" />);
    const pane = container.querySelector('aside[data-agent="workspace"]');
    expect(container.querySelector('[data-agent="conversation"]')?.getAttribute("data-pane")).toBe("chat");
    expect([...container.querySelectorAll("[inert]")]).toEqual([pane]);
    expect(container.querySelector('[data-agent="dock"]')?.contains(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" }))).toBe(true);
  });

  test.each(["agent-page-pane-workspace", "agent-page-ask-pending", "agent-page-code-chart", "agent-page-code-kit", "agent-page-workspace-long-tabs", "agent-page-live-document"] as const)(
    "%s starts on the workspace pane: the chat is the only inert element",
    (state) => {
      const { container } = render(<AgentPageFixture state={state} />);
      expect(container.querySelector('[data-agent="conversation"]')?.getAttribute("data-pane")).toBe("workspace");
      expect([...container.querySelectorAll("[inert]")]).toEqual([container.querySelector('section[data-agent="chat"]')]);
      expect(container.querySelector('[data-agent="dock"]')?.closest("[inert]")).toBeNull();
    },
  );
});

test("agent-page-workspace-long-tabs shows ten tabs, each label at the 40-character limit", () => {
  render(<AgentPageFixture state="agent-page-workspace-long-tabs" />);
  expect(LONG_TAB_LABELS).toHaveLength(10);
  for (const label of LONG_TAB_LABELS) expect(Array.from(label)).toHaveLength(WORKSPACE_LIMITS.labelMax);
  expect(within(screen.getByRole("tablist", { name: "Workspace" })).getAllByRole("tab").map(shownLabel)).toEqual([...LONG_TAB_LABELS]);
});

test("agent-page-chat-cards shows a live question card and a memo card in the chat, and no workspace", () => {
  const { container } = render(<AgentPageFixture state="agent-page-chat-cards" />);
  const reply = [...container.querySelectorAll('[data-agent="transcript"] [data-message-id]')].at(-1)!;
  expect(within(reply as HTMLElement).getByLabelText("Where do you want to work?")).toHaveProperty("disabled", false);
  expect(within(reply as HTMLElement).getByRole("button", { name: "Send answers" })).toBeTruthy();
  for (const name of ["Approve", "Edit", "Decline"]) expect(within(reply as HTMLElement).getByRole("button", { name })).toBeTruthy();
  expect(container.querySelector('aside[data-agent="workspace"]')).toBeNull();
});

// Polish wave, item A: a code view whose document draws the six stages with the kit's bar chart.
test("agent-page-code-chart shows a code view whose valid document draws the six stages as a kit bar chart", () => {
  const result = validateSurfaceV3(CODE_CHART_FIXTURE_DOCUMENT);
  expect(result.ok).toBe(true);
  expect(CODE_CHART_FIXTURE_DOCUMENT.html).toContain('host.chart(document.getElementById("stages"), { viz: "bar"');
  for (const stage of CODE_CHART_STAGES) expect(CODE_CHART_FIXTURE_DOCUMENT.html).toContain(`"label":"${stage.label}"`);
  expect(CODE_CHART_FIXTURE_DOCUMENT.html).not.toMatch(/action=|host\.(action|ask)|fetch|https?:/i);
  const { container } = render(<AgentPageFixture state="agent-page-code-chart" />);
  const view = container.querySelector<HTMLElement>("[data-view]")!;
  expect(view.dataset.variant).toBe("3");
  expect(view.dataset.expanded).not.toBe("true");
  expect(view.querySelector("iframe[sandbox]")).not.toBeNull();
  expect(view.getAttribute("aria-label")).toBe("View: Where your applications are");
});

test("agent-page-code-kit shows a code view of the kit's whole surface; it is harness-only, so no visual inventory holds it", () => {
  expect(validateSurfaceV3(CODE_KIT_FIXTURE_DOCUMENT).ok).toBe(true);
  expect(AGENT_HARNESS_ONLY_STATES).toContain("agent-page-code-kit");
  expect(AGENT_PAGE_FIXTURE_STATES).not.toContain("agent-page-code-kit");
  const { container } = render(<AgentPageFixture state="agent-page-code-kit" />);
  const view = container.querySelector<HTMLElement>("[data-view]")!;
  expect(view.dataset.variant).toBe("3");
  expect(view.querySelector("iframe[sandbox]")).not.toBeNull();
  expect(view.getAttribute("aria-label")).toBe(`View: ${CODE_KIT_FIXTURE_DOCUMENT.title}`);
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
  const view = container.querySelector<HTMLElement>("[data-view]")!;
  expect(view.dataset.variant).toBe("3");
  expect(view.dataset.expanded).not.toBe("true");
  const pending = view.querySelector<HTMLElement>("[data-sandbox-ask]")!;
  expect(pending).not.toBeNull();
  expect(pending.closest('[data-view-part="requests"]')).not.toBeNull();
  expect(pending.textContent).toContain(ASK_PENDING_TEXT);
  const send = screen.getByRole("button", { name: `Send: ${ASK_PENDING_TEXT}` });
  expect(send.hasAttribute("disabled")).toBe(false);
  expect(screen.getByRole("button", { name: `Dismiss: ${ASK_PENDING_TEXT}` })).toBeTruthy();
});

describe("Spec 09 adaptive hybrid fixtures", () => {
  test("agent-page-tradeoff-matrix renders Reactive Native TradeoffMatrix with sliders", () => {
    const { container } = render(<AgentPageFixture state="agent-page-tradeoff-matrix" />);
    expect(container.querySelector("[data-surface-view='reactive']")).not.toBeNull();
    expect(container.querySelectorAll('[role="slider"]').length).toBeGreaterThanOrEqual(3);
  });

  test("agent-page-funnel-diagnostic renders Reactive Native FunnelDiagnostic", () => {
    const { container } = render(<AgentPageFixture state="agent-page-funnel-diagnostic" />);
    expect(container.querySelector("[data-surface-view='reactive']")).not.toBeNull();
    expect(container.querySelector('[data-view-part="title"]')?.textContent).toBe("Search funnel diagnostic");
  });

  test("agent-page-visual-pivot renders present_visual sandbox with hostActions", () => {
    const { container } = render(<AgentPageFixture state="agent-page-visual-pivot" />);
    expect(container.querySelector("iframe[sandbox]")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Open shortlist" })).toBeTruthy();
  });
});

// Task M fix round 1, D8. On every agent page state, a control named by aria-label holds the text written inside it
// (the steps toggle held a timer its name did not; a funnel button read "Applied5" under the name "Applied 5").
test.each([...AGENT_PAGE_FIXTURE_STATES, ...AGENT_HARNESS_ONLY_STATES])("%s: every control's name holds the text written inside it", (state) => {
  const { container } = render(<AgentPageFixture state={state} />);
  expect(labelsNotInName(container)).toEqual([]);
});
