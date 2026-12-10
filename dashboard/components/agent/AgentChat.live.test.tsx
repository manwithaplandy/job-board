// @vitest-environment jsdom
// Task 2.5 (spec 10 S8.2, S11): the moments the agent page reloads the workspace. The server
// actions, the router, the app toast and the generation tracker are mocks; the workspace pane, the views
// and the hook are real.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createUIMessageStreamResponse, type UIMessageChunk } from "ai";
import type { WorkspaceLoad } from "@/app/actions/agent";
import type { HostChain, HostSurface } from "@/lib/agent/surfaces/host";
import type { ReactiveSurfacePayload } from "@/lib/agent/surfaces/native/schema";
import { emptyGathered, type GatheredData } from "@/lib/agent/gathered";
import { projectLegacyWorkspace } from "@/lib/agent/workspace/legacy";
import { gatheredFixture, jobFacts, reviewFacts, JOB_A, JOB_B } from "@/lib/agent/surfaces/v1/testFixtures";
import type { GenerationJobView } from "@/lib/generationJobCodec";

const actions = vi.hoisted(() => ({
  renameThreadAction: vi.fn(),
  newThread: vi.fn(),
  undoAgentAction: vi.fn(),
  executeIntentAction: vi.fn(),
  confirmIntentAction: vi.fn(),
  loadWorkspaceAction: vi.fn(),
  describeApprovalAction: vi.fn(),
  describeFrameIntentAction: vi.fn(),
  reportSurfaceFailure: vi.fn(),
  setThreadVariantAction: vi.fn(),
  setDefaultVariantAction: vi.fn(),
}));
vi.mock("@/app/actions/agent", () => actions);
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
// Toasts go through the app's one toast interface (useAppToast), never sonner directly.
const appToast = vi.hoisted(() => ({
  info: vi.fn((..._args: unknown[]) => () => {}),
  error: vi.fn((..._args: unknown[]) => () => {}),
}));
vi.mock("@/components/ui/useAppToast", () => ({ useAppToast: () => appToast }));
type ToastAction = { label: string; onAction: () => void };
const toastCall = (text: string) => [...appToast.info.mock.calls, ...appToast.error.mock.calls].find((c) => c[0] === text);
const toasted = (text: string) => toastCall(text) !== undefined;
const toastActions = (text: string): ToastAction[] => {
  const a = toastCall(text)?.[1];
  return (Array.isArray(a) ? a : a ? [a] : []) as ToastAction[];
};
const toastAction = (text: string, label: string) => toastActions(text).find((a) => a.label === label)!;
vi.mock("./ReviewProgress", () => ({ ReviewProgress: () => null }));
type Tracker = {
  pending: GenerationJobView[];
  settledFeed: { seq: number; jobs: GenerationJobView[] } | null;
  notifyStarted: ReturnType<typeof vi.fn>;
  refresh: ReturnType<typeof vi.fn>;
};
const tracker = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@/components/generation/GenerationToastProvider", () => ({ useGenerationTracker: () => tracker.value }));

import { AgentChat } from "./AgentChat";

const THREAD = "22222222-2222-4222-8222-222222222222";
const S1 = "aaaaaaaa-0000-4000-8000-000000000001";
const S2 = "aaaaaaaa-0000-4000-8000-000000000002";

const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();
let agentReply: () => Response;

function stream(chunks: UIMessageChunk[]): Response {
  return createUIMessageStreamResponse({
    stream: new ReadableStream<UIMessageChunk>({
      start(controller) {
        for (const c of chunks) controller.enqueue(c);
        controller.close();
      },
    }),
  });
}
const textReply = (): UIMessageChunk[] => [
  { type: "start", messageId: "msg-reply" },
  { type: "text-start", id: "t1" },
  { type: "text-delta", id: "t1", delta: "Done." },
  { type: "text-end", id: "t1" },
  { type: "finish" },
];
const toolReply = (toolName: string, output: unknown): UIMessageChunk[] => [
  { type: "start", messageId: "msg-tool" },
  { type: "tool-input-available", toolCallId: "call-1", toolName, input: {} },
  { type: "tool-output-available", toolCallId: "call-1", output },
  { type: "finish" },
];

