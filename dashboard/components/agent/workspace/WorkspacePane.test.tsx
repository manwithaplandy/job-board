// @vitest-environment jsdom
// The workspace pane (spec 10 S10.1, S11; plan Task 1.5): one tab's label as the heading, a tab
// list from two tabs, panel contents that mount on first show and are only hidden after, elements keyed
// by element id, the updating and load-failed lines in the header. Plan Task 1.6 (spec 10 S10.2):
// below 1100px the chat and the pane are two swipeable panes with a required switch, the pane off
// screen is inert, the dock never is, and the thread list collapses with real state.
import { useEffect } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createUIMessageStreamResponse, type UIMessage, type UIMessageChunk } from "ai";

const actions = vi.hoisted(() => ({
  loadWorkspaceAction: vi.fn(),
  describeFrameIntentAction: vi.fn(),
  reportSurfaceFailure: vi.fn(),
  renameThreadAction: vi.fn(),
  newThread: vi.fn(),
  describeApprovalAction: vi.fn(),
}));
vi.mock("@/app/actions/agent", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));
// The review indicator polls its own route.
vi.mock("../ReviewProgress", () => ({ ReviewProgress: () => null }));

import type { WorkspaceLoad } from "@/app/actions/agent";
import { parseStoredSurface, type HostChain, type HostSurface } from "@/lib/agent/surfaces/host";
import type { StoredSurface } from "@/lib/agent/surfaces/store";
import type { HostWorkspace } from "@/lib/agent/workspace/host";
import { gatheredFixture } from "@/lib/agent/surfaces/v1/testFixtures";
import { projectLegacyWorkspace } from "@/lib/agent/workspace/legacy";
import { AgentChat, type AgentChatFixture } from "../AgentChat";
import { AgentPageView } from "../AgentPageView";
import { BACK_TO_CONVERSATION } from "../ExpandedStatus";
import { PANE_CHAT, PANE_WORKSPACE } from "./usePanes";
import { RECEIPT_SHOW } from "./WorkspaceReceipt";
import { useWorkspace, type WorkspaceState } from "./useWorkspace";
import { ELEMENT_UPDATED, HIDE_WORKSPACE, SHOW_WORKSPACE, WORKSPACE_LABEL, WORKSPACE_LOAD_FAILED, WORKSPACE_RETRY, WORKSPACE_UPDATING, WorkspacePane } from "./WorkspacePane";

// A tab's shown label: its text without the parts hidden from view or from assistive technology
// (an Astryx tab draws its label twice, once hidden, to hold its width when bold).
const shownLabel = (el: Element) => {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('[aria-hidden="true"], .sr-only').forEach((n) => n.remove());
  return (copy.textContent ?? "").trim();
};
// A tab or segment marked as changed: its name ends with the visually hidden "updated".
const markedDot = (el: Element | null | undefined) => (el && /\bupdated$/.test((el.textContent ?? "").trim()) ? el : null);

const THREAD = "22222222-2222-4222-8222-222222222222";
const S = ["aaaaaaaa-0000-4000-8000-0000000000a1", "aaaaaaaa-0000-4000-8000-0000000000a2", "aaaaaaaa-0000-4000-8000-0000000000a3"];

function surface(id: string, title: string): HostSurface {
  return {
    id,
    threadId: THREAD,
    supersedes: null,
    rerenderOf: null,
    createdAt: "2026-11-25T00:00:00.000Z",
    variant: 1,
    view: { kind: "blocks" },
    payload: { variant: 1, title, blocks: [{ type: "Callout", tone: "info", text: `${title} body` }] },
    gathered: gatheredFixture(),
    rows: {},
    degraded: false,
    outcome: "valid",
  };
}

const chain = (s: HostSurface): HostChain => ({ chainId: s.id, memberIds: [s.id], surface: s });
const loadOf = (titles: string[]): WorkspaceLoad => ({
  workspace: projectLegacyWorkspace(
    titles.map((t, i) => chain(surface(S[i], t))),
    { codeViewsEnabled: true },
  ),
  memo: null,
});

/** Where a test reaches the hook's refresh, set after each render. */
type Handle = { refresh: () => Promise<boolean> };
const handleOf = (handle: Handle) => (st: WorkspaceState) => {
  handle.refresh = st.refresh;
};

