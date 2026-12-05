// Host-side handlers for the closed action enum (plan Task 1.14). executeIntent parses
// a surface's intent, checks that the surface is the caller's and belongs to the thread
// the press came from, and dispatches to the one handler registered for its name.
//
// A handler writes through the same library function a workspace page uses, as the
// user, with an audit context whose run is null: the press is the user's, so the row is
// logged user_via_surface and a later agent marker on that job is hidden. Spending
// actions never run here directly: application.prepare answers with a fixed confirm card
// (confirm.ts) and a signed token, and only confirmIntent runs it. Without the approval
// secret there are no confirm cards, and such intents answer with a fixed toast.
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { withUserSql } from "@/lib/db";
import { loadAppSettings } from "@/lib/appSettings";
import { parseOrNull } from "@/lib/zodParse";
import type { AuditCtx } from "@/lib/agent/actions/audit";
import { getSurface } from "@/lib/agent/surfaces/store";
import { getThread } from "@/lib/agent/threads";
import { CONFIRMATIONS_UNAVAILABLE, approvalSecret } from "@/lib/agent/approvalSecret";
import { ActionIntentSchema, type IntentName, type IntentOf, type IntentOutcome } from "@/lib/agent/actions/intents";
import { describeConfirmation, signConfirmToken, verifyConfirmToken } from "@/lib/agent/actions/confirm";
import { startApplicationPrep, type PrepOutcome } from "@/lib/applicationPrep";
import { NotReviewedError, ShortlistInputError, setShortlistState } from "@/lib/workspaces/shortlist";
import { ApplicationInputError, setApplicationStage } from "@/lib/workspaces/applications";
import { TILE_LAYOUT_MAX_ITEMS, TileLayoutError, getTileLayout, saveTileLayout } from "@/lib/workspaces/analyticsTiles";
import { MemoInputError, MemoNotFoundError, resolveMemoProposal } from "@/lib/workspaces/memo";
import { compareMessage } from "@/lib/agent/actions/compareText";
import { answerMessage, frameTextProblem } from "@/lib/agent/actions/describe";
import { postingRefusal } from "@/lib/agent/actions/postingGate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface IntentCtx {
  userId: string;
  email: string | null;
  threadId: string;
  surfaceId: string;
  /** Where the press began: a frame's request is refused while code views are off (spec 12, G8). */
  source: "host" | "frame";
  audit: AuditCtx;
}
type Handler<N extends IntentName> = (ctx: IntentCtx, intent: IntentOf<N>) => Promise<IntentOutcome>;

const OPEN_ROUTES = {
  shortlist: "/shortlist",
  applications: "/applications",
  "looking-for": "/looking-for",
  documents: "/documents",
  analytics: "/analytics",
} as const;

const NOT_ALLOWED = "That change isn't allowed here.";
export const CONFIRM_ALREADY_USED = "That confirmation was already used.";

/** The fixed toasts of memo.resolve. */
export const MEMO_TOASTS = {
  approved: "Your memo is updated.",
  declined: "Proposal declined.",
  closed: "This proposal is out of date or already handled. Review it on What I'm looking for.",
  refused: "That change couldn't be saved. Review it on What I'm looking for.",
} as const;
const MEMO_PAGE = "/looking-for";

/** The fixed toast for each prep outcome of a confirmed application.prepare. */
const PREP_TOASTS: Record<PrepOutcome["status"], string> = {
  started: "Preparing your application. It takes a minute or two.",
  already_running: "That application is already being prepared.",
  pending_payload: "The job's details are still loading. Try again shortly.",
  no_plan: "Generating needs a subscription.",
  allowance_exhausted: "You've used this month's allowance for that.",
  no_resume: "Add your résumé first.",
  unknown_job: "That job isn't available any more.",
  not_greenhouse: "Prefill works for Greenhouse postings only.",
  not_configured: "Preparing couldn't start. Try again later.",
  tracking_failed: "Preparing couldn't start. Try again.",
};

/** A library refusal (bad input, unreviewed job) becomes a fixed toast; anything else is a real error. */
function refused(error: unknown): IntentOutcome {
  if (
    error instanceof ShortlistInputError ||
    error instanceof NotReviewedError ||
    error instanceof ApplicationInputError ||
    error instanceof TileLayoutError
  ) {
    return { kind: "done", toast: NOT_ALLOWED, refused: true };
  }
  throw error;
}

function logDropped(reason: string, surfaceId: unknown): void {
  const id = typeof surfaceId === "string" && UUID_RE.test(surfaceId) ? surfaceId : "invalid";
  console.warn("agent: intent dropped", { reason, surfaceId: id });
}

