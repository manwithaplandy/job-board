// @vitest-environment jsdom
// An approval's answer goes once, and a failed answer request shows the page's general failure alert (Task 10 fix
// round 1, A6; rewritten in fix round 2, A3, on the real sequence). useChat is the SDK's own: its
// addToolApprovalResponse only marks the waiting part answered, the request goes out after it in sendMessage, and a
// refused or failed request arrives in onError. Only fetch is stubbed.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createUIMessageStreamResponse, type UIMessage, type UIMessageChunk } from "ai";

const actions = vi.hoisted(() => ({
  renameThreadAction: vi.fn(),
  newThread: vi.fn(),
  loadWorkspaceAction: vi.fn(),
  describeApprovalAction: vi.fn(),
  describeFrameIntentAction: vi.fn(),
  reportSurfaceFailure: vi.fn(),
  setThreadVariantAction: vi.fn(),
  setDefaultVariantAction: vi.fn(),
}));
vi.mock("@/app/actions/agent", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("./ReviewProgress", () => ({ ReviewProgress: () => null }));

import { AgentChat } from "./AgentChat";
import type { ConfirmDescriptor } from "@/lib/agent/actions/intents";

const THREAD = "22222222-2222-4222-8222-222222222222";
type Part = UIMessage["parts"][number];
const descriptorFor = (id: string): ConfirmDescriptor => ({
  title: id === "ap-1" ? "Prepare this application?" : "Prepare the second application?",
  lines: ["Engineer at Acme"],
  proposed: [],
  confirmLabel: "Prepare",
  danger: false,
});
const approvalPart = (call: string, id: string) =>
  ({ type: "tool-start_application_prep", toolCallId: call, state: "approval-requested", input: { jobId: "j" }, approval: { id } }) as Part;
const conversation = (...parts: Part[]): UIMessage[] => [
  { id: "u1", role: "user", parts: [{ type: "text", text: "Prepare it" }], metadata: { status: "complete" } },
  { id: "a1", role: "assistant", parts, metadata: { status: "complete" } },
];
const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();
const agentCalls = () => fetchMock.mock.calls.filter(([input]) => String(input) === "/api/agent");
const bodyOf = (i: number) => JSON.parse(String(agentCalls()[i][1]?.body)) as Record<string, unknown>;

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => Response.json({ error: "internal" }, { status: 500 }));
  vi.stubGlobal("fetch", fetchMock);
  actions.describeApprovalAction.mockReset().mockImplementation(async (_thread: string, id: string) => ({ status: "ready", descriptor: descriptorFor(id) }));
  actions.loadWorkspaceAction.mockReset().mockResolvedValue({ workspace: null, memo: null });
  actions.renameThreadAction.mockReset().mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const card = (title = "Prepare this application?") => screen.findByRole("group", { name: title });
const isOff = (el: HTMLElement) => el.getAttribute("aria-disabled") === "true" || (el as HTMLButtonElement).disabled;

for (const [first, second] of [["Prepare", "Prepare"], ["Prepare", "Cancel"], ["Cancel", "Cancel"], ["Cancel", "Prepare"]] as const) {
  test(`${first} then ${second} before the answer settles sends one decision`, async () => {
    // The request is held open, so the second press lands while the first is in flight.
    fetchMock.mockImplementation(() => new Promise<Response>(() => {}));
    render(<AgentChat threadId={THREAD} initialMessages={conversation(approvalPart("c-1", "ap-1"))} notice={null} approvalsEnabled />);
    const group = await card();
    fireEvent.click(within(group, first));
    fireEvent.click(within(group, second));
    await waitFor(() => expect(agentCalls()).toHaveLength(1));
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    expect(agentCalls(), "one decision while the first is in flight").toHaveLength(1);
    expect(bodyOf(0)).toMatchObject({ kind: "approval", approvalId: "ap-1", approved: first === "Prepare" });
  });
}

