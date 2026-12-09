// @vitest-environment jsdom
// Task 10 fix round 1, A6: an approval's answer goes once, and a failed answer says so beside the card.
// The SDK's addToolApprovalResponse is replaced (the rest of useChat is real) so a test can hold it
// open or make it fail.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { UIMessage } from "ai";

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
const sdk = vi.hoisted(() => ({ answer: vi.fn<(a: { id: string; approved: boolean }) => Promise<void>>() }));
vi.mock("@ai-sdk/react", async (importOriginal) => {
  const real = await importOriginal<typeof import("@ai-sdk/react")>();
  return {
    ...real,
    useChat: (options: Parameters<typeof real.useChat>[0]) => ({ ...real.useChat(options), addToolApprovalResponse: sdk.answer }),
  };
});

import { AgentChat, APPROVAL_FAILED } from "./AgentChat";
import type { ConfirmDescriptor } from "@/lib/agent/actions/intents";

const THREAD = "22222222-2222-4222-8222-222222222222";
type Part = UIMessage["parts"][number];
const descriptor: ConfirmDescriptor = { title: "Prepare this application?", lines: ["Engineer at Acme"], proposed: [], confirmLabel: "Prepare", danger: false };
const messages: UIMessage[] = [
  { id: "u1", role: "user", parts: [{ type: "text", text: "Prepare it" }], metadata: { status: "complete" } },
  {
    id: "a1",
    role: "assistant",
    parts: [{ type: "tool-start_application_prep", toolCallId: "c-1", state: "approval-requested", input: { jobId: "j" }, approval: { id: "ap-1" } } as Part],
    metadata: { status: "complete" },
  },
];
const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => new Response(null, { status: 500 }));
  vi.stubGlobal("fetch", fetchMock);
  actions.describeApprovalAction.mockReset().mockResolvedValue({ status: "ready", descriptor });
  actions.loadWorkspaceAction.mockReset().mockResolvedValue({ workspace: null, memo: null });
  sdk.answer.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const card = () => screen.findByRole("group", { name: "Prepare this application?" });
const isOff = (el: HTMLElement) => el.getAttribute("aria-disabled") === "true" || (el as HTMLButtonElement).disabled;

for (const [first, second] of [["Prepare", "Prepare"], ["Prepare", "Cancel"], ["Cancel", "Cancel"], ["Cancel", "Prepare"]] as const) {
  test(`${first} then ${second} before the answer settles sends one decision`, async () => {
    let settle: () => void = () => {};
    sdk.answer.mockImplementation(() => new Promise<void>((done) => (settle = done)));
    render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} approvalsEnabled />);
    const group = await card();
    fireEvent.click(within(group, first));
    fireEvent.click(within(group, second));
    await act(async () => {});
    expect(sdk.answer, "one decision while the first is in flight").toHaveBeenCalledTimes(1);
    expect(sdk.answer.mock.calls[0][0]).toMatchObject({ id: "ap-1", approved: first === "Prepare" });
    await act(async () => settle());
    expect(sdk.answer).toHaveBeenCalledTimes(1);
  });
}

test("a failed answer shows one alert beside the card, and its buttons work again", async () => {
  sdk.answer.mockRejectedValueOnce(new Error("offline")).mockImplementation(() => new Promise<void>(() => {}));
  render(<AgentChat threadId={THREAD} initialMessages={messages} notice={null} approvalsEnabled />);
  const group = await card();
  fireEvent.click(within(group, "Prepare"));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain(APPROVAL_FAILED);
  expect(screen.getAllByRole("alert").filter((a) => a.textContent?.includes(APPROVAL_FAILED)), "one alert").toHaveLength(1);
  // Beside the card: the card's next sibling (or inside its wrapper).
  expect(group.parentElement!.contains(alert), "the alert sits with the card").toBe(true);
  await waitFor(() => expect(isOff(within(group, "Prepare")), "Prepare works again").toBe(false));
  expect(isOff(within(group, "Cancel"))).toBe(false);
  // A second try goes through the guard again.
  fireEvent.click(within(group, "Cancel"));
  await act(async () => {});
  expect(sdk.answer).toHaveBeenCalledTimes(2);
  expect(sdk.answer.mock.calls[1][0]).toMatchObject({ id: "ap-1", approved: false });
});

function within(group: HTMLElement, name: string): HTMLElement {
  const button = [...group.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
  if (!button) throw new Error(`no ${name} button in the card: ${[...group.querySelectorAll("button")].map((b) => b.textContent).join(", ")}`);
  return button;
}
