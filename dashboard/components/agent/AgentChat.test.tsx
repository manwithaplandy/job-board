// @vitest-environment jsdom
// The minimal agent page's chat (plan Task 0.14). fetch is stubbed: the route answers
// either a UI message stream or one of its JSON rejections.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
// The review indicator polls its own route; these tests count only /api/agent requests. The props the
// page last gave it are kept, so a test can settle a watched review (final review I1).
const review = vi.hoisted(() => ({ props: null as { watch?: number; onSettled?: () => void } | null }));
vi.mock("./ReviewProgress", () => ({
  ReviewProgress: (props: { watch?: number; onSettled?: () => void }) => {
    review.props = props;
    return null;
  },
}));
// Polish M9: summarizeSteps is wrapped so a test can count how often the page runs it.
vi.mock("@/lib/agent/steps", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/agent/steps")>();
  return { ...real, summarizeSteps: vi.fn(real.summarizeSteps) };
});

import {
  AgentChat,
  GENERIC_PROBLEM,
  OUTPUT_LIMIT_PROBLEM,
  PROVIDER_DOWN_PROBLEM,
  RATE_LIMITED_PROBLEM,
  UNAVAILABLE_PROBLEM,
  problemFromStreamError,
  turnEnder,
} from "./AgentChat";
import type { WorkspaceLoad } from "@/app/actions/agent";
import type { HostChain, HostSurface } from "@/lib/agent/surfaces/host";
import { gatheredFixture } from "@/lib/agent/surfaces/v1/testFixtures";
import { projectLegacyWorkspace } from "@/lib/agent/workspace/legacy";
import { sandboxChain } from "./SurfaceHost";
import { fallbackSurface } from "@/lib/agent/surfaces/v1/fallback";
import { HIDE_WORKSPACE, SHOW_WORKSPACE, WORKSPACE_LOAD_FAILED, WORKSPACE_RETRY, WORKSPACE_UPDATING } from "./workspace/WorkspacePane";
import { RECEIPT_SHOW, RECEIPT_SHOWED, RECEIPT_SHOWED_GONE } from "./workspace/WorkspaceReceipt";
import { BACK_TO_CONVERSATION, REPLY_READY } from "./ExpandedStatus";
import { CONFIRMATIONS_UNAVAILABLE } from "@/lib/agent/approvalSecret";
import { STEPS_PENDING_LABEL, summarizeSteps } from "@/lib/agent/steps";
import type { ConfirmDescriptor } from "@/lib/agent/actions/intents";

// A tab or segment marked as changed: its name ends with the visually hidden "updated".
const markedDot = (el: Element | null | undefined) => (el && /\bupdated$/.test((el.textContent ?? "").trim()) ? el : null);

const THREAD = "22222222-2222-4222-8222-222222222222";
// The reply as drawn in the transcript (the reply announcer, a hidden status, repeats a finished one).
const IN_TRANSCRIPT = '[data-agent="transcript"] *';

function streamReply(text: string): Response {
  const chunks: UIMessageChunk[] = [
    { type: "start", messageId: "msg-reply" },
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

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => streamReply("Here are two roles."));
  vi.stubGlobal("fetch", fetchMock);
  actions.renameThreadAction.mockReset().mockResolvedValue({ ok: true });
  // A turn ending reloads the workspace (Task 2.5); a read that answers null is a failed load.
  actions.loadWorkspaceAction.mockReset().mockResolvedValue({ workspace: null, memo: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const composer = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" }) as HTMLTextAreaElement;
const sendButton = () => screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
// Astryx keeps a disabled control in the tab order: aria-disabled rather than the native attribute.
const isOff = (el: HTMLTextAreaElement | HTMLButtonElement) => el.disabled || el.getAttribute("aria-disabled") === "true";

function bodyOf(call: number): Record<string, unknown> {
  const init = fetchMock.mock.calls[call]?.[1];
  return JSON.parse(String(init?.body)) as Record<string, unknown>;
}

test("renders assistant text as markdown, never as HTML or links; the user's text stays plain", () => {
  const messages: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Show me **a link**" }], metadata: { status: "complete" } },
    {
      id: "a1",
      role: "assistant",
      parts: [{ type: "text", text: "- **One** item\n- [a link](https://x.example)\n\n<a href=x>y</a>" }],
      metadata: { status: "complete" },
    },
  ];
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
  expect(screen.getByText("Show me **a link**")).toBeTruthy();
  expect(container.querySelectorAll('[data-part="markdown"] li')).toHaveLength(2);
  expect(container.querySelector('[data-part="markdown"] strong')?.textContent).toBe("One");
  expect(container.querySelector('a[href="x"]')).toBeNull();
  expect(container.querySelector('[data-agent="transcript"] a')).toBeNull();
  expect(container.querySelector('[data-agent="transcript"] [href]')).toBeNull();
});

test("the transport body carries only threadId, kind, id, text", async () => {
  const history: UIMessage[] = [
    { id: "u0", role: "user", parts: [{ type: "text", text: "Earlier question" }], metadata: { status: "complete" } },
    { id: "a0", role: "assistant", parts: [{ type: "text", text: "Earlier answer" }], metadata: { status: "complete" } },
  ];
  render(<AgentChat threadId={THREAD} initialMessages={history} notice={null} />);
  fireEvent.change(composer(), { target: { value: "Which roles fit best?" } });
  fireEvent.click(sendButton());
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  const body = bodyOf(0);
  expect(Object.keys(body).sort()).toEqual(["id", "kind", "text", "threadId"]);
  expect(body).toMatchObject({ threadId: THREAD, kind: "message", text: "Which roles fit best?" });
  expect(body.id).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  expect(String(fetchMock.mock.calls[0]?.[0])).toBe("/api/agent");
  await screen.findByText("Here are two roles.", { selector: IN_TRANSCRIPT });
});

test("a 429 response shows the budget notice and keeps the composer disabled", async () => {
  fetchMock.mockResolvedValue(Response.json({ error: "agent_budget_exhausted", reason: "daily_ceiling" }, { status: 429 }));
  render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  fireEvent.change(composer(), { target: { value: "One more question" } });
  fireEvent.click(sendButton());
  await screen.findByText("Today's agent budget is used up");
  expect(isOff(composer())).toBe(true);
  expect(isOff(sendButton())).toBe(true);
  // The rejected text is not shown as sent, and every notice links to the workspaces.
  expect(screen.queryByText("One more question", { selector: '[data-part="text"], [data-part="markdown"]' })).toBeNull();
  expect(screen.getByRole("link", { name: "Board" }).getAttribute("href")).toBe("/");
});

test("a blocking notice from the page disables the composer before any send", () => {
  render(<AgentChat threadId={THREAD} initialMessages={[]} notice="agent_disabled" />);
  expect(screen.getByText("The agent is switched off")).toBeTruthy();
  expect(isOff(composer())).toBe(true);
  expect(screen.getByRole("link", { name: "Companies" }).getAttribute("href")).toBe("/companies");
});

test("a pending assistant message older than 300 s shows the interrupted notice with Retry", async () => {
  const old = new Date(Date.now() - 301_000).toISOString();
  const messages: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "What did you review?" }], metadata: { status: "complete" } },
    { id: "a1", role: "assistant", parts: [], metadata: { status: "pending", createdAt: old } },
  ];
  render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
  expect(screen.getByText("This reply was interrupted")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(bodyOf(0)).toEqual({ threadId: THREAD, kind: "retry", id: "u1" });
  await screen.findByText("Here are two roles.", { selector: IN_TRANSCRIPT });
  expect(screen.getAllByText("What did you review?")).toHaveLength(1);
  expect(screen.queryByText("This reply was interrupted")).toBeNull();
});

test("a pending assistant message younger than 300 s is not interrupted", () => {
  const fresh = new Date(Date.now() - 10_000).toISOString();
  const messages: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "hi" }], metadata: { status: "complete" } },
    { id: "a1", role: "assistant", parts: [], metadata: { status: "pending", createdAt: fresh } },
  ];
  render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
  expect(screen.queryByText("This reply was interrupted")).toBeNull();
});

test("Enter sends, Shift+Enter adds a line, empty text does not send", async () => {
  render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  fireEvent.keyDown(composer(), { key: "Enter" });
  fireEvent.change(composer(), { target: { value: "   " } });
  fireEvent.keyDown(composer(), { key: "Enter" });
  fireEvent.click(sendButton());
  fireEvent.change(composer(), { target: { value: "First line" } });
  fireEvent.keyDown(composer(), { key: "Enter", shiftKey: true });
  await act(async () => {});
  expect(fetchMock).not.toHaveBeenCalled();

  fireEvent.keyDown(composer(), { key: "Enter" });
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(bodyOf(0)).toMatchObject({ text: "First line" });
  await waitFor(() => expect(composer().value).toBe(""));
});

const sentText = (text: string) => screen.queryByText(text, { selector: '[data-part="text"], [data-part="markdown"]' });

test("a 409 shows an inline Alert, takes the message back out and restores the draft", async () => {
  fetchMock.mockResolvedValue(Response.json({ error: "turn_in_progress" }, { status: 409 }));
  render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  fireEvent.change(composer(), { target: { value: "Are you still there?" } });
  fireEvent.click(sendButton());
  await screen.findByText(/A reply is still being written in this conversation/);
  expect(sentText("Are you still there?")).toBeNull();
  expect(composer().value).toBe("Are you still there?");
  expect(isOff(composer())).toBe(false);
});

test("a 404 shows an inline Alert and restores the draft", async () => {
  fetchMock.mockResolvedValue(Response.json({ error: "not_found" }, { status: 404 }));
  render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  fireEvent.change(composer(), { target: { value: "Hello?" } });
  fireEvent.click(sendButton());
  await screen.findByText(/This conversation was not found/);
  expect(sentText("Hello?")).toBeNull();
  expect(composer().value).toBe("Hello?");
});

test("a 5xx keeps the user message (the server may have stored it) and shows the generic Alert", async () => {
  fetchMock.mockResolvedValue(new Response("Internal Server Error", { status: 500 }));
  render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  fireEvent.change(composer(), { target: { value: "Which roles fit?" } });
  fireEvent.click(sendButton());
  await screen.findByText("The assistant could not answer just now. Try again.");
  expect(sentText("Which roles fit?")).toBeTruthy();
  expect(composer().value).toBe("");
});

test("an error mid-stream keeps the user message and shows the generic Alert", async () => {
  fetchMock.mockImplementation(async () =>
    createUIMessageStreamResponse({
      stream: new ReadableStream<UIMessageChunk>({
        start(controller) {
          controller.enqueue({ type: "start", messageId: "msg-reply" });
          controller.enqueue({ type: "error", errorText: "boom" });
          controller.close();
        },
      }),
    }),
  );
  render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  fireEvent.change(composer(), { target: { value: "Tell me more" } });
  fireEvent.click(sendButton());
  await screen.findByText("The assistant could not answer just now. Try again.");
  expect(sentText("Tell me more")).toBeTruthy();
  expect(composer().value).toBe("");
});

test("a refused first message moves the focused dock back to the restored draft", async () => {
  const { promise, resolve } = Promise.withResolvers<Response>();
  fetchMock.mockReturnValueOnce(promise);
  render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  fireEvent.change(composer(), { target: { value: "Which jobs?" } });
  fireEvent.click(sendButton());
  await waitFor(() => expect(sentText("Which jobs?")).not.toBeNull());
  const dock = composer();
  dock.focus();
  resolve(Response.json({ error: "turn_in_progress" }, { status: 409 }));
  await waitFor(() => expect(composer().value).toBe("Which jobs?"));
  expect(composer()).not.toBe(dock);
  expect(document.activeElement).toBe(composer());
});

test("a thrown fetch (network error) takes the message back out and restores the draft", async () => {
  fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
  render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  fireEvent.change(composer(), { target: { value: "Offline question" } });
  fireEvent.click(sendButton());
  await screen.findByText("The assistant could not answer just now. Try again.");
  await waitFor(() => expect(sentText("Offline question")).toBeNull());
  expect(composer().value).toBe("Offline question");
});

test("the transcript is not a token-by-token live region: it is marked busy while a reply streams", async () => {
  let release: () => void = () => {};
  fetchMock.mockImplementation(async () =>
    createUIMessageStreamResponse({
      stream: new ReadableStream<UIMessageChunk>({
        start(controller) {
          controller.enqueue({ type: "start", messageId: "msg-reply" });
          controller.enqueue({ type: "text-start", id: "t1" });
          controller.enqueue({ type: "text-delta", id: "t1", delta: "Partial" });
          release = () => {
            controller.enqueue({ type: "text-end", id: "t1" });
            controller.enqueue({ type: "finish" });
            controller.close();
          };
        },
      }),
    }),
  );
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  fireEvent.change(composer(), { target: { value: "Stream please" } });
  fireEvent.click(sendButton());
  await screen.findByText("Partial");
  const transcript = () => container.querySelector('[data-agent="transcript"]');
  expect(transcript()?.getAttribute("aria-busy")).toBe("true");
  act(() => release());
  // Once the reply is done the log is no longer busy (Astryx drops the attribute rather than writing "false").
  await waitFor(() => expect(transcript()?.getAttribute("aria-busy") ?? "false").toBe("false"));
});

test("a pending reply turns into the interrupted notice once it passes 300 s, without a reload", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  try {
    vi.setSystemTime(new Date("2026-11-25T12:00:00Z"));
    const messages: UIMessage[] = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "hi" }], metadata: { status: "complete" } },
      { id: "a1", role: "assistant", parts: [], metadata: { status: "pending", createdAt: "2026-11-25T11:55:10Z" } },
    ];
    render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
    expect(screen.queryByText("This reply was interrupted")).toBeNull();
    act(() => vi.advanceTimersByTime(30_000));
    expect(screen.getByText("This reply was interrupted")).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

