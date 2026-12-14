// @vitest-environment jsdom
// Native elements on the page (plan Task 3.5; spec S7.7, S8.1, S9.1, S11). No turn can store a
// workspace until Task 3.6, so every workspace here is a stored WorkspacePayload fixture, turned
// into what the page gets the way the host turns it (hostNativeElement), with live data beside it.
import { useEffect } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createUIMessageStreamResponse, type UIMessage, type UIMessageChunk } from "ai";

const actions = vi.hoisted(() => ({
  loadWorkspaceAction: vi.fn(),
  executeIntentAction: vi.fn(),
  describeFrameIntentAction: vi.fn(),
  reportSurfaceFailure: vi.fn(),
  renameThreadAction: vi.fn(),
  newThread: vi.fn(),
  describeApprovalAction: vi.fn(),
}));
vi.mock("@/app/actions/agent", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../ReviewProgress", () => ({ ReviewProgress: () => null }));

import type { WorkspaceLoad } from "@/app/actions/agent";
import type { BlockRows } from "@/components/agent/blocks/types";
import { emptyGathered, type GatheredData } from "@/lib/agent/gathered";
import { jobFacts, JOB_A, JOB_B, reviewFacts } from "@/lib/agent/surfaces/v1/testFixtures";
import type { HostSurface } from "@/lib/agent/surfaces/host";
import type { HostWorkspace } from "@/lib/agent/workspace/host";
import { hostNativeElement, isNativeElement, metricIndexOf, workspaceMetricSpecs } from "@/lib/agent/workspace/native";
import { WorkspacePayloadSchema, type WorkspacePayload } from "@/lib/agent/workspace/schema";
import type { ApplicationRow, MetricResult, MetricSpec } from "@/lib/workspaces/types";
import { AgentChat } from "../AgentChat";
import { EVIDENCE_STALE } from "../native/liveStates";
import { useWorkspace, type WorkspaceState } from "./useWorkspace";
import { RECEIPT_SHOW } from "./WorkspaceReceipt";
import { ELEMENT_UPDATED, WORKSPACE_UPDATING, WorkspacePane } from "./WorkspacePane";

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
const WS_ID = "bbbbbbbb-0000-4000-8000-0000000000b1";
const STAGE: MetricSpec = { metric: "applications_by_stage", groupBy: "stage", window: "all" };
const STAGE_30: MetricSpec = { metric: "applications_by_stage", groupBy: "stage", window: "30d" };
const RATE: MetricSpec = { metric: "response_rate", window: "30d" };

type Tab = WorkspacePayload["tabs"][number];
const MATRIX = { id: "matrix", type: "TradeoffMatrix" as const, jobIds: [JOB_A, JOB_B], showWeightSliders: true };
const callout = (id: string, text: string) => ({ id, type: "Callout" as const, tone: "info" as const, text });

function stored(rev: number, tabs: Tab[], focusTabId: string | null = null): WorkspacePayload {
  return WorkspacePayloadSchema.parse({ variant: 1, version: 3, rev, focusTabId, tabs });
}

function liveGathered(): GatheredData {
  return { ...emptyGathered(), jobs: { [JOB_A]: jobFacts(JOB_A), [JOB_B]: { ...jobFacts(JOB_B), company: "Globex" } }, reviews: { [JOB_A]: reviewFacts(JOB_A), [JOB_B]: reviewFacts(JOB_B) } };
}

/** What the host hands the page for a stored payload: native elements as sections, live data beside them. */
function hostOf(p: WorkspacePayload, live: { gathered?: GatheredData; rows?: BlockRows } = {}): HostWorkspace {
  const index = metricIndexOf(workspaceMetricSpecs(p));
  return {
    surfaceId: WS_ID,
    rev: p.rev,
    focusTabId: p.focusTabId,
    tabs: p.tabs.map((t) => ({
      id: t.id,
      label: t.label,
      ...(t.state ? { state: t.state } : {}),
      elements: t.elements.filter(isNativeElement).map((e) => hostNativeElement(e, index)),
    })),
    gathered: live.gathered ?? liveGathered(),
    rows: live.rows ?? {},
    codeViewsEnabled: true,
    tabOfSurface: {},
  };
}
const load = (p: WorkspacePayload, live?: { gathered?: GatheredData; rows?: BlockRows }): WorkspaceLoad => ({ workspace: hostOf(p, live), memo: null });

type Handle = { state: WorkspaceState | null };
/** Where a test reaches the hook's state, set after each render. */
const keepIn = (handle: Handle) => (state: WorkspaceState) => {
  handle.state = state;
};
function Harness({
  initial,
  handle,
  building = null,
  onIntent = vi.fn(),
  onReactiveStateChange = vi.fn(),
}: {
  initial: WorkspaceLoad;
  handle?: Handle;
  building?: { toolName: string; input: unknown } | null;
  onIntent?: (...a: unknown[]) => void;
  onReactiveStateChange?: (tabId: string, next: unknown) => void;
}) {
  const state = useWorkspace({ threadId: THREAD, initial });
  const onState = handle ? keepIn(handle) : null;
  useEffect(() => {
    onState?.(state);
  });
  return (
    <WorkspacePane
      state={state}
      building={building}
      onIntent={onIntent}
      onPrepSettled={vi.fn()}
      onFallback={vi.fn()}
      onSteer={vi.fn()}
      ask={null}
      reactiveStates={{}}
      onReactiveStateChange={onReactiveStateChange}
    />
  );
}

const elementNode = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-workspace-element][data-element-id="${id}"]`);
// Astryx sliders are thumbs with role="slider": read aria-valuenow, move them by keyboard (steps of 5).
const slider = (name: string) => ({ value: screen.getByRole("slider", { name }).getAttribute("aria-valuenow") });
function setSlider(name: string, value: number) {
  const thumb = screen.getByRole("slider", { name });
  fireEvent.keyDown(thumb, { key: "Home" });
  for (let v = 0; v < value; v += 5) fireEvent.keyDown(thumb, { key: "ArrowRight" });
}
async function refreshWith(handle: Handle, next: WorkspaceLoad) {
  actions.loadWorkspaceAction.mockResolvedValueOnce(next);
  await act(async () => void (await handle.state!.refresh()));
}

beforeEach(() => {
  for (const f of Object.values(actions)) f.mockReset();
  actions.renameThreadAction.mockResolvedValue({ ok: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("in-place updates", () => {
  test("an edit hiding the sliders keeps the element's node, keeps the user's slider value and marks it Updated", async () => {
    const handle: Handle = { state: null };
    const tabs = (over: object): Tab[] => [{ id: "compare", label: "Compare", elements: [{ ...MATRIX, ...over }] }];
    const { container } = render(<Harness initial={load(stored(1, tabs({})))} handle={handle} />);
    const node = elementNode(container, "matrix")!;
    expect(node.querySelector('[data-native-element="matrix"]')).not.toBeNull();
    expect(node.dataset.updated).toBeUndefined();
    setSlider("Compensation", 70);
    expect(slider("Compensation").value).toBe("70");

    await refreshWith(handle, load(stored(2, tabs({ showWeightSliders: false }))));
    expect(elementNode(container, "matrix")).toBe(node);
    expect(screen.queryByRole("slider", { name: "Compensation" })).toBeNull();
    expect(node.dataset.updated).toBe("true");
    expect(within(node).getByText(ELEMENT_UPDATED)).toBeTruthy();

    await refreshWith(handle, load(stored(3, tabs({ showWeightSliders: true }))));
    expect(elementNode(container, "matrix")).toBe(node);
    expect(slider("Compensation").value).toBe("70");
  });

  test("an edit to tab B while A is shown leaves A shown and marks B; an edit adding tab C shows C", async () => {
    const handle: Handle = { state: null };
    const a: Tab = { id: "compare", label: "Compare", elements: [MATRIX] };
    const b = (text: string): Tab => ({ id: "notes", label: "Notes", elements: [callout("note", text)] });
    render(<Harness initial={load(stored(1, [a, b("First.")], "compare"))} handle={handle} />);
    expect(screen.getByRole("tab", { name: "Compare" }).getAttribute("aria-selected")).toBe("true");

    await refreshWith(handle, load(stored(2, [a, b("Second.")], "notes")));
    expect(screen.getByRole("tab", { name: "Compare" }).getAttribute("aria-selected")).toBe("true");
    const notes = screen.getByRole("tab", { name: /Notes/ });
    expect(markedDot(notes)).not.toBeNull();

    const c: Tab = { id: "more", label: "More", elements: [callout("more-note", "Third.")] };
    await refreshWith(handle, load(stored(3, [a, b("Second."), c], "more")));
    expect(screen.getByRole("tab", { name: "More" }).getAttribute("aria-selected")).toBe("true");
  });

  test("set_tab_state for weights.pay overrides the user's pay, and leaves their remoteOnly and their fit", async () => {
    const handle: Handle = { state: null };
    const tab = (pay: number): Tab => ({ id: "compare", label: "Compare", state: { weights: { pay } }, elements: [MATRIX] });
    render(<Harness initial={load(stored(1, [tab(30)]))} handle={handle} />);
    expect(slider("Compensation").value).toBe("30");
    setSlider("Compensation", 70);
    setSlider("Overall fit", 60);
    fireEvent.click(screen.getByRole("button", { name: "Remote only" }));

    // A reload of the same version (live data only) keeps every user value.
    await refreshWith(handle, load(stored(1, [tab(30)])));
    expect(slider("Compensation").value).toBe("70");

    await refreshWith(handle, load(stored(2, [tab(55)])));
    expect(slider("Compensation").value).toBe("55");
    expect(slider("Overall fit").value).toBe("60");
    expect(screen.getByRole("button", { name: "Remote only" }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("live data", () => {
  const appRow = (jobId: string, stage: ApplicationRow["stage"], title: string): ApplicationRow => ({
    id: `00000000-0000-4000-8000-00000000000${stage.length}`,
    jobId,
    stage,
    closedReason: null,
    nextStepOn: null,
    updatedAt: "2026-11-20T00:00:00.000Z",
    job: { ...jobFacts(jobId), title },
    events: [],
    documents: { resume: false, cover: false, outdated: false },
  });

  test("a funnel with two definitions draws both from the live gathered metrics, and lists rows by their own job facts", () => {
    const p = stored(1, [{ id: "funnel", label: "Funnel", elements: [{ id: "f", type: "FunnelDiagnostic", stageMetric: STAGE, responseRateMetric: RATE }] }]);
    const metrics: MetricResult[] = [
      { spec: STAGE, n: 6, kind: "rows", columns: ["stage", "count"], rows: [["applied", 2], ["interviewing", 4]] },
      { spec: RATE, n: 12, kind: "value", value: 0.25 },
    ];
    // An application whose job no element names: the list draws it from the row's nested job.
    const gathered = { ...liveGathered(), metrics, applications: [appRow("lever:initech:303", "interviewing", "Initech platform lead")] };
    render(<Harness initial={load(p, { gathered })} />);
    const kpi = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });
    expect(kpi("Interviewing").textContent).toContain("4");
    expect(kpi("Applied").textContent).toContain("2");
    expect(screen.getByRole("group", { name: "Response rate" }).textContent).toContain("25%");
    expect(screen.getByText(/Initech platform lead/)).toBeTruthy();
  });

  test("replacing a funnel's stage metric with another definition marks it Updated", async () => {
    const handle: Handle = { state: null };
    const p = (rev: number, stageMetric: MetricSpec) => stored(rev, [{ id: "funnel", label: "Funnel", elements: [{ id: "f", type: "FunnelDiagnostic", stageMetric }] }]);
    const { container } = render(<Harness initial={load(p(1, STAGE))} handle={handle} />);
    expect(elementNode(container, "f")!.dataset.updated).toBeUndefined();
    await refreshWith(handle, load(p(2, STAGE_30)));
    expect(elementNode(container, "f")!.dataset.updated).toBe("true");
  });

  const PACKAGE: NonNullable<BlockRows["packages"]>[string] = {
    status: "prepared",
    resume: { name: "Avery Example", headline: "", contact: "", summary: "Platform engineer", skills: [], experience: [], education: [], certifications: [] },
    coverLetter: null,
    coverLetterEditedText: null,
    prefilledAnswers: null,
    applyUrl: null,
    ats: null,
  };

  test("a native application workspace shows its stored package's résumé; one with no evidence rows shows no stale line", () => {
    const p = stored(1, [{ id: "prep", label: "Prep", elements: [{ id: "prep-a", type: "ApplicationWorkspace", jobId: JOB_A, highlights: [{ section: "Summary", rationale: "Lead with Go" }] }] }]);
    // Job-keyed staleness is a legacy row's; a native element is judged by its own id only.
    const { container } = render(<Harness initial={load(p, { rows: { packages: { [JOB_A]: PACKAGE }, staleEvidence: [JOB_A], staleEvidenceElements: [] } })} />);
    expect(within(elementNode(container, "prep-a")!).getByText("Avery Example")).toBeTruthy();
    expect(screen.queryByText(EVIDENCE_STALE)).toBeNull();
    expect(screen.getByText(/Lead with Go/)).toBeTruthy();
  });

  test("two application workspaces for one job: only the one written against an earlier review shows EVIDENCE_STALE", () => {
    const prep = (id: string) => ({ id, type: "ApplicationWorkspace" as const, jobId: JOB_A, reviewFingerprint: `fp-${id}`, highlights: [{ section: "Summary", rationale: `Note ${id}` }] });
    const p = stored(1, [{ id: "prep", label: "Prep", elements: [prep("now"), prep("before")] }]);
    const { container } = render(<Harness initial={load(p, { rows: { packages: { [JOB_A]: PACKAGE }, staleEvidenceElements: ["before"] } })} />);
    expect(within(elementNode(container, "before")!).getByText(EVIDENCE_STALE)).toBeTruthy();
    expect(within(elementNode(container, "now")!).queryByText(EVIDENCE_STALE)).toBeNull();
    expect(within(elementNode(container, "now")!).getByText(/Note now/)).toBeTruthy();
  });

  test("an intent from a native element is sent with the workspace head's row id", async () => {
    const onIntent = vi.fn(async () => true);
    const p = stored(1, [{ id: "compare", label: "Compare", elements: [{ ...MATRIX, showWeightSliders: false }] }]);
    const { container } = render(<Harness initial={load(p)} onIntent={onIntent} />);
    const row = container.querySelector<HTMLElement>(`li[data-job-id="${JOB_A}"]`)!;
    fireEvent.click(within(row).getByRole("button", { name: "Shortlist" }));
    expect(onIntent).toHaveBeenCalledWith(WS_ID, { name: "shortlist.set", jobId: JOB_A, state: "shortlisted" }, "host");
  });
});

describe("streaming (S7.7)", () => {
  const streaming = (label?: string) => ({ toolName: "edit_workspace", input: { ops: [{ op: "add_tab", tabId: "compare", ...(label ? { label } : {}) }] } });

  test("an add_tab whose label has arrived shows a pending tab with that label, and the header says Updating", () => {
    const { container } = render(<Harness initial={load(stored(1, [{ id: "notes", label: "Notes", elements: [callout("n", "Hi.")] }]))} building={streaming("Compare")} />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map(shownLabel)).toEqual(["Notes", "Compare"]);
    expect(tabs[1].getAttribute("aria-disabled")).toBe("true");
    expect(container.querySelector('[data-workspace-part="header"]')?.textContent).toContain(WORKSPACE_UPDATING);
    // A workspace already shows: no skeleton over it.
    expect(container.querySelector("[data-preview-kind]")).toBeNull();
  });

  test("a long streamed label with a bidi override shows cleaned and capped; one of only invisible characters shows no pending tab", () => {
    const notes = load(stored(1, [{ id: "notes", label: "Notes", elements: [callout("n", "Hi.")] }]));
    const { unmount } = render(<Harness initial={notes} building={streaming(`\u202E${"y".repeat(200)}`)} />);
    const pendingTab = screen.getAllByRole("tab")[1];
    expect(Array.from(shownLabel(pendingTab)).length).toBeLessThanOrEqual(40);
    expect(pendingTab.textContent).not.toContain("\u202E");
    unmount();
    render(<Harness initial={notes} building={streaming("\u200B\u202E\uFEFF")} />);
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  test("before its label arrives there is no pending tab", () => {
    render(<Harness initial={load(stored(1, [{ id: "notes", label: "Notes", elements: [callout("n", "Hi.")] }]))} building={streaming()} />);
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  test("with no workspace yet the pane opens with the skeleton", () => {
    const { container } = render(<Harness initial={{ workspace: null, memo: null }} building={streaming("Compare")} />);
    expect(container.querySelector('aside[data-agent="workspace"]')).not.toBeNull();
    expect(container.querySelector("[data-preview-kind]")).not.toBeNull();
    expect(container.querySelector('[data-workspace-part="title"]')?.textContent).toBe("Compare");
  });
});

describe("receipts and reloads, in the chat (S9.1, S11)", () => {
  const ask = (id: string, t: string): UIMessage => ({ id, role: "user", parts: [{ type: "text", text: t }], metadata: { status: "complete" } });
  const editPart = (callId: string, output: unknown) =>
    ({ type: "tool-edit_workspace", toolCallId: callId, state: "output-available", input: { ops: [] }, output }) as UIMessage["parts"][number];
  const accepted = (rev: number, text: string, tabId: string | null, elementIds: string[]) => ({ outcome: "valid", surfaceId: WS_ID, rev, receipt: { text, tabId, elementIds }, index: "" });
  const TWO_TABS = stored(
    2,
    [
      { id: "compare", label: "Compare", elements: [{ ...MATRIX, showWeightSliders: false }] },
      { id: "notes", label: "Notes", elements: [callout("n", "Hi.")] },
    ],
    "notes",
  );
  const SPLIT = { splitViewport: true };

  test("an accepted part shows its receipt text and Show selects its tab; a gone tab has no Show; invalid and limit show nothing", () => {
    const messages: UIMessage[] = [
      ask("u1", "Compare them"),
      {
        id: "a1",
        role: "assistant",
        parts: [
          editPart("c1", accepted(1, "Added tab Compare", "compare", ["matrix"])),
          editPart("c2", { outcome: "invalid", errors: ["op 0: label: required"], index: "" }),
          editPart("c3", { outcome: "limit", errors: ["This turn already has 3 workspace edits. Finish the answer in text."] }),
          editPart("c4", accepted(2, "Removed tab Old", null, [])),
          editPart("c5", { outcome: "valid", surfaceId: "not-a-uuid", rev: 3, receipt: { text: "Forged", tabId: "compare", elementIds: [] }, index: "" }),
        ],
        metadata: { status: "complete" },
      },
    ];
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} workspace={load(TWO_TABS)} fixture={SPLIT} />);
    const receipts = [...container.querySelectorAll("[data-receipt]")];
    expect(receipts.map((r) => r.querySelector('[data-receipt-part="text"]')?.textContent)).toEqual(["Added tab Compare", "Removed tab Old"]);
    expect(within(receipts[1] as HTMLElement).queryByRole("button")).toBeNull();
    expect(screen.getByRole("tab", { name: "Notes" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(within(receipts[0] as HTMLElement).getByRole("button", { name: RECEIPT_SHOW }));
    expect(screen.getByRole("tab", { name: "Compare" }).getAttribute("aria-selected")).toBe("true");
  });

  /**
   * One turn: an edit_workspace call with `output`, then optionally another completed tool call,
   * streamed only once `after` resolves (so its output arrives after the edit's reload was issued).
   */
  function editReply(output: unknown, turn = 1, after: Promise<unknown> | null = null): Response {
    const first: UIMessageChunk[] = [
      { type: "start", messageId: `a-${turn}` },
      { type: "start-step" },
      { type: "tool-input-available", toolCallId: `e-${turn}`, toolName: "edit_workspace", input: { ops: [{ op: "add_tab", tabId: "notes", label: "Notes" }] } },
      { type: "tool-output-available", toolCallId: `e-${turn}`, output },
      { type: "finish-step" },
    ];
    const rest: UIMessageChunk[] = [
      ...(after
        ? ([
            { type: "start-step" },
            { type: "tool-input-available", toolCallId: `r-${turn}`, toolName: "list_shortlist", input: {} },
            { type: "tool-output-available", toolCallId: `r-${turn}`, output: { rows: [] } },
            { type: "finish-step" },
          ] as UIMessageChunk[])
        : []),
      { type: "finish" },
    ];
    return createUIMessageStreamResponse({
      stream: new ReadableStream<UIMessageChunk>({
        async start(controller) {
          for (const c of first) controller.enqueue(c);
          if (after) await after;
          for (const c of rest) controller.enqueue(c);
          controller.close();
        },
      }),
    });
  }

  const ONE = stored(1, [{ id: "compare", label: "Compare", elements: [{ ...MATRIX, showWeightSliders: false }] }]);
  const sendText = (text: string) => {
    fireEvent.change(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" }), { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
  };
  /** Waits for the turn to end and every reload it started to settle. */
  const settle = async () => {
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeTruthy());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  };
  const announcerOf = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-workspace-part="announcement"]');

  test("an accepted edit arriving reloads the workspace, which brings its tab; the dock announces the receipt politely", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => editReply(accepted(2, "Added tab Notes", "notes", ["n"]))));
    actions.loadWorkspaceAction.mockResolvedValue(load(TWO_TABS));
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={load(ONE)} fixture={SPLIT} />);
    sendText("Add notes");
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(2));
    expect(actions.loadWorkspaceAction).toHaveBeenCalled();
    // An added tab is shown; focus is not moved into the pane.
    expect(screen.getByRole("tab", { name: "Notes" }).getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector('aside[data-agent="workspace"]')?.contains(document.activeElement)).toBe(false);
    const announcer = announcerOf(container)!;
    expect(announcer.getAttribute("role")).toBe("status");
    expect(announcer.getAttribute("aria-live")).toBe("polite");
    // Outside the pane, in the dock.
    expect(announcer.closest('[data-agent="dock"]')).not.toBeNull();
    expect(announcer.closest("aside")).toBeNull();
    await waitFor(() => expect(announcer.textContent).toBe("Added tab Notes"));
  });

  test("an accepted edit followed by the turn's end loads the workspace once: the edit's reload covers the turn", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => editReply(accepted(2, "Added tab Notes", "notes", ["n"]))));
    actions.loadWorkspaceAction.mockResolvedValue(load(TWO_TABS));
    render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={load(ONE)} fixture={SPLIT} />);
    sendText("Add notes");
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(2));
    await settle();
    expect(actions.loadWorkspaceAction).toHaveBeenCalledTimes(1);
  });

  test("an accepted edit followed by another completed tool call loads again at the turn's end", async () => {
    let reloadIssued!: () => void;
    const issued = new Promise<void>((resolve) => (reloadIssued = resolve));
    vi.stubGlobal("fetch", vi.fn(async () => editReply(accepted(2, "Added tab Notes", "notes", ["n"]), 1, issued)));
    actions.loadWorkspaceAction.mockImplementation(async () => {
      reloadIssued();
      return load(TWO_TABS);
    });
    render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={load(ONE)} fixture={SPLIT} />);
    sendText("Add notes");
    await waitFor(() => expect(actions.loadWorkspaceAction).toHaveBeenCalledTimes(2));
    await settle();
    expect(actions.loadWorkspaceAction).toHaveBeenCalledTimes(2);
  });

  test("the same receipt text twice in a row is announced twice", async () => {
    let turn = 0;
    vi.stubGlobal("fetch", vi.fn(async () => (turn += 1, editReply(accepted(turn + 1, "Updated Compare", "compare", ["matrix"]), turn))));
    actions.loadWorkspaceAction.mockImplementation(async () => load({ ...TWO_TABS, rev: turn + 1 }));
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={load(ONE)} fixture={SPLIT} />);
    sendText("Hide the sliders");
    await waitFor(() => expect(announcerOf(container)?.textContent).toBe("Updated Compare"));
    await settle();
    const first = announcerOf(container)!.firstElementChild;
    sendText("Hide them again");
    await waitFor(() => expect(announcerOf(container)!.firstElementChild).not.toBe(first));
    expect(announcerOf(container)!.textContent).toBe("Updated Compare");
  });

  test("a receipt whose reload failed is not announced", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => editReply(accepted(2, "Added tab Notes", "notes", ["n"]))));
    actions.loadWorkspaceAction.mockRejectedValue(new Error("offline"));
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={load(ONE)} fixture={SPLIT} />);
    sendText("Add notes");
    await waitFor(() => expect(actions.loadWorkspaceAction).toHaveBeenCalled());
    await settle();
    expect(announcerOf(container)?.textContent ?? "").toBe("");
  });

  test("below 1100px, an accepted edit while the chat shows keeps the chat pane, marks the switch and is still announced", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => editReply(accepted(2, "Added tab Notes", "notes", ["n"]))));
    actions.loadWorkspaceAction.mockResolvedValue(load(TWO_TABS));
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={load(ONE)} fixture={{ splitViewport: false }} />);
    const root = container.querySelector<HTMLElement>('[data-agent="conversation"]')!;
    const workspaceRadio = () => within(screen.getByRole("radiogroup", { name: "View" })).getByRole("radio", { name: /^Workspace/ });
    expect(markedDot(workspaceRadio())).toBeNull();
    sendText("Add notes");
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(2));
    expect(root.dataset.pane).toBe("chat");
    expect(markedDot(workspaceRadio())).not.toBeNull();
    // The pane is inert while off screen; the announcer is not inside it.
    expect(container.querySelector('aside[data-agent="workspace"]')?.hasAttribute("inert")).toBe(true);
    const announcer = announcerOf(container)!;
    expect(announcer.closest("[inert], [hidden]")).toBeNull();
    await waitFor(() => expect(announcer.textContent).toBe("Added tab Notes"));
  });

  test("a native element's press goes to executeIntentAction with the workspace row's id", async () => {
    actions.executeIntentAction.mockResolvedValue({ kind: "done", toast: "Shortlist updated." });
    actions.loadWorkspaceAction.mockResolvedValue(load(TWO_TABS));
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={load(stored(1, [{ id: "compare", label: "Compare", elements: [{ ...MATRIX, showWeightSliders: false }] }]))} fixture={SPLIT} />);
    const row = container.querySelector<HTMLElement>(`li[data-job-id="${JOB_B}"]`)!;
    await act(async () => void fireEvent.click(within(row).getByRole("button", { name: "Shortlist" })));
    expect(actions.executeIntentAction).toHaveBeenCalledWith(THREAD, WS_ID, { name: "shortlist.set", jobId: JOB_B, state: "shortlisted" }, "host");
  });
});

// Stage 3 review F6 (spec S11: reactive state is per tab). A legacy reactive view in a stored
// workspace's tab reads and writes the tab's merged state, as the tab's native elements do.
describe("a legacy reactive view shares its tab's state", () => {
  const LEGACY_ID = "aaaaaaaa-0000-4000-8000-0000000000a1";
  const legacySurface: HostSurface = {
    id: LEGACY_ID,
    threadId: THREAD,
    supersedes: null,
    rerenderOf: null,
    createdAt: "2026-11-25T00:00:00.000Z",
    variant: 1,
    view: {
      kind: "reactive",
      reactive: { variant: 1, version: 2, title: "Old compare", state: { remoteOnly: false }, sections: [{ type: "TradeoffMatrix", jobIds: [JOB_A, JOB_B] }] },
    },
    payload: { variant: 1, title: "Old compare", blocks: [{ type: "Callout", tone: "info", text: "Old compare" }] },
    gathered: liveGathered(),
    rows: {},
    degraded: false,
    outcome: "valid",
  };
  /** A stored workspace whose one tab holds the legacy matrix and a native matrix. */
  function mixed(rev: number, state: Tab["state"]): WorkspaceLoad {
    const native = load(stored(rev, [{ id: "compare", label: "Compare", ...(state ? { state } : {}), elements: [MATRIX] }], "compare"));
    const ws = native.workspace!;
    const tab = ws.tabs[0];
    return {
      ...native,
      workspace: {
        ...ws,
        tabs: [{ ...tab, elements: [{ id: "old", kind: "stored", type: "LegacyView", title: "Old compare", surface: legacySurface }, ...tab.elements] }],
        tabOfSurface: { [LEGACY_ID]: "compare" },
      },
    };
  }
  const remoteToggles = (c: HTMLElement) =>
    ["old", "matrix"].map((id) => within(elementNode(c, id)!).getByRole("button", { name: "Remote only" }));
  const pressed = (c: HTMLElement) => remoteToggles(c).map((b) => b.getAttribute("aria-pressed"));

  test("set_tab_state reaches both; a user change in one shows in the other", async () => {
    const handle: Handle = { state: null };
    const { container } = render(<Harness initial={mixed(1, { remoteOnly: false })} handle={handle} />);
    expect(pressed(container)).toEqual(["false", "false"]);

    // An accepted set_tab_state: the stored state changes for that key.
    await refreshWith(handle, mixed(2, { remoteOnly: true }));
    expect(pressed(container)).toEqual(["true", "true"]);

    // The user turns it off in the legacy view: the native matrix follows.
    fireEvent.click(remoteToggles(container)[0]);
    expect(pressed(container)).toEqual(["false", "false"]);
    // And on in the native matrix: the legacy view follows.
    fireEvent.click(remoteToggles(container)[1]);
    expect(pressed(container)).toEqual(["true", "true"]);
  });

  test("a projected (never edited) workspace keeps the page's per-tab state for the legacy view", () => {
    const projected = mixed(1, { remoteOnly: false });
    const onChange = vi.fn();
    const ws = { ...projected.workspace!, surfaceId: null, rev: 0, tabs: [{ ...projected.workspace!.tabs[0], elements: [projected.workspace!.tabs[0].elements[0]] }] };
    const { container } = render(<Harness initial={{ ...projected, workspace: ws }} onReactiveStateChange={onChange} />);
    fireEvent.click(within(elementNode(container, "old")!).getByRole("button", { name: "Remote only" }));
    expect(onChange).toHaveBeenCalledWith("compare", { remoteOnly: true });
  });
});