function surface(id: string, gathered: GatheredData, reactive?: ReactiveSurfacePayload): HostSurface {
  return {
    id,
    threadId: THREAD,
    supersedes: null,
    rerenderOf: null,
    createdAt: "2026-11-25T00:00:00.000Z",
    variant: reactive ? 3 : 1,
    view: reactive ? { kind: "reactive", reactive } : { kind: "blocks" },
    payload: { variant: 1, title: `View ${id.slice(-1)}`, blocks: [{ type: "Callout", tone: "info", text: `Body ${id.slice(-1)}` }] },
    gathered,
    rows: {},
    degraded: false,
    outcome: "valid",
  };
}
const chainOf = (s: HostSurface): HostChain => ({ chainId: s.id, memberIds: [s.id], surface: s });
const wsOf = (...surfaces: HostSurface[]): WorkspaceLoad => ({ workspace: projectLegacyWorkspace(surfaces.map(chainOf), { codeViewsEnabled: true }), memo: null });
const jobsA = () => ({ ...gatheredFixture() });

const composer = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" }) as HTMLTextAreaElement;
const sendText = (t: string) => {
  fireEvent.change(composer(), { target: { value: t } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
};
/**
 * A window `focus` event. SWR (inside useChat) listens for it with `setTimeout.bind(undefined, cb)`,
 * so the event itself becomes the delay and Node warns "TimeoutNaNWarning: NaN is not a number"
 * (a browser coerces it to 0 silently). A numeric valueOf gives it a delay and keeps the run clean.
 */
const regainFocus = () => {
  const event = new Event("focus");
  Object.defineProperty(event, "valueOf", { value: () => 0 });
  act(() => void window.dispatchEvent(event));
};
const settle = () => act(async () => void (await Promise.resolve()));

const generation = (jobId: string, status: GenerationJobView["status"], updatedAt = "2026-12-04T10:00:00.000Z"): GenerationJobView => ({
  id: `g-${jobId}`, jobId, kind: "prepare", status, error: null, jobTitle: "Engineer", company: "Acme", createdAt: "2026-12-04T09:00:00.000Z", updatedAt,
});
const trackerOf = (over: Partial<Tracker> = {}): Tracker => ({ pending: [], settledFeed: null, notifyStarted: vi.fn(), refresh: vi.fn(), ...over });

beforeEach(() => {
  for (const f of Object.values(actions)) f.mockReset();
  actions.renameThreadAction.mockResolvedValue({ ok: true });
  actions.undoAgentAction.mockResolvedValue({ ok: true });
  actions.loadWorkspaceAction.mockResolvedValue({ workspace: null, memo: null });
  router.refresh.mockReset();
  appToast.info.mockClear();
  appToast.error.mockClear();
  tracker.value = null;
  agentReply = () => stream(textReply());
  fetchMock.mockReset().mockImplementation(async (input) => (String(input).startsWith("/api/review/request") ? Response.json({ status: null }) : agentReply()));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const loads = () => actions.loadWorkspaceAction.mock.calls.length;

describe("reload moments", () => {
  test("a turn ending reloads the workspace once", async () => {
    render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={wsOf(surface(S1, jobsA()))} />);
    expect(loads()).toBe(0);
    sendText("Hello");
    await waitFor(() => expect(loads()).toBe(1));
    await settle();
    expect(loads()).toBe(1);
    expect(actions.loadWorkspaceAction).toHaveBeenCalledWith(THREAD);
  });

  test("a turn whose last tool output is the present result reloads once: that reload covers the turn end", async () => {
    agentReply = () =>
      stream([
        { type: "start", messageId: "a2" },
        { type: "tool-input-available", toolCallId: "p-a2", toolName: "present", input: { payload: {} } },
        { type: "tool-output-available", toolCallId: "p-a2", output: { surfaceId: S2, variant: 1, outcome: "valid" } },
        { type: "finish" },
      ]);
    actions.loadWorkspaceAction.mockResolvedValue(wsOf(surface(S1, jobsA()), surface(S2, jobsA())));
    render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={wsOf(surface(S1, jobsA()))} />);
    sendText("Show me");
    await screen.findByText("Showed View 2");
    await settle();
    await settle();
    expect(loads()).toBe(1);
  });

  /** A reply held open by the test, so it can add chunks one at a time. */
  function openReply() {
    let controller: ReadableStreamDefaultController<UIMessageChunk> | null = null;
    agentReply = () => createUIMessageStreamResponse({ stream: new ReadableStream<UIMessageChunk>({ start: (c) => void (controller = c) }) });
    return {
      ready: () => waitFor(() => expect(controller).not.toBeNull()),
      send: (chunk: UIMessageChunk) => act(async () => controller!.enqueue(chunk)),
      end: () => act(async () => controller!.close()),
      abort: () => act(async () => controller!.error(new DOMException("stopped", "AbortError"))),
    };
  }
  const presentDone: UIMessageChunk[] = [
    { type: "start", messageId: "a2" },
    { type: "tool-input-available", toolCallId: "p-a2", toolName: "present", input: { payload: {} } },
    { type: "tool-output-available", toolCallId: "p-a2", output: { surfaceId: S2, variant: 1, outcome: "valid" } },
  ];
  const withTwoViews = () => actions.loadWorkspaceAction.mockResolvedValue(wsOf(surface(S1, jobsA()), surface(S2, jobsA())));
  const renderChat = () => render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={wsOf(surface(S1, jobsA()))} />);

  test("a present result followed by another completed tool part reloads again at the turn end", async () => {
    withTwoViews();
    const reply = openReply();
    renderChat();
    sendText("Show me, then shortlist");
    await reply.ready();
    for (const c of presentDone) await reply.send(c);
    await screen.findByText("Showed View 2");
    await waitFor(() => expect(loads()).toBe(1));
    // A write completes after the reload was issued: what it wrote is newer than that read.
    await reply.send({ type: "tool-input-available", toolCallId: "w-1", toolName: "set_shortlist_state", input: {} });
    await reply.send({ type: "tool-output-available", toolCallId: "w-1", output: { status: "done", actionId: 7 } });
    await settle();
    expect(loads()).toBe(1);
    await reply.send({ type: "finish" });
    await reply.end();
    await waitFor(() => expect(loads()).toBe(2));
    await settle();
    expect(loads()).toBe(2);
  });

  test("when the reload for the present result failed, the turn end reads again", async () => {
    actions.loadWorkspaceAction.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(wsOf(surface(S1, jobsA()), surface(S2, jobsA())));
    const reply = openReply();
    renderChat();
    sendText("Show me");
    await reply.ready();
    for (const c of presentDone) await reply.send(c);
    await waitFor(() => expect(loads()).toBe(1));
    await settle();
    expect(loads()).toBe(1);
    await reply.send({ type: "finish" });
    await reply.end();
    await waitFor(() => expect(loads()).toBe(2));
    await screen.findByText("Showed View 2");
  });

  test("when the covering reload's answer is discarded (a lower rev), the turn end reads once more, not in a loop", async () => {
    // The page holds rev 5; every read answers a projection (rev 0), which the hook discards.
    actions.loadWorkspaceAction.mockResolvedValue(wsOf(surface(S1, jobsA()), surface(S2, jobsA())));
    const start = wsOf(surface(S1, jobsA()));
    const reply = openReply();
    render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={{ ...start, workspace: { ...start.workspace!, rev: 5 } }} />);
    sendText("Show me");
    await reply.ready();
    for (const c of presentDone) await reply.send(c);
    await waitFor(() => expect(loads()).toBe(1));
    await settle();
    await reply.send({ type: "finish" });
    await reply.end();
    await waitFor(() => expect(loads()).toBe(2));
    for (let i = 0; i < 5; i++) await settle();
    expect(loads()).toBe(2);
  });

  test("the turn end waits for a covering reload still in flight and does not add one of its own", async () => {
    let resolveLoad: (v: WorkspaceLoad) => void = () => {};
    actions.loadWorkspaceAction.mockImplementationOnce(() => new Promise<WorkspaceLoad>((res) => (resolveLoad = res)));
    const reply = openReply();
    renderChat();
    sendText("Show me");
    await reply.ready();
    for (const c of presentDone) await reply.send(c);
    await waitFor(() => expect(loads()).toBe(1));
    await reply.send({ type: "finish" });
    await reply.end();
    await settle();
    expect(loads()).toBe(1);
    await act(async () => resolveLoad(wsOf(surface(S1, jobsA()), surface(S2, jobsA()))));
    await settle();
    expect(loads()).toBe(1);
  });

  test("a stopped turn reloads, and the next turn still reloads at its end", async () => {
    withTwoViews();
    const stopped = openReply();
    renderChat();
    sendText("Show me");
    await stopped.ready();
    for (const c of presentDone) await stopped.send(c);
    await waitFor(() => expect(loads()).toBe(1));
    // Stopped after the present result's reload: that reload covers it, so nothing more is read.
    await stopped.abort();
    await settle();
    expect(loads()).toBe(1);
    // The next turn starts clean and reads at its own end.
    agentReply = () => stream(textReply());
    sendText("And now?");
    await waitFor(() => expect(loads()).toBe(2));
    await settle();
    expect(loads()).toBe(2);
  });

  test("a turn stopped before any view reloads at its stop", async () => {
    const stopped = openReply();
    renderChat();
    sendText("Hello");
    await stopped.ready();
    await stopped.send({ type: "start", messageId: "a3" });
    await stopped.abort();
    await waitFor(() => expect(loads()).toBe(1));
  });

  test("an intent outcome done reloads", async () => {
    actions.executeIntentAction.mockResolvedValue({ kind: "done", toast: "Shortlisted." });
    const blocks = [{ type: "JobCard", jobId: JOB_A }];
    const s = { ...surface(S1, jobsA()), payload: { variant: 1, title: "x", blocks } as never };
    render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={wsOf(s)} />);
    expect(loads()).toBe(0);
    fireEvent.click(await screen.findByRole("button", { name: /Shortlist/ }));
    await waitFor(() => expect(actions.executeIntentAction).toHaveBeenCalled());
    await waitFor(() => expect(loads()).toBe(1));
  });

  test("a shortlist the user pressed in the workspace toasts Undo and a View of the shortlist", async () => {
    actions.executeIntentAction.mockResolvedValue({ kind: "done", toast: "Shortlist updated.", actionId: 9 });
    const blocks = [{ type: "JobCard", jobId: JOB_A }];
    const s = { ...surface(S1, jobsA()), payload: { variant: 1, title: "x", blocks } as never };
    render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={wsOf(s)} />);
    fireEvent.click(await screen.findByRole("button", { name: /Shortlist/ }));
    await waitFor(() => expect(toasted("Shortlist updated.")).toBe(true));
    expect(toastActions("Shortlist updated.").map((a) => a.label)).toEqual(["Undo", "View"]);
    router.push.mockClear();
    toastAction("Shortlist updated.", "View").onAction();
    expect(router.push).toHaveBeenCalledWith("/shortlist");
  });

  test("a refused intent toasts without a View", async () => {
    actions.executeIntentAction.mockResolvedValue({ kind: "done", toast: "That change isn't allowed here.", refused: true });
    const blocks = [{ type: "JobCard", jobId: JOB_A }];
    const s = { ...surface(S1, jobsA()), payload: { variant: 1, title: "x", blocks } as never };
    render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={wsOf(s)} />);
    fireEvent.click(await screen.findByRole("button", { name: /Shortlist/ }));
    await waitFor(() => expect(toasted("That change isn't allowed here.")).toBe(true));
    expect(toastActions("That change isn't allowed here.")).toEqual([]);
  });

  test("an intent that failed or was dropped reloads, so a view's optimistic state gives way to the database", async () => {
    const blocks = [{ type: "JobCard", jobId: JOB_A }];
    const s = { ...surface(S1, jobsA()), payload: { variant: 1, title: "x", blocks } as never };
    render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={wsOf(s)} />);
    actions.executeIntentAction.mockRejectedValueOnce(new Error("network"));
    fireEvent.click(await screen.findByRole("button", { name: /Shortlist/ }));
    await waitFor(() => expect(loads()).toBe(1));
    actions.executeIntentAction.mockResolvedValueOnce({ kind: "dropped" });
    fireEvent.click(await screen.findByRole("button", { name: /Shortlist/ }));
    await waitFor(() => expect(loads()).toBe(2));
  });

  test("a successful undo reloads; a refused one does not", async () => {
    agentReply = () => stream(toolReply("set_shortlist_state", { status: "done", actionId: 42 }));
    render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={wsOf(surface(S1, jobsA()))} />);
    sendText("Shortlist it");
    await waitFor(() => expect(toasted("The agent updated your shortlist.")).toBe(true));
    await waitFor(() => expect(loads()).toBe(1)); // the turn end
    const undo = toastAction("The agent updated your shortlist.", "Undo");
    actions.undoAgentAction.mockResolvedValueOnce({ ok: false, reason: "changed" });
    undo.onAction();
    await waitFor(() => expect(actions.undoAgentAction).toHaveBeenCalledTimes(1));
    await settle();
    expect(loads()).toBe(1);
    undo.onAction();
    // undoAgentAction already revalidates "/", so onUndone reloads the workspace pane without a duplicate router.refresh().
    await waitFor(() => expect(loads()).toBe(2));
    expect(router.refresh).not.toHaveBeenCalled();
  });
});