test("the first message of an untitled thread names the thread from its text", async () => {
  render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} autoTitle />);
  fireEvent.change(composer(), { target: { value: "  Find   remote ML roles  " } });
  fireEvent.click(sendButton());
  await waitFor(() => expect(actions.renameThreadAction).toHaveBeenCalledWith(THREAD, "Find remote ML roles"));
});

test("the dock replaces the focused empty composer without dropping keyboard input", async () => {
  render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  const first = composer();
  first.focus();
  fireEvent.change(first, { target: { value: "Find remote roles" } });
  fireEvent.keyDown(first, { key: "Enter" });
  await waitFor(() => expect(composer()).not.toBe(first));
  expect(document.activeElement).toBe(composer());
});

test("Send restores the draft target when WebKit has focused the page shell", async () => {
  render(<div role="main" tabIndex={-1}><AgentChat threadId={THREAD} initialMessages={[]} notice={null} /></div>);
  const first = composer();
  fireEvent.change(first, { target: { value: "Find remote roles" } });
  screen.getByRole("main").focus();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(composer()).not.toBe(first));
  expect(document.activeElement).toBe(composer());
});

test("mounting the dock leaves focus on a different control", async () => {
  render(<><a href="/profile">Profile</a><AgentChat threadId={THREAD} initialMessages={[]} notice={null} /></>);
  const first = composer();
  fireEvent.change(first, { target: { value: "Find remote roles" } });
  const link = screen.getByRole("link", { name: "Profile" });
  link.focus();
  fireEvent.submit(first.closest("form")!);
  await waitFor(() => expect(composer()).not.toBe(first));
  expect(document.activeElement).toBe(link);
});

function failedTurn(errorText: string): Response {
  return createUIMessageStreamResponse({
    stream: new ReadableStream<UIMessageChunk>({
      start(controller) {
        controller.enqueue({ type: "start", messageId: "msg-failed" });
        controller.enqueue({ type: "error", errorText });
        controller.close();
      },
    }),
  });
}

test("a failed turn shows one inline error with Retry and no empty assistant bubble; Retry answers the same question again", async () => {
  fetchMock.mockImplementationOnce(async () => failedTurn("model_error:402"));
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  fireEvent.change(composer(), { target: { value: "Which roles fit?" } });
  fireEvent.click(sendButton());
  await screen.findByText(UNAVAILABLE_PROBLEM);
  expect(container.querySelectorAll('[data-message-role="assistant"]')).toHaveLength(0);
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  // The draft typed meanwhile is kept by Retry.
  fireEvent.change(composer(), { target: { value: "half-typed" } });
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  // The stored question is answered again by its id: no second copy, here or on the server.
  expect(bodyOf(1)).toEqual({ threadId: THREAD, kind: "retry", id: bodyOf(0).id });
  await screen.findByText("Here are two roles.", { selector: IN_TRANSCRIPT });
  expect(screen.getAllByText("Which roles fit?")).toHaveLength(1);
  expect(screen.queryByText(UNAVAILABLE_PROBLEM)).toBeNull();
  expect(composer().value).toBe("half-typed");
});

test("a 429 from the provider reads as too many requests", async () => {
  fetchMock.mockImplementationOnce(async () => failedTurn("model_error:429"));
  render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  fireEvent.change(composer(), { target: { value: "Again?" } });
  fireEvent.click(sendButton());
  await screen.findByText(RATE_LIMITED_PROBLEM);
});

test("the stream's error text maps to a fixed sentence; provider text is never shown", () => {
  expect(problemFromStreamError("model_error:401")).toBe(UNAVAILABLE_PROBLEM);
  expect(problemFromStreamError("model_error:403")).toBe(UNAVAILABLE_PROBLEM);
  expect(problemFromStreamError("model_error:503")).toBe(PROVIDER_DOWN_PROBLEM);
  expect(problemFromStreamError("model_error:400")).toBe(GENERIC_PROBLEM);
  expect(problemFromStreamError("model_error")).toBe(GENERIC_PROBLEM);
  expect(problemFromStreamError("Insufficient credits on key sk-or-v1-x")).toBe(GENERIC_PROBLEM);
  // A reply cut off at the output limit says so (lib/agent/config.ts OUTPUT_LIMIT_CODE).
  expect(problemFromStreamError("output_limit")).toBe(OUTPUT_LIMIT_PROBLEM);
  expect(OUTPUT_LIMIT_PROBLEM).toBe("The reply got too long and was cut off before it finished. Retry, or ask for less at once.");
});

test("a stored failed turn (a reload after the failure) shows no empty bubble, one interrupted line and Retry", async () => {
  const messages: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Any remote roles?" }], metadata: { status: "complete" } },
    { id: "a1", role: "assistant", parts: [], metadata: { status: "failed" } },
  ];
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
  expect(container.querySelectorAll("[data-message-role]")).toHaveLength(1);
  expect(container.querySelectorAll('[data-message-role="assistant"]')).toHaveLength(0);
  expect(screen.getByText("This reply was interrupted")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(bodyOf(0)).toEqual({ threadId: THREAD, kind: "retry", id: "u1" });
});

// Found in production (2026-12-07): a code view too long for one step was cut off inside its
// edit_workspace call. The page showed "Worked through 8 steps" with "Updated the workspace", no
// reply, no error and an unchanged workspace. This is the stream the route now sends for it
// (lib/agent/loop.ts withOutputLimitError): the unfinished call, the fixed code, then the finish.
function cutOffTurn(): Response {
  return createUIMessageStreamResponse({
    stream: new ReadableStream<UIMessageChunk>({
      start(controller) {
        controller.enqueue({ type: "start", messageId: "msg-cut" });
        controller.enqueue({ type: "start-step" });
        controller.enqueue({ type: "tool-input-start", toolCallId: "call-cut", toolName: "edit_workspace" });
        controller.enqueue({ type: "tool-input-delta", toolCallId: "call-cut", inputTextDelta: '{"ops":[{"op":"add_tab","tabId":"t","label":"Tailoring","elements":[{"type":"CodeView","id":"v","title":"T","html":"<p>long' });
        controller.enqueue({ type: "error", errorText: "output_limit" });
        controller.enqueue({ type: "finish", finishReason: "length" });
        controller.close();
      },
    }),
  });
}

test("a turn cut off at the output limit inside a tool call says so, offers Retry, and never reads as an updated workspace", async () => {
  fetchMock.mockImplementationOnce(async () => cutOffTurn());
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  fireEvent.change(composer(), { target: { value: "How should I tailor my resume?" } });
  fireEvent.click(sendButton());
  await screen.findByText(OUTPUT_LIMIT_PROBLEM);
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  // The steps row is a stopped turn's, and the call that never ran is listed as unfinished.
  const row = container.querySelector("[data-steps]");
  expect(row?.getAttribute("data-steps")).toBe("stopped");
  expect(row?.textContent).toContain("Stopped after 1 step");
  expect(row?.textContent).toContain("Did not finish: updating the workspace");
  expect(row?.textContent).not.toContain("Updated the workspace");
  expect(row?.textContent).not.toContain("Worked through");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(bodyOf(1)).toMatchObject({ threadId: THREAD, kind: "retry" });
});

test("a stored turn that was cut off inside a tool call (a reload) reads as interrupted, with the call unfinished", () => {
  const messages: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "How should I tailor my resume?" }], metadata: { status: "complete" } },
    {
      id: "a1",
      role: "assistant",
      parts: [
        { type: "step-start" },
        { type: "tool-get_resume", toolCallId: "r1", state: "output-available", input: {}, output: { status: "ok" } },
        { type: "step-start" },
        { type: "tool-edit_workspace", toolCallId: "e1", state: "input-streaming", input: { ops: [{ op: "add_tab" }] } },
      ] as UIMessage["parts"],
      metadata: { status: "failed" },
    },
  ];
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
  expect(screen.getByText("This reply was interrupted")).toBeTruthy();
  const row = container.querySelector("[data-steps]");
  expect(row?.textContent).toContain("Stopped after 2 steps");
  expect(row?.textContent).toContain("Read your résumé");
  expect(row?.textContent).toContain("Did not finish: updating the workspace");
  expect(row?.textContent).not.toContain("Updated the workspace");
});

test("a refused Retry keeps the question on screen and offers Retry again", async () => {
  fetchMock.mockImplementationOnce(async () => failedTurn("model_error:503"));
  fetchMock.mockImplementationOnce(async () => Response.json({ error: "turn_in_progress" }, { status: 409 }));
  render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  fireEvent.change(composer(), { target: { value: "Which roles fit?" } });
  fireEvent.click(sendButton());
  await screen.findByText(PROVIDER_DOWN_PROBLEM);
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByText(/A reply is still being written/);
  expect(screen.getAllByText("Which roles fit?")).toHaveLength(1);
  expect(composer().value).toBe("");
  expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
});

// The steps row and the assistant message chrome (spec 08 sections 4.2 and 7.2).
type Part = UIMessage["parts"][number];
let call = 0;
function toolPart(name: string, state = "output-available"): Part {
  call += 1;
  return { type: `tool-${name}`, toolCallId: `call-${call}`, state, input: {}, output: {} } as Part;
}
const stepsToggle = () => screen.getByRole("button", { name: /Worked through|Stopped after|Thinking|Searching/ });

test("a stored reply's tool calls fold into one steps row above the answer, with no tool lines", () => {
  const messages: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Find roles" }], metadata: { status: "complete" } },
    {
      id: "a1",
      role: "assistant",
      parts: [...Array.from({ length: 5 }, () => toolPart("search_jobs")), toolPart("get_job"), { type: "text", text: "Here they are." }],
      metadata: { status: "complete" },
    },
  ];
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
  const toggles = container.querySelectorAll("[data-steps] button[aria-expanded]");
  expect(toggles).toHaveLength(1);
  expect(toggles[0].textContent).toContain("Worked through 6 steps");
  // The row comes before every part of the answer (the role label is visually hidden),
  // and no per-call tool line is drawn beside it: the message holds the row and the text.
  const message = container.querySelector('[data-message-role="assistant"]') as HTMLElement;
  const visible = [...message.querySelectorAll("[data-steps], [data-part]")].filter((el) => el.getAttribute("data-part") !== "role" && !el.parentElement?.closest("[data-steps], [data-part]"));
  expect(visible).toHaveLength(2);
  expect(visible[0].hasAttribute("data-steps")).toBe(true);
  expect(visible[1].getAttribute("data-part")).toBe("markdown");
});

test("a text-only reply has no steps row", () => {
  const messages: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Hi" }], metadata: { status: "complete" } },
    { id: "a1", role: "assistant", parts: [{ type: "text", text: "Hello." }], metadata: { status: "complete" } },
  ];
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
  expect(container.querySelector("[data-steps]")).toBeNull();
  expect(screen.getByText("Hello.")).toBeTruthy();
});

test("ask_user's questions stay in the answer and are not counted as a step", () => {
  const ask = { type: "tool-ask_user", toolCallId: "ask-1", state: "output-available", input: { questions: [{ label: "Remote only?", options: ["Yes", "No"] }] }, output: {} } as Part;
  const messages: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Find roles" }], metadata: { status: "complete" } },
    { id: "a1", role: "assistant", parts: [toolPart("search_jobs"), ask], metadata: { status: "complete" } },
  ];
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
  expect(stepsToggle().textContent).toContain("Worked through 1 step");
  expect(container.querySelector('[data-part="questions"]')?.textContent).toBe("Remote only? (Yes, No)");
});

test("a stored failed reply with two steps reads Stopped after 2 steps", () => {
  const messages: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Find roles" }], metadata: { status: "complete" } },
    { id: "a1", role: "assistant", parts: [toolPart("search_jobs"), toolPart("get_job")], metadata: { status: "failed" } },
  ];
  render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
  expect(stepsToggle().textContent).toContain("Stopped after 2 steps");
  expect(screen.getByText("This reply was interrupted")).toBeTruthy();
});

test("a stored reply still pending inside 300 s (a reload mid-turn) reads as still working, not done (polish M8)", () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  try {
    vi.setSystemTime(new Date("2026-11-25T12:00:00Z"));
    const messages: UIMessage[] = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Find roles" }], metadata: { status: "complete" } },
      { id: "a1", role: "assistant", parts: [toolPart("search_jobs")], metadata: { status: "pending", createdAt: "2026-11-25T11:59:00Z" } },
    ];
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
    const toggle = screen.getByRole("button", { name: STEPS_PENDING_LABEL });
    expect(screen.queryByText(/Worked through/)).toBeNull();
    const row = container.querySelector("[data-steps]");
    expect(row?.getAttribute("data-steps")).toBe("pending");
    expect(row?.getAttribute("data-steps")).not.toBe("done");
    // No check mark, and no spinner or timer: this page is not following the run.
    expect(toggle.querySelector("[data-steps-icon]")?.getAttribute("data-steps-icon")).not.toBe("check");
    expect(container.querySelector('[data-steps-part="spinner"]')).toBeNull();
    expect(container.querySelector('[data-steps-part="timer"]')).toBeNull();
    expect(screen.queryByText("This reply was interrupted")).toBeNull();
    // Past the stale-turn window the same reply reads as stopped.
    act(() => vi.advanceTimersByTime(300_000));
    expect(stepsToggle().textContent).toContain("Stopped after 1 step");
  } finally {
    vi.useRealTimers();
  }
});

