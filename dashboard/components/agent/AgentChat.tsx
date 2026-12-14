"use client";

import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useChat } from "@ai-sdk/react";
import { createIdGenerator, DefaultChatTransport, getToolName, isToolUIPart, type UIMessage } from "ai";
import { z } from "zod";
import type { WorkspaceLoad } from "@/app/actions/agent";
import { useAgentHost } from "./agentHost";
import { useGenerationTracker } from "@/components/generation/GenerationToastProvider";
import { Alert } from "@/components/ui/SystemStates";
import { useAppToast } from "@/components/ui/useAppToast";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { Button } from "@astryxdesign/core/Button";
import { ChatMessage, ChatMessageBubble, ChatMessageList } from "@astryxdesign/core/Chat";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { AGENT_LIMITS, OUTPUT_LIMIT_CODE } from "@/lib/agent/config";
import { CONFIRMATIONS_UNAVAILABLE } from "@/lib/agent/approvalSecret";
import { compareMessage } from "@/lib/agent/actions/compareText";
import type { PendingApproval } from "@/lib/agent/actions/approvalCard";
import type { ActionIntent, ConfirmDescriptor, IntentOutcome } from "@/lib/agent/actions/intents";
import { isViewMessageId, ViewSourceSchema, type AgentRequest } from "@/lib/agent/request";
import { AskUserInputSchema } from "@/lib/agent/surfaces/v1/intakeQuestions";
import type { ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import { titleFromFirstMessage } from "@/lib/agent/titles";
import { parseGenerationJob } from "@/lib/generationJobCodec";
import { AgentNotice, agentNoticeTitle, type AgentBlockingNotice } from "./AgentNotice";
import { AskUserCard } from "./AskUserCard";
import { AttachButton, type AttachedDocument } from "./AttachButton";
import { Composer } from "./Composer";
import { MemoProposalCard } from "./MemoProposalCard";
import { ConfirmCard } from "./ConfirmCard";
import { EmptyState } from "./EmptyState";
import { stashFirstMessage, takeFirstMessage } from "./firstMessage";
import { ReviewProgress } from "./ReviewProgress";
import { intentViewHref, showUndoToast, showViewToast, writeToastText, writeViewHref, type ToastView } from "./UndoToast";
import { currentStepLabel, summarizeSteps, type StepsState } from "@/lib/agent/steps";
import { AgentMarkdown } from "./AgentMarkdown";
import { StepsRow } from "./StepsRow";
import { ExpandedStatus, type ExpandedOutcome } from "./ExpandedStatus";
import { AgentShellContext } from "./AgentPageView";
import { diffWorkspace } from "./workspace/diff";
import { PaneSwitch } from "./workspace/PaneSwitch";
import { PANE_HOOK, usePanes, type Pane } from "./workspace/usePanes";
import { useIsSplitViewport } from "./workspace/useSplitViewport";
import { shownJobIds } from "./workspace/shownJobs";
import { useWorkspace } from "./workspace/useWorkspace";
import { SHOW_WORKSPACE, WorkspacePane } from "./workspace/WorkspacePane";
import { ReceiptAnnouncer, RECEIPT_SHOWED, RECEIPT_SHOWED_GONE, WorkspaceReceipt } from "./workspace/WorkspaceReceipt";
import { acceptedEditReceipt } from "@/lib/agent/workspace/editOutput";
import { acceptedLiveDocumentReceipt, isLiveDocumentMutationTool } from "@/lib/agent/workspace/liveDocumentOutput";

// The agent chat (plan Tasks 0.14 and 1.20). The server owns history (D7): every request
// carries only the thread id and either the new message's id, text and attached document
// ids, or an approval decision; the route loads the rest from agent_messages. Assistant
// text is drawn as markdown by AgentMarkdown, as React elements only: no raw HTML, and no
// links or images (spec section 10). The user's text stays plain. The one rich output is
// a surface, and it is rendered only by SurfaceHost from the server-parsed surface row,
// never from the tool part's own payload. Every view lives in the workspace pane beside the
// chat (spec 10 S9.1, S10.1); a present or accepted edit_workspace part leaves a one-line
// receipt where it was made. Below 1100px the chat and the workspace are two swipeable panes
// with a switch above them (S10.2).
// Approvals and high-risk intents show only the fixed ConfirmCard, built on the server from
// database values.

const generateId = createIdGenerator({ prefix: "u", size: 16 });
// PR 6 (spec 08 S10.4): the id of a message sent from a view's ask. Its "view-" prefix is the
// message's provenance: the route requires the matching source, and the turn that answers it
// (or a Retry of it) is built without write tools.
const viewId = createIdGenerator({ prefix: "view", size: 16 });

/** PR 6: the caption under a message sent from a view (derived from its id, so it survives a reload). */
export const SENT_FROM_VIEW = "Sent from a view";
/** PR 6: why a view's pending ask cannot be sent right now (Send's accessible description). */
export const ASK_WAIT_REPLY = "Wait for the current reply.";
export const ASK_ANSWER_CONFIRM = "Answer the confirmation first.";

// A stored message's metadata (lib/agent/threads.ts loadMessages): a total parse, so a
// stray shape reads as "no status" rather than crashing the page.
const metadataSchema = z.object({
  status: z.enum(["complete", "pending", "failed"]),
  createdAt: z.string().optional(),
});

function metaOf(m: UIMessage): z.infer<typeof metadataSchema> | null {
  const r = metadataSchema.safeParse(m.metadata);
  return r.success ? r.data : null;
}

function textOf(m: UIMessage): string {
  return m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
}

/**
 * A reply's text parts as one announcement (fix round 3, B2): each part on its own line, never glued end to end
 * (text, a tool, more text reads as two sentences, not one run-on word).
 */
function spokenText(parts: UIMessage["parts"]): string {
  return parts
    .flatMap((p) => (p.type === "text" ? [p.text.trim()] : []))
    .filter((t) => t !== "")
    .join("\n");
}

/** How the page reads the end of a reply's stream (fix round 3, A2), the one place a turn's end is judged. */
type StreamEnd = "completed" | "failed" | "cut";
function streamEnd(e: { isAbort: boolean; isDisconnect: boolean; isError: boolean; finishReason?: string }): StreamEnd {
  // A last step the model ended with "error" is a failed turn: the server stores it as failed (lib/agent/loop.ts),
  // and the page shows it as it shows an error mid-stream.
  if (e.isError || e.finishReason === "error") return "failed";
  if (e.isAbort || e.isDisconnect || e.finishReason === "interrupted") return "cut";
  return "completed";
}

/** How long a finished reply stays in the announcer (fix round 3, B3): React Aria's announcer interval. */
export const ANNOUNCER_CLEAR_MS = 7_000;

/**
 * The end-of-turn bookkeeping, run once per turn however the turn ended (fix round 4, A2). The SDK reports a failed
 * turn twice (onError, then onFinish) and the page fails a finish-only error from onFinish, so both callbacks call
 * `end`; only the first call of a turn runs `bookkeeping`. `start` opens the next turn.
 */
export function turnEnder(bookkeeping: () => void): { start(): void; end(): void } {
  let ended = false;
  return {
    start: () => void (ended = false),
    end: () => {
      if (ended) return;
      ended = true;
      bookkeeping();
    },
  };
}

/**
 * A reply that never finished: a failed assistant row, or one still pending after the
 * stale-turn window (the server aborts such a run on the next turn, AGENT_LIMITS.staleTurnMs).
 */
function isUnfinished(m: UIMessage, now: number): boolean {
  if (m.role !== "assistant") return false;
  const meta = metaOf(m);
  if (!meta) return false;
  if (meta.status === "failed") return true;
  if (meta.status !== "pending" || !meta.createdAt) return false;
  const at = Date.parse(meta.createdAt);
  return Number.isFinite(at) && now - at > AGENT_LIMITS.staleTurnMs;
}

/**
 * A stored reply still pending inside the stale-turn window: its run may still be going on
 * the server, but this page did not start it and cannot follow it.
 */
function isStillPending(m: UIMessage, now: number): boolean {
  return m.role === "assistant" && metaOf(m)?.status === "pending" && !isUnfinished(m, now);
}

/** The last reply never finished. */
function isInterrupted(messages: UIMessage[], now: number): boolean {
  const last = messages.at(-1);
  return last !== undefined && isUnfinished(last, now);
}

/**
 * What a failed request means for the page. `rollback` is true when nothing was stored,
 * so the optimistic message comes back out and its text returns to the composer.
 */
type Rejection = ({ notice: AgentBlockingNotice } | { message: string }) & { rollback: boolean };

export const GENERIC_PROBLEM = "The assistant could not answer just now. Try again.";
export const UNAVAILABLE_PROBLEM = "The assistant is unavailable right now. Try again later.";
export const RATE_LIMITED_PROBLEM = "Too many requests right now. Try again in a minute.";
export const PROVIDER_DOWN_PROBLEM = "The assistant's service is having trouble. Try again in a moment.";
export const OUTPUT_LIMIT_PROBLEM = "The reply got too long and was cut off before it finished. Retry, or ask for less at once.";

/**
 * The sentence for a turn that failed mid-stream. The route sends only a fixed reason
 * code as the stream's error text (lib/agent/modelError.ts: model_error:<status>; lib/agent/config.ts:
 * OUTPUT_LIMIT_CODE for a reply cut off at its output limit), never the provider's own words;
 * anything else reads as the generic line.
 */
export function problemFromStreamError(errorText: string): string {
  if (errorText.trim() === OUTPUT_LIMIT_CODE) return OUTPUT_LIMIT_PROBLEM;
  const m = /^model_error:(\d{3})$/.exec(errorText.trim());
  if (!m) return GENERIC_PROBLEM;
  const status = Number(m[1]);
  // A bad key, no credits, or no access to the model: nothing the user can fix.
  if (status === 401 || status === 402 || status === 403) return UNAVAILABLE_PROBLEM;
  if (status === 429) return RATE_LIMITED_PROBLEM;
  if (status >= 500) return PROVIDER_DOWN_PROBLEM;
  return GENERIC_PROBLEM;
}
const INTENT_DROPPED = "That action isn't available any more.";
const INTENT_FAILED = "That action could not run. Try again.";
const APPROVAL_INVALID = "This request can't be confirmed. Ask again.";
/** An approval's answer did not go through; the card stays with its buttons usable. */

// The route's own refusals, each answered before anything is stored (app/api/agent/route.ts).
// Any other status (a 5xx) may come after the server stored the user message, so the
// message stays and a reload shows what was kept.
const NOTHING_STORED = new Set([400, 402, 404, 409, 429, 503]);

function rejectionFrom(status: number, body: unknown): Rejection {
  const rollback = NOTHING_STORED.has(status);
  const reason = z.object({ reason: z.string() }).safeParse(body);
  if (status === 429) return { rollback, notice: reason.success && reason.data.reason === "monthly_ceiling" ? "monthly_ceiling" : "daily_ceiling" };
  if (status === 503) return { rollback, notice: "agent_disabled" };
  if (status === 402) return { rollback, notice: "no_plan" };
  if (status === 409) return { rollback, message: "A reply is still being written in this conversation. Wait for it to finish, then send again." };
  if (status === 404) return { rollback, message: "This conversation was not found. Start a new one from the list." };
  return { rollback, message: GENERIC_PROBLEM };
}

// How often the stale-turn check is re-run, so a pending reply turns "interrupted" once
// it passes AGENT_LIMITS.staleTurnMs without a reload.
const CLOCK_TICK_MS = 15_000;

// What a send passes to the transport beside the messages (sendMessage's options.body).
const requestExtraSchema = z.object({
  documentIds: z.array(z.string()).optional(),
  approval: z.object({ approvalId: z.string(), approved: z.boolean() }).optional(),
  // PR 6: a message sent from a view's ask names the view it came from.
  source: ViewSourceSchema.optional(),
});

/**
 * The HTTP transport plus a small ledger of the request in flight: its message id and
 * text, and how the route rejected it, so a rejection can take the optimistic message
 * back out and return the text to the composer. An approval has no message of its own
 * to take back.
 */
function chatTransport(threadId: string) {
  // `retry`: the request answered a stored question again, so a refusal keeps it on screen.
  // `view`: the message came from a view's ask, so a refusal does not put its text in the
  // composer (where it would go out again as a typed message, spec 08 S10.2).
  let sent: { id: string; text: string; retry: boolean; view: boolean } | null = null;
  let rejected: Rejection | null = null;
  const transport = new DefaultChatTransport<UIMessage>({
    api: "/api/agent",
    prepareSendMessagesRequest: ({ messages, body: extraRaw, trigger }) => {
      const extra = requestExtraSchema.safeParse(extraRaw ?? {});
      const approval = extra.success ? extra.data.approval : undefined;
      rejected = null;
      if (approval) {
        sent = null;
        const body: AgentRequest = { threadId, kind: "approval", approvalId: approval.approvalId, approved: approval.approved };
        return { body };
      }
      const last = messages.at(-1);
      const text = last ? textOf(last) : "";
      // Retry (regenerate): the server reads the stored question by id; nothing is resent.
      if (trigger === "regenerate-message" && last?.role === "user") {
        const body: AgentRequest = { threadId, kind: "retry", id: last.id };
        sent = { id: last.id, text, retry: true, view: isViewMessageId(last.id) };
        return { body };
      }
      const documentIds = extra.success ? (extra.data.documentIds ?? []) : [];
      const source = extra.success ? extra.data.source : undefined;
      const body: AgentRequest = {
        threadId,
        kind: "message",
        id: last?.id ?? generateId(),
        text,
        ...(documentIds.length > 0 ? { documentIds } : {}),
        ...(source ? { source } : {}),
      };
      sent = { id: body.id, text, retry: false, view: source !== undefined };
      return { body };
    },
    fetch: async (input, init) => {
      let res: Response;
      try {
        res = await globalThis.fetch(input, init);
      } catch (e) {
        // A network failure: treated like a refusal, so the text goes back to the
        // composer for a resend (unless the user aborted it, which is no error).
        if (!init?.signal?.aborted) rejected = { rollback: true, message: GENERIC_PROBLEM };
        throw e;
      }
      if (!res.ok) rejected = rejectionFrom(res.status, await res.clone().json().catch(() => null));
      return res;
    },
  });
  const book = {
    take: () => {
      const out = { sent, rejected };
      rejected = null;
      return out;
    },
  };
  return { transport, book };
}

type ToolPart = Extract<UIMessage["parts"][number], { toolCallId: string }>;

function toolPartsOf(m: UIMessage): ToolPart[] {
  return m.parts.filter((p): p is ToolPart => isToolUIPart(p));
}

// What the page reads of a present result: the stored row's id and the outcome. The
// payload is never read (the view is drawn from the stored row).
const presentOutputSchema = z.object({ surfaceId: z.uuid().optional(), outcome: z.string().optional() });
const writeOutputSchema = z.object({ status: z.literal("done"), actionId: z.number().int().positive() });
// The approval tools that start a generation, and the outputs that mean one is running.
const PREP_TOOLS: ReadonlySet<string> = new Set(["start_application_prep", "refine_documents", "generate_documents"]);
const prepOutputSchema = z.object({ status: z.enum(["started", "already_running"]), generation: z.unknown().optional() });
// propose_memo_change's result: the proposal's id, which is all the card reads (the diff it draws
// comes from the workspace's memo rows, not from the tool's output).
const proposeMemoOutputSchema = z.object({ proposalId: z.uuid() });
// The loose reading of ask_user's questions, for a stored part the card cannot draw (no ids or
// kinds): they are shown as plain text.
const askUserInputSchema = z.object({ questions: z.array(z.object({ label: z.string(), options: z.array(z.string()).optional() })) });

/** What a present part stands for: a view still being written, its stored row, or nothing. */
export type PresentView = { kind: "building" } | { kind: "none" } | { kind: "surface"; surfaceId: string };

export function presentView(part: ToolPart): PresentView {
  if (part.state === "input-streaming" || part.state === "input-available") return { kind: "building" };
  if (part.state !== "output-available") return { kind: "none" };
  const out = presentOutputSchema.safeParse(part.output);
  // An invalid payload or a turn past its views stored nothing: the steps row says so.
  if (!out.success || out.data.outcome === "invalid" || out.data.outcome === "limit" || !out.data.surfaceId) return { kind: "none" };
  return { kind: "surface", surfaceId: out.data.surfaceId };
}

function isPresentToolName(name: string): name is "present" | "present_visual" {
  return name === "present" || name === "present_visual";
}

/** The surface a present or present_visual part produced, or null. */
function presentedSurfaceId(part: ToolPart): string | null {
  if (!isPresentToolName(getToolName(part))) return null;
  const view = presentView(part);
  return view.kind === "surface" ? view.surfaceId : null;
}

/** The receipt of an edit_workspace or live document tool part whose output succeeded, or null. */
function editReceipt(part: ToolPart) {
  if (part.state !== "output-available") return null;
  const name = getToolName(part);
  if (name === "edit_workspace") return acceptedEditReceipt(part.output);
  if (isLiveDocumentMutationTool(name)) return acceptedLiveDocumentReceipt(part.output);
  return null;
}

/** A completed part that stored something the workspace shows: a view, an accepted workspace edit, or a live document update. */
function storedForWorkspace(part: ToolPart): boolean {
  return presentedSurfaceId(part) !== null || editReceipt(part) !== null;
}

/** The last present, edit_workspace or live document part of a message that is still being written, or null. */
function buildingPartOf(m: UIMessage | undefined): { toolName: string; input: unknown } | null {
  if (!m || m.role !== "assistant") return null;
  const part = toolPartsOf(m).findLast((p) => {
    const name = getToolName(p);
    return (
      (isPresentToolName(name) || name === "edit_workspace" || name === "create_live_document" || name === "update_live_document") &&
      presentView(p).kind === "building"
    );
  });
  return part ? { toolName: getToolName(part), input: part.input } : null;
}

/** The first approval in the last assistant message that waits for the user (an automatic one never does). */
function waitingApproval(messages: UIMessage[]): { id: string } | null {
  const last = messages.at(-1);
  if (!last || last.role !== "assistant") return null;
  for (const part of toolPartsOf(last)) {
    if (part.state === "approval-requested" && part.approval.isAutomatic !== true) return { id: part.approval.id };
  }
  return null;
}

/** ask_user's questions, shown in the answer as plain text (the answer is the user's next message). */
function AskUserQuestions({ part }: { part: ToolPart }) {
  const input = askUserInputSchema.safeParse(part.input);
  if (!input.success) return null;
  return (
    <ul className="agent-message__questions" data-part="questions">
      {input.data.questions.map((q, i) => (
        <li key={i}>
          {q.label}
          {q.options && q.options.length > 0 ? ` (${q.options.join(", ")})` : ""}
        </li>
      ))}
    </ul>
  );
}

/** An assistant message's steps row: its state, the working label and time, and whether it is open. */
type StepsView = { state: StepsState; elapsedMs: number; open: boolean; onToggle: () => void };

function MessageView({
  message,
  renderPresent,
  renderCard,
  steps,
}: {
  message: UIMessage;
  /** What stands at a present or edit_workspace part: its receipt, or nothing (spec 10 S9.1). */
  renderPresent: (part: ToolPart) => ReactNode;
  /** The chat card of an ask_user or propose_memo_change part, or null (spec 10 S9.2). */
  renderCard: (part: ToolPart, message: UIMessage) => ReactNode;
  /** Assistant messages only; null for the user's. */
  steps: StepsView | null;
}) {
  const who = message.role === "user" ? "You" : "Assistant";
  // Memoised on the parts: the page re-renders every message on each clock tick (1 s while
  // a turn runs), and a stored message's parts never change.
  const hasSteps = steps !== null;
  // A turn that is over (done or stopped) never gives a call its missing result (lib/agent/steps.ts).
  const over = steps !== null && (steps.state === "done" || steps.state === "stopped");
  const summary = useMemo(() => (hasSteps ? summarizeSteps(message.parts, { over }) : null), [hasSteps, message.parts, over]);
  // Parts render in stored order. A tool call is a step, shown only in the steps row,
  // except present and edit_workspace (a receipt stands where it was made), ask_user (its questions are a card)
  // and propose_memo_change (its proposal is a card).
  const shown = message.parts.flatMap((part, i): ReactNode[] => {
    if (part.type === "text") {
      if (part.text.trim() === "") return [];
      // The user's own words stay plain text; the assistant's are drawn as markdown.
      return message.role === "assistant"
        ? [<AgentMarkdown key={i} text={part.text} />]
        : [<Text as="p" key={i} className="agent-message__text" data-part="text">{part.text}</Text>];
    }
    if (!isToolUIPart(part)) return [];
    const name = getToolName(part);
    if (isPresentToolName(name) || name === "edit_workspace" || isLiveDocumentMutationTool(name)) {
      const view = renderPresent(part);
      return view ? [<Fragment key={i}>{view}</Fragment>] : [];
    }
    if (name === "ask_user" || name === "propose_memo_change") {
      const card = renderCard(part, message);
      return card ? [<Fragment key={i}>{card}</Fragment>] : [];
    }
    return [];
  });
  const row =
    steps && summary && (steps.state === "working" || steps.state === "pending" || summary.total > 0) ? (
      <StepsRow
        id={`steps-${message.id}`}
        summary={summary}
        state={steps.state}
        currentLabel={steps.state === "working" ? currentStepLabel(message.parts) : undefined}
        elapsedMs={steps.elapsedMs}
        open={steps.open}
        onToggle={steps.onToggle}
      />
    ) : null;
  // A reply with nothing to show (a failed turn with no steps) is not drawn as an empty
  // bubble; the error line stands in.
  if (shown.length === 0 && row === null) return null;
  // PR 6 (spec 08 S10.4): a message sent from a view keeps its bubble and has a caption under
  // it, read from the id prefix, so it shows after a reload too.
  if (message.role === "user" && isViewMessageId(message.id)) {
    return (
      <ChatMessage sender="user" className="agent-message" data-message-id={message.id} data-message-role="user" data-from-view="true">
        <span className="sr-only" data-part="role">{who}</span>
        <ChatMessageBubble
          data-part="bubble"
          metadata={
            <Text as="p" type="supporting" color="secondary" data-part="from-view">
              {SENT_FROM_VIEW}
            </Text>
          }
        >
          {shown}
        </ChatMessageBubble>
      </ChatMessage>
    );
  }
  // The user's words sit in a bubble; an assistant reply has none (spec 08 section 4.2): views
  // sit inside it, and a box in a box reads as clutter.
  return message.role === "user" ? (
    <ChatMessage sender="user" className="agent-message" data-message-id={message.id} data-message-role="user">
      <span className="sr-only" data-part="role">{who}</span>
      <ChatMessageBubble>{shown}</ChatMessageBubble>
    </ChatMessage>
  ) : (
    <ChatMessage sender="assistant" className="agent-message agent-message--assistant" data-message-id={message.id} data-message-role={message.role}>
      <span className="sr-only" data-part="role">{who}</span>
      {row}
      {shown}
    </ChatMessage>
  );
}

/**
 * A failed or interrupted reply, shown once in the transcript where the answer would have
 * been, with Retry when the question can be sent again.
 */
function TurnError({ title, text, onRetry }: { title?: string; text: string; onRetry: (() => void) | null }) {
  return (
    <div className="agent-turn-error" data-agent="turn-error">
      <Alert tone="danger" title={title} action={onRetry ? <Button label="Retry" variant="secondary" onClick={onRetry} /> : undefined}>
        {text}
      </Alert>
    </div>
  );
}

export const INTERRUPTED_TITLE = "This reply was interrupted";
export const INTERRUPTED_TEXT = "The last reply did not finish. Retry to send your message again.";

type ConfirmState =
  | { source: "intent"; descriptor: ConfirmDescriptor; token: string }
  | { source: "approval"; descriptor: ConfirmDescriptor; approvalId: string };

const APPROVAL_RETRY_MS = [500, 1_000, 2_000];

// How often the working steps row's timer ticks while a turn runs.
const TIMER_TICK_MS = 1_000;

/**
 * Test and gallery seams (spec 08 section 14.2), in the pattern of SandboxFrame's `server`
 * prop: show the working row with a frozen timer, or open one message's steps, without a
 * network or a click. Product code never passes it.
 */
export type AgentChatFixture = {
  working?: { elapsedMs: number };
  openStepsFor?: string;
  /** Force split-viewport mode (1100px and wider) in tests and fixtures without stubbing matchMedia. */
  splitViewport?: boolean;
  /** Start on this pane below 1100px (starting on the workspace pushes its history entry, as entering does). */
  pane?: Pane;
  /** PR 6 (agent-page-ask-pending): the sandbox view of this surface id shows this ask pending at mount. */
  askFor?: { surfaceId: string; text: string };
  /** agent-page-workspace-tabs: these workspace tabs start marked, as an agent change to a tab not shown leaves them. */
  markedTabIds?: readonly string[];
  /** agent-page-approval: the waiting approval's card, as describeApprovalAction would build it, so no server read is needed. */
  approval?: { id: string; descriptor: ConfirmDescriptor };
};

/**
 * When `gone` turns true (a control went away: a card answered, an alert dismissed, a pane hidden)
 * and focus has fallen to the page with it, focus `target()`. Only on that removal transition:
 * something ARRIVING (an alert, a card) never moves focus, wherever focus is (fix round 1, A7).
 * Never on mount, and never takes focus from a real element the user is on.
 */
function useFocusRescue(gone: boolean, target: () => HTMLElement | null) {
  const previous = useRef(gone);
  useEffect(() => {
    const was = previous.current;
    previous.current = gone;
    if (was || !gone) return;
    const active = document.activeElement;
    // Dropped: on the page, or on an element just removed, hidden or made inert (the browser moves
    // focus off a hidden element only at its next frame, so it can still be the active element here).
    const dropped = active === null || active === document.body || !active.isConnected || active.closest("[hidden], [inert]") !== null;
    if (dropped) target()?.focus();
  });
}

/** How near the transcript's bottom still counts as at the bottom (a fractional scroll position, a rounding). */
const BOTTOM_SLACK_PX = 4;

function scrollPageToBottom() {
  const page = document.documentElement;
  if (page.scrollHeight > page.clientHeight) window.scrollTo({ top: page.scrollHeight });
}

/** Message rows are stacked in order. Find the first visible one without measuring the whole history on each scroll. */
function readingPosition(log: HTMLElement) {
  const rows = log.firstElementChild?.children;
  if (!rows?.length) return null;
  // Before the first workspace opens on a phone, the log extends above the document viewport.
  const top = Math.max(0, log.getBoundingClientRect().top);
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (rows[mid].getBoundingClientRect().bottom <= top) low = mid + 1;
    else high = mid;
  }
  const row = rows[low];
  return row ? { row, offset: row.getBoundingClientRect().top - top } : null;
}

