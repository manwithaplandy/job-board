// Storing a workspace edit (spec 10 S6.2): each accepted `edit_workspace` call stores the whole
// workspace as a new `agent_surfaces` row (variant 1, payload version 3), numbered by `rev`. One
// transaction per edit, on one connection (the pool holds three): the per-conversation lock, the
// live-run check, the head read, the pure reducer, the new code view rows, then the workspace row.
// Server-only: it reaches the database.
//
// An `edit_code` op (Task 4.1, S7.2) starts from the base's code view rows, read inside the same
// transaction by id and filtered on the user and the thread; each edited view is stored as a new
// variant 3 row that supersedes the edited row and carries its gathered data and fallback unchanged.
//
// The head is the thread's workspace row with the highest `rev` whose payload parses, never the
// newest `created_at` (the transaction's start time, shared by a code view row stored with it).
// With no workspace row the base is the projection of the thread's legacy chains (S6.3), so the
// first edit keeps the old views as LegacyView tabs. With workspace rows of which none parses, the
// workspace is unreadable (final review I2): the page shows it as failed to load and an edit is
// refused, never a restart at rev 1 over rows a later schema stopped reading. `supersedes` is only ever the head's id or
// null: a workspace row that superseded a legacy row would make that chain vanish from the legacy
// reader.
import type { TransactionSql } from "postgres";
import { z } from "zod";
import { withUserSql } from "@/lib/db";
import type { ToolCtx } from "@/lib/agent/tools/index";
import { groupChains, parseStoredSurface } from "@/lib/agent/surfaces/host";
import { listLegacyChainRowsTx, listReferencedRowsTx, saveSurface, type StoredSurface } from "@/lib/agent/surfaces/store";
import { surfaceTitle } from "@/lib/agent/surfaces/surfaceTitle";
import { V1_TITLE_MAX } from "@/lib/agent/surfaces/v1/blocks";
import { fallbackSurface } from "@/lib/agent/surfaces/v1/fallback";
import type { SurfacePayloadV3 } from "@/lib/agent/surfaces/v3/document";
import { workspaceIndex } from "@/lib/agent/workspace/index";
import { legacyBasePayload } from "@/lib/agent/workspace/legacy";
import { WORKSPACE_LOCK_PREFIX } from "@/lib/agent/workspace/lockKey";
import { editableCodeRows } from "@/lib/agent/workspace/codeEdit";
import { applyOps } from "@/lib/agent/workspace/ops";
import {
  STORED_GATHERED_MAX_BYTES,
  STORED_PAYLOAD_MAX_BYTES,
  codeViewTooLargeLine,
  fallbackTooLargeLine,
  gatheredTooLargeLine,
  storedJsonBytes,
  workspaceTooLargeLine,
} from "@/lib/agent/workspace/storedSize";
import { receiptFor, type Receipt } from "@/lib/agent/workspace/receipt";
import { hasPendingSurface, parseWorkspacePayload, WorkspacePayloadSchema, type WorkspacePayload } from "@/lib/agent/workspace/schema";
import { parseOrNull } from "@/lib/zodParse";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Workspace rows read per page while looking for the head, highest `rev` first. */
const HEAD_PAGE_ROWS = 5;
/** The most workspace rows tried for one that parses; a warning is logged when it is reached. */
export const HEAD_CANDIDATES_MAX = 200;

/** The one line an edit gets when the thread's stored workspace cannot be read (final review I2). */
export const WORKSPACE_UNREADABLE_LINE =
  "workspace: the stored workspace could not be read, so nothing was changed. Do not edit the workspace this turn; answer in text.";

/**
 * The thread has workspace rows but none of them parses (within HEAD_CANDIDATES_MAX): a schema change
 * stopped reading them. Thrown by the head read, so a page load fails and an edit is refused, rather
 * than the thread being treated as having no workspace.
 */
export class WorkspaceUnreadableError extends Error {
  constructor() {
    super("workspace: the thread has workspace rows but none parses");
    this.name = "WorkspaceUnreadableError";
  }
}

type Doc = Omit<WorkspacePayload, "rev">;

