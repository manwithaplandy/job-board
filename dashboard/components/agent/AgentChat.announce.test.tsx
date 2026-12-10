// @vitest-environment jsdom
// Task 10 fix round 2 (A1): the reply announcer reads a finished reply once, from that reply's own completion, and
// nothing else: not a reply restored from history, not the previous reply after a refused send, not a re-render.
// Every change of the announcer element itself is recorded, so a partial or repeated announcement shows.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createUIMessageStreamResponse, type UIMessage, type UIMessageChunk } from "ai";

const actions = vi.hoisted(() => ({
  renameThreadAction: vi.fn(),
  newThread: vi.fn(),
  describeFrameIntentAction: vi.fn(),
  reportSurfaceFailure: vi.fn(),
  setThreadVariantAction: vi.fn(),
  setDefaultVariantAction: vi.fn(),
  loadWorkspaceAction: vi.fn(),
  describeApprovalAction: vi.fn(),
}));
vi.mock("@/app/actions/agent", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("./ReviewProgress", () => ({ ReviewProgress: () => null }));

import { AgentChat, ANNOUNCER_CLEAR_MS } from "./AgentChat";

const THREAD = "22222222-2222-4222-8222-222222222222";
const IN_TRANSCRIPT = '[data-agent="transcript"] *';

function streamReply(id: string, text: string): Response {
  const chunks: UIMessageChunk[] = [
    { type: "start", messageId: id },
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: text },
    { type: "text-end", id: "t1" },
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

const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();
let observer: MutationObserver | null = null;

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => streamReply("reply-new", "Here are two roles."));
  vi.stubGlobal("fetch", fetchMock);
  actions.renameThreadAction.mockReset().mockResolvedValue({ ok: true });
  actions.loadWorkspaceAction.mockReset().mockResolvedValue({ workspace: null, memo: null });
});
afterEach(() => {
  observer?.disconnect();
  observer = null;
  cleanup();
  vi.unstubAllGlobals();
});

const history: UIMessage[] = [
  { id: "u1", role: "user", parts: [{ type: "text", text: "Which roles fit?" }], metadata: { status: "complete" } },
  { id: "a1", role: "assistant", parts: [{ type: "text", text: "The old reply." }], metadata: { status: "complete" } },
];

/** Every non-empty value the announcer element took, in order, from now on. */
function recordAnnouncer(container: HTMLElement): string[] {
  const el = container.querySelector<HTMLElement>('[data-agent="reply-announcer"]');
  if (!el) throw new Error("no reply announcer");
  const values: string[] = [];
  let last = el.textContent ?? "";
  if (last.trim() !== "") values.push(last.trim());
  // From the records, not the element's text when the callback runs: one callback can hold an emptying and the same
  // reply set again (fix round 4, A3), which the final text alone would show as no change.
  const take = (now: string) => {
    if (now !== last && now.trim() !== "") values.push(now.trim());
    last = now;
  };
  observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "characterData") take(r.oldValue ?? "");
      else if (r.removedNodes.length > 0 && r.addedNodes.length === 0) take("");
      else for (const n of r.addedNodes) take(n.textContent ?? "");
    }
    take(el.textContent ?? "");
  });
  observer.observe(el, { childList: true, characterData: true, characterDataOldValue: true, subtree: true });
  return values;
}

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));

function send(text: string) {
  fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}

test("a normal reply is announced once, whole", async () => {
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  const values = recordAnnouncer(container);
  send("Which roles fit?");
  await screen.findByText("Here are two roles.", { selector: IN_TRANSCRIPT });
  await settle();
  expect(values).toEqual(["Here are two roles."]);
});

test("a blocking refusal after a text reply announces nothing (its notice announces itself)", async () => {
  fetchMock.mockResolvedValue(Response.json({ error: "agent_budget_exhausted", reason: "daily_ceiling" }, { status: 429 }));
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={history} notice={null} />);
  const values = recordAnnouncer(container);
  send("One more question");
  await screen.findByText("Today's agent budget is used up");
  await settle();
  expect(values, "the old reply is not read out again").toEqual([]);
});

for (const [what, answer] of [
  ["a 503 refusal", async () => Response.json({ error: "agent_unavailable" }, { status: 503 })],
  ["a failed turn", async () => new Response("Internal Server Error", { status: 500 })],
] as const) {
  test(`${what} after a text reply announces nothing`, async () => {
    fetchMock.mockImplementation(answer);
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={history} notice={null} />);
    const values = recordAnnouncer(container);
    send("One more question");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message" }).getAttribute("aria-busy")).not.toBe("true"));
    await settle();
    expect(values).toEqual([]);
  });
}