test("a stored pending reply with no steps yet still shows the pending row (polish M8)", () => {
  const fresh = new Date(Date.now() - 10_000).toISOString();
  const messages: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "hi" }], metadata: { status: "complete" } },
    { id: "a1", role: "assistant", parts: [], metadata: { status: "pending", createdAt: fresh } },
  ];
  render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
  expect(screen.getByRole("button", { name: STEPS_PENDING_LABEL })).toBeTruthy();
});

test("a clock tick does not summarise the stored replies' steps again (polish M9)", () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  try {
    vi.setSystemTime(new Date("2026-11-25T12:00:00Z"));
    const messages: UIMessage[] = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Find roles" }], metadata: { status: "complete" } },
      { id: "a1", role: "assistant", parts: [toolPart("search_jobs"), { type: "text", text: "One." }], metadata: { status: "complete" } },
      { id: "u2", role: "user", parts: [{ type: "text", text: "More" }], metadata: { status: "complete" } },
      { id: "a2", role: "assistant", parts: [toolPart("get_job"), { type: "text", text: "Two." }], metadata: { status: "complete" } },
    ];
    render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
    const summarize = vi.mocked(summarizeSteps);
    summarize.mockClear();
    // Several ticks of the stale-turn clock re-render the page with a new time.
    act(() => vi.advanceTimersByTime(60_000));
    expect(summarize).not.toHaveBeenCalled();
    expect(screen.getAllByRole("button", { name: /Worked through 1 step/ })).toHaveLength(2);
  } finally {
    vi.useRealTimers();
  }
});

test("while a turn waits for its first part, a provisional reply holds the working row and its timer", () => {
  const messages: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Find roles" }], metadata: { status: "complete" } },
  ];
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} fixture={{ working: { elapsedMs: 65_000 } }} />);
  const provisional = container.querySelectorAll('[data-message-role="assistant"]');
  expect(provisional).toHaveLength(1);
  expect(provisional[0].textContent).toContain("Thinking");
  expect(container.querySelector('[data-steps-part="timer"]')?.textContent).toBe("1:05");
  // The row replaces the old dashed waiting line: nothing else in the chat says "Thinking".
  expect(screen.getAllByText(/Thinking/)).toHaveLength(1);
});

test("the working row names the running step of the last reply", () => {
  const messages: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Find roles" }], metadata: { status: "complete" } },
    { id: "a1", role: "assistant", parts: [toolPart("search_jobs", "input-available")], metadata: { status: "pending" } },
  ];
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} fixture={{ working: { elapsedMs: 5_000 } }} />);
  expect(container.querySelectorAll('[data-message-role="assistant"]')).toHaveLength(1);
  expect(stepsToggle().textContent).toContain("Searching your reviewed jobs");
  expect(container.querySelector('[data-steps-part="timer"]')?.textContent).toBe("0:05");
});

test("a live send shows the provisional working row until the reply arrives, then the reply alone", async () => {
  let release: () => void = () => {};
  fetchMock.mockImplementation(async () =>
    createUIMessageStreamResponse({
      stream: new ReadableStream<UIMessageChunk>({
        start(controller) {
          release = () => {
            controller.enqueue({ type: "start", messageId: "msg-reply" });
            controller.enqueue({ type: "text-start", id: "t1" });
            controller.enqueue({ type: "text-delta", id: "t1", delta: "Done." });
            controller.enqueue({ type: "text-end", id: "t1" });
            controller.enqueue({ type: "finish" });
            controller.close();
          };
        },
      }),
    }),
  );
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  fireEvent.change(composer(), { target: { value: "Go" } });
  fireEvent.click(sendButton());
  await waitFor(() => expect(container.querySelector("[data-steps] button[aria-expanded]")?.textContent).toContain("Thinking"));
  expect(container.querySelector('[data-steps-part="timer"]')?.textContent).toMatch(/^0:0\d$/);
  act(() => release());
  await screen.findByText("Done.", { selector: IN_TRANSCRIPT });
  await waitFor(() => expect(container.querySelector("[data-steps]")).toBeNull());
  expect(container.querySelectorAll('[data-message-role="assistant"]')).toHaveLength(1);
});

test("a click opens the steps panel and it stays open across a re-render", () => {
  const messages: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Find roles" }], metadata: { status: "complete" } },
    { id: "a1", role: "assistant", parts: [toolPart("search_jobs"), toolPart("search_jobs"), { type: "text", text: "Two." }], metadata: { status: "complete" } },
  ];
  const props = { threadId: THREAD, initialMessages: messages, notice: null };
  const { container, rerender } = render(<AgentChat {...props} />);
  const panel = () => container.querySelector('[data-steps-part="panel"]') as HTMLElement;
  expect(panel().hidden).toBe(true);
  fireEvent.click(stepsToggle());
  expect(panel().hidden).toBe(false);
  expect(panel().textContent).toContain("Searched your reviewed jobs (2 times)");
  rerender(<AgentChat {...props} title="Renamed" />);
  expect(panel().hidden).toBe(false);
  expect(stepsToggle().getAttribute("aria-expanded")).toBe("true");
});

test("the fixture seam can open one message's steps on load", () => {
  const messages: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Find roles" }], metadata: { status: "complete" } },
    { id: "a1", role: "assistant", parts: [toolPart("search_jobs"), { type: "text", text: "One." }], metadata: { status: "complete" } },
  ];
  render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} fixture={{ openStepsFor: "a1" }} />);
  expect(stepsToggle().getAttribute("aria-expanded")).toBe("true");
});

test("a failed reply with no parts renders no list item", () => {
  const messages: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Find roles" }], metadata: { status: "complete" } },
    { id: "a1", role: "assistant", parts: [], metadata: { status: "failed" } },
  ];
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
  expect(container.querySelectorAll('[data-agent="transcript"] [data-message-id]')).toHaveLength(1);
  expect(container.querySelector("[data-steps]")).toBeNull();
});

function toolThenError(): Response {
  return createUIMessageStreamResponse({
    stream: new ReadableStream<UIMessageChunk>({
      start(controller) {
        controller.enqueue({ type: "start", messageId: "msg-tool-failed" });
        controller.enqueue({ type: "start-step" });
        controller.enqueue({ type: "tool-input-available", toolCallId: "t-1", toolName: "search_jobs", input: { query: "ml" } });
        controller.enqueue({ type: "error", errorText: "model_error:503" });
        controller.close();
      },
    }),
  });
}

test("a turn that fails after a tool call reads Stopped after 1 step, with no spinner left running", async () => {
  fetchMock.mockImplementationOnce(async () => toolThenError());
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  fireEvent.change(composer(), { target: { value: "Find ML roles" } });
  fireEvent.click(sendButton());
  await screen.findByText(PROVIDER_DOWN_PROBLEM);
  await waitFor(() => expect(stepsToggle().textContent).toContain("Stopped after 1 step"));
  fireEvent.click(stepsToggle());
  // The search never got its result, so it is not listed as a finished search.
  expect(container.querySelector('[data-steps-part="panel"]')?.textContent).toContain("Did not finish: searching your reviewed jobs");
  expect(container.querySelector('[data-steps-part="panel"]')?.textContent).not.toContain("Searched your reviewed jobs");
  expect(container.querySelector('[data-steps-part="spinner"]')).toBeNull();
});

test("the failed reply stays stopped after the next turn answers", async () => {
  fetchMock.mockImplementationOnce(async () => toolThenError());
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  fireEvent.change(composer(), { target: { value: "Find ML roles" } });
  fireEvent.click(sendButton());
  await screen.findByText(PROVIDER_DOWN_PROBLEM);
  fireEvent.change(composer(), { target: { value: "Something else" } });
  fireEvent.click(sendButton());
  await screen.findByText("Here are two roles.", { selector: IN_TRANSCRIPT });
  await waitFor(() => expect(container.querySelector('[data-steps="working"]')).toBeNull());
  expect(container.querySelectorAll("[data-steps]")).toHaveLength(1);
  expect(stepsToggle().textContent).toContain("Stopped after 1 step");
});

test("a refused send leaves the earlier finished reply reading done", async () => {
  fetchMock.mockImplementationOnce(async () => Response.json({ error: "turn_in_progress" }, { status: 409 }));
  const messages: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Find roles" }], metadata: { status: "complete" } },
    { id: "a1", role: "assistant", parts: [toolPart("search_jobs"), { type: "text", text: "One." }], metadata: { status: "complete" } },
  ];
  render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
  fireEvent.change(composer(), { target: { value: "Again" } });
  fireEvent.click(sendButton());
  await screen.findByText(/A reply is still being written/);
  expect(stepsToggle().textContent).toContain("Worked through 1 step");
});

test("a successful Retry of a failed reply reads done, though the server reuses the reply's id", async () => {
  fetchMock.mockImplementationOnce(async () => toolThenError());
  fetchMock.mockImplementationOnce(async () =>
    createUIMessageStreamResponse({
      stream: new ReadableStream<UIMessageChunk>({
        start(controller) {
          // The retried reply streams in under the failed reply's id (lib/agent/loop.ts).
          controller.enqueue({ type: "start", messageId: "msg-tool-failed" });
          controller.enqueue({ type: "start-step" });
          controller.enqueue({ type: "tool-input-available", toolCallId: "t-2", toolName: "search_jobs", input: { query: "ml" } });
          controller.enqueue({ type: "tool-output-available", toolCallId: "t-2", output: { jobs: [] } });
          controller.enqueue({ type: "finish-step" });
          controller.enqueue({ type: "start-step" });
          controller.enqueue({ type: "text-start", id: "t1" });
          controller.enqueue({ type: "text-delta", id: "t1", delta: "Found them." });
          controller.enqueue({ type: "text-end", id: "t1" });
          controller.enqueue({ type: "finish-step" });
          controller.enqueue({ type: "finish" });
          controller.close();
        },
      }),
    }),
  );
  const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
  fireEvent.change(composer(), { target: { value: "Find ML roles" } });
  fireEvent.click(sendButton());
  await screen.findByText(PROVIDER_DOWN_PROBLEM);
  await waitFor(() => expect(stepsToggle().textContent).toContain("Stopped after 1 step"));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByText("Found them.", { selector: IN_TRANSCRIPT });
  await waitFor(() => expect(container.querySelector('[data-steps="working"]')).toBeNull());
  expect(container.querySelectorAll("[data-steps]")).toHaveLength(1);
  expect(stepsToggle().textContent).toContain("Worked through 1 step");
});


// Plan Task 1.5 (spec 10 S9.1, S10.1, S11): a present part no longer draws its view in the
// transcript. It leaves a one-line receipt; the views live in the workspace pane beside the chat.
const V1 = "aaaaaaaa-0000-4000-8000-0000000000a1";
const V2 = "aaaaaaaa-0000-4000-8000-0000000000a2";
const V3 = "aaaaaaaa-0000-4000-8000-0000000000a3";

