// The agent loop (plan Task 0.11): one interactive turn, streamed to the client and
// persisted on the server whatever the client does.
//
// Order: validate the input, startRun (a TurnInProgressError propagates before anything
// is written), load history (so it includes a turn that finished just before), save the
// user message `complete` and a placeholder assistant row `pending`, then stream. Any
// failure after startRun closes the run. Every step is charged in onStepEnd the moment
// it ends, so spend is recorded whether or not the turn finishes.
//
// Persistence follows Spike B (lib/agent/spikes/persistOnDisconnect.test.ts), not the
// brief's onEnd path: toUIMessageStream's onEnd fires at a client cancel with only the
// parts streamed so far, so the turn is persisted inside after() from next/server once
// `await result.steps` settles, from a server-side UI message stream that no client can
// cancel. result.consumeStream() keeps the model stream draining after a disconnect;
// the pending row is the hedge if the process dies before after() runs.
//
// What is stored is only what the server built: the user message is rebuilt from the
// input's text (never client-sent parts), history comes from the database (never the
// request), and the assistant message comes from the model stream.
//
// No database transaction is open across a model call: each runs.ts call is its own
// short transaction. The request's own abort signal is never passed to the model: the
// turn runs to the end under its own AbortController and wall-clock timer.
//
// Approvals (plan Task 1.16, Spike B): an approval tool stops its turn with the tool part
// at `approval-requested`, signed with AGENT_TOOL_APPROVAL_SECRET. The user's decision
// arrives as a TurnInput of kind `approval`: the loop finds that pending part in the
// thread's last assistant message (else 400 through TurnInputError), patches the STORED
// part to `approval-responded` (a denial carries a reason telling the model not to try
// again), and continues that same assistant message with a new turn. The SDK runs the
// tool only when approved and only if the signature still matches. Without the secret
// there are no approval tools, no toolApproval and no secret on the model call, and an
// approval input is refused before anything is written.
import { after } from "next/server";
import { z } from "zod";
import {
  convertToModelMessages,
  createIdGenerator,
  createUIMessageStreamResponse,
  getToolName,
  hasToolCall,
  isStepCount,
  isToolUIPart,
  readUIMessageStream,
  streamText,
  toUIMessageStream,
  type LanguageModel,
  type UIMessage,
  type UIMessageChunk,
} from "ai";
import { catalogNow } from "@/lib/catalogClock";
import { flushLangfuseTraces } from "@/lib/observability";
import { loadAppSettings } from "@/lib/appSettings";
import { AGENT_LIMITS, AGENT_MODEL_DEFAULT, OUTPUT_LIMIT_CODE, evalStepOutputTokens, type Variant } from "@/lib/agent/config";
import { presentVariant } from "@/lib/agent/variants";
import { AGENT_DOCUMENTS_MAX, AGENT_TEXT_MAX, isViewMessageId } from "@/lib/agent/request";
import { stepCostMicros } from "@/lib/agent/budget";
import { buildInstructions } from "@/lib/agent/context";
import { emptyGathered } from "@/lib/agent/gathered";
import { MESSAGE_STATUSES, type AgentUIMessage, type MessageStatus } from "@/lib/agent/messageCodec";
import { agentModel } from "@/lib/agent/provider";
import { withPromptCaching } from "@/lib/agent/cache";
import { chargeStep, finishRun, saveMessages, startRun } from "@/lib/agent/runs";
import type { AgentThread } from "@/lib/agent/threads";
import { loadMessages } from "@/lib/agent/threads";
import { buildTools, type ToolCtx } from "@/lib/agent/tools";
import { getProfileSummary } from "@/lib/agent/tools/read";
import { TOOL_APPROVAL, approvalStreamOptions } from "@/lib/agent/tools/approval";
import { approvalSecret } from "@/lib/agent/approvalSecret";
import { withAgentTrace } from "@/lib/agent/telemetry";
import { listDocuments } from "@/lib/workspaces/documents";
import { getMemo } from "@/lib/workspaces/memo";
import { compileMemo } from "@/lib/workspaces/memoCompile";
import { summarizeIfLong } from "@/lib/agent/summary";
import { markViewMessages } from "@/lib/agent/viewMessages";
import { EditWorkspaceOutputSchema } from "@/lib/agent/workspace/editOutput";
import { LiveDocumentMutationOutputSchema, ReadLiveDocumentOutputSchema } from "@/lib/agent/workspace/liveDocumentOutput";
import { workspaceIndex } from "@/lib/agent/workspace/index";
import { VIEW_TITLE_MAX } from "@/lib/agent/workspace/limits";
import { safeText } from "@/lib/agent/workspace/text";
import { ReadWorkspaceOutputSchema } from "@/lib/agent/workspace/readOutput";
import type { WorkspacePayload } from "@/lib/agent/workspace/schema";
import { loadWorkspaceBase } from "@/lib/agent/workspace/store";
import { describeModelError, modelErrorCode, modelErrorLogLine, type ModelErrorDetails } from "@/lib/agent/modelError";
import type { DocumentMeta, ProfileSummary } from "@/lib/workspaces/types";

/** The fixed error line the browser gets for a failure that is not a provider error. */
const STREAM_ERROR_TEXT = "The assistant hit an error.";

export type TurnInput =
  | { kind: "message"; id: string; text: string; documentIds: string[] }
  | { kind: "approval"; approvalId: string; approved: boolean }
  // Retry: answer the stored question `id` again (it is not sent or saved a second time).
  | { kind: "retry"; id: string };

export type TurnInputErrorCode =
  | "approval_unavailable"
  | "approval_not_found"
  | "unknown_document"
  | "too_many_documents"
  | "bad_message_id"
  | "duplicate_message_id"
  | "retry_not_found"
  | "empty_text"
  | "text_too_long";