test("a reply restored from history announces nothing", async () => {
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={history} notice={null} />);
  const values = recordAnnouncer(container);
  await settle();
  expect(container.querySelector('[data-agent="reply-announcer"]')?.textContent).toBe("");
  expect(values).toEqual([]);
});

test("a re-render after a reply does not announce it again", async () => {
  const { container, rerender } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  const values = recordAnnouncer(container);
  send("Which roles fit?");
  await screen.findByText("Here are two roles.", { selector: IN_TRANSCRIPT });
  await settle();
  rerender(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} title="Roles" />);
  // Typing re-renders the chat many times.
  fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Next" } });
  await settle();
  expect(values).toEqual(["Here are two roles."]);
});

test("two replies in a row are each announced once", async () => {
  fetchMock.mockImplementationOnce(async () => streamReply("reply-1", "First answer.")).mockImplementationOnce(async () => streamReply("reply-2", "Second answer."));
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  const values = recordAnnouncer(container);
  send("One");
  await screen.findByText("First answer.", { selector: IN_TRANSCRIPT });
  await settle();
  send("Two");
  await screen.findByText("Second answer.", { selector: IN_TRANSCRIPT });
  await settle();
  expect(values).toEqual(["First answer.", "Second answer."]);
});

// ---- Task 10 fix round 3 ----

/** A response that streams these chunks. */
function streamChunks(chunks: UIMessageChunk[]): Response {
  return createUIMessageStreamResponse({
    stream: new ReadableStream<UIMessageChunk>({
      start(controller) {
        for (const c of chunks) controller.enqueue(c);
        controller.close();
      },
    }),
  });
}