function hostSurface(id: string, title: string, supersedes: string | null = null): HostSurface {
  return {
    id,
    threadId: THREAD,
    supersedes,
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

const chainOf = (surface: HostSurface, memberIds: string[] = [surface.id]): HostChain => ({ chainId: memberIds[0], memberIds, surface });
/** The page's server load for these chains: their projected workspace and no memo. */
const wsOf = (chains: HostChain[]): WorkspaceLoad => ({ workspace: projectLegacyWorkspace(chains, { codeViewsEnabled: true }), memo: null });

function presentPart(surfaceId: string | null, state = "output-available", output?: unknown): Part {
  call += 1;
  return {
    type: "tool-present",
    toolCallId: `call-${call}`,
    state,
    input: { payload: {} },
    ...(state === "output-available" ? { output: output ?? { surfaceId, variant: 1, outcome: "valid" } } : {}),
  } as Part;
}

const text = (t: string): Part => ({ type: "text", text: t });
const reply = (id: string, parts: Part[], status: "complete" | "failed" = "complete"): UIMessage => ({ id, role: "assistant", parts, metadata: { status } });
const ask = (id: string, t: string): UIMessage => ({ id, role: "user", parts: [text(t)], metadata: { status: "complete" } });

/** A reply that presents one surface, then says a sentence. */
function presentReply(messageId: string, surfaceId: string): Response {
  return createUIMessageStreamResponse({
    stream: new ReadableStream<UIMessageChunk>({
      start(controller) {
        controller.enqueue({ type: "start", messageId });
        controller.enqueue({ type: "start-step" });
        controller.enqueue({ type: "tool-input-available", toolCallId: `p-${messageId}`, toolName: "present", input: { payload: {} } });
        controller.enqueue({ type: "tool-output-available", toolCallId: `p-${messageId}`, output: { surfaceId, variant: 1, outcome: "valid" } });
        controller.enqueue({ type: "finish-step" });
        controller.enqueue({ type: "text-start", id: "t" });
        controller.enqueue({ type: "text-delta", id: "t", delta: "Done." });
        controller.enqueue({ type: "text-end", id: "t" });
        controller.enqueue({ type: "finish" });
        controller.close();
      },
    }),
  });
}
const sendText = (t: string) => {
  fireEvent.change(composer(), { target: { value: t } });
  fireEvent.click(sendButton());
};
const aside = (c: HTMLElement) => c.querySelector<HTMLElement>('aside[data-agent="workspace"]');
const activePanel = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[role="tabpanel"]')].find((p) => !p.hidden) ?? null;

describe("receipts and the workspace pane", () => {
  beforeEach(() => {
    actions.loadWorkspaceAction.mockReset().mockResolvedValue({ workspace: null, memo: null });
    actions.describeApprovalAction.mockReset();
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  });

  test("a stored present part renders no view in the transcript, only a receipt; Show selects its tab", () => {
    const messages = [ask("u1", "Show me"), reply("a1", [text("Here they are."), presentPart(V1)]), ask("u2", "Another"), reply("a2", [presentPart(V2)])];
    const { container } = render(
      <AgentChat threadId={THREAD} initialMessages={messages} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "Top matches")), chainOf(hostSurface(V2, "Pipeline"))])} />,
    );
    const transcript = container.querySelector('[data-agent="transcript"]')!;
    expect(transcript.querySelector("[data-view]")).toBeNull();
    const receipt = screen.getByText(RECEIPT_SHOWED("Top matches"));
    expect(receipt.closest("[data-message-id]")?.textContent).toContain("Here they are.");
    expect(screen.getByText(RECEIPT_SHOWED("Pipeline"))).toBeTruthy();
    // The pane opened on the newest tab.
    expect(screen.getByRole("tab", { name: "Pipeline" }).getAttribute("aria-selected")).toBe("true");
    const show = receipt.closest("[data-receipt]")!.querySelector("button")!;
    expect(show.textContent).toBe(RECEIPT_SHOW);
    fireEvent.click(show);
    expect(screen.getByRole("tab", { name: "Top matches" }).getAttribute("aria-selected")).toBe("true");
    expect(activePanel(container)?.textContent).toContain("Top matches body");
  });

  test("a receipt for an older row of a chain names the chain's tab", () => {
    const messages = [ask("u1", "Show me"), reply("a1", [presentPart(V1)]), ask("u2", "Change it"), reply("a2", [presentPart(V2)])];
    render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} workspace={wsOf([chainOf(hostSurface(V2, "Updated view", V1), [V1, V2])])} />);
    expect(screen.getAllByText(RECEIPT_SHOWED("Updated view"))).toHaveLength(2);
  });

  test("a present part whose surface is not in the workspace says it showed a view, with no button", () => {
    const messages = [ask("u1", "Show me"), reply("a1", [text("Here."), presentPart(V3)])];
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
    const receipt = screen.getByText(RECEIPT_SHOWED_GONE).closest("[data-receipt]")!;
    expect(receipt.querySelector("button")).toBeNull();
    expect(aside(container)).toBeNull();
    expect(container.querySelector('[data-agent="conversation"]')?.hasAttribute("data-workspace-open")).toBe(false);
  });

  test("a message's parts render text, receipt, text, receipt in stored order", () => {
    const messages = [ask("u1", "Compare"), reply("a1", [text("First paragraph."), presentPart(V1), text("Second paragraph."), presentPart(V2)])];
    const { container } = render(
      <AgentChat threadId={THREAD} initialMessages={messages} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "View A")), chainOf(hostSurface(V2, "View B"))])} />,
    );
    const li = container.querySelectorAll('[data-agent="transcript"] [data-message-id]')[1];
    const order = [...li.querySelectorAll('[data-part="markdown"], [data-receipt]')].map((el) => (el.hasAttribute("data-receipt") ? el.querySelector('[data-receipt-part="text"]')?.textContent : el.textContent));
    expect(order).toEqual(["First paragraph.", RECEIPT_SHOWED("View A"), "Second paragraph.", RECEIPT_SHOWED("View B")]);
  });

  test("the DOM contract: toolbar, pane switch, panes holding the chat and the workspace, and the dock outside the panes", () => {
    const messages = [ask("u1", "Show me"), reply("a1", [presentPart(V1)])];
    const { container } = render(<AgentChat threadId={THREAD} title="A thread" initialMessages={messages} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "View A"))])} />);
    const root = container.querySelector<HTMLElement>('[data-agent="conversation"]')!;
    expect(root.dataset.workspaceOpen).toBe("true");
    expect(root.dataset.pane).toBe("chat");
    const children = [...root.children].map((el) => el.getAttribute("data-agent"));
    expect(children).toEqual(["toolbar", "pane-switch", "panes", "dock"]);
    const panes = root.querySelector('[data-agent="panes"]')!;
    expect(panes.querySelector(':scope > section[data-agent="chat"][aria-label="Conversation"]')).not.toBeNull();
    expect(panes.querySelector(':scope > aside[data-agent="workspace"][aria-label="Workspace"]')).not.toBeNull();
    const dock = root.querySelector('[data-agent="dock"]')!;
    expect(panes.contains(dock)).toBe(false);
    expect(dock.contains(composer())).toBe(true);
    const panel = activePanel(container)!;
    expect(panel.dataset.tabId).toBe(wsOf([chainOf(hostSurface(V1, "View A"))]).workspace!.tabs[0].id);
    expect(panel.querySelector("[data-workspace-element][data-element-id] [data-view]")).not.toBeNull();
  });

  test("Hide hides the pane and the toolbar offers Show workspace, which brings back the same nodes", () => {
    const messages = [ask("u1", "Show me"), reply("a1", [presentPart(V1)])];
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "View A"))])} />);
    const element = container.querySelector("[data-workspace-element]")!;
    expect(screen.queryByRole("button", { name: SHOW_WORKSPACE })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: HIDE_WORKSPACE }));
    expect(aside(container)!.hidden).toBe(true);
    expect(container.querySelector('[data-agent="conversation"]')?.hasAttribute("data-workspace-open")).toBe(false);
    // With no title the toolbar still renders, for the button.
    const show = screen.getByRole("button", { name: SHOW_WORKSPACE });
    expect(show.closest('[data-agent="toolbar"]')).not.toBeNull();
    fireEvent.click(show);
    expect(aside(container)!.hidden).toBe(false);
    expect(container.querySelector("[data-workspace-element]")).toBe(element);
    expect(screen.queryByRole("button", { name: SHOW_WORKSPACE })).toBeNull();
  });

  test("focus is never dropped by Hide or Show workspace: Hide moves it to Show workspace, Show moves it into the pane", () => {
    const messages = [ask("u1", "Show me"), reply("a1", [presentPart(V1)])];
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "View A"))])} />);
    const hide = screen.getByRole("button", { name: HIDE_WORKSPACE });
    hide.focus();
    fireEvent.click(hide);
    const show = screen.getByRole("button", { name: SHOW_WORKSPACE });
    expect(document.activeElement).toBe(show);
    fireEvent.click(show);
    expect(aside(container)!.contains(document.activeElement)).toBe(true);
  });

  test("below 1100px the pane switch scrolls the real track to the real pane, both ways (B1: the hook named renamed classes)", () => {
    const messages = [ask("u1", "Show me"), reply("a1", [presentPart(V1)])];
    const scrolled: { track: Element; left: number }[] = [];
    const original = HTMLElement.prototype.scrollTo;
    HTMLElement.prototype.scrollTo = function (this: HTMLElement, arg?: ScrollToOptions | number) {
      scrolled.push({ track: this, left: typeof arg === "object" ? (arg.left ?? -1) : -1 });
    } as typeof HTMLElement.prototype.scrollTo;
    const rect = (left: number) => ({ left, right: left + 390, top: 0, bottom: 800, width: 390, height: 800, x: left, y: 0, toJSON() {} }) as DOMRect;
    try {
      const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "View A"))])} fixture={{ splitViewport: false }} />);
      const track = container.querySelector<HTMLElement>('[data-agent="panes"]')!;
      // Lay the two panes side by side, as the swipe track does: the chat at 0, the workspace at 390.
      track.querySelector<HTMLElement>('[data-agent="chat"]')!.getBoundingClientRect = () => rect(0);
      aside(container)!.getBoundingClientRect = () => rect(390);
      track.getBoundingClientRect = () => rect(0);
      scrolled.length = 0;
      fireEvent.click(screen.getByRole("radio", { name: /^Workspace/ }));
      expect(scrolled.filter((s) => s.track === track).map((s) => s.left), "Workspace scrolls the track to the workspace").toEqual([390]);
      scrolled.length = 0;
      aside(container)!.getBoundingClientRect = () => rect(0);
      track.querySelector<HTMLElement>('[data-agent="chat"]')!.getBoundingClientRect = () => rect(-390);
      fireEvent.click(screen.getByRole("radio", { name: /^Chat/ }));
      expect(scrolled.filter((s) => s.track === track).map((s) => s.left), "Chat scrolls the track back to the chat").toEqual([-390]);
    } finally {
      HTMLElement.prototype.scrollTo = original;
    }
  });

  test("a change elsewhere never takes focus from a control the user is on", () => {
    const messages = [ask("u1", "Show me"), reply("a1", [presentPart(V1)])];
    render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "View A"))])} />);
    const field = composer();
    field.focus();
    // A receipt's Show is pressed with the pointer while focus stays in the field (no focus move on press).
    fireEvent.click(screen.getByRole("button", { name: HIDE_WORKSPACE }));
    field.focus();
    fireEvent.click(screen.getByRole("button", { name: RECEIPT_SHOW }));
    expect(document.activeElement).toBe(field);
  });

  test("a receipt's Show also brings back a hidden pane", () => {
    const messages = [ask("u1", "Show me"), reply("a1", [presentPart(V1)])];
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "View A"))])} />);
    fireEvent.click(screen.getByRole("button", { name: HIDE_WORKSPACE }));
    fireEvent.click(screen.getByRole("button", { name: RECEIPT_SHOW }));
    expect(aside(container)!.hidden).toBe(false);
  });

  test("with no workspace the conversation is the single column: no pane, no open mark", () => {
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={[ask("u1", "Hello"), reply("a1", [text("Hi.")])]} notice={null} />);
    expect(aside(container)).toBeNull();
    const root = container.querySelector<HTMLElement>('[data-agent="conversation"]')!;
    expect(root.hasAttribute("data-workspace-open")).toBe(false);
    expect(root.hasAttribute("data-pane")).toBe(false);
  });

  test("a present part still being written shows nothing in the chat; the pane opens for its preview and says it is updating", () => {
    const messages = [ask("u1", "Show me"), reply("a1", [text("Before."), presentPart(null, "input-available"), text("After.")])];
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} fixture={{ working: { elapsedMs: 0 } }} />);
    const transcript = container.querySelector('[data-agent="transcript"]')!;
    expect(transcript.querySelector("[data-preview-kind], [data-receipt]")).toBeNull();
    expect(container.querySelector('[data-agent="conversation"]')?.getAttribute("data-workspace-open")).toBe("true");
    expect(aside(container)?.querySelector("[data-preview-kind]")?.textContent).toContain("Building view…");
    expect(aside(container)?.querySelector('[data-workspace-part="header"]')?.textContent).toContain(WORKSPACE_UPDATING);
    expect(actions.loadWorkspaceAction).not.toHaveBeenCalled();
  });

  test("streaming present_visual shows the visual preview skeleton with its streamed title in the pane", () => {
    const visualPart = { type: "tool-present_visual" as const, toolCallId: "pv-1", state: "input-streaming" as const, input: { payload: { variant: 3, title: "Career Pivot Map" } } };
    const messages = [ask("u1", "Show me"), reply("a1", [visualPart as never])];
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} fixture={{ working: { elapsedMs: 0 } }} />);
    expect(aside(container)?.querySelector("[data-preview-kind='visual']")).not.toBeNull();
    expect(screen.getByText("Career Pivot Map")).toBeTruthy();
  });

  test("an invalid or limit result shows nothing", () => {
    const messages = [
      ask("u2", "Again"),
      reply("a2", [text("Tried."), presentPart(null, "output-available", { variant: 2, outcome: "invalid", errors: ["bad"] })]),
      ask("u3", "More"),
      reply("a3", [text("Full."), presentPart(null, "output-available", { variant: 1, outcome: "limit", errors: ["This turn already has 3 views. Finish the answer in text."] })]),
    ];
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
    expect(container.querySelector("[data-receipt]")).toBeNull();
    expect(aside(container)).toBeNull();
  });

  test("a building part in a reply that is not working shows nothing anywhere", () => {
    const messages = [ask("u1", "Show me"), reply("a1", [text("Cut off."), presentPart(null, "input-available")]), ask("u2", "Again"), reply("a2", [text("Working.")])];
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} fixture={{ working: { elapsedMs: 0 } }} />);
    expect(container.querySelector("[data-preview-kind]")).toBeNull();
    expect(aside(container)).toBeNull();
  });

  test("a stored failed reply that died mid-present shows no preview, only the interruption (Important 2)", () => {
    const messages = [ask("u1", "Show me"), reply("a1", [text("Starting."), presentPart(null, "input-available")], "failed")];
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
    expect(container.querySelector("[data-preview-kind]")).toBeNull();
    expect(screen.getByText("This reply was interrupted")).toBeTruthy();
    expect(stepsToggle().textContent).toContain("Stopped");
  });

  test("a stream error after present's input arrived leaves no preview (Important 2)", async () => {
    let stream: ReadableStreamDefaultController<UIMessageChunk> | null = null;
    fetchMock.mockImplementationOnce(async () => createUIMessageStreamResponse({ stream: new ReadableStream<UIMessageChunk>({ start: (c) => void (stream = c) }) }));
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
    sendText("Show me");
    await waitFor(() => expect(stream).not.toBeNull());
    const enqueue = (chunk: UIMessageChunk) => act(async () => stream!.enqueue(chunk));
    await enqueue({ type: "start", messageId: "msg-mid-present" });
    await enqueue({ type: "start-step" });
    await enqueue({ type: "text-start", id: "t1" });
    await enqueue({ type: "text-delta", id: "t1", delta: "Building it." });
    await enqueue({ type: "text-end", id: "t1" });
    await enqueue({ type: "tool-input-available", toolCallId: "p-1", toolName: "present", input: { payload: {} } });
    // The half-written view is on screen as a preview, and the turn has not ended: nothing was read.
    await waitFor(() => expect(aside(container)?.querySelector("[data-preview-kind]")).not.toBeNull());
    expect(actions.loadWorkspaceAction).not.toHaveBeenCalled();
    await enqueue({ type: "error", errorText: "model_error:503" });
    await screen.findByText(PROVIDER_DOWN_PROBLEM);
    await waitFor(() => expect(stepsToggle().textContent).toContain("Stopped"));
    expect(screen.getByText("Building it.")).toBeTruthy();
    expect(container.querySelector("[data-preview-kind]")).toBeNull();
    // Only the failed turn's own end reads the workspace; the half-written view caused no read of its own.
    await waitFor(() => expect(actions.loadWorkspaceAction).toHaveBeenCalledTimes(1));
    await act(async () => void (await Promise.resolve()));
    expect(actions.loadWorkspaceAction).toHaveBeenCalledTimes(1);
  });

  test("a stored failed reply whose view was stored keeps its receipt, with Stopped after 1 step (Review Focus 1)", () => {
    const messages = [ask("u1", "Show me"), reply("a1", [text("Here is the start."), presentPart(V1)], "failed")];
    render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "Kept view"))])} />);
    expect(screen.getByText(RECEIPT_SHOWED("Kept view"))).toBeTruthy();
    expect(stepsToggle().textContent).toContain("Stopped after 1 step");
    expect(screen.getByText("This reply was interrupted")).toBeTruthy();
  });

  test("a present result in the session reloads the workspace, which then shows the new tab", async () => {
    actions.loadWorkspaceAction.mockResolvedValue(wsOf([chainOf(hostSurface(V1, "View A")), chainOf(hostSurface(V2, "New view"))]));
    fetchMock.mockImplementationOnce(async () => presentReply("a2", V2));
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={[ask("u1", "Show me"), reply("a1", [presentPart(V1)])]} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "View A"))])} />);
    sendText("Another one");
    await screen.findByText(RECEIPT_SHOWED("New view"));
    expect(actions.loadWorkspaceAction).toHaveBeenCalledWith(THREAD);
    expect(screen.getByRole("tab", { name: "New view" }).getAttribute("aria-selected")).toBe("true");
    expect(activePanel(container)?.querySelector('[data-workspace-element][data-updated="true"]')).not.toBeNull();
    expect(container.querySelector('[data-agent="transcript"] [data-view]')).toBeNull();
  });

  test("Review Focus 1: a failed reload shows the load line and keeps the old tab; Retry loads it, and the receipt's Show then selects the new tab", async () => {
    actions.loadWorkspaceAction
      .mockRejectedValueOnce(new Error("offline"))
      // The turn's end reads again because the covering read failed (Task 2.5 fix round); the server is still down.
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(wsOf([chainOf(hostSurface(V1, "View A")), chainOf(hostSurface(V2, "New view"))]));
    fetchMock.mockImplementationOnce(async () => presentReply("a2", V2));
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={[ask("u1", "Show me"), reply("a1", [presentPart(V1)])]} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "View A"))])} />);
    sendText("Another one");
    await screen.findByText(WORKSPACE_LOAD_FAILED);
    await waitFor(() => expect(actions.loadWorkspaceAction).toHaveBeenCalledTimes(2));
    expect(aside(container)?.querySelector('[data-workspace-part="header"]')?.textContent).toContain(WORKSPACE_LOAD_FAILED);
    expect(activePanel(container)?.textContent).toContain("View A body");
    // Not yet a tab: the new receipt has no button.
    expect(screen.getByText(RECEIPT_SHOWED_GONE).closest("[data-receipt]")?.querySelector("button")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: WORKSPACE_RETRY }));
    await screen.findByRole("tab", { name: "New view" });
    expect(screen.queryByText(WORKSPACE_LOAD_FAILED)).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "View A" }));
    const receipt = screen.getByText(RECEIPT_SHOWED("New view")).closest("[data-receipt]")!;
    fireEvent.click(receipt.querySelector("button")!);
    expect(screen.getByRole("tab", { name: "New view" }).getAttribute("aria-selected")).toBe("true");
    expect(activePanel(container)?.textContent).toContain("New view body");
  });

  test("on a thread with no workspace yet, a failed reload after the first view keeps the pane with the failure and Retry (review fix 1)", async () => {
    let reject: (e: Error) => void = () => {};
    actions.loadWorkspaceAction
      .mockImplementationOnce(() => new Promise((_, rej) => (reject = rej)))
      // The turn's end reads again because the covering read failed; the server is still down.
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(wsOf([chainOf(hostSurface(V1, "First view"))]));
    fetchMock.mockImplementationOnce(async () => presentReply("a1", V1));
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={{ workspace: null, memo: null }} />);
    sendText("Show me");
    await screen.findByText(RECEIPT_SHOWED_GONE);
    // The preview has ended and the reload is still in flight: the pane stays.
    await waitFor(() => expect(actions.loadWorkspaceAction).toHaveBeenCalledTimes(1));
    expect(aside(container)).not.toBeNull();
    expect(container.querySelector('[data-agent="conversation"]')?.getAttribute("data-workspace-open")).toBe("true");
    await act(async () => reject(new Error("offline")));
    await waitFor(() => expect(actions.loadWorkspaceAction).toHaveBeenCalledTimes(2));
    expect(aside(container)?.querySelector('[data-workspace-part="header"]')?.textContent).toContain(WORKSPACE_LOAD_FAILED);
    fireEvent.click(screen.getByRole("button", { name: WORKSPACE_RETRY }));
    await screen.findByText(RECEIPT_SHOWED("First view"));
    expect(screen.queryByText(WORKSPACE_LOAD_FAILED)).toBeNull();
    expect(activePanel(container)?.textContent).toContain("First view body");
  });

  test("F2: a failed initial read shows the pane with the load failure and Retry, not a thread with no views", async () => {
    let reject: (e: Error) => void = () => {};
    actions.loadWorkspaceAction
      .mockImplementationOnce(() => new Promise((_, rej) => (reject = rej)))
      .mockResolvedValueOnce(wsOf([chainOf(hostSurface(V1, "Top matches"))]));
    const messages = [ask("u1", "Show me"), reply("a1", [presentPart(V1)])];
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} workspace={{ workspace: null, memo: null, failed: true }} />);
    // From the first render: the pane is there and says the load failed, with Retry.
    expect(aside(container)?.querySelector('[data-workspace-part="header"]')?.textContent).toContain(WORKSPACE_LOAD_FAILED);
    expect(screen.getByRole("button", { name: WORKSPACE_RETRY })).toBeTruthy();
    expect(container.querySelector('[data-agent="conversation"]')?.getAttribute("data-workspace-open")).toBe("true");
    // It tried once more by itself; that try fails too.
    expect(actions.loadWorkspaceAction).toHaveBeenCalledTimes(1);
    await act(async () => reject(new Error("offline")));
    expect(screen.getByText(WORKSPACE_LOAD_FAILED)).toBeTruthy();
    expect(screen.getByText(RECEIPT_SHOWED_GONE).closest("[data-receipt]")?.querySelector("button")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: WORKSPACE_RETRY }));
    const receipt = (await screen.findByText(RECEIPT_SHOWED("Top matches"))).closest("[data-receipt]")!;
    expect(receipt.querySelector("button")?.textContent).toBe(RECEIPT_SHOW);
    expect(screen.queryByText(WORKSPACE_LOAD_FAILED)).toBeNull();
    expect(activePanel(container)?.textContent).toContain("Top matches body");
  });

  test("F2: when the server has recovered, the automatic retry brings the stored views back", async () => {
    actions.loadWorkspaceAction.mockResolvedValueOnce(wsOf([chainOf(hostSurface(V1, "Top matches"))]));
    const messages = [ask("u1", "Show me"), reply("a1", [presentPart(V1)])];
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} workspace={{ workspace: null, memo: null, failed: true }} />);
    await screen.findByText(RECEIPT_SHOWED("Top matches"));
    expect(actions.loadWorkspaceAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(WORKSPACE_LOAD_FAILED)).toBeNull();
    expect(activePanel(container)?.textContent).toContain("Top matches body");
  });

  // The turn's end is one of the reloads the page runs with no press of the user's (focus and prep
  // tracking are the others; useWorkspace.test.tsx covers focus). The draft is typed while the turn
  // streams, so it is on screen, unsent, when the reload answers.
  test("a turn-end reload answered null (a signed-out caller) keeps the workspace and the unsent draft, shows the load line, and navigates nowhere", async () => {
    router.push.mockClear();
    router.replace.mockClear();
    router.refresh.mockClear();
    const href = window.location.href;
    actions.loadWorkspaceAction.mockResolvedValue(null);
    let stream: ReadableStreamDefaultController<UIMessageChunk> | null = null;
    fetchMock.mockImplementationOnce(async () => createUIMessageStreamResponse({ stream: new ReadableStream<UIMessageChunk>({ start: (c) => void (stream = c) }) }));
    const messages = [ask("u1", "Show me"), reply("a1", [presentPart(V1)])];
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "Top matches"))])} />);
    sendText("Anything new?");
    await waitFor(() => expect(stream).not.toBeNull());
    fireEvent.change(composer(), { target: { value: "Half a question I have not sent" } });
    await act(async () => {
      stream!.enqueue({ type: "start", messageId: "msg-signed-out" });
      stream!.enqueue({ type: "text-start", id: "t1" });
      stream!.enqueue({ type: "text-delta", id: "t1", delta: "Nothing new." });
      stream!.enqueue({ type: "text-end", id: "t1" });
      stream!.enqueue({ type: "finish" });
      stream!.close();
    });
    await waitFor(() => expect(actions.loadWorkspaceAction).toHaveBeenCalledWith(THREAD));
    await waitFor(() => expect(aside(container)?.querySelector('[data-workspace-part="header"]')?.textContent).toContain(WORKSPACE_LOAD_FAILED));
    expect(screen.getByRole("button", { name: WORKSPACE_RETRY })).toBeTruthy();
    expect(activePanel(container)?.textContent).toContain("Top matches body");
    expect(composer().value).toBe("Half a question I have not sent");
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
    expect(window.location.href).toBe(href);
  });

  test("F1: below 1100px, completing a thread's first view keeps the user on the workspace pane and the same aside through to its tab", async () => {
    let stream: ReadableStreamDefaultController<UIMessageChunk> | null = null;
    fetchMock.mockImplementationOnce(async () => createUIMessageStreamResponse({ stream: new ReadableStream<UIMessageChunk>({ start: (c) => void (stream = c) }) }));
    let resolveLoad: (v: WorkspaceLoad) => void = () => {};
    actions.loadWorkspaceAction.mockImplementationOnce(() => new Promise<WorkspaceLoad>((res) => (resolveLoad = res)));
    const back = vi.spyOn(window.history, "back");
    try {
      const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={{ workspace: null, memo: null }} />);
      sendText("Show me");
      await waitFor(() => expect(stream).not.toBeNull());
      const enqueue = (chunk: UIMessageChunk) => act(async () => stream!.enqueue(chunk));
      await enqueue({ type: "start", messageId: "a1" });
      await enqueue({ type: "start-step" });
      await enqueue({ type: "tool-input-available", toolCallId: "p-a1", toolName: "present", input: { payload: {} } });
      await waitFor(() => expect(aside(container)).not.toBeNull());
      // The user goes to the workspace pane while the preview is written.
      fireEvent.click(screen.getByRole("radio", { name: "Workspace" }));
      const root = container.querySelector<HTMLElement>('[data-agent="conversation"]')!;
      expect(root.dataset.pane).toBe("workspace");
      const pane = aside(container)!;
      // Every value data-pane takes from here on, and every node taken out of the panes, even for one commit.
      const observer = new MutationObserver(() => {});
      observer.observe(root, { attributes: true, attributeFilter: ["data-pane"], attributeOldValue: true, childList: true, subtree: true });
      // The view is stored: its output arrives before the reload is issued.
      await enqueue({ type: "tool-output-available", toolCallId: "p-a1", output: { surfaceId: V1, variant: 1, outcome: "valid" } });
      await waitFor(() => expect(actions.loadWorkspaceAction).toHaveBeenCalledTimes(1));
      expect(root.dataset.pane).toBe("workspace");
      expect(aside(container)).toBe(pane);
      await act(async () => resolveLoad(wsOf([chainOf(hostSurface(V1, "First view"))])));
      await enqueue({ type: "finish-step" });
      await enqueue({ type: "finish" });
      await act(async () => stream!.close());
      await screen.findByText(RECEIPT_SHOWED("First view"));
      expect(activePanel(container)?.textContent).toContain("First view body");
      const records = observer.takeRecords();
      observer.disconnect();
      expect(records.filter((r) => r.type === "attributes").map((r) => r.oldValue)).toEqual(records.filter((r) => r.type === "attributes").map(() => "workspace"));
      expect(records.some((r) => [...r.removedNodes].includes(pane))).toBe(false);
      expect(root.dataset.pane).toBe("workspace");
      expect(aside(container)).toBe(pane);
      expect(back).not.toHaveBeenCalled();
    } finally {
      back.mockRestore();
    }
  });

  test("F5: below 1100px, an update to the selected tab while the chat shows marks the Workspace switch until the workspace is next shown", async () => {
    actions.loadWorkspaceAction.mockResolvedValue(wsOf([chainOf(hostSurface(V2, "View A, updated", V1), [V1, V2])]));
    fetchMock.mockImplementationOnce(async () => presentReply("a2", V2));
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={[ask("u1", "Show me"), reply("a1", [presentPart(V1)])]} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "View A"))])} />);
    const workspaceRadio = () => screen.getByRole("radio", { name: /^Workspace/ });
    const marked = () => markedDot(workspaceRadio()) !== null;
    expect(container.querySelector<HTMLElement>('[data-agent="conversation"]')?.dataset.pane).toBe("chat");
    expect(marked()).toBe(false);
    sendText("Change it");
    // The one tab, which is the selected tab, now shows the new row.
    await waitFor(() => expect(activePanel(container)?.textContent).toContain("View A, updated body"));
    await waitFor(() => expect(marked()).toBe(true));
    fireEvent.click(workspaceRadio());
    expect(marked()).toBe(false);
    fireEvent.click(screen.getByRole("radio", { name: /^Chat/ }));
    expect(marked()).toBe(false);
  });

  test("F5: from 1100px the same update marks nothing (the selected tab is in view)", async () => {
    actions.loadWorkspaceAction.mockResolvedValue(wsOf([chainOf(hostSurface(V2, "View A, updated", V1), [V1, V2])]));
    fetchMock.mockImplementationOnce(async () => presentReply("a2", V2));
    const { container } = render(
      <AgentChat threadId={THREAD} initialMessages={[ask("u1", "Show me"), reply("a1", [presentPart(V1)])]} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "View A"))])} fixture={{ splitViewport: true }} />,
    );
    sendText("Change it");
    await waitFor(() => expect(activePanel(container)?.textContent).toContain("View A, updated body"));
    expect(markedDot(screen.getByRole("radio", { name: /^Workspace/ }))).toBeNull();
  });

  test("F6: on the workspace pane, a turn that changed the workspace ends with Reply ready and Back to conversation, never Show it", async () => {
    actions.loadWorkspaceAction.mockResolvedValue(wsOf([chainOf(hostSurface(V1, "View A")), chainOf(hostSurface(V2, "New view"))]));
    fetchMock.mockImplementationOnce(async () => presentReply("a2", V2));
    const { container } = render(
      <AgentChat threadId={THREAD} initialMessages={[ask("u1", "Show me"), reply("a1", [presentPart(V1)])]} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "View A"))])} fixture={{ pane: "workspace" }} />,
    );
    sendText("Add another");
    await screen.findByRole("tab", { name: "New view" });
    const dock = container.querySelector<HTMLElement>('[data-agent="dock"]')!;
    await waitFor(() => expect(dock.textContent).toContain(REPLY_READY));
    expect(dock.textContent).not.toContain("Show it");
    expect(dock.textContent).not.toContain("New view ready.");
    fireEvent.click(screen.getByRole("button", { name: BACK_TO_CONVERSATION }));
    expect(container.querySelector<HTMLElement>('[data-agent="conversation"]')?.dataset.pane).toBe("chat");
  });

  test("Show scrolls the tab's first element into view", () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    try {
      const messages = [ask("u1", "Show me"), reply("a1", [presentPart(V1)]), ask("u2", "More"), reply("a2", [presentPart(V2)])];
      const { container } = render(
        <AgentChat threadId={THREAD} initialMessages={messages} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "View A")), chainOf(hostSurface(V2, "View B"))])} />,
      );
      fireEvent.click(screen.getByText(RECEIPT_SHOWED("View A")).closest("[data-receipt]")!.querySelector("button")!);
      expect(scrolled).toHaveBeenCalledTimes(1);
      expect(scrolled.mock.contexts[0]).toBe(activePanel(container)?.querySelector("[data-workspace-element]"));
    } finally {
      // @ts-expect-error jsdom has no scrollIntoView of its own; restore that.
      delete Element.prototype.scrollIntoView;
    }
  });

  test("the approval alert, the confirm card and the composer sit in the dock; the empty state does not", async () => {
    const descriptor: ConfirmDescriptor = { title: "Prepare this application?", lines: ["Engineer at Acme"], proposed: [], confirmLabel: "Prepare", danger: false };
    const approvalPart = (id: string): Part =>
      ({ type: "tool-start_application_prep", toolCallId: `c-${id}`, state: "approval-requested", input: { jobId: "j" }, approval: { id } }) as Part;
    const dock = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-agent="dock"]')!;
    const withoutSecret = render(<AgentChat threadId={THREAD} initialMessages={[ask("u1", "Prepare it"), reply("a1", [approvalPart("ap-1")])]} notice={null} />);
    const alert = await screen.findByText(CONFIRMATIONS_UNAVAILABLE);
    expect(dock(withoutSecret.container).contains(alert)).toBe(true);
    expect(dock(withoutSecret.container).contains(composer())).toBe(true);
    cleanup();

    actions.describeApprovalAction.mockResolvedValue({ status: "ready", descriptor });
    const withCard = render(<AgentChat threadId={THREAD} initialMessages={[ask("u1", "Prepare it"), reply("a1", [approvalPart("ap-2")])]} notice={null} approvalsEnabled />);
    const card = await screen.findByRole("group", { name: "Prepare this application?" });
    expect(dock(withCard.container).contains(card)).toBe(true);
    cleanup();

    const empty = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
    expect(dock(empty.container)).toBeNull();
    expect(composer()).toBeTruthy();
  });

  test("a workspace with no messages still shows its pane beside the empty state", () => {
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "Earlier view"))])} />);
    expect(container.querySelector('[data-agent="empty"]')).not.toBeNull();
    expect(aside(container)?.textContent).toContain("Earlier view body");
  });
});