export type CommitResult =
  | { ok: true; surfaceId: string; rev: number; payload: WorkspacePayload; receipt: Receipt; index: string; repaired: boolean }
  | { ok: false; reason: "invalid"; errors: string[]; index: string }
  | { ok: false; reason: "run_not_live" };

/** What choosing the head reads of a candidate row; `payload` is parsed after, `rev` only logged. */
const headCandidateSchema = z.object({ id: z.string(), rev: z.unknown(), payload: z.unknown() });

/** The thread's workspace head: its row id and its parsed payload. */
export type WorkspaceHead = { id: string; payload: WorkspacePayload };

/** A schema issue path for a log: indexes and field names only, any other key (model text) as "*". */
function logPath(path: readonly PropertyKey[]): string {
  return path.map((p) => (typeof p === "number" || (typeof p === "string" && /^[A-Za-z]{1,40}$/.test(p)) ? String(p) : "*")).join(".");
}

/**
 * The thread's stored workspace: the row with the highest numeric `payload.rev` among its workspace
 * rows whose payload parses, or null when the thread has no workspace row. Malformed rows are
 * skipped, never trusted, and each one skipped is logged (its id, rev and first issue path, never its
 * content). Candidates are read in pages, highest `rev` first, up to HEAD_CANDIDATES_MAX; only `id`,
 * `rev` and `payload` are read. Throws WorkspaceUnreadableError when rows exist and none parses.
 */
export async function readWorkspaceHead(tx: TransactionSql, userId: string, threadId: string): Promise<WorkspaceHead | null> {
  if (!UUID_RE.test(userId) || !UUID_RE.test(threadId)) return null;
  let seen = 0;
  while (seen < HEAD_CANDIDATES_MAX) {
    // Ordered by the number only where it is one, so a row with a non-numeric rev cannot fail the
    // query; such a row comes last and fails the parse.
    const rows = await tx`
      SELECT id, payload->'rev' AS rev, payload
      FROM agent_surfaces
      WHERE user_id = ${userId}::uuid AND thread_id = ${threadId}::uuid
        AND variant = 1 AND payload->>'version' = '3'
      ORDER BY CASE WHEN jsonb_typeof(payload->'rev') = 'number' THEN (payload->'rev')::numeric END DESC NULLS LAST, id DESC
      LIMIT ${Math.min(HEAD_PAGE_ROWS, HEAD_CANDIDATES_MAX - seen)} OFFSET ${seen}`;
    for (const raw of rows) {
      const row = parseOrNull(headCandidateSchema, raw);
      const parsed = row === null ? null : WorkspacePayloadSchema.safeParse(row.payload);
      if (row !== null && parsed?.success) return { id: row.id, payload: parsed.data };
      console.warn("workspace: skipped a workspace version that does not parse", {
        id: row?.id ?? null,
        rev: typeof row?.rev === "number" ? row.rev : null,
        issuePath: parsed && !parsed.success ? logPath(parsed.error.issues[0]?.path ?? []) : null,
      });
    }
    seen += rows.length;
    if (rows.length < HEAD_PAGE_ROWS) break;
  }
  if (seen === 0) return null;
  if (seen >= HEAD_CANDIDATES_MAX) console.warn(`workspace: none of the newest ${HEAD_CANDIDATES_MAX} workspace versions parses; older ones were not tried`);
  throw new WorkspaceUnreadableError();
}

const createdAtRowSchema = z.object({ created_at: z.coerce.date() });

/** The head row's created_at (ISO), read by id for this user and thread, for the page's placeholders. */
export async function readWorkspaceHeadCreatedAt(tx: TransactionSql, userId: string, threadId: string, id: string): Promise<string> {
  const rows = await tx`
    SELECT created_at FROM agent_surfaces
    WHERE id = ${id}::uuid AND user_id = ${userId}::uuid AND thread_id = ${threadId}::uuid`;
  const row = parseOrNull(createdAtRowSchema, rows[0]);
  if (row === null) throw new Error("workspace: the head row was not found");
  return row.created_at.toISOString();
}

