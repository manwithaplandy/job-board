"use server";

import { revalidatePath } from "next/cache";
import { getUserClaims, requireUserId } from "@/lib/auth";

// Sign-in in these actions. One that runs on the user's own press calls requireUserId, which
// redirects a signed-out caller to /login. One the page calls with no press (the workspace
// reload on focus, turn end, prep tracking or mount; the approval card's read at turn end; a
// frame's own describe and failure report) reads the session with getUserClaims and answers a
// signed-out caller as a failed read: a redirect there would navigate the whole page away from
// whatever the user had not sent yet.
import { assertNotDeleted } from "@/lib/tombstone";
import { getViewerPlan } from "@/lib/subscriptions";
import { loadAppSettings } from "@/lib/appSettings";
import { createThread, getThread, renameThread, setThreadVariant } from "@/lib/agent/threads";
import { setDefaultVariant } from "@/lib/agent/settings";
import { isVariant } from "@/lib/agent/variants";
import { undoAction, type UndoResult } from "@/lib/agent/actions/audit";
import { confirmIntent, executeIntent, executeMemoIntent } from "@/lib/agent/actions/handlers";
import type { ActionIntent, IntentOutcome } from "@/lib/agent/actions/intents";
import { describeIntent, frameIntent, isDirectOpen, type IntentDescription } from "@/lib/agent/actions/describe";
import { markSurfaceFailed, ownsVariant3Surface } from "@/lib/agent/surfaces/store";
import { SurfacePayloadV1Schema, type SurfacePayloadV1 } from "@/lib/agent/surfaces/v1/blocks";
import { isFrameFailure } from "@/lib/agent/surfaces/v3/bridge";
import { parseOrNull } from "@/lib/zodParse";
import { describePendingApproval, type PendingApproval } from "@/lib/agent/actions/approvalCard";
import { memoRows } from "@/lib/agent/surfaces/host";
import { loadThreadWorkspace, type HostWorkspace } from "@/lib/agent/workspace/host";
import type { LiveDocumentVersionSummary } from "@/lib/agent/workspace/liveDocument";
import {
  commentLiveDocumentByUser,
  listLiveDocumentVersions,
  readLiveDocumentForThread,
  restoreLiveDocumentVersionByUser,
  updateLiveDocumentByUser,
  type CommentOpInput,
  type UserCommentActionResult,
  type UserDocumentSaveInput,
  type UserDocumentSaveResult,
} from "@/lib/agent/workspace/liveDocumentStore";
import { getMemo } from "@/lib/workspaces/memo";
import { ResumeInputError, setResumeFromText } from "@/lib/workspaces/resumeVersions";
import { safeErrorMessage } from "@/lib/safeError";
import type { BlockRows } from "@/components/agent/blocks/types";

// The pages that show agent writes, refreshed after a successful undo. undoAction does
// not say which kind it undid, so this covers every registered undoer:
//   shortlist.set        /shortlist
//   application.*        /applications, /shortlist (tracked stage)
//   profile.set_resume   /documents, /profile, /profile/resume, /looking-for
//   analytics.set_tiles  /analytics
//   document.update_draft  /documents, /applications
// and / (the agent page) for all of them.
const UNDO_PATHS = [
  "/shortlist",
  "/applications",
  "/documents",
  "/",
  "/profile",
  "/profile/resume",
  "/looking-for",
  "/analytics",
] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Thread actions for the agent page (plan Task 0.14). The user id always comes from the
// session; a thread id from the client is only ever matched together with it
// (lib/agent/threads.ts puts both in every WHERE, under RLS).

/**
 * Starts a new conversation, always recorded as variant 1 (spec 09). The user's default
 * variant (agent_settings.default_variant), which the actions below still record, is not
 * read here any more.
 */
export async function newThread(): Promise<{ id: string }> {
  const userId = await requireUserId();
  await assertNotDeleted(userId);
  // Spec 09: all new conversations start in unified Adaptive Hybrid mode (variant 1 + present_visual).
  // No revalidatePath("/") here: the caller immediately navigates to `/?t=<id>`, which renders fresh.
  const thread = await createThread(userId, 1);
  return { id: thread.id };
}