// Final review I1: a watched review that settles reloads the workspace, so its scores are current
// beside "Review finished" (ReviewProgress.test.tsx covers when it settles).
test("a settled review reloads the workspace through the hook's refresh", async () => {
  const props = () => review.props;
  review.props = null;
  const requested = { type: "tool-request_review", toolCallId: "rr-1", state: "output-available", input: {}, output: { status: "queued" } } as Part;
  render(<AgentChat threadId={THREAD} initialMessages={[ask("u1", "Review my board"), reply("a1", [requested, text("Started.")])]} notice={null} />);
  expect(actions.loadWorkspaceAction).not.toHaveBeenCalled();
  expect(props()?.watch).toBe(1);
  expect(props()?.onSettled).toBeTypeOf("function");
  await act(async () => props()?.onSettled?.());
  expect(actions.loadWorkspaceAction).toHaveBeenCalledTimes(1);
  expect(actions.loadWorkspaceAction).toHaveBeenCalledWith(THREAD);
});

// Final review C1: a background reload (a window focus, a turn's end) must never open the pane on a
// conversation that has no workspace. The default mock answers loadWorkspaceAction at once, which
// hid it: the pane opened only while a read was in flight. `holdLoads` is the seam that keeps every
// read pending until the test answers it.
describe("background reloads on a conversation with no workspace (C1)", () => {
  type Held = { resolve: (v: WorkspaceLoad | null) => void; reject: (e: Error) => void };
  function holdLoads(): Held[] {
    const held: Held[] = [];
    actions.loadWorkspaceAction.mockReset().mockImplementation(() => new Promise<WorkspaceLoad | null>((resolve, reject) => held.push({ resolve, reject })));
    return held;
  }
  // SWR, under the AI SDK's chat hook, listens to focus with `setTimeout.bind(undefined, revalidate)`, so
  // the event lands as the delay and Node warns (TimeoutNaNWarning). That warning is the library's, so it
  // is kept out of the test output, for the dispatch only.
  const focusWindow = () =>
    act(async () => {
      const quiet = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
      try {
        window.dispatchEvent(new Event("focus"));
      } finally {
        quiet.mockRestore();
      }
    });
  const root = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-agent="conversation"]')!;
  /** Every value `data-workspace-open` took and every pane node added under the root, even for one commit. */
  function watchPane(c: HTMLElement) {
    const opened: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "attributes" && r.attributeName === "data-workspace-open") opened.push(String(root(c).getAttribute("data-workspace-open")));
        for (const n of r.addedNodes) {
          if (n instanceof HTMLElement && (n.matches('aside[data-agent="workspace"], [data-agent="pane-switch"]') || n.querySelector('aside[data-agent="workspace"], [data-agent="pane-switch"]'))) opened.push("pane node");
        }
      }
    });
    observer.observe(root(c), { attributes: true, attributeFilter: ["data-workspace-open"], childList: true, subtree: true });
    return () => {
      opened.push(...observer.takeRecords().flatMap((r) => (r.type === "attributes" ? ["attribute change"] : [])));
      observer.disconnect();
      return opened;
    };
  }
  const expectNoPane = (c: HTMLElement) => {
    expect(root(c).hasAttribute("data-workspace-open")).toBe(false);
    expect(c.querySelector('aside[data-agent="workspace"]')).toBeNull();
    expect(c.querySelector('[data-agent="pane-switch"]')).toBeNull();
    expect(screen.queryByText(WORKSPACE_LOAD_FAILED)).toBeNull();
  };
  const textOnly = [ask("u1", "Hello"), reply("a1", [text("Hi.")])];

  beforeEach(() => {
    actions.describeApprovalAction.mockReset();
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  });

  for (const splitViewport of [true, false]) {
    const width = splitViewport ? "from 1100px" : "below 1100px";

    test(`${width}: a focus reload in flight on a text-only thread opens no pane, before or after it answers`, async () => {
      const held = holdLoads();
      const { container } = render(<AgentChat threadId={THREAD} initialMessages={textOnly} notice={null} fixture={{ splitViewport }} />);
      const stop = watchPane(container);
      await focusWindow();
      expect(held).toHaveLength(1);
      expectNoPane(container);
      await act(async () => held[0].resolve({ workspace: null, memo: null }));
      expectNoPane(container);
      expect(stop()).toEqual([]);
    });

    test(`${width}: a turn-end reload in flight on a text-only thread opens no pane, before or after it answers`, async () => {
      const held = holdLoads();
      const { container } = render(<AgentChat threadId={THREAD} initialMessages={textOnly} notice={null} fixture={{ splitViewport }} />);
      const stop = watchPane(container);
      sendText("Anything else?");
      await screen.findByText("Here are two roles.", { selector: IN_TRANSCRIPT });
      await waitFor(() => expect(held).toHaveLength(1));
      expectNoPane(container);
      await act(async () => held[0].resolve({ workspace: null, memo: null }));
      expectNoPane(container);
      expect(stop()).toEqual([]);
    });

    test(`${width}: a failed focus reload on a text-only thread shows no pane and no error line`, async () => {
      const held = holdLoads();
      const { container } = render(<AgentChat threadId={THREAD} initialMessages={textOnly} notice={null} fixture={{ splitViewport }} />);
      const stop = watchPane(container);
      await focusWindow();
      await act(async () => held[0].reject(new Error("offline")));
      expectNoPane(container);
      expect(stop()).toEqual([]);
      cleanup();
      // A signed-out answer (null) is a failed read too.
      const again = render(<AgentChat threadId={THREAD} initialMessages={textOnly} notice={null} fixture={{ splitViewport }} />);
      const stopAgain = watchPane(again.container);
      await focusWindow();
      expect(held).toHaveLength(2);
      await act(async () => held[1].resolve(null));
      expectNoPane(again.container);
      expect(stopAgain()).toEqual([]);
    });
  }

  test("a thread with a workspace keeps its pane through a focus reload, and a failed one shows the load line with Retry", async () => {
    const held = holdLoads();
    const { container } = render(
      <AgentChat threadId={THREAD} initialMessages={[ask("u1", "Show me"), reply("a1", [presentPart(V1)])]} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "View A"))])} />,
    );
    const pane = aside(container);
    expect(pane).not.toBeNull();
    await focusWindow();
    expect(aside(container)).toBe(pane);
    await act(async () => held[0].reject(new Error("offline")));
    expect(aside(container)).toBe(pane);
    expect(root(container).getAttribute("data-workspace-open")).toBe("true");
    expect(aside(container)?.querySelector('[data-workspace-part="header"]')?.textContent).toContain(WORKSPACE_LOAD_FAILED);
    expect(screen.getByRole("button", { name: WORKSPACE_RETRY })).toBeTruthy();
    expect(activePanel(container)?.textContent).toContain("View A body");
  });
});

