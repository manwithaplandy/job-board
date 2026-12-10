// @vitest-environment jsdom
// Task 10 fix round 2 (A1): the reply announcer reads a finished reply once, from that reply's own completion, and
// nothing else: not a reply restored from history, not the previous reply after a refused send, not a re-render.
// Every change of the announcer element itself is recorded, so a partial or repeated announcement shows.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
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

import { AgentChat } from "./AgentChat";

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
  observer = new MutationObserver(() => {
    const now = el.textContent ?? "";
    if (now !== last && now.trim() !== "") values.push(now.trim());
    last = now;
  });
  observer.observe(el, { childList: true, characterData: true, subtree: true });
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