export type VariantChange = { ok: true } | { ok: false; reason: "invalid" | "no_plan" | "variant3_off" | "not_found" };

/**
 * The switcher's two checks (plan Task 2.8): any signed-in user with a plan may pick any of
 * the three variants (spec 7.2, Andrew 2026-11-19: no admin gate). Variant 3 is refused
 * while the operator switch agentVariant3Enabled is off; nothing here changes that switch.
 */
async function variantAllowed(userId: string, variant: unknown): Promise<VariantChange> {
  if (!isVariant(variant)) return { ok: false, reason: "invalid" };
  const claims = await getUserClaims();
  if (!(await getViewerPlan(userId, claims?.email ?? null))) return { ok: false, reason: "no_plan" };
  if (variant === 3 && !(await loadAppSettings()).agentVariant3Enabled) return { ok: false, reason: "variant3_off" };
  return { ok: true };
}

/**
 * Sets the variant recorded on one of the caller's threads, read when its next turn starts.
 * It no longer changes what the agent builds: every turn edits the workspace (spec 10), and
 * present and present_visual are retired, and the output token cap follows the code view
 * switch, not the thread. All it still affects is the variant recorded on the turn's run
 * (agent_runs.variant) and its trace, a variant 3 thread counting as variant 1 while code
 * views are off (presentVariant). Rows already stored keep the variant recorded on them.
 */
export async function setThreadVariantAction(threadId: string, variant: number): Promise<VariantChange> {
  const userId = await requireUserId();
  await assertNotDeleted(userId);
  if (typeof threadId !== "string" || !UUID_RE.test(threadId)) return { ok: false, reason: "not_found" };
  const allowed = await variantAllowed(userId, variant);
  if (!allowed.ok || !isVariant(variant)) return allowed;
  if (!(await getThread(userId, threadId))) return { ok: false, reason: "not_found" };
  await setThreadVariant(userId, threadId, variant);
  // The pick is also the user's default, so a new conversation opens in the style they
  // last chose (Andrew 2026-11-27: "The state I've selected should persist across
  // conversations"). Existing threads keep their own recorded variant.
  await setDefaultVariant(userId, variant);
  revalidatePath("/");
  return { ok: true };
}

/** Sets the variant new threads start with (agent_settings.default_variant). */
export async function setDefaultVariantAction(variant: number): Promise<VariantChange> {
  const userId = await requireUserId();
  await assertNotDeleted(userId);
  const allowed = await variantAllowed(userId, variant);
  if (!allowed.ok || !isVariant(variant)) return allowed;
  await setDefaultVariant(userId, variant);
  revalidatePath("/");
  return { ok: true };
}

/** Renames one of the caller's threads. A blank title or an unknown thread is refused. */
export async function renameThreadAction(id: string, title: string): Promise<{ ok: boolean }> {
  const userId = await requireUserId();
  await assertNotDeleted(userId);
  if (typeof id !== "string" || typeof title !== "string") return { ok: false };
  try {
    await renameThread(userId, id, title);
  } catch {
    return { ok: false };
  }
  revalidatePath("/");
  return { ok: true };
}

/**
 * Undoes one of the caller's agent writes (the "by agent" marker's Undo, plan Task 1.5).
 * undoAction re-reads the live row and refuses with changed_since when it moved on; a
 * refusal is passed back as is and nothing is revalidated.
 */
export async function undoAgentAction(actionId: number): Promise<UndoResult> {
  const userId = await requireUserId();
  await assertNotDeleted(userId);
  if (typeof actionId !== "number" || !Number.isSafeInteger(actionId) || actionId <= 0) {
    return { ok: false, reason: "not_found" };
  }
  const result = await undoAction(userId, actionId);
  if (result.ok) for (const path of UNDO_PATHS) revalidatePath(path);
  return result;
}

/**
 * A press on a surface (plan Task 1.14). The intent is parsed against the closed enum
 * and dispatched host-side; the session user is the only user it can act for. A write
 * refreshes the workspaces the same way an undo does. `source` is "frame" for the press
 * of a variant 3 frame's chip (Task 2.6); executeIntent accepts that only for a variant 3
 * surface of the thread.
 */