function Harness({ initial, building = null, onState }: { initial: WorkspaceLoad; building?: { toolName: string; input: unknown } | null; onState?: (s: WorkspaceState) => void }) {
  const state = useWorkspace({ threadId: THREAD, initial });
  useEffect(() => {
    onState?.(state);
  });
  return (
    <WorkspacePane
      state={state}
      building={building}
      onIntent={vi.fn()}
      onPrepSettled={vi.fn()}
      onFallback={vi.fn()}
      onSteer={vi.fn()}
      ask={null}
      reactiveStates={{}}
      onReactiveStateChange={vi.fn()}
    />
  );
}

beforeEach(() => {
  actions.loadWorkspaceAction.mockReset();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const panels = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[role="tabpanel"]')];

test("with one tab the header shows its label as a heading and there is no tab list", () => {
  const { container } = render(<Harness initial={loadOf(["Top matches"])} />);
  const aside = container.querySelector('aside[data-agent="workspace"]')!;
  expect(aside.getAttribute("aria-label")).toBe(WORKSPACE_LABEL);
  expect(aside.querySelector('[data-workspace-part="header"] [data-workspace-part="title"]')?.textContent).toBe("Top matches");
  expect(screen.queryByRole("tablist")).toBeNull();
  const [panel] = panels(container);
  expect(panel.getAttribute("role")).toBe("tabpanel");
  expect(panel.hidden).toBe(false);
  expect(panel.getAttribute("aria-labelledby")).toBe(aside.querySelector("h3")?.id);
  expect(panel.querySelector("[data-workspace-element] [data-view]")).not.toBeNull();
});

// Carried item (Task 10): the pane sits inside the page's main, so its header is a plain group,
// never a second banner landmark; the view frames inside it carry no header element either.
test("the workspace pane's header is not a banner and the pane holds no header element", () => {
  const { container } = render(<Harness initial={loadOf(["One", "Two"])} />);
  const aside = container.querySelector<HTMLElement>('aside[data-agent="workspace"]')!;
  expect(within(aside).queryByRole("banner")).toBeNull();
  expect(aside.querySelector("header")).toBeNull();
  expect(aside.querySelector('[data-workspace-part="header"]')).not.toBeNull();
});

test("with three tabs the header has a tab list of three and one visible panel, the focused (newest) one", () => {
  const { container } = render(<Harness initial={loadOf(["One", "Two", "Three"])} />);
  expect(screen.getByRole("tablist", { name: WORKSPACE_LABEL })).toBeTruthy();
  const tabs = screen.getAllByRole("tab");
  expect(tabs.map(shownLabel)).toEqual(["One", "Two", "Three"]);
  expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
  const panel = screen.getByRole("tabpanel");
  expect(panel.getAttribute("aria-labelledby")).toBe(tabs[2].id);
  expect(tabs[2].getAttribute("aria-controls")).toBe(panel.id);
  expect(panel.textContent).toContain("Three body");
  expect(panels(container)).toHaveLength(3);
  expect(panels(container).filter((p) => p.hasChildNodes())).toEqual([panel]);
});

test("Home, End and arrows show the focused workspace panel and skip the pending tab", async () => {
  const building = { toolName: "edit_workspace", input: { ops: [{ op: "add_tab", tabId: "new", label: "Pending" }] } };
  render(<Harness initial={loadOf(["One", "Two", "Three"])} building={building} />);
  const tabs = screen.getAllByRole("tab");
  expect(tabs).toHaveLength(4);
  expect(tabs[3].getAttribute("aria-disabled")).toBe("true");
  for (const tab of tabs) {
    const panel = document.getElementById(tab.getAttribute("aria-controls")!);
    expect(panel?.getAttribute("role")).toBe("tabpanel");
    expect(panel?.getAttribute("aria-labelledby")).toBe(tab.id);
    expect(panel?.hidden).toBe(tab !== tabs[2]);
  }
  tabs[2].focus();
  for (const [key, index] of [["Home", 0], ["ArrowRight", 1], ["End", 2], ["ArrowLeft", 1]] as const) {
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key }); });
    expect(document.activeElement).toBe(tabs[index]);
    expect(tabs[index].getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(tabs[index].id);
  }
});

test("selecting a tab mounts its content and going back preserves both views", () => {
  const { container } = render(<Harness initial={loadOf(["One", "Two", "Three"])} />);
  const [first, second, third] = panels(container);
  const thirdView = third.querySelector("[data-view]");
  expect(thirdView).not.toBeNull();
  expect(first.hasChildNodes()).toBe(false);
  fireEvent.click(screen.getByRole("tab", { name: "One" }));
  const firstView = first.querySelector("[data-view]");
  expect(firstView).not.toBeNull();
  expect(second.hasChildNodes()).toBe(false);
  expect(first.hidden).toBe(false);
  expect(third.hidden).toBe(true);
  fireEvent.click(screen.getByRole("tab", { name: "Three" }));
  expect(panels(container)).toEqual([first, second, third]);
  expect(second.hasChildNodes()).toBe(false);
  expect(third.querySelector("[data-view]")).toBe(thirdView);
  expect(first.querySelector("[data-view]")).toBe(firstView);
  expect(third.hidden).toBe(false);
  expect(first.hidden).toBe(true);
});