// A1 / B2: an approval's answer continues the waiting reply under its id, from the parts it already had (the SDK
// starts the continuation's stream from that message). Only what the continuation added is announced.
describe("fix round 3, A1: the reply after an approval announces only the continuation", () => {
  const waiting: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Prepare it" }], metadata: { status: "complete" } },
    {
      id: "a1",
      role: "assistant",
      parts: [
        { type: "text", text: "Ready to apply." },
        { type: "tool-start_application_prep", toolCallId: "c-1", state: "approval-requested", input: { jobId: "j" }, approval: { id: "ap-1" } },
      ],
      metadata: { status: "complete" },
    },
  ];
  beforeEach(() => {
    actions.describeApprovalAction.mockReset().mockResolvedValue({
      status: "ready",
      descriptor: { title: "Prepare this application?", lines: ["Engineer at Acme"], proposed: [], confirmLabel: "Prepare", danger: false },
    });
  });

  async function approve(container: HTMLElement) {
    const values = recordAnnouncer(container);
    const group = await screen.findByRole("group", { name: "Prepare this application?" });
    fireEvent.click(within(group).getByRole("button", { name: "Prepare" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message" }).getAttribute("aria-busy")).not.toBe("true"));
    await settle();
    return values;
  }

  test("text before and after the approval: the announcement is exactly the continuation", async () => {
    fetchMock.mockImplementation(async () =>
      streamChunks([
        { type: "start", messageId: "a1" },
        { type: "text-start", id: "t2" },
        { type: "text-delta", id: "t2", delta: "Application prepared." },
        { type: "text-end", id: "t2" },
        { type: "finish" },
      ]),
    );
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={waiting} notice={null} approvalsEnabled />);
    const values = await approve(container);
    await screen.findByText("Application prepared.", { selector: IN_TRANSCRIPT });
    expect(values).toEqual(["Application prepared."]);
  });

  test("a continuation whose start names another id (it still fills the waiting reply): only the continuation", async () => {
    fetchMock.mockImplementation(async () =>
      streamChunks([
        { type: "start", messageId: "a1-continued" },
        { type: "text-start", id: "t2" },
        { type: "text-delta", id: "t2", delta: "Application prepared." },
        { type: "text-end", id: "t2" },
        { type: "finish" },
      ]),
    );
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={waiting} notice={null} approvalsEnabled />);
    const values = await approve(container);
    await screen.findByText("Application prepared.", { selector: IN_TRANSCRIPT });
    expect(values).toEqual(["Application prepared."]);
  });

  test("fix round 4, A3: two approvals in one reply, each continued with the same text: announced twice", async () => {
    fetchMock
      .mockImplementationOnce(async () =>
        streamChunks([
          { type: "start", messageId: "a1" },
          { type: "text-start", id: "t2" },
          { type: "text-delta", id: "t2", delta: "Done." },
          { type: "text-end", id: "t2" },
          { type: "tool-input-available", toolCallId: "c-2", toolName: "start_application_prep", input: { jobId: "k" } },
          { type: "tool-approval-request", approvalId: "ap-2", toolCallId: "c-2" },
          { type: "finish" },
        ]),
      )
      .mockImplementationOnce(async () =>
        streamChunks([
          { type: "start", messageId: "a1" },
          { type: "text-start", id: "t3" },
          { type: "text-delta", id: "t3", delta: "Done." },
          { type: "text-end", id: "t3" },
          { type: "finish" },
        ]),
      );
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={waiting} notice={null} approvalsEnabled />);
    const values = await approve(container);
    expect(values, "the first continuation").toEqual(["Done."]);
    // The second approval, in the same reply.
    await waitFor(() => expect(screen.getAllByRole("group", { name: "Prepare this application?" })).toHaveLength(1));
    fireEvent.click(within(screen.getByRole("group", { name: "Prepare this application?" })).getByRole("button", { name: "Prepare" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message" }).getAttribute("aria-busy")).not.toBe("true"));
    await settle();
    expect(values, "the second continuation, the same words, is a new answer").toEqual(["Done.", "Done."]);
  });

  test("a continuation that adds no text announces nothing", async () => {
    fetchMock.mockImplementation(async () => streamChunks([{ type: "start", messageId: "a1" }, { type: "finish" }]));
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={waiting} notice={null} approvalsEnabled />);
    expect(await approve(container)).toEqual([]);
  });
});

test("fix round 3, B2: a reply's text parts around a tool are announced with a separator, never glued", async () => {
  fetchMock.mockImplementation(async () =>
    streamChunks([
      { type: "start", messageId: "reply-parts" },
      { type: "text-start", id: "t1" },
      { type: "text-delta", id: "t1", delta: "Let me look." },
      { type: "text-end", id: "t1" },
      { type: "tool-input-available", toolCallId: "c-9", toolName: "search_jobs", input: {} },
      { type: "tool-output-available", toolCallId: "c-9", output: { jobs: [] } },
      { type: "text-start", id: "t2" },
      { type: "text-delta", id: "t2", delta: "Here is what I found." },
      { type: "text-end", id: "t2" },
      { type: "finish" },
    ]),
  );
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  const values = recordAnnouncer(container);
  send("Find roles");
  await screen.findByText("Here is what I found.", { selector: IN_TRANSCRIPT });
  await settle();
  expect(values).toEqual(["Let me look.\nHere is what I found."]);
});

// A2: a finish the model ended with "error" (no error chunk: isError is false) is a failed turn, as the server stores
// it; the page shows it failed and announces nothing.
test("fix round 3, A2: text then a finish with reason error is not announced; the page shows the turn failed", async () => {
  fetchMock.mockImplementation(async () =>
    streamChunks([
      { type: "start", messageId: "reply-err" },
      { type: "text-start", id: "t1" },
      { type: "text-delta", id: "t1", delta: "Half an answer" },
      { type: "text-end", id: "t1" },
      { type: "finish", finishReason: "error" },
    ]),
  );
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  const values = recordAnnouncer(container);
  send("Which roles fit?");
  await screen.findByText("Half an answer", { selector: IN_TRANSCRIPT });
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("The assistant could not answer just now.");
  await settle();
  expect(values).toEqual([]);
});

// B3: the announcer is emptied ANNOUNCER_CLEAR_MS after it was set, so a virtual cursor does not read the reply twice;
// emptying it does not let the same reply be set again.
test("fix round 3, B3: the announcer empties after the interval and a re-render does not bring the reply back", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  try {
    const { container, rerender } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
    const announcer = container.querySelector<HTMLElement>('[data-agent="reply-announcer"]')!;
    send("Which roles fit?");
    await screen.findByText("Here are two roles.", { selector: IN_TRANSCRIPT });
    await waitFor(() => expect(announcer.textContent).toBe("Here are two roles."));
    act(() => void vi.advanceTimersByTime(ANNOUNCER_CLEAR_MS - 100));
    expect(announcer.textContent, "still there just before the interval").toBe("Here are two roles.");
    act(() => void vi.advanceTimersByTime(200));
    expect(announcer.textContent, "gone after it").toBe("");
    rerender(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} title="Roles" />);
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Next" } });
    await act(async () => void (await Promise.resolve()));
    expect(announcer.textContent, "a re-render does not set it again").toBe("");
  } finally {
    vi.useRealTimers();
  }
});