// PR 6 Task 6.4 (spec 08 S10.4): a view's pending ask, sent on the user's press of Send, is
// the user's message with a view- id and the view's source; the composer's draft is left alone.
describe("a view's ask", () => {
  const CODE = "aaaaaaaa-0000-4000-8000-0000000000c3";
  const ASK_TEXT = "Compare the top two";
  function codeChain(): HostChain {
    const gathered = gatheredFixture();
    return sandboxChain({
      id: CODE,
      threadId: THREAD,
      payload: { variant: 3, title: "Code view", html: "<p>Hello from the view</p>" },
      gathered,
      fallback: fallbackSurface(gathered, "The plain view."),
      rows: {},
    });
  }
  const history = () => [ask("u1", "Show me"), reply("a1", [presentPart(CODE, "output-available", { surfaceId: CODE, variant: 3, outcome: "valid" })])];
  const askSend = () => screen.getByRole("button", { name: `Send: ${ASK_TEXT}` }) as HTMLButtonElement;
  const describedBy = (el: HTMLElement) => document.getElementById(el.getAttribute("aria-describedby") ?? "")?.textContent ?? null;

  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    actions.reportSurfaceFailure.mockReset().mockResolvedValue(null);
    actions.describeFrameIntentAction.mockReset();
  });

  test("Send posts the ask as a view message with the view's source, and the composer keeps its half-typed draft (Review Focus 5)", async () => {
    render(<AgentChat threadId={THREAD} initialMessages={history()} notice={null} workspace={wsOf([codeChain()])} fixture={{ askFor: { surfaceId: CODE, text: ASK_TEXT } }} />);
    fireEvent.change(composer(), { target: { value: "half typed" } });
    fireEvent.click(askSend());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = bodyOf(0);
    expect(Object.keys(body).sort()).toEqual(["id", "kind", "source", "text", "threadId"]);
    expect(body).toMatchObject({ threadId: THREAD, kind: "message", text: ASK_TEXT, source: { kind: "view", surfaceId: CODE } });
    expect(String(body.id)).toMatch(/^view-[A-Za-z0-9]{16}$/);
    await screen.findByText("Here are two roles.", { selector: IN_TRANSCRIPT });
    expect(composer().value).toBe("half typed");
    // The pending message is gone, and the sent message has its caption.
    expect(screen.queryByRole("button", { name: `Send: ${ASK_TEXT}` })).toBeNull();
    const sent = screen.getByText(ASK_TEXT, { selector: '[data-part="text"], [data-part="markdown"]' }).closest<HTMLElement>("[data-message-id]")!;
    expect(sent.dataset.messageId).toBe(body.id);
    expect(sent.textContent).toContain("Sent from a view");
  });

  test("a stored user message with a view- id shows Sent from a view; one with a u- id does not", () => {
    const messages: UIMessage[] = [
      ask("view-abc", "From the view"),
      reply("a1", [text("First answer")]),
      ask("u-abc", "Typed by me"),
      reply("a2", [text("Second answer")]),
    ];
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} />);
    const fromView = container.querySelector<HTMLElement>('[data-message-id="view-abc"]')!;
    const typed = container.querySelector<HTMLElement>('[data-message-id="u-abc"]')!;
    expect(fromView.querySelector('[data-part="from-view"]')?.textContent).toBe("Sent from a view");
    expect(fromView.querySelector('[data-part="bubble"] [data-part="text"]')?.textContent).toBe("From the view");
    expect(typed.textContent).not.toContain("Sent from a view");
    expect(screen.getAllByText("Sent from a view")).toHaveLength(1);
  });

  test("Send is disabled while a turn runs, with the reason as its description", async () => {
    fetchMock.mockImplementation(() => new Promise<Response>(() => {}));
    render(<AgentChat threadId={THREAD} initialMessages={history()} notice={null} workspace={wsOf([codeChain()])} fixture={{ askFor: { surfaceId: CODE, text: ASK_TEXT } }} />);
    expect(isOff(askSend())).toBe(false);
    fireEvent.change(composer(), { target: { value: "Another question" } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(isOff(askSend())).toBe(true));
    expect(describedBy(askSend())).toBe("Wait for the current reply.");
    fireEvent.click(askSend());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("a blocking notice disables Send with the notice's own sentence", () => {
    render(<AgentChat threadId={THREAD} initialMessages={history()} notice="daily_ceiling" workspace={wsOf([codeChain()])} fixture={{ askFor: { surfaceId: CODE, text: ASK_TEXT } }} />);
    expect(isOff(askSend())).toBe(true);
    expect(describedBy(askSend())).toBe("Today's agent budget is used up");
  });

  test("a refused view message is taken back out and its text does not go to the composer", async () => {
    fetchMock.mockResolvedValue(Response.json({ error: "view_source_invalid" }, { status: 400 }));
    const { container } = render(
      <AgentChat threadId={THREAD} initialMessages={history()} notice={null} workspace={wsOf([codeChain()])} fixture={{ askFor: { surfaceId: CODE, text: ASK_TEXT } }} />,
    );
    fireEvent.click(askSend());
    await screen.findByText(GENERIC_PROBLEM);
    expect(container.querySelector('[data-message-id^="view-"]')).toBeNull();
    expect(composer().value).toBe("");
    // PR 6 review, minor 9: it goes back to its frame as the pending ask, to retry or dismiss.
    expect(isOff(askSend())).toBe(false);
    expect(container.querySelector("[data-sandbox-ask]")?.textContent).toContain(ASK_TEXT);
  });

  test("a network failure puts the ask back too; a failure after the server accepted it does not", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { container, unmount } = render(
      <AgentChat threadId={THREAD} initialMessages={history()} notice={null} workspace={wsOf([codeChain()])} fixture={{ askFor: { surfaceId: CODE, text: ASK_TEXT } }} />,
    );
    fireEvent.click(askSend());
    await waitFor(() => expect(container.querySelector("[data-sandbox-ask]")?.textContent).toContain(ASK_TEXT));
    expect(composer().value).toBe("");
    unmount();
    // A 5xx may come after the server stored the message: it stays, and the ask is not shown again.
    fetchMock.mockResolvedValueOnce(Response.json({ error: "internal" }, { status: 500 }));
    const again = render(
      <AgentChat threadId={THREAD} initialMessages={history()} notice={null} workspace={wsOf([codeChain()])} fixture={{ askFor: { surfaceId: CODE, text: ASK_TEXT } }} />,
    );
    fireEvent.click(askSend());
    await waitFor(() => expect(again.container.querySelector('[data-message-id^="view-"]')).not.toBeNull());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(again.container.querySelector("[data-sandbox-ask]")).toBeNull();
  });
});