describe("prep tracking", () => {
  const shown = () => wsOf(surface(S1, { ...emptyGathered(), jobs: { [JOB_A]: jobFacts(JOB_A) } }));

  test("a tracked generation for a shown job reloads when it changes, and when it settles", async () => {
    tracker.value = trackerOf();
    const initial = shown();
    const view = () => <AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={initial} />;
    const { rerender } = render(view());
    await settle();
    expect(loads()).toBe(0);
    tracker.value = trackerOf({ pending: [generation(JOB_A, "pending")] });
    rerender(view());
    await waitFor(() => expect(loads()).toBe(1));
    tracker.value = trackerOf({ pending: [generation(JOB_A, "pending", "2026-12-04T10:00:04.000Z")] });
    rerender(view());
    await waitFor(() => expect(loads()).toBe(2));
    // It settles: it leaves pending and the feed carries it, in one publish. One reload.
    tracker.value = trackerOf({ pending: [], settledFeed: { seq: 1, jobs: [generation(JOB_A, "ready")] } });
    rerender(view());
    await waitFor(() => expect(loads()).toBe(3));
    await settle();
    expect(loads()).toBe(3);
  });

  test("one prep settle with two mounted checklists for the job loads the workspace at most twice", async () => {
    tracker.value = trackerOf();
    const blocks = [{ type: "PrepChecklist", jobId: JOB_A }, { type: "PrepChecklist", jobId: JOB_A }];
    const s = { ...surface(S1, { ...emptyGathered(), jobs: { [JOB_A]: jobFacts(JOB_A) } }), payload: { variant: 1, title: "Prep", blocks } as never };
    const initial = wsOf(s);
    actions.loadWorkspaceAction.mockImplementation(async () => initial);
    const view = () => <AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={initial} />;
    const { rerender } = render(view());
    await settle();
    expect(screen.getAllByRole("list", { name: "Prep checklist" })).toHaveLength(2);
    expect(loads()).toBe(0);
    tracker.value = trackerOf({ settledFeed: { seq: 1, jobs: [generation(JOB_A, "ready")] } });
    rerender(view());
    await waitFor(() => expect(loads()).toBeGreaterThan(0));
    for (let i = 0; i < 5; i++) await settle();
    expect(loads()).toBeLessThanOrEqual(2);
  });

  test("a later feed that holds only another job's settle reloads nothing", async () => {
    tracker.value = trackerOf();
    const initial = shown();
    const view = () => <AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={initial} />;
    const { rerender } = render(view());
    tracker.value = trackerOf({ settledFeed: { seq: 1, jobs: [generation(JOB_A, "ready")] } });
    rerender(view());
    await waitFor(() => expect(loads()).toBe(1));
    tracker.value = trackerOf({ settledFeed: { seq: 2, jobs: [generation(JOB_B, "ready")] } });
    rerender(view());
    await settle();
    expect(loads()).toBe(1);
  });

  test("a generation for a job the workspace does not show reloads nothing", async () => {
    tracker.value = trackerOf();
    const initial = shown();
    const view = () => <AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={initial} />;
    const { rerender } = render(view());
    tracker.value = trackerOf({ pending: [generation(JOB_B, "pending")], settledFeed: { seq: 1, jobs: [generation(JOB_B, "ready")] } });
    rerender(view());
    await settle();
    expect(loads()).toBe(0);
  });

  test("a generation already pending when the page opens is not a change", async () => {
    tracker.value = trackerOf({ pending: [generation(JOB_A, "pending")] });
    render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={shown()} />);
    await settle();
    expect(loads()).toBe(0);
  });
});