test("each element carries its element id; an updated one is marked until the next turn", async () => {
  const initial = loadOf(["One"]);
  const next = loadOf(["One", "Two"]);
  actions.loadWorkspaceAction.mockResolvedValue(next);
  const handle: Handle = { refresh: async () => false };
  const { container } = render(<Harness initial={initial} onState={handleOf(handle)} />);
  const element = container.querySelector<HTMLElement>("[data-workspace-element]")!;
  expect(element.dataset.elementId).toBe(initial.workspace!.tabs[0].elements[0].id);
  expect(element.dataset.updated).toBeUndefined();
  await act(async () => handle.refresh());
  // The added tab is shown, and its element is marked.
  const added = container.querySelector<HTMLElement>(`[data-workspace-element][data-element-id="${next.workspace!.tabs[1].elements[0].id}"]`)!;
  expect(added.dataset.updated).toBe("true");
  expect(added.textContent).toContain(ELEMENT_UPDATED);
});

test("while a view is being built the header says it is updating and the preview shows in the pane", () => {
  const { container } = render(<Harness initial={loadOf(["One"])} building={{ toolName: "present", input: { payload: { title: "Fresh view" } } }} />);
  expect(container.querySelector('[data-workspace-part="header"]')?.textContent).toContain(WORKSPACE_UPDATING);
  expect(container.querySelector('aside[data-agent="workspace"] [data-preview-kind]')?.textContent).toContain("Fresh view");
});

test("a pane opened for a building view with no workspace yet titles itself Workspace", () => {
  const { container } = render(<Harness initial={{ workspace: null, memo: null }} building={{ toolName: "present_visual", input: {} }} />);
  expect(container.querySelector('h3[data-workspace-part="title"]')?.textContent).toBe(WORKSPACE_LABEL);
  expect(container.querySelector("[data-preview-kind='visual']")).not.toBeNull();
});

test("no tabs and nothing building: no pane", () => {
  const { container } = render(<Harness initial={{ workspace: null, memo: null }} />);
  expect(container.querySelector("aside")).toBeNull();
});

test("a failed load says so with Retry in the header and keeps the last workspace; Retry loads again", async () => {
  actions.loadWorkspaceAction.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(loadOf(["One", "Two"]));
  const handle: Handle = { refresh: async () => false };
  const { container } = render(<Harness initial={loadOf(["One"])} onState={handleOf(handle)} />);
  await act(async () => handle.refresh());
  const header = container.querySelector('[data-workspace-part="header"]')!;
  expect(header.textContent).toContain(WORKSPACE_LOAD_FAILED);
  // Only the sentence is the live region; Retry sits beside it, outside.
  const status = header.querySelector<HTMLElement>('[role="status"]')!;
  expect(status.textContent).toBe(WORKSPACE_LOAD_FAILED);
  const retry = screen.getByRole("button", { name: WORKSPACE_RETRY });
  expect(status.contains(retry)).toBe(false);
  expect(container.querySelector('[role="tabpanel"]')?.textContent).toContain("One body");
  await act(async () => void fireEvent.click(retry));
  expect(actions.loadWorkspaceAction).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[data-workspace-part="header"]')?.textContent).not.toContain(WORKSPACE_LOAD_FAILED);
  expect(screen.getAllByRole("tab")).toHaveLength(2);
});