describe("fix round 1, A5: Enter and Send wait for a file that is still uploading", () => {
  const DOC = "11111111-1111-4111-8111-111111111111";
  // The upload answers only when the test says so.
  function deferredUpload() {
    let answer: (res: Response) => void = () => {};
    fetchMock.mockImplementation(async (input) => {
      if (String(input) === "/api/agent/upload") return new Promise<Response>((done) => (answer = done));
      return streamReply("Here are two roles.");
    });
    return { finish: () => act(async () => answer(Response.json({ document: { id: DOC, filename: "resume.pdf" } }))) };
  }
  const agentCalls = () => fetchMock.mock.calls.filter(([input]) => String(input) === "/api/agent");
  const description = (el: Element) =>
    (el.getAttribute("aria-describedby") ?? "").split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ");

  for (const how of ["Enter", "Send"] as const) {
    test(`${how} during the upload sends nothing and keeps the draft; once it is attached, the message carries it`, async () => {
      const upload = deferredUpload();
      const { container } = render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
      const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
      fireEvent.change(input, { target: { files: [new File(["%PDF"], "resume.pdf", { type: "application/pdf" })] } });
      await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u) === "/api/agent/upload")).toBe(true));
      fireEvent.change(composer(), { target: { value: "Here is my CV" } });
      if (how === "Enter") fireEvent.keyDown(composer(), { key: "Enter" });
      else fireEvent.click(sendButton());
      await act(async () => {});
      expect(agentCalls(), "nothing is sent while the file uploads").toHaveLength(0);
      expect(composer().value).toBe("Here is my CV");
      expect(sendButton().getAttribute("aria-busy"), "Send shows its busy state").toBe("true");
      expect(description(sendButton()), "and says what it waits for").toContain("Uploading");
      await upload.finish();
      await waitFor(() => expect(screen.getByText("resume.pdf")).toBeTruthy());
      expect(description(sendButton())).not.toContain("Uploading");
      if (how === "Enter") fireEvent.keyDown(composer(), { key: "Enter" });
      else fireEvent.click(sendButton());
      await waitFor(() => expect(agentCalls()).toHaveLength(1));
      const body = JSON.parse(String(agentCalls()[0][1]?.body)) as Record<string, unknown>;
      expect(body.documentIds, "the message carries the file").toEqual([DOC]);
    });
  }
});

describe("fix round 1, A7: an alert or a card ARRIVING never moves focus", () => {
  test("focus on the page, a failed send's alert appears: focus stays where it was", async () => {
    fetchMock.mockImplementation(async () => Response.json({ error: "internal" }, { status: 500 }));
    render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
    fireEvent.change(composer(), { target: { value: "Which roles fit?" } });
    fireEvent.click(sendButton());
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    await screen.findByRole("alert");
    await act(async () => {});
    expect(document.activeElement, "the arriving alert took no focus").toBe(document.body);
  });

  test("focus on the page, an approval card appears: focus stays where it was", async () => {
    const descriptor: ConfirmDescriptor = { title: "Prepare this application?", lines: ["Engineer at Acme"], proposed: [], confirmLabel: "Prepare", danger: false };
    actions.describeApprovalAction.mockResolvedValue({ status: "ready", descriptor });
    const part = { type: "tool-start_application_prep", toolCallId: "c-1", state: "approval-requested", input: { jobId: "j" }, approval: { id: "ap-9" } } as UIMessage["parts"][number];
    render(
      <AgentChat
        threadId={THREAD}
        initialMessages={[
          { id: "u1", role: "user", parts: [{ type: "text", text: "Prepare it" }], metadata: { status: "complete" } },
          { id: "a1", role: "assistant", parts: [part], metadata: { status: "complete" } },
        ]}
        notice={null}
        approvalsEnabled
      />,
    );
    expect(document.activeElement).toBe(document.body);
    await screen.findByRole("group", { name: "Prepare this application?" });
    await act(async () => {});
    expect(document.activeElement, "the arriving card took no focus").toBe(document.body);
  });
});

describe("fix round 2, A8: focus inside a pane that becomes inert goes to the pane switch", () => {
  // jsdom has no IntersectionObserver: this one hands the test the hook's callback, so a swipe that settles on a pane
  // can be reported as the browser would.
  let report: ((entries: Partial<IntersectionObserverEntry>[]) => void) | null = null;
  beforeEach(() => {
    report = null;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: (entries: IntersectionObserverEntry[]) => void) {
          report = (entries) => cb(entries as IntersectionObserverEntry[]);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    window.history.replaceState(null, "");
  });
  const swipeTo = (container: HTMLElement, pane: "chat" | "workspace") =>
    act(() => report?.([{ target: container.querySelector(`[data-agent="panes"] > [data-agent="${pane}"]`)!, isIntersecting: true, intersectionRatio: 1 }]));
  const selectedSegment = () => screen.getByRole("radio", { checked: true });
  const open = () => {
    const out = render(
      <AgentChat threadId={THREAD} initialMessages={[ask("u1", "Show me"), reply("a1", [presentPart(V1)])]} notice={null} workspace={wsOf([chainOf(hostSurface(V1, "View A"))])} fixture={{ splitViewport: false }} />,
    );
    // The track opened on the chat: the observer's first report is the chat in view, as in the browser.
    swipeTo(out.container, "chat");
    return out;
  };

  // A pane command (the switch) is followed by its scroll settling before the user swipes again.
  const settled = () => act(async () => void (await new Promise((r) => setTimeout(r, 1_100))));

  test("a swipe to the workspace while focus is in the chat: focus on the switch's Workspace", async () => {
    const { container } = open();
    // Opening scrolled the track to the chat; a report is the scroll passing through until that has settled.
    await settled();
    // A control in the chat pane (the composer sits in the dock below both panes, never inert).
    const inChat = container.querySelector<HTMLElement>('[data-agent="panes"] > [data-agent="chat"] button')!;
    inChat.focus();
    expect(document.activeElement).toBe(inChat);
    swipeTo(container, "workspace");
    expect(container.querySelector('[data-agent="chat"]')?.hasAttribute("inert"), "the chat went inert").toBe(true);
    expect(document.activeElement, "not on the page").not.toBe(document.body);
    expect(document.activeElement).toBe(selectedSegment());
    expect(screen.getByRole("radio", { name: /^Workspace/ })).toBe(selectedSegment());
  });

  test("Back (a popstate) to the chat while focus is in the workspace: focus on the switch's Chat", () => {
    const { container } = open();
    fireEvent.click(screen.getByRole("radio", { name: /^Workspace/ }));
    const inWorkspace = aside(container)!.querySelector<HTMLElement>('[role="tab"], button')!;
    inWorkspace.focus();
    expect(aside(container)!.contains(document.activeElement)).toBe(true);
    act(() => void window.dispatchEvent(new PopStateEvent("popstate", { state: null })));
    expect(aside(container)!.hasAttribute("inert"), "the workspace went inert").toBe(true);
    expect(document.activeElement).toBe(selectedSegment());
    expect(screen.getByRole("radio", { name: /^Chat/ })).toBe(selectedSegment());
  });

  test("a swipe back to the chat while focus is in the workspace: focus on the switch's Chat", async () => {
    const { container } = open();
    fireEvent.click(screen.getByRole("radio", { name: /^Workspace/ }));
    await settled();
    aside(container)!.querySelector<HTMLElement>('[role="tab"], button')!.focus();
    swipeTo(container, "chat");
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: /^Chat/ }));
  });

  // Fix round 3 (B6): focus already on the switch follows its selection when a swipe or Back changes the pane, so it
  // never sits on the segment that is no longer selected. (Round 2 left it there.)
  test("focus on the switch, then a swipe back to the chat: focus moves to the selected segment, Chat", async () => {
    const { container } = open();
    const ws = screen.getByRole("radio", { name: /^Workspace/ });
    ws.focus();
    fireEvent.click(ws);
    expect(document.activeElement).toBe(ws);
    await settled();
    swipeTo(container, "chat");
    expect(document.activeElement, "focus follows the selection").toBe(screen.getByRole("radio", { name: /^Chat/ }));
    expect(document.activeElement).toBe(selectedSegment());
  });

  test("focus on the switch, then Back to the chat: focus moves to the selected segment, Chat", () => {
    open();
    const ws = screen.getByRole("radio", { name: /^Workspace/ });
    ws.focus();
    fireEvent.click(ws);
    act(() => void window.dispatchEvent(new PopStateEvent("popstate", { state: null })));
    expect(document.activeElement).toBe(selectedSegment());
    expect(selectedSegment()).toBe(screen.getByRole("radio", { name: /^Chat/ }));
  });

  test("focus outside the panes and the switch (the composer) is left where it is", async () => {
    const { container } = open();
    fireEvent.click(screen.getByRole("radio", { name: /^Workspace/ }));
    await settled();
    const box = screen.getByRole("textbox", { name: "Message" });
    box.focus();
    swipeTo(container, "chat");
    expect(document.activeElement).toBe(box);
  });
});