/**
 * The input cannot start a turn. Thrown before startRun, so nothing is written, except
 * duplicate_message_id, retry_not_found and approval_not_found: history is read after the run opens (so
 * it includes a turn that finished just before), and that run is then closed `failed`
 * with `bad_input`.
 */
export class TurnInputError extends Error {
  constructor(readonly code: TurnInputErrorCode) {
    super(`agent: turn input rejected (${code})`);
    this.name = "TurnInputError";
  }
}

// The client's message id (route Task 0.13: 1 to 64 characters).
const MESSAGE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Why the loop itself stopped the turn early; null when it ran to its own end. */
type StopReason = "over_budget" | "charge_failed" | "wall_clock";

type FinalStatus = "done" | "failed" | "aborted" | "over_budget";

/** The run's final status and short error code (agent_runs.error, 64 characters or fewer). */
export function turnOutcome(o: {
  stopReason: StopReason | null;
  modelError: boolean;
  /** The model error's reason code (modelErrorCode: model_error or model_error:<status>), when one was read. */
  modelErrorCode?: string | null;
  /** The provider cut the turn's last step off at its output limit (finish reason `length`). */
  cutOff?: boolean;
}): {
  run: { status: FinalStatus; error?: string };
  message: MessageStatus;
} {
  if (o.stopReason === "over_budget") return { run: { status: "over_budget", error: "over_budget" }, message: "failed" };
  if (o.stopReason === "charge_failed") return { run: { status: "failed", error: "charge_failed" }, message: "failed" };
  if (o.stopReason === "wall_clock") return { run: { status: "aborted", error: "wall_clock" }, message: "failed" };
  if (o.modelError) {
    const code = o.modelErrorCode && /^model_error(?::\d{3})?$/.test(o.modelErrorCode) ? o.modelErrorCode : "model_error";
    return { run: { status: "failed", error: code }, message: "failed" };
  }
  // A cut-off last step is not an answer: inside a tool call nothing ran and no text followed, and in
  // text the reply stops mid-sentence. The SDK ends the turn there, so it is closed as failed.
  if (o.cutOff) return { run: { status: "failed", error: OUTPUT_LIMIT_CODE }, message: "failed" };
  return { run: { status: "done" }, message: "complete" };
}

/** A provider token count as a whole non-negative number (chargeStep rejects anything else). */
function wholeTokens(n: number | undefined): number {
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Math.floor(n), Number.MAX_SAFE_INTEGER);
}

function errorName(e: unknown): string {
  return e instanceof Error ? e.name : typeof e;
}