// Plan Task 1.6: the small-screen panes, through the chat that owns them.
describe("small-screen panes", () => {
  const SMALL: AgentChatFixture = { splitViewport: false };
  let pushState: ReturnType<typeof vi.spyOn>;
  const ask = (id: string, t: string): UIMessage => ({ id, role: "user", parts: [{ type: "text", text: t }], metadata: { status: "complete" } });
  const presented = (id: string, surfaceId: string, callId: string): UIMessage => ({
    id,
    role: "assistant",
    parts: [{ type: "tool-present", toolCallId: callId, state: "output-available", input: { payload: {} }, output: { surfaceId, variant: 1, outcome: "valid" } } as UIMessage["parts"][number]],
    metadata: { status: "complete" },
  });
  const ONE_VIEW = [ask("u1", "Show me"), presented("a1", S[0], "c1")];

  function presentReply(messageId: string, surfaceId: string): Response {
    const chunks: UIMessageChunk[] = [
      { type: "start", messageId },
      { type: "start-step" },
      { type: "tool-input-available", toolCallId: `p-${messageId}`, toolName: "present", input: { payload: {} } },
      { type: "tool-output-available", toolCallId: `p-${messageId}`, output: { surfaceId, variant: 1, outcome: "valid" } },
      { type: "finish-step" },
      { type: "finish" },
    ];
    return createUIMessageStreamResponse({
      stream: new ReadableStream<UIMessageChunk>({
        start(controller) {
          for (const c of chunks) controller.enqueue(c);
          controller.close();
        },
      }),
    });
  }

  function textReply(text: string): Response {
    const chunks: UIMessageChunk[] = [
      { type: "start", messageId: "a-text" },
      { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: text },
      { type: "text-end", id: "t" },
      { type: "finish" },
    ];
    return createUIMessageStreamResponse({
      stream: new ReadableStream<UIMessageChunk>({
        start(controller) {
          for (const c of chunks) controller.enqueue(c);
          controller.close();
        },
      }),
    });
  }

  const root = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-agent="conversation"]')!;
  const chatPane = (c: HTMLElement) => c.querySelector<HTMLElement>('section[data-agent="chat"]')!;
  const workspacePane = (c: HTMLElement) => c.querySelector<HTMLElement>('aside[data-agent="workspace"]')!;
  const dock = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-agent="dock"]')!;
  const switchRadio = (name: string) => within(screen.getByRole("radiogroup", { name: "View" })).getByRole("radio", { name: new RegExp(`^${name}`) });

  beforeEach(() => {
    actions.loadWorkspaceAction.mockReset().mockResolvedValue(null);
    actions.renameThreadAction.mockReset().mockResolvedValue({ ok: true });
    window.history.replaceState(null, "");
    vi.spyOn(window.history, "back").mockImplementation(() => {});
    pushState = vi.spyOn(window.history, "pushState");
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("below 1100px with a workspace the switch renders, the workspace pane is inert on the chat pane, the dock never is", () => {
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={ONE_VIEW} notice={null} workspace={loadOf(["Top matches"])} fixture={SMALL} />);
    const group = screen.getByRole("radiogroup", { name: "View" });
    expect(group.closest('[data-agent="pane-switch"]')?.parentElement).toBe(root(container));
    expect(within(group).getAllByRole("radio").map((r) => r.textContent)).toEqual([PANE_CHAT, PANE_WORKSPACE]);
    expect(switchRadio(PANE_CHAT).getAttribute("aria-checked")).toBe("true");
    expect(root(container).dataset.pane).toBe("chat");
    expect(workspacePane(container).hasAttribute("inert")).toBe(true);
    expect(chatPane(container).hasAttribute("inert")).toBe(false);
    expect(dock(container).closest("[inert]")).toBeNull();

    fireEvent.click(switchRadio(PANE_WORKSPACE));
    expect(root(container).dataset.pane).toBe("workspace");
    expect(chatPane(container).hasAttribute("inert")).toBe(true);
    expect(workspacePane(container).hasAttribute("inert")).toBe(false);
    expect(dock(container).closest("[inert]")).toBeNull();
  });

  test("the switch is the first child after the toolbar and outside the panes", () => {
    const { container } = render(<AgentChat threadId={THREAD} title="A thread" initialMessages={ONE_VIEW} notice={null} workspace={loadOf(["Top matches"])} fixture={SMALL} />);
    expect([...root(container).children].map((el) => el.getAttribute("data-agent"))).toEqual(["toolbar", "pane-switch", "panes", "dock"]);
  });

  test("an agent refresh that adds a tab leaves the chat pane showing and marks the switch", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => presentReply("a2", S[1])));
    actions.loadWorkspaceAction.mockResolvedValue(loadOf(["Top matches", "Pipeline"]));
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={ONE_VIEW} notice={null} workspace={loadOf(["Top matches"])} fixture={SMALL} />);
    expect(markedDot(switchRadio(PANE_WORKSPACE))).toBeNull();
    fireEvent.change(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" }), { target: { value: "Add the pipeline" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(2));
    expect(root(container).dataset.pane).toBe("chat");
    expect(markedDot(switchRadio(PANE_WORKSPACE))).not.toBeNull();
    // Showing the workspace clears the mark.
    fireEvent.click(switchRadio(PANE_WORKSPACE));
    fireEvent.click(switchRadio(PANE_CHAT));
    expect(markedDot(switchRadio(PANE_WORKSPACE))).toBeNull();
  });

  test("a receipt's Show moves to the workspace pane", () => {
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={ONE_VIEW} notice={null} workspace={loadOf(["Top matches"])} fixture={SMALL} />);
    fireEvent.click(screen.getByRole("button", { name: RECEIPT_SHOW }));
    expect(root(container).dataset.pane).toBe("workspace");
    expect(switchRadio(PANE_WORKSPACE).getAttribute("aria-checked")).toBe("true");
  });

  test("below 1100px, a receipt's Show on a hidden workspace enters the workspace pane and pushes one history entry", () => {
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={ONE_VIEW} notice={null} workspace={loadOf(["Top matches"])} fixture={SMALL} />);
    fireEvent.click(screen.getByRole("button", { name: HIDE_WORKSPACE }));
    expect(screen.queryByRole("radiogroup", { name: "View" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: RECEIPT_SHOW }));
    expect(pushState).toHaveBeenCalledTimes(1);
    expect(window.history.state).toMatchObject({ rfPane: "workspace" });
    expect(root(container).dataset.pane).toBe("workspace");
    expect(workspacePane(container).hidden).toBe(false);
    expect(chatPane(container).hasAttribute("inert")).toBe(true);
  });

  test("below 1100px, Show workspace brings back a hidden workspace on the chat pane; the switch then enters it with one entry", () => {
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={ONE_VIEW} notice={null} workspace={loadOf(["Top matches"])} fixture={SMALL} />);
    fireEvent.click(screen.getByRole("button", { name: HIDE_WORKSPACE }));
    fireEvent.click(screen.getByRole("button", { name: SHOW_WORKSPACE }));
    expect(root(container).dataset.pane).toBe("chat");
    expect(pushState).not.toHaveBeenCalled();
    fireEvent.click(switchRadio(PANE_WORKSPACE));
    expect(pushState).toHaveBeenCalledTimes(1);
  });

  test("entered at 1100px or wider, the workspace pane gets its entry once the window narrows", () => {
    const { container, rerender } = render(<AgentChat threadId={THREAD} initialMessages={ONE_VIEW} notice={null} workspace={loadOf(["Top matches"])} fixture={{ splitViewport: true }} />);
    fireEvent.click(screen.getByRole("button", { name: RECEIPT_SHOW }));
    expect(pushState).not.toHaveBeenCalled();
    rerender(<AgentChat threadId={THREAD} initialMessages={ONE_VIEW} notice={null} workspace={loadOf(["Top matches"])} fixture={SMALL} />);
    expect(root(container).dataset.pane).toBe("workspace");
    expect(pushState).toHaveBeenCalledTimes(1);
  });

  test("on the workspace pane the dock shows the working line, then Reply ready with Back to conversation, which returns to the chat", async () => {
    const { container, unmount } = render(
      <AgentChat threadId={THREAD} initialMessages={ONE_VIEW} notice={null} workspace={loadOf(["Top matches"])} fixture={{ ...SMALL, working: { elapsedMs: 5_000 } }} />,
    );
    expect(dock(container).querySelector('[data-agent="expanded-status"]')).toBeNull();
    fireEvent.click(switchRadio(PANE_WORKSPACE));
    expect(dock(container).querySelector('[data-agent="expanded-status"]')?.textContent).toContain("0:05");
    unmount();

    vi.stubGlobal("fetch", vi.fn(async () => textReply("Done.")));
    const second = render(<AgentChat threadId={THREAD} initialMessages={ONE_VIEW} notice={null} workspace={loadOf(["Top matches"])} fixture={{ ...SMALL, pane: "workspace" }} />);
    fireEvent.change(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" }), { target: { value: "Thanks" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    fireEvent.click(await screen.findByRole("button", { name: BACK_TO_CONVERSATION }));
    expect(root(second.container).dataset.pane).toBe("chat");
    expect(dock(second.container).querySelector('[data-agent="expanded-status"]')).toBeNull();
  });

  test("the fixture can start on the workspace pane", () => {
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={ONE_VIEW} notice={null} workspace={loadOf(["Top matches"])} fixture={{ ...SMALL, pane: "workspace" }} />);
    expect(root(container).dataset.pane).toBe("workspace");
    expect(chatPane(container).hasAttribute("inert")).toBe(true);
  });

  test("crossing 1100px keeps the same nodes, the dock and its status line included, and only drops inert", () => {
    // On the workspace pane with a turn running, so the dock's status line is there to compare.
    const at = (splitViewport: boolean) => (
      <AgentChat threadId={THREAD} initialMessages={ONE_VIEW} notice={null} workspace={loadOf(["Top matches"])} fixture={{ splitViewport, pane: "workspace", working: { elapsedMs: 5_000 } }} />
    );
    const { container, rerender } = render(at(false));
    const aside = workspacePane(container);
    const chat = chatPane(container);
    const control = screen.getByRole("radiogroup", { name: "View" });
    const dockNode = dock(container);
    const status = dockNode.querySelector('[data-agent="expanded-status"]');
    expect(status).not.toBeNull();
    const dockHtml = dockNode.innerHTML;
    rerender(at(true));
    expect(workspacePane(container)).toBe(aside);
    expect(chatPane(container)).toBe(chat);
    expect(screen.getByRole("radiogroup", { name: "View" })).toBe(control);
    expect(dock(container)).toBe(dockNode);
    expect(dockNode.querySelector('[data-agent="expanded-status"]')).toBe(status);
    expect(dockNode.innerHTML).toBe(dockHtml);
    expect(container.querySelector("[inert]")).toBeNull();
    rerender(at(false));
    expect(workspacePane(container)).toBe(aside);
    expect(dockNode.querySelector('[data-agent="expanded-status"]')).toBe(status);
    expect(chat.hasAttribute("inert")).toBe(true);
  });

  test("with no workspace no switch renders and nothing is inert", () => {
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={[ask("u1", "Hello")]} notice={null} fixture={SMALL} />);
    expect(screen.queryByRole("radiogroup", { name: "View" })).toBeNull();
    expect(container.querySelector('[data-agent="pane-switch"]')).toBeNull();
    expect(container.querySelector("[inert]")).toBeNull();
  });

  test("with a workspace open and no user toggle the thread list is collapsed for real: aria-expanded is false and one press opens it", () => {
    const { container } = render(
      <AgentPageView badge={null} threads={[{ id: THREAD, title: "A thread" }]} currentId={THREAD} notFound={false} activity={null}>
        <AgentChat threadId={THREAD} initialMessages={ONE_VIEW} notice={null} workspace={loadOf(["Top matches"])} fixture={SMALL} />
      </AgentPageView>,
    );
    const nav = container.querySelector<HTMLElement>('nav[aria-label="Conversations"]')!;
    const toggle = within(nav).getByRole("button", { name: /sidebar/ });
    expect(nav.dataset.collapsed).toBe("true");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(nav.dataset.collapsed).toBeUndefined();
  });

  test("with no workspace the thread list starts open", () => {
    const { container } = render(
      <AgentPageView badge={null} threads={[{ id: THREAD, title: "A thread" }]} currentId={THREAD} notFound={false} activity={null}>
        <AgentChat threadId={THREAD} initialMessages={[ask("u1", "Hello")]} notice={null} fixture={SMALL} />
      </AgentPageView>,
    );
    const nav = container.querySelector<HTMLElement>('nav[aria-label="Conversations"]')!;
    expect(nav.dataset.collapsed).toBeUndefined();
    expect(within(nav).getByRole("button", { name: /sidebar/ }).getAttribute("aria-expanded")).toBe("true");
  });
});