// The provisional reply that holds the working row before the first part arrives.
const PROVISIONAL_ID = "provisional";

const EMPTY_WORKSPACE: WorkspaceLoad = { workspace: null, memo: null };

export function AgentChat({
  threadId,
  initialMessages,
  notice,
  autoTitle = false,
  workspace = EMPTY_WORKSPACE,
  approvalsEnabled = false,
  compare = null,
  hasProfile = true,
  title = null,
  fixture,
}: {
  threadId: string;
  /** The thread's title, shown in the toolbar above the conversation. */
  title?: string | null;
  initialMessages: UIMessage[];
  notice: AgentBlockingNotice | null;
  autoTitle?: boolean;
  /** The thread's workspace and memo rows, read on the server as loadWorkspaceAction reads them. */
  workspace?: WorkspaceLoad;
  /** False without AGENT_TOOL_APPROVAL_SECRET: no confirm card is ever shown for an approval. */
  approvalsEnabled?: boolean;
  /** Two validated job ids from ?compare=a,b: sent once as the structured compare message. */
  compare?: readonly [string, string] | null;
  hasProfile?: boolean;
  /** Gallery and test seam only; see AgentChatFixture. */
  fixture?: AgentChatFixture;
}) {
  const host = useAgentHost();
  const appToast = useAppToast();
  const tracker = useGenerationTracker();
  const [draft, setDraft] = useState("");
  // The toolbar's title: an untitled thread takes its first message's title at once (the
  // server rename lands in the background).
  const [shownTitle, setShownTitle] = useState(title);
  const [blocking, setBlocking] = useState<AgentBlockingNotice | null>(notice);
  // A failed send: its sentence, and whether Retry can resend (the message stayed; a
  // refusal took it back out and returned its text to the composer instead).
  const [problem, setProblem] = useState<{ text: string; retry: boolean } | null>(null);
  const [attached, setAttached] = useState<AttachedDocument[]>([]);
  // A chosen file still uploading: Send and Enter wait for it (fix round 1, A5).
  const [uploading, setUploading] = useState(false);
  // The workspace pane's state (spec 10 S11). The page keys AgentChat by thread id, which this
  // relies on: useWorkspace does not reset on a new thread id.
  const ws = useWorkspace({ threadId, initial: workspace, initialMarkedTabIds: fixture?.markedTabIds, load: host.loadWorkspace });
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [approvalCards, setApprovalCards] = useState<Record<string, PendingApproval>>(() =>
    fixture?.approval ? { [fixture.approval.id]: { status: "ready", descriptor: fixture.approval.descriptor } } : {},
  );
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(tick);
  }, []);
  // When the page sent the running turn (a send, a Retry, an approval answer): the working
  // steps row's timer counts from it. A turn sent on mount (the handed-over first message,
  // ?compare) counts from the mount.
  const [mountedAt] = useState(() => Date.now());
  const [turnStartedAt, setTurnStartedAt] = useState<number | null>(null);
  // How many turns have ended (finished or failed) in this chat, for the status line below.
  const [turnsEnded, setTurnsEnded] = useState(0);
  // Which messages' steps panels are open, kept for the session; all start collapsed.
  const [openSteps, setOpenSteps] = useState<Record<string, boolean>>(() => (fixture?.openStepsFor ? { [fixture.openStepsFor]: true } : {}));
  // A turn that failed while the page was open: the user message it answered (null for an
  // approval answer) until the render below finds the reply, then that reply's id in
  // failedReplies for the session. Streamed replies carry no stored status, so this is how
  // their steps row reads "Stopped" (spec 08 section 11, row 13).
  const [pendingFailure, setPendingFailure] = useState<{ afterUserId: string | null } | null>(null);
  const [failedReplies, setFailedReplies] = useState<ReadonlySet<string>>(() => new Set());
  // A turn about to re-stream replies under their own ids (a Retry: the server reuses the
  // failed reply's id; an approval answer: the continuation fills the waiting reply) must
  // not inherit their "Stopped" mark. Other failed replies keep theirs for the session.
  const clearFailed = (ids: string[]) => {
    if (ids.some((id) => failedReplies.has(id))) {
      setFailedReplies((prev) => new Set([...prev].filter((id) => !ids.includes(id))));
    }
  };
  // How many sent messages a refusal took back out (nothing stored), for the question cards.
  const [takenBack, setTakenBack] = useState(0);
  const named = useRef(!autoTitle);
  const refocusComposer = useRef(false);
  // PR 6 review, minor 9: a view message's way back to its frame, by message id, while its
  // request is in flight. A refusal or a network failure (nothing stored) calls it, so the
  // ask shows again as pending in its frame; any other end drops it.
  const viewRefused = useRef(new Map<string, () => void>());
  // One transport per mounted chat (the page keys AgentChat by thread id).
  const [{ transport, book }] = useState(() => chatTransport(threadId));
  // The reply announcer's text (fix round 2, A1): set from a reply's own completion (onFinish below), cleared when the
  // next turn starts. The replies already announced, so none is read twice.
  // `seq` counts announcements (fix round 4, A3): the text is drawn keyed by it, so the same words announced again are
  // a new node a screen reader reads, even when the emptying at the turn's start was batched away with its end.
  const [spoken, setSpoken] = useState({ text: "", seq: 0 });
  const announced = spoken.text;
  const setAnnounced = (text: string) =>
    setSpoken((prev) => (text === "" ? (prev.text === "" ? prev : { text: "", seq: prev.seq }) : { text, seq: prev.seq + 1 }));
  const announcedReplies = useRef(new Set<string>());
  // An approval's answer continues the waiting reply, the last message, from the parts it already has (fix round 3,
  // A1): the SDK streams the continuation into that same message, even when its start names another id. How many
  // parts it had when the answer was sent, so only what the continuation added is announced.
  const continuing = useRef<{ partsBefore: number } | null>(null);
  // The approvals being answered (respondToApproval, below), and the one whose request is the running turn.
  const answering = useRef(new Set<string>());
  const [answeringIds, setAnsweringIds] = useState<ReadonlySet<string>>(() => new Set());
  const approvalTurn = useRef<string | null>(null);
  const releaseApproval = (approvalId: string) => {
    if (!answering.current.delete(approvalId)) return;
    setAnsweringIds(new Set(answering.current));
  };
  /** The running turn was an approval's answer: it ended (finished or failed), so its guard is released. */
  const endApprovalTurn = () => {
    const id = approvalTurn.current;
    approvalTurn.current = null;
    if (id !== null) releaseApproval(id);
  };

  // The end of a turn, once (fix round 4, A2): the count the turn-end reload reads, the views' ways back, the
  // approval's guard. Made on first use, from a callback (never during render); everything it touches is a ref or a
  // state setter, so one instance serves the chat.
  const turnRef = useRef<ReturnType<typeof turnEnder> | null>(null);
  const turn = () =>
    (turnRef.current ??= turnEnder(() => {
      setTurnsEnded((n) => n + 1);
      viewRefused.current.clear();
      endApprovalTurn();
    }));

  // A turn that failed: a refusal, a network failure, an error mid-stream, or a finish the model ended with "error"
  // (fix round 3, A2). `streamError` is the stream's error text, the route's fixed reason code ("" when none).
  // The rollback runs before the turn's end clears the views' ways back.
  const failTurn = (streamError: string) => {
    // A refusal or a network failure stored nothing; a 5xx or an error mid-stream may
    // come after the server saved the message, so it stays.
    const { rejected, sent } = book.take();
    // No HTTP refusal: the turn failed mid-stream, and the stream's error text is the
    // route's fixed reason code.
    const r = rejected ?? { rollback: false, message: problemFromStreamError(streamError) };
    if (sent && r.rollback && !sent.retry) {
      if (messages.length === 1 && dockRef.current?.querySelector('[data-agent="composer"]')?.contains(document.activeElement)) {
        refocusComposer.current = true;
      }
      setMessages((prev) => prev.filter((m) => m.id !== sent.id));
      // A question card whose answers this was opens again (AskUserCard).
      setTakenBack((n) => n + 1);
      if (!sent.view) setDraft((d) => (d === "" ? sent.text : d));
      // A view's ask never goes to the composer; it goes back to its frame's pending region.
      else viewRefused.current.get(sent.id)?.();
    }
    // Kept: the reply that was streaming (if one arrived) failed. A refusal rolled back,
    // so no reply is marked and earlier replies stay as they were.
    if (!r.rollback) setPendingFailure({ afterUserId: sent?.id ?? null });
    if ("notice" in r) {
      setBlocking(r.notice);
      setProblem(null);
    } else {
      // Retry resends a message; an approval's failure has none to resend.
      // A failed Retry left the stored question in place, so it can be retried again.
      setProblem({ text: r.message, retry: sent !== null && (sent.retry || !r.rollback) });
    }
    turn().end();
  };

  const { messages, sendMessage, regenerate, setMessages, status, addToolApprovalResponse } = useChat<UIMessage>({
    id: threadId,
    messages: initialMessages,
    transport,
    generateId,
    onFinish: (event) => {
      const { message } = event;
      const base = continuing.current;
      continuing.current = null;
      const end = streamEnd(event);
      // A finish the model ended with "error" carries no error of its own: the page fails the turn here, as it
      // does for an error mid-stream (onError has already done so when there was one).
      if (end === "failed" && !event.isError) failTurn("");
      turn().end();
      // The reply announcer reads this reply, once, only when the page shows it as a completed reply (fix round 2,
      // A1; round 3, A2). The SDK calls onFinish after a failure too: a failed, aborted or interrupted turn
      // announces nothing here (its alert or notice announces itself), so a refusal never reads out the reply before it.
      if (end !== "completed" || message.role !== "assistant") return;
      // An approval's continuation: only what it added to the waiting reply (fix round 3, A1).
      const added = base !== null ? message.parts.slice(base.partsBefore) : message.parts;
      const text = spokenText(added);
      // Keyed by the reply, where the announced part starts and the text: an approval's continuation fills the waiting
      // reply under the same id and is a new answer, even in the same words as an earlier one (fix round 4, A3); the
      // same stretch of a reply is never read twice.
      const key = `${message.id}\u0000${base?.partsBefore ?? 0}\u0000${text}`;
      if (text === "" || announcedReplies.current.has(key)) return;
      announcedReplies.current.add(key);
      setAnnounced(text);
    },
    onError: (error) => {
      // An approval's request failed: its guard is released (the SDK calls onFinish after this too).
      failTurn(error instanceof Error ? error.message : "");
    },
  });

  // The turn-end reload may stand down only when it would be redundant: a workspace reload was issued
  // after the turn's last completed tool output, so nothing the turn wrote is newer than what that
  // reload reads. `covering` is that reload's result (true when applied); any later tool output
  // clears it, and so does the start of a turn. A covering reload that failed does not cover.
  const covering = useRef<Promise<boolean> | null>(null);

  const startTurn = () => {
    const at = Date.now();
    setTurnStartedAt(at);
    setNow(at);
    covering.current = null;
    turn().start();
    ws.startTurn();
  };
  const busy = status === "submitted" || status === "streaming";
  const interrupted = !busy && isInterrupted(messages, now);
  const lastUserText = [...messages].reverse().find((m) => m.role === "user");
  const last = messages.at(-1);
  // The working row's timer ticks once a second while a turn runs.
  useEffect(() => {
    if (!busy) return;
    const tick = setInterval(() => setNow(Date.now()), TIMER_TICK_MS);
    return () => clearInterval(tick);
  }, [busy]);
  // Resolve a failure into the reply it ended, once the turn has stopped: the last message,
  // when it is an assistant reply after the kept user message. State adjusted during
  // render (the React pattern for deriving from an event), so no effect is needed.
  if (pendingFailure && !busy) {
    const reply = messages.at(-1);
    const askedAt = pendingFailure.afterUserId === null ? -1 : messages.findIndex((m) => m.id === pendingFailure.afterUserId);
    if (reply?.role === "assistant" && messages.length - 1 > askedAt && !failedReplies.has(reply.id)) {
      setFailedReplies((prev) => new Set(prev).add(reply.id));
    }
    setPendingFailure(null);
  }
  const working = busy || fixture?.working !== undefined;
  const elapsedMs = fixture?.working?.elapsedMs ?? now - (turnStartedAt ?? mountedAt);
  const stepsFor = (m: UIMessage, isLast: boolean): StepsView => {
    // "Stopped": the stored status says so (a reload after a failure), or the turn failed
    // while the page was open. "Pending": a stored reply still pending and not yet stale
    // (a reload mid-turn) is neither done nor stopped.
    const state: StepsState =
      isLast && working
        ? "working"
        : isUnfinished(m, now) || failedReplies.has(m.id)
          ? "stopped"
          : isStillPending(m, now)
            ? "pending"
            : "done";
    return {
      state,
      elapsedMs,
      open: openSteps[m.id] === true,
      onToggle: () => setOpenSteps((prev) => ({ ...prev, [m.id]: !prev[m.id] })),
    };
  };

  const send = (text: string) => {
    refocusComposer.current = messages.length === 0
      && Boolean(rootRef.current?.querySelector('[data-agent="composer"]')?.contains(document.activeElement));
    setProblem(null);
    setDraft("");
    startTurn();
    if (!named.current) {
      named.current = true;
      setShownTitle(titleFromFirstMessage(text));
      void host.renameThread(threadId, titleFromFirstMessage(text)).catch(() => {});
    }
    const documentIds = attached.map((d) => d.id);
    setAttached([]);
    void sendMessage({ text }, documentIds.length > 0 ? { body: { documentIds } } : undefined);
  };
  // PR 6 (spec 08 S10.4): a view's ask, sent on the user's press of its Send, as their own
  // message with a view id and the view's source. It goes through the same transport as a
  // typed message; the composer's draft and attachments are not read or cleared.
  // Stable (PR 6 review, minor 3): it is part of every ViewFrame's memoised host, so a new
  // function on each render (each streamed chunk) would re-render every view. startTurn
  // reads the latest messages, so it is read through a ref.
  const viewSend = useRef({ startTurn });
  useEffect(() => {
    viewSend.current = { startTurn };
  });
  const sendFromView = useCallback(
    (text: string, surfaceId: string, onRefused: () => void) => {
      setProblem(null);
      viewSend.current.startTurn();
      const id = viewId();
      viewRefused.current.set(id, onRefused);
      void sendMessage({ id, role: "user", parts: [{ type: "text", text }] }, { body: { source: { kind: "view", surfaceId } } });
    },
    [sendMessage],
  );
  // Retry answers the last question again: everything after it is dropped from the screen
  // and the server reuses the stored question (kind "retry"), so it is never stored twice.
  // The composer's draft and attachments stay as they are.
  const retry = lastUserText
    ? () => {
        setProblem(null);
        startTurn();
        clearFailed(messages.slice(messages.findIndex((m) => m.id === lastUserText.id) + 1).filter((m) => m.role === "assistant").map((m) => m.id));
        void regenerate({ messageId: lastUserText.id });
      }
    : null;

  // On mount, once: the first message handed over by the empty page (StartConversation),
  // or ?compare=a,b as one structured message, after which the query is cleared so a
  // reload does not send it again.
  //
  // The send waits one microtask and is cancelled by the effect's cleanup. In development React
  // StrictMode mounts, runs this effect, runs its cleanup and runs it again, and useChat stops its
  // chat in that cleanup: a send made inside the first run was aborted, and the one-shot guard
  // below kept the second run from sending again, so the first message was lost (Task 10 fix round
  // 3, B5). Deferred, the first run's send is cancelled before it starts and the second run's goes
  // through; with a single mount (production) it runs right after the effect, once, as before.
  const compared = useRef(false);
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || compared.current) return;
      compared.current = true;
      const first = takeFirstMessage(threadId);
      if (first && notice === null && !compare) {
        // The composer is empty and nothing is attached on mount, so this is send() without
        // its state resets.
        refocusComposer.current = true;
        named.current = true;
        const firstTitle = titleFromFirstMessage(first.text);
        void host.renameThread(threadId, firstTitle).then(() => setShownTitle(firstTitle), () => {});
        void sendMessage({ text: first.text }, first.documentIds.length > 0 ? { body: { documentIds: first.documentIds } } : undefined);
        return;
      }
      if (!compare) return;
      if (notice === null) {
        // The composer is empty and nothing is attached on mount, so this is send() without
        // its state resets.
        const text = compareMessage(compare[0], compare[1]);
        named.current = true;
        const compareTitle = titleFromFirstMessage(text);
        void host.renameThread(threadId, compareTitle).then(() => setShownTitle(compareTitle), () => {});
        void sendMessage({ text });
      }
      host.replace(host.threadHref(threadId));
    });
    return () => {
      cancelled = true;
    };
    // Runs once per mounted chat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A present result that arrives while the page is open reloads the workspace, which now holds
  // its row (spec 10 S11). Stored history does not: the page read the workspace with it.
  const refreshWorkspace = ws.refresh;
  // The tool calls of the stored history: the page read the workspace with their views in it.
  const [historyCallIds] = useState<ReadonlySet<string>>(() => new Set(initialMessages.flatMap((m) => toolPartsOf(m).map((p) => p.toolCallId))));
  // The present calls of this session whose reload has settled (applied, failed or overtaken).
  const [reloadSettled, setReloadSettled] = useState<ReadonlySet<string>>(() => new Set());
  // A present result has completed and the reload that brings its tab has not settled yet. Derived
  // during render, not in the effect below, so there is no commit between the preview ending and
  // the reload starting in which a workspace on its way is treated as absent (F1: that commit sent
  // a phone user back to the chat, and made the desktop pane flicker).
  const awaitingReload = messages.some((m) =>
    toolPartsOf(m).some((p) => !historyCallIds.has(p.toolCallId) && !reloadSettled.has(p.toolCallId) && storedForWorkspace(p)),
  );
  // The receipt of this session's newest accepted edit whose reload was applied, for the polite live
  // region in the dock (spec 10 S11). `seq` changes on every announcement, so the same text twice in
  // a row is announced twice; a reload that failed announces nothing.
  const [announcement, setAnnouncement] = useState<{ text: string; seq: number }>({ text: "", seq: 0 });
  // Tool calls whose output this session has seen, for clearing `covering`. The stored history is seen.
  const outputsSeen = useRef<Set<string> | null>(null);
  if (outputsSeen.current === null) {
    outputsSeen.current = new Set(initialMessages.flatMap((m) => toolPartsOf(m).map((p) => p.toolCallId)));
  }
  // Declared before the effect that issues reloads, so an output arriving in the same commit as a
  // reload it precedes is cleared first and the reload then covers it.
  useEffect(() => {
    const seen = outputsSeen.current as Set<string>;
    for (const m of messages) {
      for (const part of toolPartsOf(m)) {
        if (part.state !== "output-available" || seen.has(part.toolCallId)) continue;
        seen.add(part.toolCallId);
        covering.current = null;
      }
    }
  }, [messages]);
  const presentSeen = useRef<Set<string> | null>(null);
  if (presentSeen.current === null) {
    presentSeen.current = new Set(initialMessages.flatMap((m) => toolPartsOf(m).map((p) => p.toolCallId)));
  }
  useEffect(() => {
    const seen = presentSeen.current as Set<string>;
    let memoChanged = false;
    const presented: string[] = [];
    let receiptText: string | null = null;
    for (const m of messages) {
      for (const part of toolPartsOf(m)) {
        if (part.state !== "output-available" || seen.has(part.toolCallId)) continue;
        // A new memo proposal is in the memo rows only after a reload, and its card draws from them.
        if (getToolName(part) === "propose_memo_change") {
          seen.add(part.toolCallId);
          memoChanged ||= proposeMemoOutputSchema.safeParse(part.output).success;
          continue;
        }
        if (!isPresentToolName(getToolName(part)) && getToolName(part) !== "edit_workspace" && !isLiveDocumentMutationTool(getToolName(part))) continue;
        seen.add(part.toolCallId);
        // An accepted edit is a new stored version, read like a present result's view; a refused
        // one stored nothing.
        if (storedForWorkspace(part)) presented.push(part.toolCallId);
        receiptText = editReceipt(part)?.text ?? receiptText;
      }
    }
    if (!memoChanged && presented.length === 0) return;
    // refresh never rejects; by the time it resolves its result (or failure) is applied.
    const reload = refreshWorkspace();
    covering.current = reload;
    void reload.then((applied) => {
      if (presented.length > 0) setReloadSettled((prev) => new Set([...prev, ...presented]));
      const text = receiptText;
      if (applied && text !== null) setAnnouncement((prev) => ({ text, seq: prev.seq + 1 }));
    });
  }, [messages, refreshWorkspace]);

  // A turn ending (finished or failed) loads the head and its live data (spec 10 S11): how a tab
  // picks up a change made elsewhere and how a page learns the code view flag went off. A turn whose last
  // output a reload already covers does not load again (see `covering`). Declared after the effect
  // above, so a result and the end arriving in one commit are ordered.
  const lastTurnsEnded = useRef(0);
  useEffect(() => {
    if (turnsEnded === lastTurnsEnded.current) return;
    lastTurnsEnded.current = turnsEnded;
    const covered = covering.current;
    covering.current = null;
    if (covered === null) void refreshWorkspace();
    // A reload that covers the turn's last output is still running or done: it stands in unless it failed.
    else void covered.then((applied) => (applied ? undefined : refreshWorkspace()));
  }, [turnsEnded, refreshWorkspace]);

  // A write tool's result with an actionId raises an Undo toast, once, for results that
  // arrive while the page is open (not for the stored history).
  // An undo that succeeded already revalidates "/" in undoAgentAction; reload the
  // workspace pane so client-held workspace state reflects the reverted rows.
  const onUndone = useCallback(() => {
    void refreshWorkspace();
  }, [refreshWorkspace]);
  // A toast's View opens the page that shows the change (the shortlist, applications, ...).
  const viewAt = useCallback((href: string | null): ToastView | null => (href === null ? null : { href, go: (h) => host.push(h) }), [host]);
  const toasted = useRef<Set<string> | null>(null);
  if (toasted.current === null) {
    toasted.current = new Set(initialMessages.flatMap((m) => toolPartsOf(m).map((p) => p.toolCallId)));
  }
  useEffect(() => {
    const seen = toasted.current as Set<string>;
    for (const m of messages) {
      for (const part of toolPartsOf(m)) {
        if (part.state !== "output-available" || seen.has(part.toolCallId)) continue;
        const out = writeOutputSchema.safeParse(part.output);
        if (!out.success) continue;
        seen.add(part.toolCallId);
        const tool = getToolName(part);
        showUndoToast(appToast, { text: writeToastText(tool), actionId: out.data.actionId, undo: host.undo, onUndone, view: viewAt(writeViewHref(tool)) });
      }
    }
  }, [messages, onUndone, viewAt, appToast, host.undo]);

  // A prep the agent started through its approval tool (start_application_prep,
  // refine_documents or generate_documents, after the user approved the card) tells the
  // generation tracker, once per call and not for the stored history, so the checklist
  // and the completion toast follow it (PR I3b review I3). The tool's output carries only the generation
  // id, so the tracker refreshes; a parseable generation view is handed over directly.
  const prepSeen = useRef<Set<string> | null>(null);
  if (prepSeen.current === null) {
    prepSeen.current = new Set(initialMessages.flatMap((m) => toolPartsOf(m).map((p) => p.toolCallId)));
  }
  useEffect(() => {
    const seen = prepSeen.current as Set<string>;
    for (const m of messages) {
      for (const part of toolPartsOf(m)) {
        if (part.state !== "output-available" || seen.has(part.toolCallId)) continue;
        if (!PREP_TOOLS.has(getToolName(part))) continue;
        const out = prepOutputSchema.safeParse(part.output);
        if (!out.success) continue;
        seen.add(part.toolCallId);
        const generation = parseGenerationJob(out.data.generation);
        if (generation && tracker) tracker.notifyStarted(generation);
        else tracker?.refresh();
      }
    }
  }, [messages, tracker]);

  // The waiting approval's fixed card, built on the server from the stored part. The
  // turn may still be saving when the stream ends, so "pending" is retried briefly.
  const waiting = busy ? null : waitingApproval(messages);
  const waitingId = waiting?.id ?? null;
  useEffect(() => {
    if (!approvalsEnabled || waitingId === null || approvalCards[waitingId]) return;
    let cancelled = false;
    void (async () => {
      for (let attempt = 0; ; attempt++) {
        let result: PendingApproval;
        try {
          result = await host.describeApproval(threadId, waitingId);
        } catch {
          result = { status: "invalid" };
        }
        if (cancelled) return;
        if (result.status !== "pending" || attempt >= APPROVAL_RETRY_MS.length) {
          const settled: PendingApproval = result.status === "pending" ? { status: "invalid" } : result;
          setApprovalCards((prev) => ({ ...prev, [waitingId]: settled }));
          return;
        }
        await new Promise((r) => setTimeout(r, APPROVAL_RETRY_MS[attempt]));
        if (cancelled) return;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [approvalsEnabled, waitingId, approvalCards, threadId, host]);

  // One answer per approval, whichever button and however often it is pressed: a synchronous guard
  // per approval id (fix round 1, A6), so a second waiting approval is neither held by nor released
  // with the first. The SDK's addToolApprovalResponse only marks the waiting part answered; the
  // request goes out in sendMessage, and its end (onFinish) or failure (onError) releases the guard
  // (fix round 2, A3). A failed request shows the page's general failure alert, as it always has: the
  // decision is not resent.
  const respondToApproval = async (approvalId: string, approved: boolean) => {
    if (answering.current.has(approvalId)) return;
    answering.current.add(approvalId);
    setAnsweringIds(new Set(answering.current));
    setProblem(null);
    try {
      await addToolApprovalResponse({ id: approvalId, approved });
    } catch {
      // Marking the part locally does not fail in practice; if it ever did, nothing was sent.
      releaseApproval(approvalId);
      return;
    }
    startTurn();
    const waitingReply = messages.at(-1);
    if (waitingReply?.role === "assistant") {
      clearFailed([waitingReply.id]);
      continuing.current = { partsBefore: waitingReply.parts.length };
    }
    approvalTurn.current = approvalId;
    void sendMessage(undefined, { body: { approval: { approvalId, approved } } });
  };

  const notifyPrep = (outcome: IntentOutcome) => {
    if (outcome.kind !== "done") return;
    const generation = parseGenerationJob(outcome.generation);
    if (generation && tracker) tracker.notifyStarted(generation);
    else tracker?.refresh();
  };

  // `intent` is the workspace control's intent, when known: a write it carried out links its page.
  const handleOutcome = (outcome: IntentOutcome, intent?: ActionIntent) => {
    switch (outcome.kind) {
      case "done": {
        const view = intent && outcome.refused !== true ? viewAt(intentViewHref(intent)) : null;
        if (outcome.actionId !== undefined) showUndoToast(appToast, { text: outcome.toast, actionId: outcome.actionId, undo: host.undo, onUndone, view });
        else showViewToast(appToast, { text: outcome.toast, view });
        // The user acted in the workspace (shortlist, skip, stage change): read it again now the
        // write has returned, so every tab that shows the job agrees.
        void refreshWorkspace();
        return;
      }
      case "confirm":
        setConfirm({ source: "intent", descriptor: outcome.confirm, token: outcome.token });
        return;
      case "send":
        send(outcome.text);
        return;
      case "navigate":
        if (outcome.href.startsWith("/") && !outcome.href.startsWith("//")) host.push(outcome.href);
        else if (/^https?:\/\//i.test(outcome.href)) window.open(outcome.href, "_blank", "noopener,noreferrer");
        return;
      case "dropped":
        appToast.info(INTENT_DROPPED);
        // Nothing was written, but a view may show a press optimistically until the next live read.
        void refreshWorkspace();
        return;
    }
  };

  // Stable callbacks for the blocks (their effects depend on them); the latest handlers
  // are read through a ref.
  const handleFailure = () => {
    appToast.error(INTENT_FAILED);
    // Whether the write landed is unknown: read again, which also ends any optimistic state.
    void refreshWorkspace();
  };
  const handlers = useRef({ handleOutcome, handleFailure });
  useEffect(() => {
    handlers.current = { handleOutcome, handleFailure };
  });
  // Resolves whether the action was carried out (false when refused, dropped or failed), so a
  // control drops its optimistic state at once, whatever the reload after it does.
  const onIntent = useCallback(
    (surfaceId: string, intent: ActionIntent, source: "host" | "frame" = "host"): Promise<boolean> =>
      host.executeIntent(threadId, surfaceId, intent, source).then(
        (outcome) => {
          handlers.current.handleOutcome(outcome, intent);
          return outcome.kind !== "dropped" && !(outcome.kind === "done" && outcome.refused === true);
        },
        () => {
          handlers.current.handleFailure();
          return false;
        },
      ),
    [threadId, host],
  );
  // A settled prep changes the rows a view reads, and a frame that fell back shows its blocks
  // from the stored row (R15): either way the workspace is read again.
  const onPrepSettled = useCallback(() => void refreshWorkspace(), [refreshWorkspace]);
  const onFallback = useCallback(() => void refreshWorkspace(), [refreshWorkspace]);
  const chatRef = useRef<HTMLElement>(null);

  // The prep tracker (spec 10 S8.2): a generation for a job the workspace shows reloads it when it
  // changes state and when it settles. `onPrepSettled` fires only from the legacy checklist block,
  // so this watches the tracker itself. The pending set and the settled feed move in one publish,
  // so a settle is one change, not two. What was already pending when the page opened is the
  // baseline: the page read it.
  const shown = useMemo(() => shownJobIds(ws.workspace), [ws.workspace]);
  const trackerPending = tracker?.pending;
  const trackerFeed = tracker?.settledFeed ?? null;
  // Only entries for shown jobs count, so a change that says nothing about a shown job (another job
  // settling, or a feed that no longer holds the shown one) reloads nothing.
  const pendingKey = useMemo(
    () =>
      (trackerPending ?? [])
        .filter((g) => shown.has(g.jobId))
        .map((g) => `${g.id}:${g.status}:${g.updatedAt}`)
        .sort()
        .join("|"),
    [trackerPending, shown],
  );
  const settledKey = useMemo(
    () =>
      (trackerFeed?.jobs ?? [])
        .filter((g) => shown.has(g.jobId))
        .map((g) => `${g.id}:${g.status}`)
        .sort()
        .join("|"),
    [trackerFeed, shown],
  );
  const lastPendingKey = useRef(pendingKey);
  const lastSettledKey = useRef(settledKey);
  useEffect(() => {
    // A feed with nothing shown in it is not a change; the last shown settle stays the reference.
    const settledChanged = settledKey !== "" && settledKey !== lastSettledKey.current;
    const pendingChanged = pendingKey !== lastPendingKey.current;
    lastPendingKey.current = pendingKey;
    if (settledKey !== "") lastSettledKey.current = settledKey;
    if (pendingChanged || settledChanged) void refreshWorkspace();
  }, [pendingKey, settledKey, refreshWorkspace]);

  const approve = async (target: ConfirmState) => {
    setConfirmBusy(true);
    try {
      if (target.source === "approval") {
        await respondToApproval(target.approvalId, true);
      } else {
        const outcome = await host.confirmIntent(target.token);
        handleOutcome(outcome);
        notifyPrep(outcome);
      }
    } catch {
      appToast.error(INTENT_FAILED);
    } finally {
      setConfirmBusy(false);
      setConfirm(null);
    }
  };
  const deny = (target: ConfirmState) => {
    if (target.source === "approval") void respondToApproval(target.approvalId, false);
    setConfirm(null);
  };

  // The approval card, when the server built one, takes the confirm slot.
  const approvalCard = approvalsEnabled && waitingId !== null ? approvalCards[waitingId] : undefined;
  const shownConfirm: ConfirmState | null =
    confirm ?? (approvalCard?.status === "ready" && waitingId !== null ? { source: "approval", descriptor: approvalCard.descriptor, approvalId: waitingId } : null);
  const approvalProblem =
    waitingId === null ? null : !approvalsEnabled || approvalCard?.status === "unavailable" ? CONFIRMATIONS_UNAVAILABLE : approvalCard?.status === "invalid" ? APPROVAL_INVALID : approvalCard?.status === "refused" ? approvalCard.reason : null;

  const [reactiveStates, setReactiveStates] = useState<Record<string, ReactiveSurfaceState>>({});
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // Focus is never dropped to the page when an action takes away the control that had it: an
  // answered approval card or a Retry goes with its alert (focus to the composer), Hide hides the
  // pane it sits in (focus to Show workspace), and Show workspace goes once pressed (focus to the
  // pane's tab, or its Hide).
  const inRoot = (selector: string) => rootRef.current?.querySelector<HTMLElement>(selector) ?? null;
  const focusComposer = () => inRoot('[data-agent="composer"] textarea');
  useFocusRescue(shownConfirm === null, focusComposer);
  useFocusRescue(problem === null && !interrupted, focusComposer);
  // Hide takes the pane away (focus to Show workspace); Show workspace takes itself away (focus into the pane).
  useFocusRescue(ws.hidden, () => inRoot(".agent-toolbar__show"));
  useFocusRescue(!ws.hidden, () => inRoot('[data-agent="workspace"] [role="tab"][aria-selected="true"]') ?? inRoot('[data-agent="workspace"] .agent-ws-hide'));

  // The transcript follows its own bottom (Task M fix round 1, D2). While the reader is at the bottom it stays there
  // through everything that moves the bottom: a new message, a reply's text arriving after its message was created,
  // the column narrowing when the workspace opens (the same text, more lines), the transcript becoming a scroll box
  // of its own when a workspace opens below 900px, a notice or a taller composer taking room from it. A reader who
  // scrolled up to an older message keeps their place through all of them.
  //
  // One state for both effects below: `atBottom` is the reader's intent, not a measurement. It is left only by a
  // scroll that moves up and does not land at the bottom, the same rule as Astryx's follow lock (fix round 3, B4:
  // while a composer grew line by line the browser reported a scroll that moved down but stopped short; judged by
  // position alone the reader looked as if they had left). A box with no range tells us nothing about intent.
  const lastQuestion = lastUserText?.id;
  const follow = useRef({ atBottom: true, lastTop: 0, lastQuestion, followPage: false });
  // End scrolls to the bottom as it was at keydown. Keep native scrolling, but follow
  // new lines even if they arrive before that scroll lands. Controls inside the log
  // (including tables and text fields) keep their own keyboard behaviour.
  const onTranscriptKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!busy || event.target !== event.currentTarget || event.key !== "End" || event.defaultPrevented) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    follow.current.atBottom = true;
    follow.current.followPage = event.currentTarget.scrollHeight <= event.currentTarget.clientHeight;
  };
  // Bring a new question into view. The first part of its reply replaces the provisional working row and changes
  // the message count, but the reader may already have scrolled up while waiting for it.
  const hasTranscript = messages.length > 0;
  // A first send replaces the empty form with the dock (and a refusal can take it
  // back). Restore a dropped keystroke target before paint, without moving the page,
  // taking focus from another control, or focusing an automatic comparison.
  useLayoutEffect(() => {
    if (!refocusComposer.current) return;
    refocusComposer.current = false;
    if (!document.activeElement || document.activeElement === document.body) {
      rootRef.current?.querySelector<HTMLTextAreaElement>('[data-agent="composer"] textarea')?.focus({ preventScroll: true });
    }
  }, [hasTranscript]);
  useEffect(() => {
    const el = transcriptRef.current;
    if (!el || !hasTranscript) return;
    const state = follow.current;
    // Loading saved history must not move the whole page. A new send does bring the
    // question into view even when the transcript has no scroll box of its own.
    state.followPage = lastQuestion !== state.lastQuestion && el.scrollHeight <= el.clientHeight;
    state.lastQuestion = lastQuestion;
    if (state.followPage) scrollPageToBottom();
    el.scrollTop = el.scrollHeight;
    state.atBottom = true;
    state.lastTop = el.scrollTop;
  }, [hasTranscript, lastQuestion]);

  // Watch the transcript's box (its height changes when a notice arrives or the composer grows,
  // fix round 1, B2; its width when the workspace opens) and its content's (Astryx's ChatMessageList draws one inner
  // element, whose height is the conversation's: it grows with every streamed word and with every reflow). Before D2
  // only the transcript's own height was watched, so a reply that grew after its message was created, or re-wrapped
  // in a narrower column, left the reader short of the bottom with the last lines under the composer. A
  // ResizeObserver reports after layout and before paint, so no frame is painted short. (This transcript is a bare
  // ChatMessageList: Astryx's ChatLayout and its stream-scroll spring are not mounted, fix round 4, A4.)
  useEffect(() => {
    const el = transcriptRef.current;
    if (!el || !hasTranscript || typeof ResizeObserver === "undefined") return;
    const state = follow.current;
    let reading: ReturnType<typeof readingPosition> = null;
    let width = el.clientWidth;
    let suspended = false;
    let pageTop = window.scrollY;
    const page = document.documentElement;
    // The workspace can pass through a zero-height layout as the page becomes a pair of panes.
    // Its scrollHeight is already positive, but the transcript still has no viewport to restore.
    const range = () => el.clientHeight === 0 ? 0 : el.scrollHeight - el.clientHeight;
    const remember = (top: number, previous: number, room: number) => {
      if (room <= 0 || top === previous) return;
      if (room - top <= BOTTOM_SLACK_PX) state.atBottom = true;
      else if (top < previous) state.atBottom = false;
      reading = state.atBottom ? null : readingPosition(el);
    };
    // Below 900px the document can be the only scrollable viewport. Keep its scroll history
    // separate: when the workspace opens the page snaps to zero and the log takes over.
    const onPageScroll = () => {
      const previous = pageTop;
      pageTop = window.scrollY;
      if (!el.clientHeight || range() > 0) return;
      const room = page.scrollHeight - page.clientHeight;
      remember(pageTop, previous, room);
      if (room > 0 && room - pageTop <= BOTTOM_SLACK_PX) state.followPage = true;
    };
    const onScroll = () => {
      const room = range();
      // Hiding the workspace below 900px makes the transcript part of the page. The browser can report the
      // forced scroll to zero before or after the resize. Keep the last position until the range returns.
      if (room <= 0 || suspended) return;
      const top = el.scrollTop;
      remember(top, state.lastTop, room);
      state.lastTop = top;
    };
    const observer = new ResizeObserver(() => {
      const room = range();
      if (room <= 0) {
        suspended = true;
        if (el.clientHeight && state.atBottom && state.followPage) {
          scrollPageToBottom();
          pageTop = window.scrollY;
        }
        return;
      }
      // Hide returns focus to Show workspace. Leave the page there unless the
      // reader scrolls back to the bottom or sends another question.
      state.followPage = false;
      const restore = suspended || el.clientWidth !== width;
      suspended = false;
      width = el.clientWidth;
      if (state.atBottom) {
        el.scrollTop = room;
      } else if (restore) {
        // Earlier messages can rewrap beside the workspace. Restore the message and inset we were reading,
        // falling back to the previous scroll position if the row has gone away.
        if (reading && el.contains(reading.row)) {
          const rect = reading.row.getBoundingClientRect();
          const offset = rect.height + reading.offset > 0 ? reading.offset : 0;
          el.scrollTop += rect.top - el.getBoundingClientRect().top - offset;
        } else {
          el.scrollTop = state.lastTop;
        }
      } else return;
      state.lastTop = el.scrollTop;
    });
    el.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("scroll", onPageScroll, { passive: true });
    observer.observe(el);
    const content = el.firstElementChild;
    if (content) observer.observe(content);
    // In document flow a taller composer moves the bottom without resizing the transcript.
    if (dockRef.current) observer.observe(dockRef.current);
    return () => {
      el.removeEventListener("scroll", onScroll);
      window.removeEventListener("scroll", onPageScroll);
      observer.disconnect();
    };
  }, [hasTranscript]);

  // The transcript is not a live region (fix round 1, B3). Astryx draws it as a polite log, which a
  // screen reader that ignores aria-busy reads token by token, and which reads the person's own
  // message back to them. Instead a finished reply is announced once, politely, when its own stream
  // completes (onFinish, above; the announcer below the transcript); a failed one has its alert, announced once.
  useLayoutEffect(() => {
    transcriptRef.current?.setAttribute("aria-live", "off");
  });
  // Cleared when a turn starts, so the next reply is a change the status reads even when its text is the same.
  // State adjusted during render; the reply itself is set from onFinish.
  const [announcerBusy, setAnnouncerBusy] = useState(busy);
  if (announcerBusy !== busy) {
    setAnnouncerBusy(busy);
    if (busy && announced !== "") setAnnounced("");
  }
  // Emptied a while after it was set (fix round 3, B3): it sits after the last reply, so a virtual cursor would read
  // the reply twice. Emptying a polite region announces nothing; the reply stays in announcedReplies, so it is not
  // set again.
  useEffect(() => {
    if (spoken.text === "") return;
    const clear = setTimeout(() => setSpoken((prev) => (prev.seq === spoken.seq ? { text: "", seq: prev.seq } : prev)), ANNOUNCER_CLEAR_MS);
    return () => clearTimeout(clear);
  }, [spoken]);

  // The status line's outcome once a turn has ended. It shows only on the workspace pane below
  // 1100px, so a finished turn is a reply whatever it changed: the workspace is already in view.
  const failedTurnText = blocking ? agentNoticeTitle(blocking) : problem ? problem.text : interrupted ? INTERRUPTED_TEXT : null;
  const endedOutcome: ExpandedOutcome = turnsEnded === 0 ? "none" : failedTurnText !== null ? "error" : "reply";
  // Why a view's pending ask cannot be sent now (spec 08 S10.2), in this order; null when it can.
  const askDisabledReason = busy ? ASK_WAIT_REPLY : blocking ? agentNoticeTitle(blocking) : shownConfirm !== null ? ASK_ANSWER_CONFIRM : null;
  const askSink = useMemo(() => ({ send: sendFromView, disabledReason: askDisabledReason }), [sendFromView, askDisabledReason]);
  const askFor = fixture?.askFor;
  // Native steering prompts send a normal user turn without wiping the composer's in-progress draft/attachments.
  const onSteer = (prompt: string) => {
    if (busy || blocking) return;
    setProblem(null);
    startTurn();
    void sendMessage({ text: prompt });
  };
  const setTabReactiveState = useCallback((tabId: string, next: ReactiveSurfaceState) => {
    setReactiveStates((prev) => ({ ...prev, [tabId]: next }));
  }, []);

  // A receipt (spec 10 S9.1): "Showed {tab}" with Show while the part's row is a tab of the
  // workspace, "Showed a view" without it otherwise. A part still being written shows nothing
  // here; its preview is in the pane.
  const tabs = ws.workspace?.tabs;
  const tabOfSurface = ws.workspace?.tabOfSurface;
  const { setHidden, showElement } = ws;
  // The view being written in the working turn, previewed in the pane.
  const building = working ? buildingPartOf(last) : null;
  // Whether the page has reason to expect a workspace: one was on screen, one was awaited (a stored
  // view's reload), or the page's own first read failed. Set once and kept, so a reload that fails
  // after the awaited one settles still shows its failure. State adjusted during render, in the same
  // commit as `awaitingReload`.
  const hasTabs = (ws.workspace?.tabs.length ?? 0) > 0;
  const [expectsWorkspace, setExpectsWorkspace] = useState(workspace.failed === true);
  if (!expectsWorkspace && (hasTabs || awaitingReload)) setExpectsWorkspace(true);
  // A failed read concerns the pane only when a workspace is expected: a background reload (a window
  // focus, a turn's end) that fails on a conversation that never had one shows nothing (final review C1).
  const loadFailed = ws.loadError && expectsWorkspace;
  // Also while a stored view's reload is due or in flight, or failed: a new thread's first view
  // would otherwise drop the pane between its preview and its tab, and hide the load failure with
  // its Retry. A reload in flight alone never opens it.
  const hasPane = hasTabs || building !== null || awaitingReload || loadFailed;
  const paneShown = hasPane && !ws.hidden;

  // Below 1100px the chat and the workspace are two panes in one scroll-snap track (spec 10
  // S10.2). The DOM is the same at every width; `enabled` gates only behaviour (history, inert).
  const split = useIsSplitViewport(fixture?.splitViewport);
  const panesRef = useRef<HTMLDivElement>(null);
  const panesEnabled = !split && paneShown;
  const { pane, setPane } = usePanes({ enabled: panesEnabled, scrollerRef: panesRef, initial: fixture?.pane });
  // Focus inside the pane that just became inert (a switch, a swipe, the browser's Back) would fall to the page:
  // it goes to the switch's selected segment instead (fix round 2, A8). A layout effect, so the browser has not
  // yet moved focus off the inert pane: only focus that was inside it moves; focus anywhere else stays.
  const shownPane = useRef(pane);
  useLayoutEffect(() => {
    const left = shownPane.current;
    shownPane.current = pane;
    if (!panesEnabled || left === pane) return;
    const gone = panesRef.current?.querySelector(`:scope > [data-agent="${PANE_HOOK[left]}"]`);
    const active = document.activeElement;
    const selected = rootRef.current?.querySelector<HTMLElement>('[data-agent="pane-switch"] [role="radio"][aria-checked="true"]');
    if (!active || !selected) return;
    // Focus already on the switch (fix round 3, B6): a swipe or the browser's Back changed the pane, and the focused
    // segment is no longer the selected one. Focus follows the selection, as an arrow key would have moved it.
    const onSwitch = active.closest('[data-agent="pane-switch"]') !== null;
    if ((gone && gone.contains(active)) || (onSwitch && active !== selected)) selected.focus();
  }, [pane, panesEnabled]);
  // A hidden workspace has no pane to show: back to the chat (and over the pane's history entry).
  useEffect(() => {
    if (!paneShown && pane === "workspace") setPane("chat");
  }, [paneShown, pane, setPane]);
  // The switch's dot: something changed in the workspace while only the chat was in view. An agent
  // edit never changes the pane. The workspace counts as seen while it is in view; state adjusted
  // during render, so the dot never shows for a change the user is looking at. Any added or
  // changed tab counts, the selected one included (F5): below 1100px with the chat shown, the
  // selected tab is not in view either. From 1100px the workspace is always in view.
  const workspaceInView = split || pane === "workspace";
  const [seenWorkspace, setSeenWorkspace] = useState(ws.workspace);
  if (workspaceInView && seenWorkspace !== ws.workspace) setSeenWorkspace(ws.workspace);
  const unseenChange = useMemo(() => {
    const diff = diffWorkspace(seenWorkspace, ws.workspace);
    return diff.addedTabIds.length > 0 || diff.changedTabIds.length > 0;
  }, [seenWorkspace, ws.workspace]);
  const workspaceMarked = !workspaceInView && (ws.markedTabIds.length > 0 || unseenChange);
  // The thread list collapses while the workspace shows (AgentPageView).
  const shell = useContext(AgentShellContext);
  useLayoutEffect(() => {
    shell?.setWorkspaceOpen(paneShown);
  }, [shell, paneShown]);
  useLayoutEffect(() => () => shell?.setWorkspaceOpen(false), [shell]);

  const showChange = (tabId: string, elementIds: string[]) => {
    setHidden(false);
    showElement(tabId, elementIds);
    setPane("workspace");
  };
  const renderPresent = (part: ToolPart): ReactNode => {
    const toolName = getToolName(part);
    if (toolName === "edit_workspace" || isLiveDocumentMutationTool(toolName)) {
      // An accepted edit's server-written receipt; Show while its tab is still there. A refused edit
      // shows nothing: the steps row reports it.
      const receipt = editReceipt(part);
      if (!receipt) return null;
      const tab = receipt.tabId === null ? undefined : tabs?.find((t) => t.id === receipt.tabId);
      return <WorkspaceReceipt text={receipt.text} onShow={tab ? () => showChange(tab.id, receipt.elementIds) : null} />;
    }
    const view = presentView(part);
    if (view.kind !== "surface") return null;
    const tabId = tabOfSurface?.[view.surfaceId];
    const tab = tabId === undefined ? undefined : tabs?.find((t) => t.id === tabId);
    if (!tab) return <WorkspaceReceipt text={RECEIPT_SHOWED_GONE} onShow={null} />;
    return <WorkspaceReceipt text={RECEIPT_SHOWED(tab.label)} onShow={() => showChange(tab.id, tab.elements.slice(0, 1).map((e) => e.id))} />;
  };
  // The cards that stay in the chat (spec 10 S9.2). A question card is live only while its message
  // is the last one: a later user message, a running turn or a blocking notice disables it.
  const lastMessageId = messages.at(-1)?.id;
  const renderCard = (part: ToolPart, message: UIMessage): ReactNode => {
    if (getToolName(part) === "ask_user") {
      // A live card only for a finished call whose input is the tool's own schema; anything else
      // (still streaming, an error, an input the tool refused) is shown as plain text if its
      // questions can be read at all, else not at all.
      const strict = part.state === "output-available" ? AskUserInputSchema.safeParse(part.input) : null;
      if (!strict?.success) return askUserInputSchema.safeParse(part.input).success ? <AskUserQuestions part={part} /> : null;
      return (
        <AskUserCard
          questions={strict.data.questions}
          disabled={busy || blocking !== null || message.id !== lastMessageId}
          followed={message.id !== lastMessageId}
          takenBack={takenBack}
          onSend={send}
        />
      );
    }
    if (part.state !== "output-available") return null;
    const out = proposeMemoOutputSchema.safeParse(part.output);
    if (!out.success) return null;
    return (
      <MemoProposalCard
        threadId={threadId}
        proposalId={out.data.proposalId}
        memo={ws.memo}
        onOutcome={handleOutcome}
        onFailed={() => appToast.error(INTENT_FAILED)}
        refresh={refreshWorkspace}
      />
    );
  };
  const reviewWatch = messages.reduce(
    (n, m) => n + toolPartsOf(m).filter((p) => getToolName(p) === "request_review" && p.state === "output-available").length,
    0,
  );

  const composer = (
    <Composer
      value={draft}
      onChange={setDraft}
      onSend={send}
      disabled={blocking !== null}
      busy={busy}
      uploading={uploading}
      attachments={
        <AttachButton
          attached={attached}
          onAttach={(d) => setAttached((prev) => (prev.some((x) => x.id === d.id) ? prev : [...prev, d]))}
          onRemove={(id) => setAttached((prev) => prev.filter((d) => d.id !== id))}
          onUploadingChange={setUploading}
          disabled={blocking !== null || busy}
        />
      }
    />
  );

  const confirmCard = shownConfirm && (
    <ConfirmCard
      descriptor={shownConfirm.descriptor}
      onApprove={() => void approve(shownConfirm)}
      onDeny={() => deny(shownConfirm)}
      busy={confirmBusy || (shownConfirm.source === "approval" && answeringIds.has(shownConfirm.approvalId))}
    />
  );

  return (
    <div ref={rootRef} className="agent-conversation" data-agent="conversation" data-workspace-open={paneShown ? "true" : undefined} data-pane={paneShown ? pane : undefined}>
      {(shownTitle || (hasPane && ws.hidden)) && (
        <div className="agent-toolbar" data-agent="toolbar">
          {shownTitle && (
            <Heading level={2} className="agent-toolbar__title" maxLines={1} hasTruncateTooltip>
              {shownTitle}
            </Heading>
          )}
          {hasPane && ws.hidden && <Button label={SHOW_WORKSPACE} variant="secondary" className="agent-toolbar__show" onClick={() => setHidden(false)} />}
        </div>
      )}
      {paneShown && <PaneSwitch pane={pane} onChange={setPane} workspaceMarked={workspaceMarked} />}
      <div ref={panesRef} className="agent-panes" data-agent="panes">
        <section ref={chatRef} className="agent-chat" data-agent={PANE_HOOK.chat} aria-label="Conversation" inert={panesEnabled && pane === "workspace"}>
          {messages.length > 0 && (
            // Not live (aria-live is turned off above): the reply announcer reads a finished reply once.
            <ChatMessageList ref={transcriptRef} className="agent-transcript" data-agent="transcript" align="top" isStreaming={busy} onKeyDown={onTranscriptKeyDown}>
              {messages.map((m, i) => (
                <MessageView
                  key={m.id}
                  message={m}
                  renderPresent={renderPresent}
                  renderCard={renderCard}
                  steps={m.role === "assistant" ? stepsFor(m, i === messages.length - 1) : null}
                />
              ))}
              {/* Before the reply's first part arrives, a provisional reply holds the working row. */}
              {working && last?.role === "user" && (
                <MessageView
                  message={{ id: PROVISIONAL_ID, role: "assistant", parts: [] }}
                  renderPresent={renderPresent}
                  renderCard={renderCard}
                  steps={stepsFor({ id: PROVISIONAL_ID, role: "assistant", parts: [] }, true)}
                />
              )}
            </ChatMessageList>
          )}
          {(Boolean(problem && !blocking) || Boolean(interrupted && !blocking) || reviewWatch > 0 || Boolean(blocking)) && (
            <div className="agent-notices" data-agent="notices">
              {/* One failure line, where the answer would have been: a failed send, or else a
                  stored reply that never finished. */}
              {problem && !blocking ? (
                <TurnError text={problem.text} onRetry={problem.retry ? retry : null} />
              ) : (
                interrupted && !blocking && <TurnError title={INTERRUPTED_TITLE} text={INTERRUPTED_TEXT} onRetry={retry} />
              )}
              {/* A review that settles changes scores the workspace shows: it reloads (final review I1). */}
              <ReviewProgress watch={reviewWatch} onSettled={refreshWorkspace} />
              {blocking && <AgentNotice kind={blocking} />}
            </div>
          )}
          <div className="sr-only" role="status" data-agent="reply-announcer">
            {announced !== "" && <span key={spoken.seq}>{announced}</span>}
          </div>
          {messages.length === 0 && (
            <>
              {approvalProblem && !shownConfirm && <Alert tone="warning">{approvalProblem}</Alert>}
              {confirmCard}
              <EmptyState hasProfile={hasProfile} composer={composer} />
            </>
          )}
        </section>
        <WorkspacePane
          threadId={threadId}
          agentBusy={busy}
          state={ws}
          building={building}
          awaitingReload={awaitingReload}
          loadFailed={loadFailed}
          onIntent={onIntent}
          onPrepSettled={onPrepSettled}
          onFallback={onFallback}
          onSteer={onSteer}
          ask={askSink}
          reactiveStates={reactiveStates}
          onReactiveStateChange={setTabReactiveState}
          initialRequest={askFor ? { surfaceId: askFor.surfaceId, request: { kind: "ask", text: askFor.text } } : undefined}
          inert={panesEnabled && pane === "chat"}
        />
      </div>
      {messages.length > 0 && (
        // The bottom of the conversation (spec 10 S10.2): a sibling of the panes, never inside
        // one, so it serves both and is never made inert with either.
        <div ref={dockRef} className="agent-dock" data-agent="dock">
          <ReceiptAnnouncer text={announcement.text} seq={announcement.seq} />
          <ExpandedStatus
            active={paneShown && pane === "workspace"}
            working={working ? { label: currentStepLabel(last?.role === "assistant" ? last.parts : []), elapsedMs } : null}
            outcome={endedOutcome}
            errorText={failedTurnText ?? undefined}
            onBack={() => setPane("chat")}
            onRetry={blocking ? null : problem ? (problem.retry ? retry : null) : retry}
          />
          {approvalProblem && !shownConfirm && <Alert tone="warning">{approvalProblem}</Alert>}
          {confirmCard}
          {composer}
        </div>
      )}
    </div>
  );
}

/**
 * The agent page with no conversation open (plan Task 1.20, spec 5(a) step 1): the empty
 * state's one sentence, the composer and the upload target. Uploads need no thread. The
 * first Send, from its handler and never during render, creates the thread, hands the
 * message to it (firstMessage.ts) and opens it; its chat sends the message on mount.
 */
export function StartConversation({ hasProfile }: { hasProfile: boolean }) {
  const host = useAgentHost();
  const [draft, setDraft] = useState("");
  const [attached, setAttached] = useState<AttachedDocument[]>([]);
  // A chosen file still uploading: Send and Enter wait for it (fix round 1, A5).
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const starting = useRef(false);
  const send = (text: string) => {
    // One thread per first message, however often Send is pressed.
    if (starting.current) return;
    starting.current = true;
    setBusy(true);
    setFailed(false);
    const documentIds = attached.map((d) => d.id);
    void host.newThread().then(
      ({ id }) => {
        stashFirstMessage(id, { text, documentIds });
        host.push(host.threadHref(id));
      },
      () => {
        starting.current = false;
        setBusy(false);
        setFailed(true);
      },
    );
  };
  const composer = (
    <Composer
      value={draft}
      onChange={setDraft}
      onSend={send}
      disabled={false}
      busy={busy}
      uploading={uploading}
      attachments={
        <AttachButton
          attached={attached}
          onAttach={(d) => setAttached((prev) => (prev.some((x) => x.id === d.id) ? prev : [...prev, d]))}
          onRemove={(id) => setAttached((prev) => prev.filter((d) => d.id !== id))}
          onUploadingChange={setUploading}
          disabled={busy}
        />
      }
    />
  );
  return (
    <section className="agent-chat" data-agent="chat" aria-label="New conversation">
      <EmptyState hasProfile={hasProfile} composer={composer} />
      {/* The failure sits right under the composer whose Send failed; focus stays in the composer. */}
      {failed && <InlineAlert>A new conversation could not be started. Try again.</InlineAlert>}
    </section>
  );
}

/**
 * ?compare=a,b with no conversation open: starts one, then reopens the page on it with
 * the same compare, which AgentChat sends once. Runs on the user's own navigation from
 * the shortlist's Compare button, never during a server render.
 */
export function CompareStarter({ compare }: { compare: readonly [string, string] }) {
  const host = useAgentHost();
  const started = useRef(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void host.newThread().then(
      ({ id }) => host.replace(host.threadHref(id, compare)),
      () => setFailed(true),
    );
  }, [compare, host]);
  return failed ? (
    <Alert tone="danger">A new conversation could not be started. Try again.</Alert>
  ) : (
    <Text as="p" color="secondary" role="status" className="agent-chat-empty">
      Starting a comparison.
    </Text>
  );
}