const ATTACHED_NAME_MAX = 120;
// Quotes, control and bidi-override characters in a filename become spaces, so a name
// cannot close its own quotes or reorder the note.
const UNSAFE_NAME_CHARS = /["\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g;

/** The fixed note that names the message's attached documents for the model (Task 1.20). */
export function attachmentNote(docs: ReadonlyArray<Pick<DocumentMeta, "id" | "filename">>): string {
  const names = docs.map((d) => {
    const flat = d.filename.replace(UNSAFE_NAME_CHARS, " ").replace(/\s+/g, " ").trim();
    const name = Array.from(flat).slice(0, ATTACHED_NAME_MAX).join("");
    return `"${name}" (document id ${d.id})`;
  });
  return `Attached files, readable with read_document: ${names.join("; ")}.`;
}

/**
 * Checks the input and builds the user message from its text, plus a fixed note naming
 * the attached documents. Each document id must be one of the caller's own documents
 * (read under RLS); the note carries only ids and filenames, never document text. The
 * text cap is the route's (AGENT_TEXT_MAX, 8,000 characters), enforced here too for any
 * other caller.
 */
async function userMessageFrom(userId: string, input: Extract<TurnInput, { kind: "message" }>): Promise<AgentUIMessage> {
  if (!MESSAGE_ID_RE.test(input.id)) throw new TurnInputError("bad_message_id");
  if (input.text.trim() === "") throw new TurnInputError("empty_text");
  if (input.text.length > AGENT_TEXT_MAX) throw new TurnInputError("text_too_long");
  const ids = [...new Set(input.documentIds)];
  if (ids.length > AGENT_DOCUMENTS_MAX) throw new TurnInputError("too_many_documents");
  const parts: AgentUIMessage["parts"] = [{ type: "text", text: input.text }];
  if (ids.length > 0) {
    const mine = new Map((await listDocuments(userId)).map((d) => [d.id, d]));
    const attached = ids.map((id) => mine.get(id));
    if (attached.some((d) => d === undefined)) throw new TurnInputError("unknown_document");
    parts.push({ type: "text", text: attachmentNote(attached.filter((d): d is DocumentMeta => d !== undefined)) });
  }
  return { id: input.id, role: "user", parts };
}

/**
 * Where a Retry starts: the thread's last question must be `id`, followed by at most one
 * assistant row that did not complete (failed, or pending from an interrupted turn).
 * Returns the history up to and including that question, and the unfinished row's id so
 * the new answer replaces it in place. Null for anything else (an answered question, an
 * older question, an unknown id), so a Retry never forks or rewrites a finished turn.
 */
export function retryPoint(history: AgentUIMessage[], id: string): { history: AgentUIMessage[]; assistantId: string | null } | null {
  let i = history.length - 1;
  while (i >= 0 && history[i].role !== "user") i -= 1;
  if (i < 0 || history[i].id !== id) return null;
  const tail = history.slice(i + 1);
  if (tail.length > 1) return null;
  const after = tail[0];
  if (after) {
    const status = z.object({ status: z.enum(MESSAGE_STATUSES) }).safeParse(after.metadata);
    if (after.role !== "assistant" || !status.success || status.data.status === "complete") return null;
  }
  return { history: history.slice(0, i + 1), assistantId: after?.id ?? null };
}

/** What the model reads for a denied approval (the SDK passes it as the tool result). */
export const APPROVAL_DENIED_REASON =
  "The user declined this action. Do not call this tool again for the same request unless the user asks for it.";

/**
 * Patches the pending approval `approvalId` in the thread's last assistant message to
 * `approval-responded`. Only an approval tool's part counts. Null when the last message
 * holds no such pending part (already answered, superseded by a newer message, or never
 * there), so a stale or forged approval id never reaches the model.
 */
export function patchApproval(
  history: AgentUIMessage[],
  approvalId: string,
  approved: boolean,
): { history: AgentUIMessage[]; assistant: AgentUIMessage } | null {
  const last = history.at(-1);
  if (!last || last.role !== "assistant") return null;
  let found = false;
  const parts = last.parts.map((part): AgentUIMessage["parts"][number] => {
    if (found || !isToolUIPart(part) || part.state !== "approval-requested" || part.approval.id !== approvalId) return part;
    if (!Object.prototype.hasOwnProperty.call(TOOL_APPROVAL, getToolName(part))) return part;
    found = true;
    return {
      ...part,
      state: "approval-responded",
      approval: approved ? { ...part.approval, approved: true } : { ...part.approval, approved: false, reason: APPROVAL_DENIED_REASON },
    };
  });
  if (!found) return null;
  const assistant: AgentUIMessage = { id: last.id, role: "assistant", parts };
  return { history: [...history.slice(0, -1), assistant], assistant };
}

// PR 6 (spec 08 S10.4): the view-message marker. It lives in viewMessages.ts (polish wave,
// M3) so summary.ts can use it too; re-exported here for the loop's callers and tests.
export { VIEW_MESSAGE_MARKER, markViewMessages } from "@/lib/agent/viewMessages";

/**
 * Plan Task 3.6 (spec 10 S7.3, controller ruling on the follow-up): what the model is sent in place
 * of a stored call of a retired view tool, or of a tool the thread's turns never offer. No tool
 * call or result naming such a tool is ever sent, so the request never depends on the provider
 * accepting a call to a tool it was not given. Fixed text, built only from the stored part (the
 * prompt cache depends on it): no document, payload or gathered data.
 */
const RETIRED_VIEW_TAIL = "That tool is retired; the view is now a tab in the workspace. Use edit_workspace to change it.";
/** A completed present or present_visual call, by the title its payload carried (null: none). */
export const RETIRED_VIEW_TEXT = (title: string | null): string =>
  title === null || title === ""
    ? `[Earlier in this conversation you showed the user a view. ${RETIRED_VIEW_TAIL}]`
    : `[Earlier in this conversation you showed the user a view titled ${JSON.stringify(title)}. ${RETIRED_VIEW_TAIL}]`;
/** A present or present_visual call that did not complete (streaming, waiting, or failed). */
export const RETIRED_VIEW_UNFINISHED_TEXT =
  "[An earlier attempt to show the user a view did not finish. That tool is retired; use edit_workspace instead.]";
/** A stored call of a tool no turn of this thread offers (a call the model made up). */
export const UNAVAILABLE_TOOL_TEXT = "[An earlier step called a tool that is not available. Nothing came of it.]";
/**
 * A stored call whose input is not a JSON object (its arguments did not parse, or storage replaced
 * them). Sent as a call, its arguments would be a string, which a provider may refuse
 * (Anthropic's tool_use.input must be an object), failing every later turn of the conversation.
 */
export const MALFORMED_TOOL_CALL_TEXT = "[An earlier tool call was malformed and was not carried out.]";

/**
 * A stored call that was still being written when its turn ended (state `input-streaming`): the step
 * was cut off at its output limit, or the turn was stopped. The SDK drops such a part from the
 * prompt, so the next turn saw nothing of the attempt and made the same over-long call again
 * (production, 2026-12-07). Sent as this line instead, the model knows what happened and can say so.
 */
export const CUT_OFF_TOOL_CALL_TEXT = "[An earlier tool call was cut off before it was complete and was not carried out. If it was long, make it shorter.]";

export const RETIRED_VIEW_TOOLS: ReadonlySet<string> = new Set(["present", "present_visual"]);

// A retired view call's input, read only for its title.
const RetiredViewInputSchema = z.object({ payload: z.object({ title: z.string() }) });
// A retired view call's output, read only for whether it stored a view.
const RetiredViewOutputSchema = z.object({ surfaceId: z.string().min(1) });

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The text that stands for a stored part, or null when the part is sent as it is. */
function replayText(part: UIMessage["parts"][number], replayable: ReadonlySet<string>): string | null {
  if (!isToolUIPart(part)) return null;
  const name = getToolName(part);
  if (RETIRED_VIEW_TOOLS.has(name)) {
    // "Showed" only for a call whose stored output names the view it stored (not invalid or limit).
    if (part.state !== "output-available" || !RetiredViewOutputSchema.safeParse(part.output).success) return RETIRED_VIEW_UNFINISHED_TEXT;
    const input = RetiredViewInputSchema.safeParse(part.input);
    const title = input.success ? safeText(input.data.payload.title, VIEW_TITLE_MAX) : null;
    return RETIRED_VIEW_TEXT(title);
  }
  if (!replayable.has(name)) return UNAVAILABLE_TOOL_TEXT;
  if (part.state === "input-streaming") return CUT_OFF_TOOL_CALL_TEXT;
  // convertToModelMessages sends a stored input as it is (a string stays a string), so this is checked here.
  return isPlainObject(part.input) ? null : MALFORMED_TOOL_CALL_TEXT;
}

/**
 * Copies of the messages in which every stored present and present_visual part, in any state,
 * every part of a tool not in `replayable` (the tools a turn of this thread can be given), every
 * call cut off while it was being written, and every tool part whose input is not a plain object,
 * is a text part in the same place (RETIRED_VIEW_TEXT, RETIRED_VIEW_UNFINISHED_TEXT,
 * UNAVAILABLE_TOOL_TEXT, CUT_OFF_TOOL_CALL_TEXT, MALFORMED_TOOL_CALL_TEXT). Every other message and part is returned as it is, by identity.
 * Model-facing only: nothing stored changes, and the chat still draws the stored parts. Depends
 * only on the history and the set, so two turns over the same history send the same bytes.
 */
export function markRetiredViewTools<M extends UIMessage>(messages: M[], replayable: ReadonlySet<string>): M[] {
  return messages.map((m) => {
    if (m.role !== "assistant") return m;
    let changed = false;
    const parts = m.parts.map((p): UIMessage["parts"][number] => {
      const text = replayText(p, replayable);
      if (text === null) return p;
      changed = true;
      return { type: "text", text };
    });
    return changed ? { ...m, parts } : m;
  });
}

/**
 * The tools a turn of this thread can be given, whatever this turn's own set: the full attended set
 * (not narrowed by a view-started turn or a missing approval secret, so those turns replay the same
 * history as any other) plus every approval tool. A stored call of any other tool is made up.
 */
function replayableTools(ctx: ToolCtx, build: typeof buildTools): ReadonlySet<string> {
  const full = build({ ...ctx, fromView: false, unattended: false });
  return new Set([...Object.keys(full), ...Object.keys(TOOL_APPROVAL)]);
}

/** The workspace rev a stored edit_workspace or read_workspace result carries, or null. Parsed, never guessed. */
function resultRev(part: UIMessage["parts"][number]): number | null {
  if (!("state" in part) || part.state !== "output-available") return null;
  if (part.type === "tool-edit_workspace") {
    const out = EditWorkspaceOutputSchema.safeParse(part.output);
    return out.success && (out.data.outcome === "valid" || out.data.outcome === "repaired") ? out.data.rev : null;
  }
  if (part.type === "tool-read_workspace") {
    const out = ReadWorkspaceOutputSchema.safeParse(part.output);
    return out.success ? out.data.rev : null;
  }
  if (
    part.type === "tool-create_live_document" ||
    part.type === "tool-update_live_document" ||
    part.type === "tool-comment_live_document"
  ) {
    const out = LiveDocumentMutationOutputSchema.safeParse(part.output);
    return out.success && out.data.outcome === "valid" ? out.data.rev : null;
  }
  if (part.type === "tool-read_live_document") {
    const out = ReadLiveDocumentOutputSchema.safeParse(part.output);
    return out.success ? out.data.rev : null;
  }
  return null;
}

/**
 * Plan Task 3.6 (spec 10 S7.3): `messages` with the workspace index appended, as a text part, to
 * the last user message, when the head is a stored workspace (rev 1 or higher, tabs or none: a
 * stored empty workspace's index says so, stage 3 review F8) or a projection with a tab, and no
 * edit_workspace or read_workspace result in `messages` carries the head's rev. Otherwise `messages` itself. In memory only: nothing stored
 * changes (a stored user message holds only text and file parts).
 *
 * Why the last user message, not a block after the history: the cache breakpoint sits on the last
 * message (cache.ts), so text that changes every turn after the history would miss the cached
 * history every turn. On a new turn the last user message is this turn's own, so nothing sent
 * before changes. On a turn that continues after an approval it is the message the first half
 * carried the index on, so the same rule gives the same text and the prefix is unchanged.
 * Accepted (review ruling): if that first half also made an accepted edit, the second half finds a
 * result at the head's rev and adds no index, so the continuation misses the cache from that message.
 */
export function withWorkspaceIndex<M extends UIMessage>(messages: M[], head: WorkspacePayload | null): M[] {
  if (head === null || (head.rev === 0 && head.tabs.length === 0)) return messages;
  if (messages.some((m) => m.role === "assistant" && m.parts.some((p) => resultRev(p) === head.rev))) return messages;
  let last = -1;
  messages.forEach((m, i) => {
    if (m.role === "user") last = i;
  });
  if (last < 0) return messages;
  const out = [...messages];
  const target = messages[last];
  out[last] = { ...target, parts: [...target.parts, { type: "text", text: workspaceIndex(head) }] };
  return out;
}

/**
 * The workspace the turn's index is built from, read once before the model call (spec S7.3), as
 * the caller and filtered by the thread. Null when there is none or the read failed: the index is
 * context, not a requirement, and the model can still call read_workspace.
 */
async function loadIndexHead(userId: string, threadId: string): Promise<WorkspacePayload | null> {
  try {
    return (await loadWorkspaceBase(userId, threadId)) ?? null;
  } catch (e) {
    console.warn("agent: workspace read for the index failed; the turn goes without it", errorName(e));
    return null;
  }
}

/**
 * Whether the turn answers a message sent from a view (spec 08 S10.4, plan D6): the user
 * message a new message or a Retry answers, or, for an approval continuation, the last user
 * message before the waiting assistant message (so approving a card in a view-started turn
 * does not hand the continuation the write tools).
 */
export function turnFromView(start: { kind: "message"; id: string } | { kind: "retry"; id: string } | { kind: "approval"; history: AgentUIMessage[] }): boolean {
  if (start.kind !== "approval") return isViewMessageId(start.id);
  const before = start.history.slice(0, -1);
  const asked = [...before].reverse().find((m) => m.role === "user");
  return asked !== undefined && isViewMessageId(asked.id);
}

/**
 * The history the model sees (AGENT_LIMITS.historyMaxMessages and historyMaxChars): the
 * newest messages that fit both caps, then cut to start at a user message, so the
 * window never opens on a reply to a question it no longer holds.
 */
export function historyWindow(history: AgentUIMessage[]): AgentUIMessage[] {
  let chars = 0;
  let start = history.length;
  while (start > 0 && history.length - start < AGENT_LIMITS.historyMaxMessages) {
    const size = JSON.stringify(history[start - 1].parts).length;
    if (chars + size > AGENT_LIMITS.historyMaxChars) break;
    chars += size;
    start -= 1;
  }
  while (start < history.length && history[start].role !== "user") start += 1;
  return history.slice(start);
}

// The pause before the one retry of a failed finishRun.
export const FINISH_RETRY_MS = 200;

/**
 * Closes the run, retrying once after a short pause (PR C batch 4 review M7). A run left
 * `running` holds the thread's one live-run slot, so the user would get 409 until the
 * stale rule (AGENT_LIMITS.staleTurnMs) fires. finishRun is idempotent (it updates only
 * a row still `running`), so the retry cannot change a run that the first call closed.
 * Never throws: a second failure is logged and left to the stale rule.
 */
async function closeRun(userId: string, runId: string, final: Parameters<typeof finishRun>[2]): Promise<void> {
  try {
    await finishRun(userId, runId, final);
    return;
  } catch (first) {
    console.warn("agent: finishRun failed; retrying once", errorName(first));
  }
  await new Promise((resolve) => setTimeout(resolve, FINISH_RETRY_MS));
  try {
    await finishRun(userId, runId, final);
  } catch (second) {
    console.error("agent: finishRun failed twice; the stale rule will close the run", errorName(second));
  }
}

/** The profile for the instructions; null when the read failed (getProfileSummary itself never returns null). */
async function loadProfile(base: Omit<ToolCtx, "gathered" | "repairsLeft" | "views" | "edits" | "documentsRead" | "fromView">): Promise<ProfileSummary | null> {
  try {
    return await getProfileSummary({
      ...base,
      gathered: emptyGathered(),
      repairsLeft: { n: 0 },
      views: { used: 0 },
      edits: { reserved: 0, invalid: 0, invalidStep: null }, documentsRead: { n: 0 },
      fromView: false,
    });
  } catch (e) {
    // A profile is context, not a requirement: the turn goes on, and the instructions
    // say the profile could not be read (not that there is none).
    console.warn("agent: profile read failed; instructions say it could not be read", errorName(e));
    return null;
  }
}

/**
 * The compiled memo for the instructions (compileMemo: the memo's sections only, so no
 * EEO field); null when there is none or the read failed. A memo is context, not a
 * requirement, so a failed read never stops the turn.
 */
async function loadMemoText(userId: string): Promise<string | null> {
  try {
    const memo = await getMemo(userId);
    return memo ? compileMemo(memo.doc) : null;
  } catch (e) {
    console.warn("agent: memo read failed; instructions go without it", errorName(e));
    return null;
  }
}

type TurnArgs = {
  userId: string;
  email: string | null;
  thread: AgentThread;
  input: TurnInput;
  model?: LanguageModel;
  tools?: typeof buildTools;
  /**
   * The operator switch agentVariant3Enabled, as the route read it. Left out (an eval
   * harness, a test), a variant 3 thread reads it from loadAppSettings, which never throws
   * and reads a failed read or a malformed value as off (PR J4 review I2).
   */
  variant3Enabled?: boolean;
  /**
   * The live eval harness only: each step's output limit is evalStepOutputTokens (what the eval
   * pass budgets are sized against) instead of AGENT_LIMITS.turnMaxOutputTokens.
   */
  evalOutputLimit?: boolean;
};

/**
 * The variant this turn presents in (plan Task 2.8): the thread's recorded variant, read
 * once at the start of the turn, so a switch made during the turn applies to the next
 * one; a variant 3 thread presents as variant 1 while variant 3 is switched off.
 */
export async function streamAgentTurn(a: TurnArgs): Promise<Response> {
  const variant3Enabled = a.variant3Enabled ?? (await loadAppSettings()).agentVariant3Enabled;
  const variant = a.thread.variant === 3 ? presentVariant(a.thread.variant, variant3Enabled) : a.thread.variant;
  // The whole turn runs inside the trace context, so the model, tool and step spans
  // (including those that end after this returns) carry the thread and variant.
  return withAgentTrace(
    { userId: a.userId, threadId: a.thread.id, variant, runKind: "interactive" },
    () => runTurn(a, variant, variant3Enabled),
  );
}

async function runTurn(a: TurnArgs, variant: Variant, variant3Enabled: boolean): Promise<Response> {
  const { userId, thread } = a;
  const model = a.model ?? agentModel();
  const modelId = typeof model === "string" ? model : (model.modelId ?? AGENT_MODEL_DEFAULT);

  // Checked before startRun, so a refused input writes nothing.
  let start:
    | { kind: "message"; message: AgentUIMessage }
    | { kind: "approval"; approvalId: string; approved: boolean }
    | { kind: "retry"; id: string };
  if (a.input.kind === "approval") {
    if (approvalSecret() === null) throw new TurnInputError("approval_unavailable");
    start = { kind: "approval", approvalId: a.input.approvalId, approved: a.input.approved };
  } else if (a.input.kind === "retry") {
    if (!MESSAGE_ID_RE.test(a.input.id)) throw new TurnInputError("bad_message_id");
    start = { kind: "retry", id: a.input.id };
  } else {
    start = { kind: "message", message: await userMessageFrom(userId, a.input) };
  }

  const runId = await startRun(userId, { threadId: thread.id, kind: "interactive", model: modelId, variant });

  // History is read only once this turn holds the thread's one live run, so it includes
  // a turn that finished just before (PR C batch 3 review M2).
  let history: AgentUIMessage[];
  try {
    history = await loadMessages(userId, thread.id);
  } catch (e) {
    console.error("agent: history read failed", errorName(e));
    await closeRun(userId, runId, { status: "failed", error: "setup_failed" });
    throw e;
  }
  // One id for the placeholder row, both UI streams and the final save: they are one row.
  // An approval continues the assistant message that asked for it, so its id and its
  // parts so far are the placeholder.
  let originalMessages: AgentUIMessage[];
  let placeholder: AgentUIMessage;
  // The whole thread as of this turn, for the summary (originalMessages is the window).
  let fullHistory: AgentUIMessage[];
  if (start.kind === "approval") {
    const patched = patchApproval(history, start.approvalId, start.approved);
    if (!patched) {
      await closeRun(userId, runId, { status: "failed", error: "bad_input" });
      throw new TurnInputError("approval_not_found");
    }
    const window = historyWindow(patched.history);
    originalMessages = window.at(-1)?.id === patched.assistant.id ? window : [patched.assistant];
    placeholder = patched.assistant;
    fullHistory = patched.history;
  } else if (start.kind === "retry") {
    const point = retryPoint(history, start.id);
    if (!point) {
      await closeRun(userId, runId, { status: "failed", error: "bad_input" });
      throw new TurnInputError("retry_not_found");
    }
    originalMessages = historyWindow(point.history);
    fullHistory = point.history;
    placeholder = { id: point.assistantId ?? createIdGenerator({ prefix: "msg", size: 16 })(), role: "assistant", parts: [] };
  } else {
    const userMessage = start.message;
    if (history.some((m) => m.id === userMessage.id)) {
      await closeRun(userId, runId, { status: "failed", error: "bad_input" });
      throw new TurnInputError("duplicate_message_id");
    }
    originalMessages = [...historyWindow(history), userMessage];
    fullHistory = [...history, userMessage];
    placeholder = { id: createIdGenerator({ prefix: "msg", size: 16 })(), role: "assistant", parts: [] };
  }
  const assistantId = placeholder.id;
  // A turn that never reached the model leaves the thread as it was: an approval's
  // message goes back to waiting with its stored status (so the user can answer again),
  // a new turn's placeholder is closed `failed`.
  const waiting = start.kind === "approval" ? history.at(-1) : undefined;
  const waitingStatus = z.object({ status: z.enum(MESSAGE_STATUSES) }).safeParse(waiting?.metadata);
  const undoPlaceholder = () =>
    (waiting
      ? saveMessages(userId, thread.id, [{ id: waiting.id, role: waiting.role, parts: waiting.parts }], waitingStatus.success ? waitingStatus.data.status : "complete")
      : saveMessages(userId, thread.id, [{ id: assistantId, role: "assistant", parts: [] }], "failed")
    ).catch(() => {});
  try {
    if (start.kind === "message") await saveMessages(userId, thread.id, [start.message], "complete");
    await saveMessages(userId, thread.id, [placeholder], "pending");
  } catch (e) {
    await closeRun(userId, runId, { status: "failed", error: "persist_failed" });
    throw e;
  }

  const base = {
    userId,
    email: a.email,
    threadId: thread.id,
    runId,
    variant,
    variant3Enabled,
    unattended: false,
  };
  // The turn's tool context: one gathered store and one workspace edit state per turn (spec
  // 10 S6.4, S7.4). repairsLeft and views stay for the present tool's own code, which old
  // re-renders still run; this turn does not offer present.
  // PR 6: a turn that answers a message sent from a view is built without the write tools.
  const fromView = turnFromView(
    start.kind === "message"
      ? { kind: "message", id: start.message.id }
      : start.kind === "retry"
        ? { kind: "retry", id: start.id }
        : { kind: "approval", history: fullHistory },
  );
  const ctx: ToolCtx = {
    ...base,
    gathered: emptyGathered(),
    repairsLeft: { n: 1 },
    views: { used: 0 },
    edits: { reserved: 0, invalid: 0, invalidStep: null }, documentsRead: { n: 0 },
    fromView,
    modelId,
  };
  let instructions: string;
  let tools: ReturnType<typeof buildTools>;
  let modelMessages: Awaited<ReturnType<typeof convertToModelMessages>>;

  let stopReason: StopReason | null = null;
  let modelError = false;
  // The first model error's details (status, provider message): its reason code goes on
  // the run and to the browser.
  let modelFailure: ModelErrorDetails | null = null;
  // The turn's last step was cut off at its output limit (persistTurn reads it from the steps).
  let cutOff = false;
  const noteFailure = (error: unknown, where: string) => {
    const details = describeModelError(error);
    // A later error with a status (the API call inside a NoOutputGeneratedError) refines one without.
    if (modelFailure === null || (modelFailure.status === null && details.status !== null)) modelFailure = details;
    console.warn(modelErrorLogLine(where, details));
  };
  const failureCode = () => (modelFailure ? modelErrorCode(modelFailure) : null);
  const controller = new AbortController();
  const stop = (reason: StopReason) => {
    if (stopReason === null) stopReason = reason;
    controller.abort(reason);
  };
  const charges: Promise<void>[] = [];
  // The wall clock starts before the setup, so the summary call counts against the
  // turn's time (PR I3b review I2). Every path below clears it.
  const timer = setTimeout(() => stop("wall_clock"), AGENT_LIMITS.wallClockMs);

  try {
    // The stable prefix (Task 1.21): fixed rules, then the profile summary, then the
    // compiled memo; the tool definitions follow in the request.
    // The workspace head for the index is read here, once, before the model call, in its own short
    // transaction (spec S7.3).
    const [clock, profile, memoText, head] = await Promise.all([
      catalogNow(),
      loadProfile(base),
      loadMemoText(userId),
      loadIndexHead(userId, thread.id),
    ]);
    instructions = buildInstructions({
      profile,
      memoText,
      variant,
      variant3Enabled,
      clock: { frozen: clock.frozen },
      unattended: false,
    });
    tools = (a.tools ?? buildTools)(ctx);
    // A long thread goes as its summary plus the newest messages. When it is short, or
    // the summary call failed or timed out (the same array comes back), the plain
    // window goes. A refused or failed charge for the summary stops the turn before its
    // first step (the controller is already aborted when streamText starts).
    const summarized = await summarizeIfLong(userId, thread, fullHistory, {
      runId,
      model,
      modelId,
      onStop: stop,
      abortSignal: controller.signal,
    });
    const sent = summarized === fullHistory ? originalMessages : summarized;
    // A turn cut short (wall clock, provider drop) can be stored with a tool call that
    // never got its result; replayed as is, the SDK refuses the whole prompt
    // (MissingToolResultsError) and the thread could never answer again. Such calls are
    // dropped; the text around them is kept (PR C batch 3 review I1).
    // PR 6: a message sent from a view carries its fixed marker for the model (not stored).
    // Task 3.6: a stored call of a retired view tool or of a tool no turn offers is sent as fixed
    // text (markRetiredViewTools), and the last user message carries the workspace index when the
    // history holds none at the head's rev (withWorkspaceIndex). Neither is stored.
    const replayable = replayableTools(ctx, a.tools ?? buildTools);
    modelMessages = await convertToModelMessages(markViewMessages(withWorkspaceIndex(markRetiredViewTools(sent, replayable), head)), {
      ignoreIncompleteToolCalls: true,
    });
  } catch (e) {
    // Nothing reached the model: close the run and the placeholder, then let the route
    // answer 500.
    console.error("agent: turn setup failed", errorName(e));
    clearTimeout(timer);
    controller.abort("setup_failed");
    await undoPlaceholder();
    await closeRun(userId, runId, { status: "failed", error: "setup_failed" });
    throw e;
  }

  // Stopped during setup (the summary's charge was refused or failed, or the wall clock
  // ran out during the summary): no model step starts. streamText would still call the
  // model with an aborted signal, so it is not called at all. The thread goes back to how
  // it was, as for any turn that never reached the model: an approval's message waits
  // again with its approval request (the tool never ran), a new turn's placeholder is
  // closed failed (PR I3b re-review).
  if (stopReason !== null) {
    clearTimeout(timer);
    await undoPlaceholder();
    await closeRun(userId, runId, turnOutcome({ stopReason, modelError }).run);
    return createUIMessageStreamResponse({ stream: errorOnlyStream() });
  }

  // One limit for every step of a user's turn (config.ts): room for the largest code view document
  // in one call. An eval run keeps the limits its budget is sized against.
  const maxOutputTokens = a.evalOutputLimit === true ? evalStepOutputTokens(ctx.variant, variant3Enabled) : AGENT_LIMITS.turnMaxOutputTokens;

  // Everything from here to the return runs with the run open. A synchronous throw
  // (streamText, a UI stream) closes the run and the placeholder instead of leaving
  // them live until the stale-turn rule (PR C batch 3 review M3). Persistence starts
  // only once both streams exist, so it never races this cleanup.
  try {
    const result = streamText({
      // Prompt caching (PR J7, lib/agent/cache.ts): a breakpoint on the instructions (so
      // tools + instructions are cached) and one on each call's last message (so each step
      // reads the turn so far). Cost only: what the model is told does not change.
      model: withPromptCaching(model, { tail: true }),
      instructions,
      messages: modelMessages,
      tools,
      // toolApproval and the signing secret, or nothing when the secret is missing.
      ...approvalStreamOptions(base),
      // The second condition: onStepEnd has stopped the turn (over budget, a failed
      // charge, the wall clock), so no further step starts even before the abort lands.
      // The third: the turn ends at an ask_user call, whose answers come next turn.
      stopWhen: [isStepCount(AGENT_LIMITS.maxSteps), () => stopReason !== null, hasToolCall("ask_user")],
      maxOutputTokens,
      abortSignal: controller.signal,
      telemetry: { functionId: "agent-turn" },
      onEnd: async () => {
        await flushLangfuseTraces();
      },
      onStepEnd: (step) => {
        const charge = (async () => {
          try {
            const charged = await chargeStep(userId, runId, {
              costMicros: stepCostMicros(step, modelId),
              inputTokens: wholeTokens(step.usage.inputTokens),
              outputTokens: wholeTokens(step.usage.outputTokens),
            });
            if (!charged.ok) stop("over_budget");
          } catch (e) {
            // chargeStep already retried once on a lock or statement timeout.
            console.error("agent: chargeStep failed; stopping the turn", errorName(e));
            stop("charge_failed");
          }
        })();
        charges.push(charge);
        return charge;
      },
      onError: ({ error }) => {
        modelError = true;
        noteFailure(error, "model stream error");
      },
    });
    void result.consumeStream({ onError: () => {} });

    // Server-side copy of the UI stream, read only by persistence. Created now so the
    // replayed model stream buffers for it from the first chunk.
    const persistStream = toUIMessageStream({
      stream: result.stream,
      originalMessages,
      generateMessageId: () => assistantId,
      onError: () => "error",
    });

    const response = createUIMessageStreamResponse({
      stream: withOutputLimitError(
        toUIMessageStream({
          stream: result.stream,
          originalMessages,
          generateMessageId: () => assistantId,
          // A provider error reaches the browser only as its fixed reason code
          // (model_error:<status>), never the provider's text; the browser maps the code to
          // its own sentence (AgentChat). Anything else keeps the fixed line.
          onError: (error) => {
            const details = describeModelError(error);
            return details.status === null ? STREAM_ERROR_TEXT : modelErrorCode(details);
          },
        }),
      ),
    });

    const persisting = persistTurn({
      userId,
      threadId: thread.id,
      runId,
      placeholder,
      steps: result.steps,
      persistStream,
      outcome: () => turnOutcome({ stopReason, modelError, modelErrorCode: failureCode(), cutOff }),
      noteCutOff: () => {
        cutOff = true;
        console.warn(`agent: the turn's last step was cut off at the output limit (${maxOutputTokens} tokens); the turn is closed failed`);
      },
      noteModelError: (error?: unknown, where?: string) => {
        modelError = true;
        if (error !== undefined && where !== undefined) noteFailure(error, where);
      },
      charges,
      timer,
    });
    try {
      after(persisting);
    } catch (e) {
      // after() throws outside a Next request scope (an eval harness, a script). The
      // persistence promise is already running; it just is not tied to a request.
      console.warn("agent: after() unavailable; persisting without it", errorName(e));
    }
    return response;
  } catch (e) {
    clearTimeout(timer);
    controller.abort("setup_failed");
    console.error("agent: starting the stream failed", errorName(e));
    await undoPlaceholder();
    await closeRun(userId, runId, { status: "failed", error: "setup_failed" });
    throw e;
  }
}

/**
 * The assistant message the stream built: its last snapshot, with the turn's id. It
 * starts from the placeholder, so an approval's turn continues the message that asked
 * (the tool part the stream updates is already in it).
 */
/** A UI stream that carries only the fixed error line, for a turn stopped before its first step. */
function errorOnlyStream(): ReadableStream<UIMessageChunk> {
  return new ReadableStream<UIMessageChunk>({
    start(controller) {
      controller.enqueue({ type: "error", errorText: STREAM_ERROR_TEXT });
      controller.close();
    },
  });
}

/**
 * `stream` with the fixed output-limit code as an error chunk before the finish chunk of a turn whose
 * last step was cut off (finish reason `length`). The browser's stream carries no other sign of it:
 * the turn simply ends, with an unfinished tool call or half a reply. With the error the page marks
 * the reply failed and offers Retry, as for a provider error.
 */
export function withOutputLimitError(stream: ReadableStream<UIMessageChunk>): ReadableStream<UIMessageChunk> {
  return stream.pipeThrough(
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      transform(chunk, controller) {
        if (chunk.type === "finish" && chunk.finishReason === "length") controller.enqueue({ type: "error", errorText: OUTPUT_LIMIT_CODE });
        controller.enqueue(chunk);
      },
    }),
  );
}