// Task 3.8 (spec S12, G8): with code views off no frame is mounted, in an old conversation or an open
// one. The server builds each stored code view through parseStoredSurface with the flag's value
// (lib/agent/workspace/host.ts); these tests build the element the same way, then draw it.
// Plan Task 4.3 (spec 10 S7.2, S11): an edit_code edit stores a new row superseding the old and points
// the element at it. The element (keyed by element id) keeps its node; only the frame inside, keyed
// by row id, is rebuilt. Every other element keeps its node and its frame.
describe("a code view edit in the pane (Task 4.3)", () => {
  const EDITED = "bbbbbbbb-0000-4000-8000-0000000000e1";
  const OTHER = "bbbbbbbb-0000-4000-8000-0000000000e2";
  const NEW_ROW = "bbbbbbbb-0000-4000-8000-0000000000e3";

  function codeView(id: string, html: string, supersedes: string | null = null): HostSurface {
    return {
      id,
      threadId: THREAD,
      supersedes,
      rerenderOf: null,
      createdAt: "2026-11-25T00:00:00.000Z",
      variant: 3,
      view: { kind: "sandbox", document: { variant: 3, title: "Picks", html } },
      payload: { variant: 1, title: "Picks", blocks: [{ type: "Callout", tone: "info", text: "Picks fallback" }] },
      gathered: gatheredFixture(),
      rows: {},
      degraded: false,
      outcome: "valid",
    };
  }

  /** A stored workspace with two code views in one tab; at rev 2 the first points at its edited row. */
  function editLoad(rev: 1 | 2): WorkspaceLoad {
    const first = rev === 1 ? codeView(EDITED, "<p>Before</p>") : codeView(NEW_ROW, "<p>After</p>", EDITED);
    const elements: HostWorkspace["tabs"][number]["elements"] = [
      { id: "cv-1", kind: "stored", type: "CodeView", title: "Picks", surface: first },
      { id: "cv-2", kind: "stored", type: "CodeView", title: "Other", surface: codeView(OTHER, "<p>Other</p>") },
    ];
    return {
      workspace: {
        surfaceId: rev === 1 ? "cccccccc-0000-4000-8000-0000000000e1" : "cccccccc-0000-4000-8000-0000000000e2",
        rev,
        focusTabId: "picks",
        tabs: [{ id: "picks", label: "Picks", elements }],
        gathered: gatheredFixture(),
        rows: {},
        codeViewsEnabled: true,
        tabOfSurface: { [first.id]: "picks", [EDITED]: "picks", [OTHER]: "picks" },
      },
      memo: null,
    };
  }

  beforeEach(() => {
    actions.describeFrameIntentAction.mockReset().mockResolvedValue(null);
    actions.reportSurfaceFailure.mockReset().mockResolvedValue(null);
  });

  test("after an edit the edited element shows the new row in a new frame, in the same element node, marked updated; the other element keeps its node, row and frame", async () => {
    actions.loadWorkspaceAction.mockResolvedValue(editLoad(2));
    const handle: Handle = { refresh: async () => false };
    const { container } = render(<Harness initial={editLoad(1)} onState={handleOf(handle)} />);
    const element = (id: string) => container.querySelector<HTMLElement>(`[data-workspace-element][data-element-id="${id}"]`)!;
    const rowOf = (id: string) => element(id).querySelector<HTMLElement>("[data-surface-id]")?.dataset.surfaceId;
    const frameOf = (id: string) => element(id).querySelector("iframe");
    const [editedNode, otherNode] = [element("cv-1"), element("cv-2")];
    const [editedFrame, otherFrame] = [frameOf("cv-1"), frameOf("cv-2")];
    expect(rowOf("cv-1")).toBe(EDITED);
    expect(rowOf("cv-2")).toBe(OTHER);
    expect(editedFrame).not.toBeNull();
    expect(otherFrame).not.toBeNull();

    await act(async () => void (await handle.refresh()));

    expect(rowOf("cv-1")).toBe(NEW_ROW);
    expect(rowOf("cv-2")).toBe(OTHER);
    expect(element("cv-1")).toBe(editedNode);
    expect(element("cv-2")).toBe(otherNode);
    expect(frameOf("cv-1")).not.toBeNull();
    expect(frameOf("cv-1")).not.toBe(editedFrame);
    expect(editedFrame!.isConnected).toBe(false);
    expect(frameOf("cv-2")).toBe(otherFrame);
    expect(container.querySelectorAll("iframe")).toHaveLength(2);
    expect(element("cv-1").dataset.updated).toBe("true");
    expect(element("cv-2").dataset.updated).toBeUndefined();
  });
});