/**
 * The document the next edit applies to: the stored head, or the projection of the thread's legacy
 * chains as LegacyView tabs (rev 0, no head), or null for a thread with neither.
 */
export async function readWorkspaceBase(
  tx: TransactionSql,
  userId: string,
  threadId: string,
): Promise<{ payload: Doc; rev: number; headId: string | null } | null> {
  const head = await readWorkspaceHead(tx, userId, threadId);
  if (head) {
    const { rev, ...payload } = head.payload;
    return { payload, rev, headId: head.id };
  }
  const chains = groupChains(await listLegacyChainRowsTx(tx, userId, threadId));
  const base = legacyBasePayload(
    chains.map((c) => {
      // The title its frame shows, read from the stored row as the projection reads it.
      const parsed = parseStoredSurface(c.latest, { variant3Enabled: true });
      const state = parsed.view.kind === "reactive" ? parsed.view.reactive.state : undefined;
      return { chainId: c.chainId, surfaceId: c.latest.id, title: surfaceTitle(parsed), ...(state ? { state } : {}) };
    }),
  );
  if (base === null) return null;
  // legacyBasePayload builds a valid document by construction; this is the check that keeps it so.
  if (parseWorkspacePayload({ ...base, rev: 0 }) === null) throw new Error("workspace: the legacy projection is not a valid base");
  return { payload: base, rev: 0, headId: null };
}

/**
 * The thread's workspace as the agent sees it, read as the caller in one short transaction with no
 * lock (reads need none): the stored head, or the legacy projection at rev 0, or null. The turn
 * reads it once before its model call (the index it may add to the last user message, spec S7.3)
 * and read_workspace reads it per call. Never held across a model call.
 */
export async function loadWorkspaceBase(userId: string, threadId: string): Promise<WorkspacePayload | null> {
  if (!UUID_RE.test(userId) || !UUID_RE.test(threadId)) return null;
  const base = await withUserSql(userId, (tx) => readWorkspaceBase(tx, userId, threadId));
  if (base === null) return null;
  const payload = parseWorkspacePayload({ ...base.payload, rev: base.rev });
  if (payload === null) throw new Error("workspace: the base does not parse");
  return payload;
}

/**
 * The documents of the code view rows `surfaceIds` name, by row id, for read_workspace: only rows of
 * this user and thread (the referenced-row reader filters on both) that `edit_code` could start
 * from (`editableCodeRows`), so a document is readable exactly when it is editable.
 */
export async function loadReadableCodeDocuments(userId: string, threadId: string, surfaceIds: readonly string[]): Promise<Record<string, string>> {
  if (!UUID_RE.test(userId) || !UUID_RE.test(threadId) || surfaceIds.length === 0) return {};
  const rows = await withUserSql(userId, async (tx) => (await listReferencedRowsTx(tx, userId, threadId, surfaceIds)).rows);
  const out: Record<string, string> = {};
  for (const [id, row] of Object.entries(editableCodeRows(rows))) if (row.mountable) out[id] = row.payload.html;
  return out;
}

/** The index of a base for the model (an empty workspace when there is none). Always of a parsed payload. */
function baseIndex(base: { payload: Doc; rev: number } | null): string {
  const parsed = parseWorkspacePayload(base === null ? { variant: 1, version: 3, rev: 0, focusTabId: null, tabs: [] } : { ...base.payload, rev: base.rev });
  if (parsed === null) throw new Error("workspace: the base does not parse");
  return workspaceIndex(parsed);
}

/** A code view row's fallback text: its title, cut as `present.ts` `fallbackText` cuts it. */
function codeViewFallbackText(payload: SurfacePayloadV3): string {
  return Array.from(payload.title).slice(0, V1_TITLE_MAX).join("");
}

/** True when the raw call holds an `edit_code` op, so the base's code view rows are worth reading. */
function hasCodeEdit(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null || !("ops" in raw) || !Array.isArray(raw.ops)) return false;
  return raw.ops.some((op: unknown) => typeof op === "object" && op !== null && "op" in op && op.op === "edit_code");
}