describe("fix round 2, A5: a shrinking transcript keeps its bottom only when the reader was at the bottom", () => {
  // jsdom lays nothing out: the transcript's heights are set by hand and the ResizeObserver is driven by the test.
  let resized: (() => void) | null = null;
  beforeEach(() => {
    resized = null;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          resized = cb;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });
  function layOut(container: HTMLElement) {
    const el = container.querySelector<HTMLElement>('[data-agent="transcript"]')!;
    const box = { client: 600, scroll: 2000, top: 0 };
    Object.defineProperty(el, "clientHeight", { configurable: true, get: () => box.client });
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => box.scroll });
    Object.defineProperty(el, "scrollTop", {
      configurable: true,
      get: () => box.top,
      set: (v: number) => void (box.top = Math.max(0, Math.min(v, box.scroll - box.client))),
    });
    // A ResizeObserver reports the box once when it starts observing.
    act(() => resized?.());
    return { el, box };
  }
  const textOnly = [ask("u1", "Which roles fit?"), reply("a1", [text("Here are two roles.")])];

  test("scrolled up to read: the transcript shrinking (the composer grows, an alert arrives) leaves the reading position", () => {
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={textOnly} notice={null} />);
    const { el, box } = layOut(container);
    // The reader scrolls up to an older message, and stops there.
    box.top = 500;
    fireEvent.scroll(el);
    fireEvent(el, new Event("scrollend"));
    // A taller composer, then an alert, take room from the transcript.
    box.client = 540;
    act(() => resized?.());
    expect(box.top, "the reading position is unchanged when the composer grows").toBe(500);
    box.client = 460;
    act(() => resized?.());
    expect(box.top, "and when the alert arrives").toBe(500);
  });

  test("at the bottom: the transcript shrinking keeps its last line in view", () => {
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={textOnly} notice={null} />);
    const { el, box } = layOut(container);
    box.top = box.scroll - box.client;
    fireEvent.scroll(el);
    box.client = 520;
    act(() => resized?.());
    expect(box.top, "still at the bottom").toBe(box.scroll - box.client);
  });

  // Fix round 3 (B4): at the bottom before a resize means at the bottom after it, not a delta. A composer growing a
  // line at a time resizes many times; when the content grows in the same frame (a line wraps, a notice arrives), a
  // delta falls short, and once short the reader is no longer "at the bottom" for the next resize.
  test("at the bottom: shrinking while the content grows, line after line, ends at the bottom", () => {
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={textOnly} notice={null} />);
    const { el, box } = layOut(container);
    box.top = box.scroll - box.client;
    fireEvent.scroll(el);
    for (let line = 0; line < 6; line++) {
      box.client -= 20;
      box.scroll += 8;
      act(() => resized?.());
      expect(box.scroll - box.top - box.client, `at the bottom after line ${line + 2}`).toBe(0);
    }
  });

  // Simulated: the content grows, and a scroll moves down but stops short of the new bottom (the browser reported one
  // while a composer grew line by line). That is not the reader leaving the bottom: they leave it only by a scroll
  // that moves up.
  test("at the bottom: a frame that moves down but lands short of the bottom does not stop the anchoring", () => {
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={textOnly} notice={null} />);
    const { el, box } = layOut(container);
    box.top = box.scroll - box.client;
    fireEvent.scroll(el);
    box.scroll += 30;
    box.top += 14;
    fireEvent.scroll(el);
    box.client = 560;
    act(() => resized?.());
    expect(box.scroll - box.top - box.client, "at the bottom after the composer grew").toBe(0);
  });

  test("scrolled up by any means (a script, a screen reader's cursor): the reading position is kept", () => {
    const { container } = render(<AgentChat threadId={THREAD} initialMessages={textOnly} notice={null} />);
    const { el, box } = layOut(container);
    box.top = box.scroll - box.client;
    fireEvent.scroll(el);
    box.top = 700;
    fireEvent.scroll(el);
    box.client = 560;
    act(() => resized?.());
    expect(box.top).toBe(700);
  });
});


describe("Task M fix round 1, D2: at the bottom, the transcript follows whatever moves its bottom; scrolled up, it stays put", () => {
  // jsdom lays nothing out: the heights are set by hand and the ResizeObserver is driven by the test. What it was
  // asked to watch is recorded: a reply that grows changes the height of the transcript's content, not of its box.
  let resized: (() => void) | null = null;
  let watched: Element[] = [];
  beforeEach(() => {
    resized = null;
    watched = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          resized = cb;
        }
        observe(el: Element) {
          watched.push(el);
        }
        unobserve() {}
        disconnect() {}
      },
    );
  });
  function layOut(container: HTMLElement) {
    const el = container.querySelector<HTMLElement>('[data-agent="transcript"]')!;
    const box = { client: 600, scroll: 2000, top: 0 };
    Object.defineProperty(el, "clientHeight", { configurable: true, get: () => box.client });
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => Math.max(box.scroll, box.client) });
    Object.defineProperty(el, "scrollTop", {
      configurable: true,
      get: () => box.top,
      set: (v: number) => void (box.top = Math.max(0, Math.min(v, Math.max(0, box.scroll - box.client)))),
    });
    act(() => resized?.());
    return { el, box };
  }
  const short = (box: { client: number; scroll: number; top: number }) => Math.max(0, box.scroll - box.client) - box.top;
  const textOnly = [ask("u1", "Which roles fit?"), reply("a1", [text("Here are two roles.")])];
  const open = () => layOut(render(<AgentChat threadId={THREAD} initialMessages={textOnly} notice={null} />).container);

  test("the transcript's content is watched as well as its box: a reply's growth changes only the content's height", () => {
    const { el } = open();
    expect(el.firstElementChild, "Astryx's list draws one inner element that holds the messages").not.toBeNull();
    expect(watched).toContain(el);
    expect(watched, "the element whose height is the conversation's").toContain(el.firstElementChild);
  });

  test("at the bottom: a reply that grows after its message was created is followed, step after step", () => {
    const { box } = open();
    expect(short(box), "a transcript opens at its bottom").toBe(0);
    for (let step = 1; step <= 8; step++) {
      // The streamed text adds lines: the content is taller, the transcript's own box is the same.
      box.scroll += 12 * step;
      act(() => resized?.());
      expect(short(box), `short of the bottom after step ${step}`).toBe(0);
    }
  });

  test("at the bottom: the workspace opening (a narrower column, the same text on more lines) and closing leave it at the bottom", () => {
    const { box } = open();
    box.scroll += 370;
    act(() => resized?.());
    expect(short(box), "after the workspace opened").toBe(0);
    box.scroll -= 370;
    act(() => resized?.());
    expect(short(box), "after it closed").toBe(0);
  });

  test("at the bottom: a transcript with no range follows the reply when it becomes scrollable again", () => {
    const { el, box } = open();
    box.client = box.scroll;
    box.top = 0;
    fireEvent.scroll(el);
    act(() => resized?.());
    box.scroll += 400;
    box.client = 420;
    act(() => resized?.());
    expect(short(box)).toBe(0);
  });

  test("a document scroll before the first workspace opens keeps the same line in the new scroll box", () => {
    const { el, box } = open();
    const pageHeight = vi.spyOn(document.documentElement, "scrollHeight", "get").mockReturnValue(2200);
    const viewport = vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(600);
    try {
      box.client = box.scroll;
      box.top = 0;
      act(() => resized?.());
      const question = el.querySelector('[data-message-id="u1"]')!;
      const answer = el.querySelector('[data-message-id="a1"]')!;
      let answerTop = 400;
      const top = () => 100 - window.scrollY;
      vi.spyOn(el, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, top(), 300, box.client));
      vi.spyOn(question, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, top() - box.top, 300, answerTop - 16));
      vi.spyOn(answer, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, top() + answerTop - box.top, 300, 1000));
      vi.stubGlobal("scrollY", 1600);
      fireEvent.scroll(window);
      vi.stubGlobal("scrollY", 550);
      fireEvent.scroll(window);
      expect(answer.getBoundingClientRect().top).toBe(-50);
      // The document loses its range before the narrower transcript has a usable viewport.
      pageHeight.mockReturnValue(600);
      vi.stubGlobal("scrollY", 0);
      box.client = 0;
      fireEvent.scroll(window);
      act(() => resized?.());
      answerTop = 480;
      box.client = 420;
      act(() => resized?.());
      expect(answer.getBoundingClientRect().top - el.getBoundingClientRect().top).toBe(-50);
      box.scroll += 300;
      act(() => resized?.());
      expect(box.top, "still reading 50px into the answer").toBe(530);
    } finally {
      pageHeight.mockRestore();
      viewport.mockRestore();
    }
  });

  test.each([true, false])("scrolled up: hiding and showing the workspace restores the reader's place (scroll event on collapse: %s)", (reportsScroll) => {
    const { el, box } = open();
    box.top = 300;
    fireEvent.scroll(el);
    // Below 900px the transcript becomes part of the page. A browser can report the reset to zero as a scroll.
    box.client = box.scroll;
    box.top = 0;
    if (reportsScroll) fireEvent.scroll(el);
    act(() => resized?.());
    box.scroll += 400;
    box.client = box.scroll;
    act(() => resized?.());
    box.client = 420;
    act(() => resized?.());
    expect(box.top, "the last scroll position before the workspace was hidden").toBe(300);
    box.scroll += 180;
    act(() => resized?.());
    expect(box.top, "the next chunk still leaves the reader there").toBe(300);
  });

  test("the same message is at the top when an earlier one rewraps while there is no scroll range", () => {
    const { el, box } = open();
    const question = el.querySelector('[data-message-id="u1"]')!;
    const answer = el.querySelector('[data-message-id="a1"]')!;
    let answerTop = 250;
    vi.spyOn(question, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, -box.top, 300, answerTop - 16));
    vi.spyOn(answer, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, answerTop - box.top, 300, 1000));
    box.top = 300;
    fireEvent.scroll(el);
    box.client = box.scroll;
    box.top = 0;
    act(() => resized?.());
    // The pane can first report a zero-height viewport, before the workspace layout takes effect.
    box.client = 0;
    act(() => resized?.());
    fireEvent.scroll(el);
    answerTop = 510;
    box.client = 420;
    act(() => resized?.());
    expect(answer.getBoundingClientRect().top, "still 50px into the answer").toBe(-50);
  });

  test("a reader who scrolls up while the working row is provisional stays there when the reply arrives", async () => {
    const { el, box } = open();
    let reply!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise((resolve) => { reply = resolve; }));
    box.top = 500;
    fireEvent.scroll(el);
    fireEvent.change(composer(), { target: { value: "Which would you choose?" } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(el.querySelector('[data-message-id="provisional"]')).not.toBeNull());
    expect(short(box), "sending a new question brings it into view").toBe(0);
    box.top -= 300;
    fireEvent.scroll(el);
    reply(streamReply("Acme fits best."));
    await screen.findByText("Acme fits best.", { selector: IN_TRANSCRIPT });
    expect(box.top, "the assistant replacing the working row leaves the reader in place").toBe(1100);
  });

  test("scrolled up: a growing reply, a narrower column and a shorter box all leave the reading position", () => {
    const { el, box } = open();
    box.top = 500;
    fireEvent.scroll(el);
    box.scroll += 300;
    act(() => resized?.());
    expect(box.top, "while the reply grows").toBe(500);
    box.scroll += 370;
    act(() => resized?.());
    expect(box.top, "when the workspace opens").toBe(500);
    box.client -= 80;
    act(() => resized?.());
    expect(box.top, "when the composer grows").toBe(500);
    // Back at the bottom by the reader's own scroll: followed again.
    box.top = box.scroll - box.client;
    fireEvent.scroll(el);
    box.scroll += 90;
    act(() => resized?.());
    expect(short(box), "followed again once the reader returned to the bottom").toBe(0);
  });
});


describe("fix round 4, A2: the end-of-turn bookkeeping runs once per turn", () => {
  test("an SDK error (onError, then onFinish) ends the turn once", () => {
    const bookkeeping = vi.fn();
    const turn = turnEnder(bookkeeping);
    turn.start();
    turn.end(); // onError's failTurn
    turn.end(); // the onFinish the SDK calls after it
    expect(bookkeeping).toHaveBeenCalledTimes(1);
  });
  test("a finish-only error (onFinish fails the turn, then ends it) ends the turn once", () => {
    const bookkeeping = vi.fn();
    const turn = turnEnder(bookkeeping);
    turn.start();
    turn.end(); // failTurn("") from onFinish
    turn.end(); // onFinish's own end
    expect(bookkeeping).toHaveBeenCalledTimes(1);
  });
  test("each turn ends once: the next turn's start opens it again; a turn sent on mount (no start) ends once", () => {
    const bookkeeping = vi.fn();
    const turn = turnEnder(bookkeeping);
    turn.end();
    turn.end();
    expect(bookkeeping).toHaveBeenCalledTimes(1);
    turn.start();
    turn.end();
    turn.end();
    expect(bookkeeping).toHaveBeenCalledTimes(2);
  });
});
