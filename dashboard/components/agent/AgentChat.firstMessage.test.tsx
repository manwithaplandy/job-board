// @vitest-environment jsdom
// Task 12 (carried from Task 10 fix round 3, B5): in `next dev` the first message handed over by the empty page was lost.
// React's development StrictMode mounts a component, runs its effects, runs their cleanups and runs the effects again.
// The SDK's useChat stops its chat in that cleanup, which aborted the send the handover had just started, and the
// handover's one-shot guard did not send again. These tests mount the chat under StrictMode with the real useChat
// (only fetch is stubbed) and ask what a visitor asks: was the first message sent, once, and answered?
import { StrictMode } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createUIMessageStreamResponse, type UIMessageChunk } from "ai";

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
vi.mock("./ReviewProgress", () => ({ ReviewProgress: () => null }));

import { AgentChat } from "./AgentChat";
import { stashFirstMessage } from "./firstMessage";

const THREAD = "22222222-2222-4222-8222-222222222222";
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

/** What fetch was asked, and whether the request was cancelled before it could finish. */
const requests: { body: string; signal: AbortSignal | null | undefined }[] = [];
const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

beforeEach(() => {
  requests.length = 0;
  fetchMock.mockReset().mockImplementation(async (_input, init) => {
    requests.push({ body: String(init?.body ?? ""), signal: init?.signal });
    return streamReply("Here are two roles.");
  });
  vi.stubGlobal("fetch", fetchMock);
  router.replace.mockReset();
  actions.renameThreadAction.mockReset().mockResolvedValue({ ok: true });
  actions.loadWorkspaceAction.mockReset().mockResolvedValue({ workspace: null, memo: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 50))));

describe("the first message handed over by the empty page", () => {
  for (const [name, wrap] of [
    ["in production (no StrictMode)", (node: React.ReactNode) => node],
    ["in development (StrictMode's second mount)", (node: React.ReactNode) => <StrictMode>{node}</StrictMode>],
  ] as const) {
    test(`${name}: is sent once, answered, and shown once`, async () => {
      stashFirstMessage(THREAD, { text: "Find me remote roles", documentIds: [] });
      render(wrap(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />));
      await screen.findByText("Here are two roles.", { selector: IN_TRANSCRIPT });
      await settle();
      expect(screen.getAllByText("Find me remote roles", { selector: IN_TRANSCRIPT }), "the sent text, once").toHaveLength(1);
      expect(screen.getAllByText("Here are two roles.", { selector: IN_TRANSCRIPT }), "the reply, once").toHaveLength(1);
      const answered = requests.filter((r) => !r.signal?.aborted);
      expect(answered, "requests that were not cancelled").toHaveLength(1);
      expect(answered[0].body).toContain("Find me remote roles");
      // Fix round 1, C3: and no request at all besides it. A send that was started, cancelled and made again would
      // leave one answered request too, and a turn the server may already have begun.
      expect(requests, "every request made, cancelled or not").toHaveLength(1);
      expect(actions.renameThreadAction, "the thread is named once").toHaveBeenCalledTimes(1);
    });
  }

  test("in development, the attached documents go with the resent message", async () => {
    stashFirstMessage(THREAD, { text: "Read my notes", documentIds: ["doc-1", "doc-2"] });
    render(<StrictMode><AgentChat threadId={THREAD} initialMessages={[]} notice={null} /></StrictMode>);
    await screen.findByText("Here are two roles.", { selector: IN_TRANSCRIPT });
    const answered = requests.filter((r) => !r.signal?.aborted);
    expect(answered).toHaveLength(1);
    expect(requests, "every request made, cancelled or not").toHaveLength(1);
    expect(JSON.parse(answered[0].body).documentIds).toEqual(["doc-1", "doc-2"]);
  });

  // Fix round 1, C3. StrictMode's second mount is the same component instance; a real unmount is not. A chat that is
  // unmounted before its deferred send runs (the page was left, or its key changed, in the same task it mounted in)
  // must neither send from the dead chat nor use the handed-over message up: the chat mounted next for the thread
  // sends it, once, and shows the answer.
  for (const [name, wrap] of [
    ["in production", (node: React.ReactNode) => node],
    ["in development (StrictMode)", (node: React.ReactNode) => <StrictMode>{node}</StrictMode>],
  ] as const) {
    test(`a chat unmounted before its send runs, then mounted again ${name}: the message is sent once, by the second`, async () => {
      stashFirstMessage(THREAD, { text: "Find me remote roles", documentIds: ["doc-1"] });
      // No await between the two: the first chat's microtask has not run when it is unmounted.
      const first = render(wrap(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />));
      first.unmount();
      expect(requests, "nothing was sent by the chat that is gone").toHaveLength(0);
      render(wrap(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />));
      await screen.findByText("Here are two roles.", { selector: IN_TRANSCRIPT });
      await settle();
      expect(screen.getAllByText("Find me remote roles", { selector: IN_TRANSCRIPT }), "the sent text, once").toHaveLength(1);
      expect(screen.getAllByText("Here are two roles.", { selector: IN_TRANSCRIPT }), "the reply, once").toHaveLength(1);
      expect(requests, "every request made, cancelled or not").toHaveLength(1);
      expect(requests[0].signal?.aborted ?? false, "and it was not cancelled").toBe(false);
      expect(JSON.parse(requests[0].body).documentIds).toEqual(["doc-1"]);
      expect(actions.renameThreadAction, "the thread is named once").toHaveBeenCalledTimes(1);
    });
  }

  // ?compare=a,b on a conversation: one structured message, then the query is cleared once.
  for (const [name, wrap] of [
    ["in production", (node: React.ReactNode) => node],
    ["in development (StrictMode)", (node: React.ReactNode) => <StrictMode>{node}</StrictMode>],
  ] as const) {
    test(`a ?compare= message ${name}: is sent once and the address is cleared once`, async () => {
      render(wrap(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} compare={["greenhouse:acme:1001", "greenhouse:globex:2002"]} />));
      await screen.findByText("Here are two roles.", { selector: IN_TRANSCRIPT });
      const answered = requests.filter((r) => !r.signal?.aborted);
      expect(answered, "requests that were not cancelled").toHaveLength(1);
      expect(requests, "every request made, cancelled or not").toHaveLength(1);
      expect(answered[0].body).toContain("greenhouse:acme:1001");
      expect(router.replace, "the query is cleared once").toHaveBeenCalledTimes(1);
    });
  }

  test("a chat opened with nothing handed over sends nothing, in either mode", async () => {
    render(<StrictMode><AgentChat threadId={THREAD} initialMessages={[]} notice={null} /></StrictMode>);
    await settle();
    expect(requests).toHaveLength(0);
  });
});