/** The base's code view rows of this user and thread, by id (the referenced-row reader filters on both). */
async function baseCodeRows(tx: TransactionSql, userId: string, threadId: string, base: Doc | null): Promise<StoredSurface[]> {
  const ids = (base?.tabs ?? []).flatMap((t) => t.elements.flatMap((e) => (e.type === "CodeView" ? [e.surfaceId] : [])));
  if (ids.length === 0) return [];
  return (await listReferencedRowsTx(tx, userId, threadId, ids)).rows;
}

/** `doc` with each new or edited code view element pointed at its stored row. */
function withSurfaceIds(doc: Doc, ids: ReadonlyMap<string, string>): Doc {
  return {
    ...doc,
    tabs: doc.tabs.map((t) => ({
      ...t,
      elements: t.elements.map((e) => {
        const id = e.type === "CodeView" ? ids.get(e.id) : undefined;
        return e.type === "CodeView" && id !== undefined ? { ...e, surfaceId: id } : e;
      }),
    })),
  };
}

/**
 * The refusal line for the first of an edit's writes that `agent_save_surface` would refuse as too
 * large, or null. Checked here, not in the reducer: the store builds the fallbacks and holds the
 * turn's gathered data, and measures what it will actually send (stage 3 review F4).
 */
function overStoredCaps(w: { workspace: unknown; codeViews: unknown[]; fallbacks: unknown[]; gathered: unknown[] }): string | null {
  const workspace = storedJsonBytes(w.workspace);
  if (workspace > STORED_PAYLOAD_MAX_BYTES) return workspaceTooLargeLine(workspace);
  for (const view of w.codeViews) {
    const bytes = storedJsonBytes(view);
    if (bytes > STORED_PAYLOAD_MAX_BYTES) return codeViewTooLargeLine(bytes);
  }
  for (const fallback of w.fallbacks) {
    const bytes = storedJsonBytes(fallback);
    if (bytes > STORED_PAYLOAD_MAX_BYTES) return fallbackTooLargeLine(bytes);
  }
  for (const g of w.gathered) {
    const bytes = storedJsonBytes(g);
    if (bytes > STORED_GATHERED_MAX_BYTES) return gatheredTooLargeLine(bytes);
  }
  return null;
}

/**
 * Applies one `edit_workspace` call and stores the result as the thread's next version, in one
 * locked transaction (S6.2). Stores nothing when the run is not the thread's live interactive run
 * or the ops are invalid; a database error rolls everything back and is thrown.
 */