describe("focus", () => {
  test("the window regaining focus reloads", async () => {
    render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={wsOf(surface(S1, jobsA()))} />);
    regainFocus();
    await waitFor(() => expect(loads()).toBe(1));
  });
});

describe("a reload keeps what the user is doing", () => {
  const payload: ReactiveSurfacePayload = {
    variant: 1,
    version: 2,
    state: { weights: { fit: 10, remote: 10, pay: 70, requirements: 10 } },
    sections: [{ type: "TradeoffMatrix", jobIds: [JOB_A], showWeightSliders: true }],
  };
  const gatheredPay = (payMin: number): GatheredData => ({
    ...emptyGathered(),
    jobs: { [JOB_A]: jobFacts(JOB_A) },
    reviews: { [JOB_A]: { ...reviewFacts(JOB_A), payMin, payMax: payMin + 20_000, payCurrency: "USD", payPeriod: "yearly" } },
  });
  const matrix = (pay: number) => surface(S1, gatheredPay(pay), payload);
  const other = () => surface(S2, gatheredFixture());

  test("the slider's value and the selected tab stay, the nodes stay, and the pay text is new", async () => {
    actions.loadWorkspaceAction.mockResolvedValue(wsOf(other(), matrix(195_000)));
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={wsOf(other(), matrix(185_000))} fixture={{ splitViewport: true }} />);
    // The matrix is the last tab, so it opens first.
    const slider = screen.getByRole("slider", { name: "Remote flexibility" });
    const panelA = slider.closest('[role="tabpanel"]') as HTMLElement;
    const elementA = panelA.querySelector("[data-workspace-element]");
    // An Astryx slider thumb moves by keyboard, in steps of 5.
    fireEvent.keyDown(slider, { key: "Home" });
    for (let v = 0; v < 55; v += 5) fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider.getAttribute("aria-valuenow")).toBe("55");
    expect(panelA.textContent).toContain("185");
    // The user moves to the other tab before the reload.
    const otherTab = screen.getAllByRole("tab")[0];
    fireEvent.click(otherTab);
    regainFocus();
    await waitFor(() => expect(loads()).toBe(1));
    await waitFor(() => expect(panelA.textContent).toContain("195"));
    expect(panelA.textContent).not.toContain("185");
    expect(otherTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("slider", { name: "Remote flexibility", hidden: true })).toBe(slider);
    expect(slider.getAttribute("aria-valuenow")).toBe("55");
    expect(slider.closest('[role="tabpanel"]')).toBe(panelA);
    expect(panelA.querySelector("[data-workspace-element]")).toBe(elementA);
    expect(container.querySelectorAll('[role="tabpanel"]')).toHaveLength(2);
  });
});