export async function executeIntentAction(
  threadId: string,
  surfaceId: string,
  raw: unknown,
  source: "host" | "frame" = "host",
): Promise<IntentOutcome> {
  const userId = await requireUserId();
  await assertNotDeleted(userId);
  if (typeof threadId !== "string" || typeof surfaceId !== "string") return { kind: "dropped" };
  if (source !== "host" && source !== "frame") return { kind: "dropped" };
  const claims = await getUserClaims();
  const outcome = await executeIntent(userId, { threadId, surfaceId, raw, source, email: claims?.email ?? null });
  if (outcome.kind === "done" && outcome.actionId !== undefined) for (const path of UNDO_PATHS) revalidatePath(path);
  return outcome;
}

/**
 * A press on the chat's memo proposal card (spec 10 S9.2): memo.resolve for Approve and
 * Decline, memo.review for Edit. executeMemoIntent accepts only those two intents and only
 * for one of the caller's threads; a write refreshes the pages that show the memo.
 */
export async function executeMemoIntentAction(threadId: string, raw: unknown): Promise<IntentOutcome> {
  const userId = await requireUserId();
  await assertNotDeleted(userId);
  if (typeof threadId !== "string") return { kind: "dropped" };
  return executeMemoIntent(userId, { threadId, raw });
}

/** The chip a frame's action request becomes (D13): the parsed intent and its database-built text. */
export interface FrameChip extends IntentDescription {
  intent: ActionIntent;
  /** An open of a workspace page with nothing else, which may run without a press once per surface. */
  direct: boolean;
}

/**
 * What a variant 3 frame's action message would do, for its chip (plan Task 2.6). Writes
 * nothing. The name and args are the frame's: they are parsed with the closed enum, and
 * the label is built from database values only (lib/agent/actions/describe.ts). Null when
 * they do not parse, code views are switched off, the surface is not a variant 3 surface of
 * the caller's in this thread, or describeIntent offers no chip.
 */
export async function describeFrameIntentAction(
  threadId: string,
  surfaceId: string,
  name: unknown,
  args: unknown,
): Promise<FrameChip | null> {
  // Asked for by the frame, not by a press: a signed-out caller gets no chip, not a redirect.
  const claims = await getUserClaims();
  if (!claims) return null;
  const userId = claims.id;
  await assertNotDeleted(userId);
  if (typeof threadId !== "string" || typeof surfaceId !== "string" || typeof name !== "string") return null;
  // With code views off a frame's request gets no chip (spec 12, G8), whatever an open page still shows.
  if (!(await loadAppSettings()).agentVariant3Enabled) return null;
  const intent = frameIntent(name, args);
  if (intent === null) return null;
  if (!(await ownsVariant3Surface(userId, surfaceId, threadId))) return null;
  const described = await describeIntent(userId, intent);
  return described === null ? null : { ...described, intent, direct: isDirectOpen(intent) };
}

/**
 * A variant 3 frame failed in the browser (plan Task 2.6): no handshake, an error, a
 * self-navigation or too many action requests. Marks the caller's surface as fallen back
 * with the reason (one of FRAME_FAILURES) and returns its stored variant 1 fallback, parsed
 * with the variant 1 schema, or null (the frame then shows the fallback it already has). Null,
 * with nothing written, for a caller who is not signed in: a frame fails with no press.
 */
export async function reportSurfaceFailure(surfaceId: string, reason: string): Promise<SurfacePayloadV1 | null> {
  const claims = await getUserClaims();
  if (!claims) return null;
  const userId = claims.id;
  await assertNotDeleted(userId);
  if (typeof surfaceId !== "string" || !isFrameFailure(reason)) return null;
  if (!(await ownsVariant3Surface(userId, surfaceId, null))) return null;
  const stored = await markSurfaceFailed(userId, surfaceId, reason);
  return stored === null ? null : parseOrNull(SurfacePayloadV1Schema, stored);
}

