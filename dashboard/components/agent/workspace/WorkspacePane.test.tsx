// @vitest-environment jsdom
// The workspace pane (spec 10 S10.1, S11; plan Task 1.5): one tab's label as the heading, a tab
// list from two tabs, panels that mount on first show and are only hidden after, elements keyed
// by element id, the updating and load-failed lines in the header.
import { useEffect } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const actions = vi.hoisted(() => ({
  loadWorkspaceAction: vi.fn(),
  describeFrameIntentAction: vi.fn(),
  reportSurfaceFailure: vi.fn(),
}));
vi.mock("@/app/actions/agent", () => actions);

import type { WorkspaceLoad } from "@/app/actions/agent";
import type { HostChain, HostSurface } from "@/lib/agent/surfaces/host";
import { gatheredFixture } from "@/lib/agent/surfaces/v1/testFixtures";
import { projectLegacyWorkspace } from "@/lib/agent/workspace/legacy";
import { useWorkspace, type WorkspaceState } from "./useWorkspace";
import { ELEMENT_UPDATED, WORKSPACE_LABEL, WORKSPACE_LOAD_FAILED, WORKSPACE_RETRY, WORKSPACE_UPDATING, WorkspacePane } from "./WorkspacePane";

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
type Handle = { refresh: () => Promise<void> };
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

const panels = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>(".rf-workspace__panel")];

test("with one tab the header shows its label as a heading and there is no tab list", () => {
  const { container } = render(<Harness initial={loadOf(["Top matches"])} />);
  const aside = container.querySelector("aside.rf-workspace")!;
  expect(aside.getAttribute("aria-label")).toBe(WORKSPACE_LABEL);
  expect(aside.querySelector("header.rf-workspace__header h3.rf-workspace__title")?.textContent).toBe("Top matches");
  expect(screen.queryByRole("tablist")).toBeNull();
  const [panel] = panels(container);
  expect(panel.getAttribute("role")).toBe("tabpanel");
  expect(panel.hidden).toBe(false);
  expect(panel.getAttribute("aria-labelledby")).toBe(aside.querySelector("h3")?.id);
  expect(panel.querySelector(".rf-workspace__element .rf-view")).not.toBeNull();
});

test("with three tabs the header has a tab list of three and one visible panel, the focused (newest) one", () => {
  const { container } = render(<Harness initial={loadOf(["One", "Two", "Three"])} />);
  expect(screen.getByRole("tablist", { name: WORKSPACE_LABEL })).toBeTruthy();
  const tabs = screen.getAllByRole("tab");
  expect(tabs.map((t) => t.textContent)).toEqual(["One", "Two", "Three"]);
  expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
  const panel = screen.getByRole("tabpanel");
  expect(panel.getAttribute("aria-labelledby")).toBe(tabs[2].id);
  expect(tabs[2].getAttribute("aria-controls")).toBe(panel.id);
  expect(panel.textContent).toContain("Three body");
  expect(panels(container)).toHaveLength(1);
});

test("selecting a tab mounts its panel; going back leaves both in the DOM, the other hidden", () => {
  const { container } = render(<Harness initial={loadOf(["One", "Two", "Three"])} />);
  const third = panels(container)[0];
  fireEvent.click(screen.getByRole("tab", { name: "One" }));
  expect(panels(container)).toHaveLength(2);
  const first = panels(container).find((p) => p !== third)!;
  expect(first.hidden).toBe(false);
  expect(third.hidden).toBe(true);
  fireEvent.click(screen.getByRole("tab", { name: "Three" }));
  expect(panels(container)).toHaveLength(2);
  // The same nodes: nothing remounted.
  expect(panels(container)).toContain(third);
  expect(panels(container)).toContain(first);
  expect(third.hidden).toBe(false);
  expect(first.hidden).toBe(true);
});

test("each element carries its element id; an updated one is marked until the next turn", async () => {
  const initial = loadOf(["One"]);
  const next = loadOf(["One", "Two"]);
  actions.loadWorkspaceAction.mockResolvedValue(next);
  const handle: Handle = { refresh: async () => {} };
  const { container } = render(<Harness initial={initial} onState={handleOf(handle)} />);
  const element = container.querySelector<HTMLElement>(".rf-workspace__element")!;
  expect(element.dataset.elementId).toBe(initial.workspace!.tabs[0].elements[0].id);
  expect(element.dataset.updated).toBeUndefined();
  await act(async () => handle.refresh());
  // The added tab is shown, and its element is marked.
  const added = container.querySelector<HTMLElement>(`.rf-workspace__element[data-element-id="${next.workspace!.tabs[1].elements[0].id}"]`)!;
  expect(added.dataset.updated).toBe("true");
  expect(added.textContent).toContain(ELEMENT_UPDATED);
});

test("while a view is being built the header says it is updating and the preview shows in the pane", () => {
  const { container } = render(<Harness initial={loadOf(["One"])} building={{ toolName: "present", input: { payload: { title: "Fresh view" } } }} />);
  expect(container.querySelector(".rf-workspace__header")?.textContent).toContain(WORKSPACE_UPDATING);
  expect(container.querySelector("aside.rf-workspace .rf-view--streaming")?.textContent).toContain("Fresh view");
});

test("a pane opened for a building view with no workspace yet titles itself Workspace", () => {
  const { container } = render(<Harness initial={{ workspace: null, memo: null }} building={{ toolName: "present_visual", input: {} }} />);
  expect(container.querySelector("h3.rf-workspace__title")?.textContent).toBe(WORKSPACE_LABEL);
  expect(container.querySelector("[data-preview-kind='visual']")).not.toBeNull();
});

test("no tabs and nothing building: no pane", () => {
  const { container } = render(<Harness initial={{ workspace: null, memo: null }} />);
  expect(container.querySelector("aside")).toBeNull();
});

test("a failed load says so with Retry in the header and keeps the last workspace; Retry loads again", async () => {
  actions.loadWorkspaceAction.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(loadOf(["One", "Two"]));
  const handle: Handle = { refresh: async () => {} };
  const { container } = render(<Harness initial={loadOf(["One"])} onState={handleOf(handle)} />);
  await act(async () => handle.refresh());
  const header = container.querySelector(".rf-workspace__header")!;
  expect(header.textContent).toContain(WORKSPACE_LOAD_FAILED);
  // Only the sentence is the live region; Retry sits beside it, outside.
  const status = header.querySelector<HTMLElement>('[role="status"]')!;
  expect(status.textContent).toBe(WORKSPACE_LOAD_FAILED);
  const retry = screen.getByRole("button", { name: WORKSPACE_RETRY });
  expect(status.contains(retry)).toBe(false);
  expect(container.querySelector(".rf-workspace__panel")?.textContent).toContain("One body");
  await act(async () => void fireEvent.click(retry));
  expect(actions.loadWorkspaceAction).toHaveBeenCalledTimes(2);
  expect(container.querySelector(".rf-workspace__header")?.textContent).not.toContain(WORKSPACE_LOAD_FAILED);
  expect(screen.getAllByRole("tab")).toHaveLength(2);
});