async function finalAssistantMessage(stream: ReadableStream<UIMessageChunk>, placeholder: AgentUIMessage): Promise<AgentUIMessage> {
  let last: UIMessage = placeholder;
  for await (const m of readUIMessageStream({ stream, message: structuredClone(placeholder), onError: () => {} })) last = m;
  return { id: placeholder.id, role: "assistant", parts: last.parts };
}

async function persistTurn(p: {
  userId: string;
  threadId: string;
  runId: string;
  placeholder: AgentUIMessage;
  steps: PromiseLike<ReadonlyArray<{ finishReason: string }>>;
  persistStream: ReadableStream<UIMessageChunk>;
  outcome: () => ReturnType<typeof turnOutcome>;
  /** Marks the turn failed; with an error, also logs and keeps its details (noteFailure). */
  noteModelError: (error?: unknown, where?: string) => void;
  /** Marks the turn cut off at the output limit. */
  noteCutOff: () => void;
  charges: Promise<void>[];
  timer: ReturnType<typeof setTimeout>;
}): Promise<void> {
  let assistant: AgentUIMessage = { id: p.placeholder.id, role: "assistant", parts: p.placeholder.parts };
  try {
    try {
      const steps = await p.steps;
      const last = steps.at(-1)?.finishReason;
      if (last === "error") p.noteModelError();
      else if (last === "length") p.noteCutOff();
    } catch (e) {
      // Usually AI_NoOutputGeneratedError, whose cause can be the provider's API error.
      p.noteModelError(e, "the turn ended without its steps");
    }
    assistant = await finalAssistantMessage(p.persistStream, p.placeholder);
  } catch (e) {
    p.noteModelError();
    console.warn("agent: reading the turn's messages failed", errorName(e));
  } finally {
    clearTimeout(p.timer);
  }
  // Every step's charge lands before the run is closed.
  await Promise.allSettled(p.charges);

  const outcome = p.outcome();
  let final = outcome.run;
  try {
    await saveMessages(p.userId, p.threadId, [assistant], outcome.message);
  } catch (e) {
    console.error("agent: saving the turn failed", errorName(e));
    final = { status: "failed", error: "persist_failed" };
    // Keep what the user read and close the placeholder: the text parts alone, which
    // always pass the stored-message schema, saved `failed` (PR C batch 3 review M4).
    const textOnly: AgentUIMessage = {
      id: p.placeholder.id,
      role: "assistant",
      parts: assistant.parts.flatMap((part) => (part.type === "text" ? [{ type: "text" as const, text: part.text }] : [])),
    };
    await saveMessages(p.userId, p.threadId, [textOnly], "failed").catch((err: unknown) =>
      console.error("agent: the text-only fallback save failed too", errorName(err)),
    );
  }
  await closeRun(p.userId, p.runId, final);
  // Spans that ended after streamText's onEnd (an aborted turn, the outer spans).
  await flushLangfuseTraces();
}