describe("an action's outcome ends its optimistic state (F5, round 2)", () => {
  const payload: ReactiveSurfacePayload = {
    variant: 1,
    version: 2,
    sections: [{ type: "TradeoffMatrix", jobIds: [JOB_A], showWeightSliders: false }],
  };
  const matrix = () => surface(S1, { ...emptyGathered(), jobs: { [JOB_A]: jobFacts(JOB_A) }, reviews: { [JOB_A]: reviewFacts(JOB_A) } }, payload);

  for (const [label, arrange] of [
    ["refused", () => actions.executeIntentAction.mockResolvedValueOnce({ kind: "done", toast: "That change isn't allowed here.", refused: true })],
    ["dropped", () => actions.executeIntentAction.mockResolvedValueOnce({ kind: "dropped" })],
    ["failed", () => actions.executeIntentAction.mockRejectedValueOnce(new Error("network"))],
  ] as const) {
    test(`a ${label} shortlist shows the database state even when the reload after it fails`, async () => {
      arrange();
      actions.loadWorkspaceAction.mockRejectedValue(new Error("offline"));
      render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={wsOf(matrix())} />);
      fireEvent.click(await screen.findByRole("button", { name: "Shortlist" }));
      expect(screen.getByRole("button", { name: "Shortlisted" })).toBeTruthy();
      await waitFor(() => expect(loads()).toBe(1));
      await waitFor(() => expect(screen.getByRole("button", { name: "Shortlist" })).toBeTruthy());
      expect(screen.queryByRole("button", { name: "Shortlisted" })).toBeNull();
    });
  }
});