/** The Confirm button of a fixed confirm card: runs the intent its signed token carries. */
export async function confirmIntentAction(token: string): Promise<IntentOutcome> {
  const userId = await requireUserId();
  await assertNotDeleted(userId);
  const claims = await getUserClaims();
  const outcome = await confirmIntent(userId, claims?.email ?? null, token);
  if (outcome.kind === "done") for (const path of UNDO_PATHS) revalidatePath(path);
  return outcome;
}

// Reads for the agent page's workspace pane (plan Task 1.20, spec 10). They write nothing;
// the ids are only ever matched together with the session user (lib/agent/surfaces/host.ts).

/** What the workspace pane shows for a thread: its views and the memo rows its elements bind to. */
export interface WorkspaceLoad {
  workspace: HostWorkspace | null;
  memo: BlockRows["memo"] | null;
  /**
   * The page's own read of the workspace failed, so `workspace` is null for that reason and not
   * because the thread has none. Only the page sets it; this action answers a failure with null.
   */
  failed?: true;
}

/**
 * The workspace pane's (re)load (spec 10). Null when the caller is not signed in or the thread
 * is not the caller's (checked with getThread, as the other thread actions do). It runs in the
 * background (focus, turn end, prep tracking), so a signed-out caller is never redirected: the
 * pane shows its failure line and keeps what it has. A failed memo read leaves the memo out, as
 * loadBlockRows does.
 */
export async function loadWorkspaceAction(threadId: string): Promise<WorkspaceLoad | null> {
  const claims = await getUserClaims();
  if (!claims) return null;
  const userId = claims.id;
  if (typeof threadId !== "string" || !(await getThread(userId, threadId))) return null;
  const { agentVariant3Enabled } = await loadAppSettings();
  const [workspace, memo] = await Promise.all([
    loadThreadWorkspace(userId, threadId, { variant3Enabled: agentVariant3Enabled }),
    getMemo(userId).then(memoRows, (e) => {
      console.error("workspace load: memo read failed", e);
      return null;
    }),
  ]);
  return { workspace, memo };
}

/**
 * The fixed confirm card for a pending tool approval, built from the stored part (never the
 * client's copy). Read when a turn ends, with no press: a signed-out caller gets "invalid", as a
 * failed read does, not a redirect.
 */
export async function describeApprovalAction(threadId: string, approvalId: string): Promise<PendingApproval> {
  const claims = await getUserClaims();
  if (!claims) return { status: "invalid" };
  if (typeof threadId !== "string" || typeof approvalId !== "string") return { status: "invalid" };
  return describePendingApproval(claims.id, threadId, approvalId, claims.email);
}

// ---------------------------------------------------------------------------
// Live document actions (direct human edits, comments, version history, profile save)
// ---------------------------------------------------------------------------

/** Saves direct human edits to a live document's title and/or Markdown content. */
export async function saveLiveDocumentAction(
  threadId: string,
  input: UserDocumentSaveInput,
): Promise<UserDocumentSaveResult> {
  const userId = await requireUserId();
  await assertNotDeleted(userId);
  if (typeof threadId !== "string" || !UUID_RE.test(threadId)) {
    return { ok: false, reason: "not_found", message: "Conversation not found." };
  }
  if (!input || typeof input.documentId !== "string" || typeof input.content !== "string" ||
      typeof input.expectedSurfaceId !== "string" || !UUID_RE.test(input.expectedSurfaceId) ||
      !Number.isSafeInteger(input.expectedDocRev) || input.expectedDocRev < 1) {
    return { ok: false, reason: "invalid", message: "Invalid document update." };
  }
  if (!(await getThread(userId, threadId))) {
    return { ok: false, reason: "not_found", message: "Conversation not found." };
  }
  try {
    return await updateLiveDocumentByUser(userId, threadId, input);
  } catch (e) {
    return { ok: false, reason: "invalid", message: safeErrorMessage("live-doc.save", e, "Could not save changes. Try again.") };
  }
}