describe("the code view flag in the pane (Task 3.8)", () => {
  const CV_SURFACE = "bbbbbbbb-0000-4000-8000-0000000000b1";
  const FALLBACK_TEXT = "Picks fallback body";
  const stored: StoredSurface = {
    id: CV_SURFACE,
    threadId: THREAD,
    runId: null,
    variant: 3,
    payload: { variant: 3, title: "Picks", html: "<p>Hi</p>" },
    fallbackPayload: { variant: 1, title: "Picks", blocks: [{ type: "Callout", tone: "info", text: FALLBACK_TEXT }] },
    gathered: gatheredFixture() as unknown as Record<string, unknown>,
    outcome: "valid",
    failure: null,
    supersedes: null,
    rerenderOf: null,
    model: null,
    latencyMs: null,
    createdAt: "2026-11-25T00:00:00.000Z",
  };

  /** What loadWorkspaceAction answers for a stored workspace holding one code view, for each flag value. */
  function codeViewLoad(codeViewsEnabled: boolean, rev = 1, title = "Picks"): WorkspaceLoad {
    const parsed = parseStoredSurface(stored, { variant3Enabled: codeViewsEnabled });
    const view: HostSurface = {
      id: CV_SURFACE,
      threadId: THREAD,
      supersedes: null,
      rerenderOf: null,
      createdAt: stored.createdAt,
      variant: 3,
      outcome: "valid",
      rows: {},
      ...parsed,
    };
    const note: HostWorkspace["tabs"][number]["elements"][number] = {
      id: "cv",
      kind: "stored",
      type: "CodeView",
      title,
      surface: view,
    };
    return {
      workspace: {
        surfaceId: "cccccccc-0000-4000-8000-0000000000c1",
        rev,
        focusTabId: "picks",
        tabs: [{ id: "picks", label: "Picks", elements: [note] }],
        gathered: gatheredFixture(),
        rows: {},
        codeViewsEnabled,
        tabOfSurface: { [CV_SURFACE]: "picks" },
      },
      memo: null,
    };
  }

  beforeEach(() => {
    actions.describeFrameIntentAction.mockReset().mockResolvedValue(null);
    actions.reportSurfaceFailure.mockReset().mockResolvedValue(null);
  });

  test("with code views on a CodeView element mounts its iframe (the control for the tests below)", () => {
    const { container } = render(<Harness initial={codeViewLoad(true)} />);
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
  });

  test("behaviour 4: with codeViewsEnabled false a CodeView element mounts no iframe and shows its row's fallback blocks", () => {
    const { container } = render(<Harness initial={codeViewLoad(false)} />);
    expect(container.querySelector("iframe")).toBeNull();
    const element = container.querySelector("[data-workspace-element]")!;
    expect(element.querySelector('[data-surface-view="blocks"]')).not.toBeNull();
    expect(element.textContent).toContain(FALLBACK_TEXT);
  });

  test("behaviour 7: a mounted frame leaves the DOM after a refresh that returns codeViewsEnabled false, and the fallback blocks show", async () => {
    actions.loadWorkspaceAction.mockResolvedValue(codeViewLoad(false));
    const handle: Handle = { refresh: async () => false };
    const { container } = render(<Harness initial={codeViewLoad(true)} onState={handleOf(handle)} />);
    const frame = container.querySelector("iframe")!;
    expect(frame).not.toBeNull();
    expect(container.textContent).not.toContain(FALLBACK_TEXT);

    await act(async () => void (await handle.refresh()));

    expect(container.querySelector("iframe")).toBeNull();
    expect(frame.isConnected).toBe(false);
    expect(container.querySelector("[data-workspace-element]")!.textContent).toContain(FALLBACK_TEXT);
    // Teardown of the removed frame (port closed, handler cleared, nothing sent to the server after) is
    // covered by SandboxFrame.test.tsx "unmounting removes the frame and stops listening". A frame never
    // finishes its handshake in jsdom, so a count taken here would observe nothing.
  });

  // Stage 3 review F5 (spec S7.1): a code view's title is the one field an edit can set on it. The
  // heading is the element's title; the row (and its frame, keyed by row id) is untouched.
  test("a rename shows the new title as the heading, marks the element updated, keeps the same frame node and the tab label", async () => {
    actions.loadWorkspaceAction.mockResolvedValue(codeViewLoad(true, 2, "Pay calculator"));
    const handle: Handle = { refresh: async () => false };
    const { container } = render(<Harness initial={codeViewLoad(true)} onState={handleOf(handle)} />);
    const heading = () => container.querySelector('[data-workspace-element] h3[data-view-part="title"]')?.textContent;
    expect(heading()).toBe("Picks");
    const frame = container.querySelector("iframe")!;
    expect(frame).not.toBeNull();

    await act(async () => void (await handle.refresh()));

    expect(heading()).toBe("Pay calculator");
    expect(container.querySelector("iframe")).toBe(frame);
    expect(frame.isConnected).toBe(true);
    expect(container.querySelector<HTMLElement>("[data-workspace-element]")!.dataset.updated).toBe("true");
    expect(container.querySelector('[data-workspace-part="header"] [data-workspace-part="title"]')?.textContent).toBe("Picks");
  });

  test("the round trip: switched off then on again, the same stored row shows its frame again, and nothing was rewritten", async () => {
    const before = JSON.stringify(stored);
    actions.loadWorkspaceAction.mockResolvedValueOnce(codeViewLoad(false, 1)).mockResolvedValueOnce(codeViewLoad(true, 1));
    const handle: Handle = { refresh: async () => false };
    const { container } = render(<Harness initial={codeViewLoad(true)} onState={handleOf(handle)} />);
    await act(async () => void (await handle.refresh()));
    expect(container.querySelector("iframe")).toBeNull();
    await act(async () => void (await handle.refresh()));
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
    expect(JSON.stringify(stored)).toBe(before);
  });
});
