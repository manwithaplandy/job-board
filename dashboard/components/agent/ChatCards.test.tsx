// @vitest-environment jsdom
// The two conversational cards that stay in the chat (spec 10 S9.2): the agent's questions
// (AskUserCard) and a memo change proposal (MemoProposalCard).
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
  executeMemoIntentAction: vi.fn(),
}));
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock("@/app/actions/agent", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./ReviewProgress", () => ({ ReviewProgress: () => null }));

import { answerText, answersText } from "@/lib/agent/actions/answerText";
import { answerMessage } from "@/lib/agent/actions/describe";
import { emptyMemoDoc } from "@/lib/workspaces/memoSchema";
import type { MemoProposal } from "@/lib/workspaces/types";
import type { BlockRows } from "./blocks/types";
import { AgentChat } from "./AgentChat";
import { ANSWERS_TOO_LONG, AskUserCard } from "./AskUserCard";
import { AGENT_TEXT_MAX } from "@/lib/agent/request";
import { INTAKE_ANSWER_MAX } from "./blocks/IntakeQuestionsBlock";
import { MemoProposalCard } from "./MemoProposalCard";

// A finished reply is also read out by the polite live region (fix round 2, A1); a lookup for the
// reply in the transcript leaves that region out.
const TRANSCRIPT_ONLY = { ignore: 'script, style, [data-agent="reply-announcer"], [data-agent="reply-announcer"] *' };

// Astryx controls say disabled through aria-disabled; native ones through the property.
const isDisabled = (el: Element) => (el as HTMLButtonElement).disabled === true || el.getAttribute("aria-disabled") === "true";

const THREAD = "22222222-2222-4222-8222-222222222222";
const PROPOSAL_ID = "55555555-5555-4555-8555-555555555555";

afterEach(cleanup);

describe("answerText", () => {
  test("answersText joins answerText lines with a newline, and answerMessage returns answerText", () => {
    const answers = [
      { questionId: "q1", value: "Remote" },
      { questionId: "q2", value: ["A", "B"] },
    ];
    expect(answersText(answers)).toBe(answerText("q1", "Remote") + "\n" + answerText("q2", ["A", "B"]));
    expect(answerText("q2", ["A", "B"])).toBe("Answer to q2: A, B");
    expect(answerMessage({ name: "answer", questionId: "q2", value: ["A", "B"] })).toBe(answerText("q2", ["A", "B"]));
    expect(answerMessage({ name: "answer", questionId: "q1", value: "Remote" })).toBe(answerText("q1", "Remote"));
  });
});

const QUESTIONS = [
  { id: "q1", label: "Where do you want to work?", kind: "text" as const },
  { id: "q2", label: "Remote preference", kind: "choice" as const, options: ["Remote", "Hybrid"] },
];

function answerBoth() {
  fireEvent.change(screen.getByLabelText("Where do you want to work?"), { target: { value: "Berlin" } });
  fireEvent.click(screen.getByRole("button", { name: "Remote" }));
}

describe("AskUserCard", () => {
  test("two answers and Send call onSend once with answersText; a second press does nothing", () => {
    const onSend = vi.fn();
    render(<AskUserCard questions={QUESTIONS} disabled={false} followed={false} takenBack={0} onSend={onSend} />);
    answerBoth();
    const send = screen.getByRole("button", { name: "Send answers" });
    // Two presses in one tick: the guard cannot wait for a re-render.
    fireEvent.click(send);
    fireEvent.click(send);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith(
      answersText([
        { questionId: "q1", value: "Berlin" },
        { questionId: "q2", value: "Remote" },
      ]),
    );
    expect(isDisabled(screen.getByRole("button", { name: "Answers sent" }))).toBe(true);
  });

  test("two clicks in one tick through the same handler call onSend once", () => {
    const onSend = vi.fn();
    render(<AskUserCard questions={QUESTIONS} disabled={false} followed={false} takenBack={0} onSend={onSend} />);
    answerBoth();
    const send = screen.getByRole("button", { name: "Send answers" });
    act(() => {
      send.click();
      send.click();
    });
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  test("disabled disables the button and the controls, and nothing is sent", () => {
    const onSend = vi.fn();
    render(<AskUserCard questions={QUESTIONS} disabled followed={false} takenBack={0} onSend={onSend} />);
    expect(isDisabled(screen.getByRole("button", { name: "Send answers" }))).toBe(true);
    expect(isDisabled(screen.getByLabelText("Where do you want to work?"))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));
    expect(onSend).not.toHaveBeenCalled();
  });
});

// Stage 1 fix F4 (spec 10 S9.2): answers the route would refuse are never sent, and the card is not
// locked as answered for them.
const FOUR_TEXT = [1, 2, 3, 4].map((n) => ({ id: `q${n}`, label: `Question ${n}`, kind: "text" as const }));

describe("AskUserCard: answers over the message limit", () => {
  test("four answers of the full length are not sent and the card stays open, saying by how much to shorten them", () => {
    const onSend = vi.fn();
    render(<AskUserCard questions={FOUR_TEXT} disabled={false} followed={false} takenBack={0} onSend={onSend} />);
    const long = "x".repeat(INTAKE_ANSWER_MAX);
    for (const q of FOUR_TEXT) fireEvent.change(screen.getByLabelText(q.label), { target: { value: long } });
    const over = answersText(FOUR_TEXT.map((q) => ({ questionId: q.id, value: long }))).length - AGENT_TEXT_MAX;
    expect(over).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain(ANSWERS_TOO_LONG(over));
    expect(isDisabled(screen.getByRole("button", { name: "Send answers" }))).toBe(false);
    expect(isDisabled(screen.getByLabelText("Question 1"))).toBe(false);
    // Shortened enough, the same card sends.
    fireEvent.change(screen.getByLabelText("Question 1"), { target: { value: "x".repeat(INTAKE_ANSWER_MAX - over) } });
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect((onSend.mock.calls[0]?.[0] as string).length).toBe(AGENT_TEXT_MAX);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(isDisabled(screen.getByRole("button", { name: "Answers sent" }))).toBe(true);
  });

  test("the message is in sentence case with no em dash, and counts one character in the singular", () => {
    expect(ANSWERS_TOO_LONG(59)).toBe("Your answers are too long to send. Shorten them by 59 characters.");
    expect(ANSWERS_TOO_LONG(1)).toBe("Your answers are too long to send. Shorten them by 1 character.");
    expect(ANSWERS_TOO_LONG(59)).not.toContain("\u2014");
  });
});

const PROPOSAL: MemoProposal = {
  id: PROPOSAL_ID,
  baseVersion: 2,
  proposedDoc: { ...emptyMemoDoc(), compensation: "At least $180k." },
  rationale: "You skipped jobs for pay.",
  status: "pending",
  source: "interactive",
  createdAt: "2026-11-20T10:00:00.000Z",
};
const MEMO: NonNullable<BlockRows["memo"]> = {
  current: { ...emptyMemoDoc(), compensation: "Market rate." },
  version: 2,
  proposals: { [PROPOSAL_ID]: PROPOSAL },
};

describe("MemoProposalCard", () => {
  beforeEach(() => {
    actions.executeMemoIntentAction.mockReset();
  });

  function mountCard() {
    const onOutcome = vi.fn();
    const refresh = vi.fn();
    const onFailed = vi.fn();
    render(<MemoProposalCard threadId={THREAD} proposalId={PROPOSAL_ID} memo={MEMO} onOutcome={onOutcome} onFailed={onFailed} refresh={refresh} />);
    return { onOutcome, refresh, onFailed };
  }

  test("Approve sends memo.resolve through executeMemoIntentAction, hands the outcome on, then refreshes", async () => {
    const outcome = { kind: "done", toast: "Your memo is updated." };
    actions.executeMemoIntentAction.mockResolvedValue(outcome);
    const { onOutcome, refresh } = mountCard();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(actions.executeMemoIntentAction).toHaveBeenCalledWith(THREAD, { name: "memo.resolve", proposalId: PROPOSAL_ID, decision: "approve" });
    expect(onOutcome).toHaveBeenCalledWith(outcome);
  });

  test("Decline sends memo.resolve decline", async () => {
    actions.executeMemoIntentAction.mockResolvedValue({ kind: "done", toast: "Proposal declined." });
    const { refresh } = mountCard();
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(actions.executeMemoIntentAction).toHaveBeenCalledWith(THREAD, { name: "memo.resolve", proposalId: PROPOSAL_ID, decision: "decline" });
  });

  test("Edit sends memo.review and the navigate outcome is handed on", async () => {
    const outcome = { kind: "navigate", href: "/looking-for" };
    actions.executeMemoIntentAction.mockResolvedValue(outcome);
    const { onOutcome } = mountCard();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(onOutcome).toHaveBeenCalledWith(outcome));
    expect(actions.executeMemoIntentAction).toHaveBeenCalledWith(THREAD, { name: "memo.review", proposalId: PROPOSAL_ID });
  });

  test("a failed action reports onFailed and does not refresh", async () => {
    actions.executeMemoIntentAction.mockRejectedValue(new Error("down"));
    const { onFailed, refresh, onOutcome } = mountCard();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(onFailed).toHaveBeenCalledTimes(1));
    expect(onOutcome).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  test("two presses in one tick send one intent", async () => {
    actions.executeMemoIntentAction.mockResolvedValue({ kind: "done", toast: "x" });
    const { refresh } = mountCard();
    const approve = screen.getByRole("button", { name: "Approve" });
    act(() => {
      approve.click();
      approve.click();
    });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(actions.executeMemoIntentAction).toHaveBeenCalledTimes(1);
  });
});

// --- In the chat ---

const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

function streamReply(chunks: UIMessageChunk[], close = true): Response {
  return createUIMessageStreamResponse({
    stream: new ReadableStream<UIMessageChunk>({
      start(controller) {
        for (const c of chunks) controller.enqueue(c);
        if (close) controller.close();
      },
    }),
  });
}
const textReply = (text: string): UIMessageChunk[] => [
  { type: "start", messageId: "msg-reply" },
  { type: "text-start", id: "t1" },
  { type: "text-delta", id: "t1", delta: text },
  { type: "text-end", id: "t1" },
  { type: "finish" },
];

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => streamReply(textReply("Thanks.")));
  vi.stubGlobal("fetch", fetchMock);
  actions.renameThreadAction.mockReset().mockResolvedValue({ ok: true });
  actions.loadWorkspaceAction.mockReset().mockResolvedValue({ workspace: null, memo: null });
  router.push.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

const askPart = {
  type: "tool-ask_user",
  toolCallId: "ask-1",
  state: "output-available",
  input: { questions: QUESTIONS },
  output: { status: "asked" },
} as UIMessage["parts"][number];
const user = (id: string, text: string): UIMessage => ({ id, role: "user", parts: [{ type: "text", text }], metadata: { status: "complete" } });
const askMessage = (): UIMessage => ({ id: "a1", role: "assistant", parts: [askPart], metadata: { status: "complete" } });

describe("ask_user in the chat", () => {
  test("the last assistant message's card sends one message for two clicks in one tick", async () => {
    render(<AgentChat threadId={THREAD} initialMessages={[user("u1", "Find roles"), askMessage()]} notice={null} />);
    answerBoth();
    const send = screen.getByRole("button", { name: "Send answers" });
    act(() => {
      send.click();
      send.click();
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { text: string };
    expect(body.text).toBe(
      answersText([
        { questionId: "q1", value: "Berlin" },
        { questionId: "q2", value: "Remote" },
      ]),
    );
    await screen.findByText("Thanks.", TRANSCRIPT_ONLY);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("a later user message disables the card", () => {
    render(<AgentChat threadId={THREAD} initialMessages={[user("u1", "Find roles"), askMessage(), user("u2", "Actually, never mind")]} notice={null} />);
    expect(isDisabled(screen.getByRole("button", { name: "Send answers" }))).toBe(true);
    expect(isDisabled(screen.getByLabelText("Where do you want to work?"))).toBe(true);
  });

  test("an earlier ask in a longer history is disabled; only the last assistant message's is live", () => {
    const earlier: UIMessage = { id: "a0", role: "assistant", parts: [askPart], metadata: { status: "complete" } };
    render(
      <AgentChat
        threadId={THREAD}
        initialMessages={[user("u0", "Hi"), earlier, user("u1", "Berlin"), { id: "a1", role: "assistant", parts: [{ type: "text", text: "Noted." }], metadata: { status: "complete" } }]}
        notice={null}
      />,
    );
    expect(isDisabled(screen.getByRole("button", { name: "Send answers" }))).toBe(true);
  });

  test("while a turn is busy the card is disabled", async () => {
    // A reply that never finishes: its ask_user part is the last message while the turn runs.
    fetchMock.mockImplementation(async () =>
      streamReply(
        [
          { type: "start", messageId: "msg-busy" },
          { type: "tool-input-available", toolCallId: "ask-2", toolName: "ask_user", input: { questions: QUESTIONS } },
          { type: "tool-output-available", toolCallId: "ask-2", output: { status: "asked" } },
        ],
        false,
      ),
    );
    render(<AgentChat threadId={THREAD} initialMessages={[]} notice={null} />);
    fireEvent.change(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" }), { target: { value: "Find roles" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const card = await screen.findByRole("button", { name: "Send answers" });
    expect(isDisabled(card)).toBe(true);
    expect(isDisabled(screen.getByLabelText("Where do you want to work?"))).toBe(true);
  });
});

describe("ask_user answers the route refuses", () => {
  test("a refused send (nothing stored) leaves the card live with its answers, so they can be sent again", async () => {
    fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify({ reason: "busy" }), { status: 409, headers: { "content-type": "application/json" } }));
    render(<AgentChat threadId={THREAD} initialMessages={[user("u1", "Find roles"), askMessage()]} notice={null} />);
    answerBoth();
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    // The message came back out; the card is live again, not "Answers sent".
    const send = await screen.findByRole("button", { name: "Send answers" });
    await waitFor(() => expect(isDisabled(send)).toBe(false));
    expect(screen.queryByRole("button", { name: "Answers sent" })).toBeNull();
    expect(screen.getByLabelText("Where do you want to work?")).toHaveProperty("value", "Berlin");
    fireEvent.click(send);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const body = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as { text: string };
    expect(body.text).toBe(
      answersText([
        { questionId: "q1", value: "Berlin" },
        { questionId: "q2", value: "Remote" },
      ]),
    );
    await screen.findByText("Thanks.", TRANSCRIPT_ONLY);
  });

  test("a sent answer stays answered once the reply arrives", async () => {
    render(<AgentChat threadId={THREAD} initialMessages={[user("u1", "Find roles"), askMessage()]} notice={null} />);
    answerBoth();
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));
    await screen.findByText("Thanks.", TRANSCRIPT_ONLY);
    expect(isDisabled(screen.getByRole("button", { name: "Answers sent" }))).toBe(true);
  });
});

describe("ask_user parts that are not a finished, valid call draw no live card", () => {
  const part = (state: string, input: unknown) =>
    ({ type: "tool-ask_user", toolCallId: "ask-x", state, input, ...(state === "output-error" ? { errorText: "refused" } : { output: { status: "asked" } }) }) as UIMessage["parts"][number];
  const render1 = (p: UIMessage["parts"][number]) =>
    render(<AgentChat threadId={THREAD} initialMessages={[user("u1", "Find roles"), { id: "a1", role: "assistant", parts: [p], metadata: { status: "complete" } }]} notice={null} />);

  test("duplicate question ids", () => {
    render1(part("output-available", { questions: [QUESTIONS[0], { ...QUESTIONS[1], id: "q1" }] }));
    expect(screen.queryByRole("button", { name: "Send answers" })).toBeNull();
  });
  test("a choice question with no options", () => {
    render1(part("output-available", { questions: [{ id: "q1", label: "Remote?", kind: "choice" }] }));
    expect(screen.queryByRole("button", { name: "Send answers" })).toBeNull();
  });
  test("an output-error part", () => {
    render1(part("output-error", { questions: QUESTIONS }));
    expect(screen.queryByRole("button", { name: "Send answers" })).toBeNull();
  });
  test("an input-streaming part", () => {
    render1(part("input-streaming", { questions: QUESTIONS }));
    expect(screen.queryByRole("button", { name: "Send answers" })).toBeNull();
  });
  test("a valid output-available part still draws the live card", () => {
    render1(part("output-available", { questions: QUESTIONS }));
    expect(isDisabled(screen.getByLabelText("Where do you want to work?"))).toBe(false);
  });
});

describe("propose_memo_change in the chat", () => {
  const memoPart = (output: unknown) =>
    ({ type: "tool-propose_memo_change", toolCallId: "pm-1", state: "output-available", input: {}, output }) as UIMessage["parts"][number];
  const messages = (output: unknown): UIMessage[] => [
    user("u1", "I want 180k"),
    { id: "a1", role: "assistant", parts: [memoPart(output)], metadata: { status: "complete" } },
  ];

  test("a result with a proposalId draws the memo card from the workspace's memo; Edit reaches the router", async () => {
    actions.executeMemoIntentAction.mockResolvedValue({ kind: "navigate", href: "/looking-for" });
    render(
      <AgentChat
        threadId={THREAD}
        initialMessages={messages({ status: "done", proposalId: PROPOSAL_ID, diff: [] })}
        notice={null}
        workspace={{ workspace: null, memo: MEMO }}
      />,
    );
    expect(screen.getByText("You skipped jobs for pay.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/looking-for"));
    expect(actions.executeMemoIntentAction).toHaveBeenCalledWith(THREAD, { name: "memo.review", proposalId: PROPOSAL_ID });
  });

  test("a refusal result without a proposalId draws no card", () => {
    render(<AgentChat threadId={THREAD} initialMessages={messages({ status: "refused", reason: "memo_too_long" })} notice={null} workspace={{ workspace: null, memo: MEMO }} />);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });
});