export async function commitWorkspaceEdit(
  ctx: ToolCtx,
  rawOps: unknown,
  env: { codeViewsEnabled: boolean; repaired: boolean },
): Promise<CommitResult> {
  const threadId = ctx.threadId;
  if (threadId === null || !UUID_RE.test(threadId) || !UUID_RE.test(ctx.runId) || !UUID_RE.test(ctx.userId)) {
    return { ok: false, reason: "run_not_live" };
  }
  return withUserSql(ctx.userId, async (tx): Promise<CommitResult> => {
    // 1. One edit per conversation at a time; the second waits and then reads the first's result.
    // The key is built from the canonical text of the uuid, so differently cased ids share one lock.
    // startRun (lib/agent/runs.ts) takes the same lock before it aborts a stale turn and starts its replacement.
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${WORKSPACE_LOCK_PREFIX} || ${threadId}::uuid::text, 0))`;
    // 2. A late call from a run that was aborted as stale writes nothing.
    const liveRun = await tx`
      SELECT 1 FROM agent_runs
      WHERE id = ${ctx.runId}::uuid AND thread_id = ${threadId}::uuid AND user_id = ${ctx.userId}::uuid
        AND kind = 'interactive' AND status = 'running'`;
    if (liveRun.length !== 1) return { ok: false, reason: "run_not_live" };
    // 3. The head, or the projection. Rows that no longer parse are not "no workspace": refused.
    let base: Awaited<ReturnType<typeof readWorkspaceBase>>;
    try {
      base = await readWorkspaceBase(tx, ctx.userId, threadId);
    } catch (e) {
      if (e instanceof WorkspaceUnreadableError) return { ok: false, reason: "invalid", errors: [WORKSPACE_UNREADABLE_LINE], index: WORKSPACE_UNREADABLE_LINE };
      throw e;
    }
    // 4. The pure reducer, with the base's code view rows when the call edits one.
    const codeRows = hasCodeEdit(rawOps) ? await baseCodeRows(tx, ctx.userId, threadId, base?.payload ?? null) : [];
    const result = applyOps(base?.payload ?? null, rawOps, {
      turn: ctx.gathered,
      fromView: ctx.fromView,
      codeViewsEnabled: env.codeViewsEnabled,
      codeRows: editableCodeRows(codeRows),
    });
    if (!result.ok) return { ok: false, reason: "invalid", errors: result.errors, index: baseIndex(base) };
    const outcome = env.repaired ? "repaired" : "valid";
    const fallbackPayload = fallbackSurface(ctx.gathered);
    const viewFallbacks = result.codeViews.map((view) => fallbackSurface(ctx.gathered, codeViewFallbackText(view.payload)));
    // An edited view's row is the row it edits, carried over: never this turn's reads (S7.2).
    const rowOf = new Map(codeRows.map((r) => [r.id, r]));
    const edits = result.codeEdits.map((edit) => {
      const from = rowOf.get(edit.fromSurfaceId);
      if (from === undefined) throw new Error("workspace: an edited code view has no row");
      return { ...edit, from };
    });
    // 4b. The database's byte caps, checked on exactly what each write will send (spec S6.4).
    const rev = (base?.rev ?? 0) + 1;
    const tooLarge = overStoredCaps({
      // A pending code view id is a uuid's length, so the size is the stored row's.
      workspace: { ...result.next, rev },
      codeViews: [...result.codeViews, ...edits].map((v) => v.payload),
      fallbacks: [fallbackPayload, ...viewFallbacks, ...edits.map((e) => e.from.fallbackPayload)],
      gathered: [ctx.gathered, ...edits.map((e) => e.from.gathered)],
    });
    if (tooLarge !== null) return { ok: false, reason: "invalid", errors: [tooLarge], index: baseIndex(base) };
    const common = {
      threadId,
      runId: ctx.runId,
      fallbackPayload,
      gathered: ctx.gathered,
      outcome,
      rerenderOf: null,
      model: ctx.modelId ?? null,
      latencyMs: null,
      outputTokens: null,
    } as const;
    // 5. Each new code view as its own variant 3 row.
    const ids = new Map<string, string>();
    for (const [k, view] of result.codeViews.entries()) {
      // Its own fallback keeps the view's heading, as present_visual stored it (fallbackText there).
      ids.set(
        view.elementId,
        await saveSurface(tx, { ...common, variant: 3, payload: view.payload, fallbackPayload: viewFallbacks[k], supersedes: null }),
      );
    }
    // 5b. Each edited code view as a new variant 3 row superseding the one it edits, which is never changed.
    for (const edit of edits) {
      ids.set(
        edit.elementId,
        await saveSurface(tx, {
          ...common,
          variant: 3,
          payload: edit.payload,
          fallbackPayload: edit.from.fallbackPayload,
          gathered: { carriedFrom: edit.from },
          supersedes: edit.fromSurfaceId,
        }),
      );
    }
    // 6. The workspace row, numbered after the base.
    const payload = parseWorkspacePayload({ ...withSurfaceIds(result.next, ids), rev });
    if (payload === null) throw new Error("workspace: the edited workspace does not parse");
    if (hasPendingSurface(payload)) throw new Error("workspace: a code view has no stored row");
    const surfaceId = await saveSurface(tx, { ...common, variant: 1, payload, supersedes: base?.headId ?? null });
    return {
      ok: true,
      surfaceId,
      rev,
      payload,
      receipt: receiptFor(base?.payload ?? null, payload, result.changes, { jobs: ctx.gathered.jobs }),
      index: workspaceIndex(payload),
      repaired: env.repaired,
    };
  });
}