/** The code view flag now, through the settings cache. loadAppSettings never throws; a failed read is off. */
async function codeViewsOn(): Promise<boolean> {
  return (await loadAppSettings()).agentVariant3Enabled;
}

async function postingUrl(userId: string, jobId: string): Promise<string | null> {
  const rows = await withUserSql(userId, (tx) => tx`SELECT url FROM jobs WHERE id = ${jobId}`);
  const r = parseOrNull(z.object({ url: z.string().min(1).max(2000) }), rows[0]);
  if (!r) return null;
  try {
    const u = new URL(r.url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

async function pendingProposalExists(userId: string, proposalId: string): Promise<boolean> {
  const rows = await withUserSql(userId, (tx) => tx`
    SELECT 1 AS ok FROM search_memo_proposals
    WHERE id = ${proposalId}::uuid AND user_id = ${userId}::uuid AND status = 'pending'`);
  return rows.length > 0;
}

/**
 * A pending proposal of the user's made against their current memo version (version 0
 * when there is no memo yet): the only kind memo.resolve acts on. An outdated one is
 * left for "What I'm looking for", so a press on a stale surface writes nothing.
 */
async function currentPendingProposal(userId: string, proposalId: string): Promise<boolean> {
  const rows = await withUserSql(userId, (tx) => tx`
    SELECT 1 AS ok FROM search_memo_proposals p
    WHERE p.id = ${proposalId}::uuid AND p.user_id = ${userId}::uuid AND p.status = 'pending'
      AND p.base_version = COALESCE((SELECT m.version FROM search_memos m WHERE m.user_id = ${userId}::uuid), 0)`);
  return rows.length > 0;
}

/** memo.review: opens "What I'm looking for" for a pending proposal of the user's; anything else is dropped. */
export async function reviewMemoProposal(userId: string, i: IntentOf<"memo.review">): Promise<IntentOutcome> {
  return (await pendingProposalExists(userId, i.proposalId)) ? { kind: "navigate", href: MEMO_PAGE } : { kind: "dropped" };
}

// The memo store as the user, as the memo page's own action does: not an approval tool
// and no confirm card, because every memo change is a restorable version, and approve
// already queues the scoped re-review (afterMemoChange). The store re-checks the
// proposal under a row lock, so a press that races another resolve gets the fixed toast.
export async function resolveMemoProposalIntent(userId: string, i: IntentOf<"memo.resolve">): Promise<IntentOutcome> {
  if (!(await currentPendingProposal(userId, i.proposalId))) return { kind: "done", toast: MEMO_TOASTS.closed };
  let out: { version: number } | null;
  try {
    out = await resolveMemoProposal(userId, i.proposalId, i.decision);
  } catch (error) {
    if (error instanceof MemoInputError || error instanceof MemoNotFoundError) return { kind: "done", toast: MEMO_TOASTS.refused };
    throw error;
  }
  if (!out) return { kind: "done", toast: MEMO_TOASTS.closed };
  revalidatePath(MEMO_PAGE);
  return { kind: "done", toast: i.decision === "approve" ? MEMO_TOASTS.approved : MEMO_TOASTS.declined };
}

/** The registered handler for every intent name, and no other. */
export const INTENT_HANDLERS: { [N in IntentName]: Handler<N> } = {
  "shortlist.set": async (ctx, i) => {
    try {
      const out = await setShortlistState(ctx.userId, {
        jobId: i.jobId,
        state: i.state,
        reasonCode: i.reasonCode,
        reasonText: i.reasonText,
        setBy: "user",
        audit: ctx.audit,
      });
      if ("skipped" in out) return { kind: "done", toast: NOT_ALLOWED, refused: true };
      return { kind: "done", toast: "Shortlist updated.", ...(out.actionId === null ? {} : { actionId: out.actionId }) };
    } catch (error) {
      return refused(error);
    }
  },
  "application.set_stage": async (ctx, i) => {
    try {
      const out = await setApplicationStage(ctx.userId, {
        jobId: i.jobId,
        stage: i.stage,
        closedReason: i.closedReason,
        actor: "user",
        audit: ctx.audit,
      });
      return { kind: "done", toast: "Application updated.", ...(out.actionId === null ? {} : { actionId: out.actionId }) };
    } catch (error) {
      return refused(error);
    }
  },
  "application.prepare": async (ctx, i) => {
    if (!approvalSecret()) return { kind: "done", toast: CONFIRMATIONS_UNAVAILABLE };
    const confirm = await describeConfirmation(ctx.userId, "application.prepare", { jobId: i.jobId }, ctx.email);
    if (!confirm) return { kind: "dropped" };
    const token = signConfirmToken(ctx.userId, {
      intent: i,
      threadId: ctx.threadId,
      surfaceId: ctx.surfaceId,
      source: ctx.source === "frame" ? "frame" : "host",
    });
    if (!token) return { kind: "done", toast: CONFIRMATIONS_UNAVAILABLE };
    return { kind: "confirm", confirm, token };
  },
  "analytics.pin": async (ctx, i) => {
    try {
      const { layout } = await getTileLayout(ctx.userId);
      if (layout.items.some((it) => it.type === "tile" && it.tile.id === i.tile.id)) {
        return { kind: "done", toast: "That chart is already pinned." };
      }
      if (layout.items.length >= TILE_LAYOUT_MAX_ITEMS) return { kind: "done", toast: "Your analytics page is full." };
      const out = await saveTileLayout(ctx.userId, { items: [...layout.items, { type: "tile", tile: i.tile }] }, "user", ctx.audit);
      return { kind: "done", toast: "Pinned to Analytics.", ...(out.actionId === null ? {} : { actionId: out.actionId }) };
    } catch (error) {
      return refused(error);
    }
  },
  compare: async (_ctx, i) => ({ kind: "send", text: compareMessage(i.jobIds[0], i.jobIds[1]) }),
  answer: async (_ctx, i) => ({ kind: "send", text: answerMessage(i) }),
  open: async (ctx, i) => {
    if (i.target !== "posting") return { kind: "navigate", href: OPEN_ROUTES[i.target] };
    if (i.jobId === undefined) return { kind: "dropped" };
    const href = await postingUrl(ctx.userId, i.jobId);
    return href ? { kind: "navigate", href } : { kind: "done", toast: "That posting has no link." };
  },
  "memo.review": (ctx, i) => reviewMemoProposal(ctx.userId, i),
  "memo.resolve": (ctx, i) => resolveMemoProposalIntent(ctx.userId, i),
};

function dispatch(ctx: IntentCtx, intent: z.infer<typeof ActionIntentSchema>): Promise<IntentOutcome> {
  const handler = INTENT_HANDLERS[intent.name] as Handler<typeof intent.name>;
  return handler(ctx, intent as never);
}

function auditFor(userId: string, threadId: string): AuditCtx {
  return { userId, threadId, runId: null, unattended: false };
}

/** The surface's variant when it is the caller's and belongs to the thread, else null; checked for every press. */
async function surfaceVariantInThread(userId: string, threadId: string, surfaceId: string): Promise<1 | 2 | 3 | null> {
  if (!UUID_RE.test(threadId) || !UUID_RE.test(surfaceId)) return null;
  const surface = await getSurface(userId, surfaceId);
  return surface !== null && surface.threadId === threadId ? surface.variant : null;
}

async function surfaceInThread(userId: string, threadId: string, surfaceId: string): Promise<boolean> {
  return (await surfaceVariantInThread(userId, threadId, surfaceId)) !== null;
}

/**
 * Runs one intent from a surface. `host` is a press on host-rendered UI of any variant.
 * `frame` is the user's press of a variant 3 frame's chip (Task 2.6, D13): accepted only
 * for a variant 3 surface, and only when the frame's free text in it passes
 * frameTextProblem, so it is exactly what the chip showed. High-risk intents still answer
 * with their fixed confirm card either way.
 */
export async function executeIntent(
  userId: string,
  a: { threadId: string; surfaceId: string; raw: unknown; source: "host" | "frame"; email?: string | null },
): Promise<IntentOutcome> {
  if (a.source !== "host" && a.source !== "frame") {
    logDropped("unknown_source", a.surfaceId);
    return { kind: "dropped" };
  }
  // A request that began in a frame needs code views on, read now, on the server (spec 12, G8): an open
  // page that still shows a frame cannot keep it working. Before any other read.
  if (a.source === "frame" && !(await codeViewsOn())) {
    logDropped("code_views_off", a.surfaceId);
    return { kind: "dropped" };
  }
  const parsed = ActionIntentSchema.safeParse(a.raw);
  if (!parsed.success) {
    logDropped("invalid_intent", a.surfaceId);
    return { kind: "dropped" };
  }
  if (a.source === "frame" && frameTextProblem(parsed.data) !== null) {
    logDropped("frame_text", a.surfaceId);
    return { kind: "dropped" };
  }
  const variant = await surfaceVariantInThread(userId, a.threadId, a.surfaceId);
  if (variant === null) {
    logDropped("surface_not_in_thread", a.surfaceId);
    return { kind: "dropped" };
  }
  if (a.source === "frame" && variant !== 3) {
    logDropped("frame_not_variant_3", a.surfaceId);
    return { kind: "dropped" };
  }
  // The live posting rule, before any write, confirm card or token (postingGate.ts).
  const refusal = await postingRefusal(userId, parsed.data);
  if (refusal !== null) return { kind: "done", toast: refusal, refused: true };
  return dispatch(
    { userId, email: a.email ?? null, threadId: a.threadId, surfaceId: a.surfaceId, source: a.source, audit: auditFor(userId, a.threadId) },
    parsed.data,
  );
}

/**
 * A press on the chat's memo proposal card. The card belongs to the thread, not to a
 * surface, so there is no surface row to check: the intent is parsed with the closed enum,
 * only memo.resolve and memo.review are accepted, and the thread must be the caller's
 * (getThread filters on both ids). Anything else is dropped before any proposal is read.
 */
export async function executeMemoIntent(userId: string, a: { threadId: string; raw: unknown }): Promise<IntentOutcome> {
  const parsed = ActionIntentSchema.safeParse(a.raw);
  if (!parsed.success) {
    logDropped("invalid_intent", null);
    return { kind: "dropped" };
  }
  const intent = parsed.data;
  if (intent.name !== "memo.resolve" && intent.name !== "memo.review") {
    logDropped("not_a_memo_intent", null);
    return { kind: "dropped" };
  }
  if (typeof a.threadId !== "string" || !UUID_RE.test(a.threadId) || (await getThread(userId, a.threadId)) === null) {
    logDropped("thread_not_found", null);
    return { kind: "dropped" };
  }
  return intent.name === "memo.resolve" ? resolveMemoProposalIntent(userId, intent) : reviewMemoProposal(userId, intent);
}

/**
 * Whether a prepare generation job for this user and job was created at or after the
 * token's issue time: the token then already started its prep (one read, no new table).
 */
async function prepCreatedSince(userId: string, jobId: string, issuedAt: number): Promise<boolean> {
  const rows = await withUserSql(userId, (tx) => tx`
    SELECT 1 AS ok FROM generation_jobs
    WHERE user_id = ${userId}::uuid AND job_id = ${jobId} AND kind = 'prepare'
      AND created_at >= ${new Date(issuedAt).toISOString()}::timestamptz
    LIMIT 1`);
  return rows.length > 0;
}

/**
 * Runs a confirmed intent: the token must verify for this user, unexpired, from a surface
 * still in its thread, and must not have started a prep already.
 */
export async function confirmIntent(userId: string, email: string | null, token: unknown): Promise<IntentOutcome> {
  if (!approvalSecret()) return { kind: "done", toast: CONFIRMATIONS_UNAVAILABLE };
  const confirmed = verifyConfirmToken(userId, token);
  if (!confirmed) {
    logDropped("bad_confirm_token", null);
    return { kind: "dropped" };
  }
  // A token earned by a frame's press is refused once code views are off, as the press would be; so
  // is one with no recorded source, signed before tokens carried one (stage 3 review F7).
  if (confirmed.source !== "host" && !(await codeViewsOn())) {
    logDropped("code_views_off", confirmed.surfaceId);
    return { kind: "dropped" };
  }
  if (!(await surfaceInThread(userId, confirmed.threadId, confirmed.surfaceId))) {
    logDropped("surface_not_in_thread", confirmed.surfaceId);
    return { kind: "dropped" };
  }
  switch (confirmed.intent.name) {
    case "application.prepare": {
      // Checked again at redemption: a token issued while the posting was open is refused once
      // it is gone or closed, before any paid work.
      const refusal = await postingRefusal(userId, confirmed.intent);
      if (refusal !== null) return { kind: "done", toast: refusal, refused: true };
      if (await prepCreatedSince(userId, confirmed.intent.jobId, confirmed.issuedAt)) {
        logDropped("confirm_token_used", confirmed.surfaceId);
        return { kind: "done", toast: CONFIRM_ALREADY_USED };
      }
      const prep = await startApplicationPrep(userId, email, confirmed.intent.jobId);
      const toast = PREP_TOASTS[prep.status];
      // The tracker toasts this job and tells the prep checklist when it settles.
      return prep.status === "started" || prep.status === "already_running"
        ? { kind: "done", toast, generation: prep.generation }
        : { kind: "done", toast };
    }
    default:
      return { kind: "dropped" };
  }
}