/** Performs a human comment action (add, reply, resolve, reopen, delete) on a live document. */
export async function commentLiveDocumentAction(
  threadId: string,
  input: { documentId: string; expectedSurfaceId: string } & CommentOpInput,
): Promise<UserCommentActionResult> {
  const userId = await requireUserId();
  await assertNotDeleted(userId);
  if (typeof threadId !== "string" || !UUID_RE.test(threadId)) {
    return { ok: false, reason: "not_found", message: "Conversation not found." };
  }
  if (!input || typeof input.documentId !== "string" || typeof input.expectedSurfaceId !== "string" || !UUID_RE.test(input.expectedSurfaceId)) {
    return { ok: false, reason: "invalid", message: "Invalid comment request." };
  }
  if (!(await getThread(userId, threadId))) {
    return { ok: false, reason: "not_found", message: "Conversation not found." };
  }
  try {
    return await commentLiveDocumentByUser(userId, threadId, input);
  } catch (e) {
    return { ok: false, reason: "invalid", message: safeErrorMessage("live-doc.comment", e, "Could not save comment. Try again.") };
  }
}

/** Reads recent revisions of a live document for its version history view. */
export async function listLiveDocumentVersionsAction(
  threadId: string,
  documentId: string,
): Promise<LiveDocumentVersionSummary[]> {
  const claims = await getUserClaims();
  if (!claims) return [];
  const userId = claims.id;
  if (typeof threadId !== "string" || !UUID_RE.test(threadId) || typeof documentId !== "string") return [];
  if (!(await getThread(userId, threadId))) return [];
  return listLiveDocumentVersions(userId, threadId, documentId);
}

/** Restores an earlier revision of a live document as a new head revision. */
export async function restoreLiveDocumentVersionAction(
  threadId: string,
  documentId: string,
  targetSurfaceId: string,
  expectedSurfaceId: string,
): Promise<UserDocumentSaveResult> {
  const userId = await requireUserId();
  await assertNotDeleted(userId);
  if (typeof threadId !== "string" || !UUID_RE.test(threadId) || typeof documentId !== "string" || typeof targetSurfaceId !== "string" ||
      typeof expectedSurfaceId !== "string" || !UUID_RE.test(expectedSurfaceId)) {
    return { ok: false, reason: "not_found", message: "Version not found." };
  }
  if (!(await getThread(userId, threadId))) {
    return { ok: false, reason: "not_found", message: "Conversation not found." };
  }
  try {
    return await restoreLiveDocumentVersionByUser(userId, threadId, documentId, targetSurfaceId, expectedSurfaceId);
  } catch (e) {
    return { ok: false, reason: "invalid", message: safeErrorMessage("live-doc.restore", e, "Could not restore version. Try again.") };
  }
}

export type PromoteResumeResult = { ok: true; changed: boolean } | { ok: false; message: string };

/** Promotes a live document's Markdown content to the user's profile résumé (archiving the previous résumé). */
export async function saveLiveDocumentAsProfileResumeAction(
  threadId: string,
  documentId: string,
  expectedDocRev: number,
  expectedSurfaceId: string,
): Promise<PromoteResumeResult> {
  const userId = await requireUserId();
  await assertNotDeleted(userId);
  if (typeof threadId !== "string" || !UUID_RE.test(threadId) || typeof documentId !== "string" || !documentId ||
      typeof expectedSurfaceId !== "string" || !UUID_RE.test(expectedSurfaceId) ||
      !Number.isSafeInteger(expectedDocRev) || expectedDocRev < 1) {
    return { ok: false, message: "That live document could not be found." };
  }
  if (!(await getThread(userId, threadId))) {
    return { ok: false, message: "Conversation not found." };
  }
  const read = await readLiveDocumentForThread(userId, threadId, documentId);
  if (!read.ok) return { ok: false, message: read.message };
  if (read.document.docKind !== "resume" || read.document.documentId !== documentId ||
      read.document.docRev !== expectedDocRev || read.surfaceId !== expectedSurfaceId) {
    return { ok: false, message: "The résumé changed. Review the latest version before replacing your profile résumé." };
  }
  try {
    const out = await setResumeFromText(userId, read.document.content);
    for (const path of ["/documents", "/profile", "/profile/resume", "/"]) revalidatePath(path);
    return { ok: true, changed: out.changed };
  } catch (e) {
    if (e instanceof ResumeInputError) return { ok: false, message: e.message };
    return { ok: false, message: safeErrorMessage("live-doc.promote-resume", e, "Could not update your profile résumé. Try again.") };
  }
}