test("a failed answer request: one request for a double press, the general failure alert once, focus kept off the page", async () => {
  render(<AgentChat threadId={THREAD} initialMessages={conversation(approvalPart("c-1", "ap-1"))} notice={null} approvalsEnabled />);
  const group = await card();
  const prepare = within(group, "Prepare");
  prepare.focus();
  fireEvent.click(prepare);
  fireEvent.click(prepare);
  const alert = await screen.findByRole("alert");
  expect(agentCalls(), "one request").toHaveLength(1);
  expect(bodyOf(0)).toMatchObject({ kind: "approval", approvalId: "ap-1", approved: true });
  await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
  expect(screen.getAllByRole("alert"), "the general failure alert, once").toEqual([alert]);
  expect(alert.closest('[data-agent="notices"]'), "the page's general alert, under the transcript").not.toBeNull();
  expect(document.body.textContent).not.toContain("Your answer could not be sent");
  // The answered card went with the request (the SDK marked its part answered); focus did not fall to the page.
  expect(screen.queryByRole("group", { name: "Prepare this application?" })).toBeNull();
  expect(document.activeElement).not.toBe(document.body);
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Message" }));
});

test("the guard holds per approval: after the first's request fails, the next waiting approval is answered once", async () => {
  render(<AgentChat threadId={THREAD} initialMessages={conversation(approvalPart("c-1", "ap-1"), approvalPart("c-2", "ap-2"))} notice={null} approvalsEnabled />);
  fireEvent.click(within(await card(), "Prepare"));
  await screen.findByRole("alert");
  // The second approval waits in the same reply: its card comes up, ready, and one press sends one answer.
  const second = await card("Prepare the second application?");
  await waitFor(() => expect(isOff(within(second, "Cancel")), "the second card is not held by the first's guard").toBe(false));
  fireEvent.click(within(second, "Cancel"));
  fireEvent.click(within(second, "Cancel"));
  await waitFor(() => expect(agentCalls()).toHaveLength(2));
  await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
  expect(agentCalls()).toHaveLength(2);
  expect(bodyOf(1)).toMatchObject({ kind: "approval", approvalId: "ap-2", approved: false });
});

// Fix round 3, A4: the same approval, presented again on the same mounted chat after its request failed, can be
// answered: the failure released its guard. (The test above would pass with the first approval's id still held.)
test("after a failed answer request, the same approval presented again sends a request when pressed", async () => {
  fetchMock
    .mockImplementationOnce(async () => Response.json({ error: "internal" }, { status: 500 }))
    .mockImplementationOnce(async () =>
      createUIMessageStreamResponse({
        stream: new ReadableStream<UIMessageChunk>({
          start(controller) {
            for (const c of [
              { type: "start", messageId: "a2" },
              { type: "tool-input-available", toolCallId: "c-3", toolName: "start_application_prep", input: { jobId: "j" } },
              { type: "tool-approval-request", approvalId: "ap-1", toolCallId: "c-3" },
              { type: "finish" },
            ] satisfies UIMessageChunk[])
              controller.enqueue(c);
            controller.close();
          },
        }),
      }),
    )
    .mockImplementation(() => new Promise<Response>(() => {}));
  render(<AgentChat threadId={THREAD} initialMessages={conversation(approvalPart("c-1", "ap-1"))} notice={null} approvalsEnabled />);
  fireEvent.click(within(await card(), "Prepare"));
  await screen.findByRole("alert");
  expect(screen.queryByRole("group", { name: "Prepare this application?" }), "the failed card went").toBeNull();
  // The next turn's reply asks for the same approval again.
  fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Try that again" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  const again = await card();
  await waitFor(() => expect(isOff(within(again, "Prepare")), "the card is not held by the failed request's guard").toBe(false));
  fireEvent.click(within(again, "Prepare"));
  await waitFor(() => expect(agentCalls()).toHaveLength(3));
  expect(bodyOf(2)).toMatchObject({ kind: "approval", approvalId: "ap-1", approved: true });
});

test("a refused answer request (409) also shows the general alert once and nothing beside a card", async () => {
  fetchMock.mockImplementation(async () => Response.json({ error: "turn_in_progress" }, { status: 409 }));
  render(<AgentChat threadId={THREAD} initialMessages={conversation(approvalPart("c-1", "ap-1"))} notice={null} approvalsEnabled />);
  fireEvent.click(within(await card(), "Prepare"));
  const alert = await screen.findByRole("alert");
  await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
  expect(screen.getAllByRole("alert")).toEqual([alert]);
  expect(agentCalls()).toHaveLength(1);
  expect(document.activeElement).not.toBe(document.body);
});

function within(group: HTMLElement, name: string): HTMLElement {
  const button = [...group.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
  if (!button) throw new Error(`no ${name} button in the card: ${[...group.querySelectorAll("button")].map((b) => b.textContent).join(", ")}`);
  return button;
}
