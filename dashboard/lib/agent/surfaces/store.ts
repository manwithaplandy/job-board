// The surface store (plan Task 1.2, migration 19): every UI the agent rendered, with the
// data it was rendered from and how it ended. The only writers are the SECURITY DEFINER
// functions agent_save_surface and agent_set_surface_outcome, which stamp the caller
// from the transaction's JWT claims.
//
// Reads validate the envelope only (a known variant and outcome, object payload,
// fallback and gathered data). The payload itself is parsed by its variant's schema
// where it is rendered (Tasks 1.18, 2.2, 2.6), so this module depends on no later
// schema.
//
// `failure` and `model` are clamped to 200 characters (the table CHECKs). `failure` is
// a short code like agent_runs.error, never provider or stack text: anything else is
// stored as unknown_failure.
import { z } from "zod";
import type { TransactionSql } from "postgres";
import { withUserSql } from "@/lib/db";
import { parseOrNull } from "@/lib/zodParse";
import type { Variant } from "@/lib/agent/config";
import type { GatheredData } from "@/lib/agent/gathered";
import { WORKSPACE_LIMITS } from "@/lib/agent/workspace/limits";
import { WORKSPACE_LOCK_PREFIX } from "@/lib/agent/workspace/lockKey";

export type SurfaceOutcome = "valid" | "repaired" | "fallback";

/**
 * A stored surface. payload, fallbackPayload and gathered are checked to be JSON
 * objects only; their content is parsed by the renderer of the surface's variant.
 */
export interface StoredSurface {
  id: string;
  threadId: string;
  runId: string | null;
  variant: Variant;
  payload: Record<string, unknown>;
  fallbackPayload: Record<string, unknown> | null;
  gathered: Record<string, unknown>;
  outcome: SurfaceOutcome;
  failure: string | null;
  supersedes: string | null;
  rerenderOf: string | null;
  model: string | null;
  latencyMs: number | null;
  createdAt: string;
}

export interface SaveSurfaceArgs {
  threadId: string;
  runId: string | null;
  variant: Variant;
  payload: unknown;
  fallbackPayload: unknown;
  /** The turn's reads, or a stored row's gathered data carried over unchanged (`CarriedGathered`). */
  gathered: GatheredData | CarriedGathered;
  outcome: SurfaceOutcome;
  supersedes: string | null;
  rerenderOf: string | null;
  model: string | null;
  latencyMs: number | null;
  outputTokens: number | null;
}

/**
 * A stored row's `gathered`, carried over unparsed, byte for byte, to the row that supersedes it (an
 * `edit_code` edit, Task 4.1): what a frame is handed never grows or changes through an edit. Built
 * only from a row read from the table, so every other caller of saveSurface stays typed as GatheredData.
 */
export interface CarriedGathered {
  carriedFrom: StoredSurface;
}

/** The table CHECK on failure and model. */
export const SURFACE_TEXT_MAX = 200;
const FAILURE_CODE_RE = /^[a-z][a-z0-9_]{0,63}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The first `max` code points of `text`, so a surrogate pair is never split. */
function clamp(text: string, max: number): string {
  if (text.length <= max) return text;
  return Array.from(text).slice(0, max).join("");
}

/** A failure code as stored: a short snake_case code, else unknown_failure. */
export function failureCode(failure: string): string {
  return FAILURE_CODE_RE.test(failure) ? failure : "unknown_failure";
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function nonNegativeIntOrNull(n: number | null): number | null {
  if (n === null || !Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

/**
 * Saves a surface inside the caller's transaction (the turn's own, so the surface and
 * the turn's writes commit together) and returns its id. The thread must be the
 * caller's; the definer function refuses another user's thread and payloads over
 * 256 kB.
 */
export async function saveSurface(tx: TransactionSql, a: SaveSurfaceArgs): Promise<string> {
  if (a.variant !== 1 && a.variant !== 2 && a.variant !== 3) throw new Error("surface: variant must be 1, 2 or 3");
  if (!isPlainObject(a.payload)) throw new Error("surface: payload must be an object");
  if (a.fallbackPayload !== null && !isPlainObject(a.fallbackPayload)) {
    throw new Error("surface: fallback payload must be an object or null");
  }
  const model = a.model === null ? null : clamp(a.model, SURFACE_TEXT_MAX);
  const rows = await tx`
    SELECT public.agent_save_surface(
      ${a.threadId}::uuid, ${a.runId}::uuid, ${a.variant}::bigint,
      ${JSON.stringify(a.payload)}::text::jsonb,
      ${a.fallbackPayload === null ? null : JSON.stringify(a.fallbackPayload)}::text::jsonb,
      ${JSON.stringify("carriedFrom" in a.gathered ? a.gathered.carriedFrom.gathered : a.gathered)}::text::jsonb,
      ${a.outcome}, ${a.supersedes}::uuid, ${a.rerenderOf}::uuid, ${model},
      ${nonNegativeIntOrNull(a.latencyMs)}::bigint, ${nonNegativeIntOrNull(a.outputTokens)}::bigint
    ) AS id`;
  const saved = parseOrNull(z.object({ id: z.string().regex(UUID_RE) }), rows[0]);
  if (!saved) throw new Error("surface: agent_save_surface returned no id");
  return saved.id;
}

/**
 * Records, inside the caller's transaction, why a just-saved surface holds its fallback
 * (outcome fallback with a short failure code, as markSurfaceFailed does after a render
 * failure). agent_save_surface takes no failure, so the present tool calls this right
 * after saveSurface in the same transaction (Task 2.3).
 */
export async function setSurfaceFailure(tx: TransactionSql, id: string, failure: string): Promise<void> {
  if (!UUID_RE.test(id)) throw new Error("surface: id must be a uuid");
  const code = clamp(failureCode(failure), SURFACE_TEXT_MAX);
  await tx`SELECT public.agent_set_surface_outcome(${id}::uuid, 'fallback', ${code})`;
}

const variantSchema = z.coerce.number().pipe(z.union([z.literal(1), z.literal(2), z.literal(3)]));
const objectSchema = z.record(z.string(), z.unknown());

// variant, latency_ms are bigint (strings from postgres.js); created_at arrives as Date.
const surfaceRowSchema = z.object({
  id: z.string(),
  thread_id: z.string(),
  run_id: z.string().nullable(),
  variant: variantSchema,
  payload: objectSchema,
  fallback_payload: objectSchema.nullable(),
  gathered: objectSchema,
  outcome: z.enum(["valid", "repaired", "fallback"]),
  failure: z.string().nullable(),
  supersedes: z.string().nullable(),
  rerender_of: z.string().nullable(),
  model: z.string().nullable(),
  latency_ms: z.coerce.number().int().min(0).nullable(),
  created_at: z.coerce.date(),
});

/** The envelope read of one selected agent_surfaces row (all columns above), or null when malformed. */
export function parseSurfaceRow(raw: unknown): StoredSurface | null {
  const r = parseOrNull(surfaceRowSchema, raw);
  if (!r || Number.isNaN(r.created_at.getTime())) return null;
  return {
    id: r.id,
    threadId: r.thread_id,
    runId: r.run_id,
    variant: r.variant,
    payload: r.payload,
    fallbackPayload: r.fallback_payload,
    gathered: r.gathered,
    outcome: r.outcome,
    failure: r.failure,
    supersedes: r.supersedes,
    rerenderOf: r.rerender_of,
    model: r.model,
    latencyMs: r.latency_ms,
    createdAt: r.created_at.toISOString(),
  };
}

/** One of the caller's surfaces, or null when it is unknown, another user's or malformed. */
export async function getSurface(userId: string, id: string): Promise<StoredSurface | null> {
  if (!UUID_RE.test(id)) return null;
  const rows = await withUserSql(userId, (tx) => tx`
    SELECT id, thread_id, run_id, variant, payload, fallback_payload, gathered, outcome, failure,
           supersedes, rerender_of, model, latency_ms, created_at
    FROM agent_surfaces
    WHERE id = ${id}::uuid AND user_id = ${userId}::uuid`);
  return rows.length === 0 ? null : parseSurfaceRow(rows[0]);
}

/**
 * True when the surface is a variant 3 row of the caller's, in this thread when one is given
 * (plan D8: the body of app/actions/agent.ts's former private ownVariant3, moved here so the
 * agent route can check a view message's source with the same rule). Ids that are not uuids
 * run no query.
 */
export async function ownsVariant3Surface(userId: string, surfaceId: string, threadId: string | null): Promise<boolean> {
  if (!UUID_RE.test(surfaceId) || (threadId !== null && !UUID_RE.test(threadId))) return false;
  const surface = await getSurface(userId, surfaceId);
  return surface !== null && surface.variant === 3 && (threadId === null || surface.threadId === threadId);
}

/** How many surfaces of one thread the agent page reads, newest first. */
export const THREAD_SURFACES_MAX = 50;

/**
 * The caller's newest surfaces in one thread, oldest first (at most
 * THREAD_SURFACES_MAX). Malformed rows are skipped. Read-only: the agent page calls it
 * while rendering.
 */
export async function listThreadSurfaces(userId: string, threadId: string): Promise<StoredSurface[]> {
  if (!UUID_RE.test(threadId)) return [];
  const rows = await withUserSql(userId, (tx) => tx`
    SELECT id, thread_id, run_id, variant, payload, fallback_payload, gathered, outcome, failure,
           supersedes, rerender_of, model, latency_ms, created_at
    FROM agent_surfaces
    WHERE thread_id = ${threadId}::uuid AND user_id = ${userId}::uuid
    ORDER BY created_at DESC, id DESC
    LIMIT ${THREAD_SURFACES_MAX}`);
  const out: StoredSurface[] = [];
  for (const raw of rows) {
    const s = parseSurfaceRow(raw);
    if (s) out.push(s);
  }
  return out.reverse();
}

const LEGACY_CHAIN_DEPTH_MAX = 200;

/**
 * The same query as listLegacyChainRows inside the caller's transaction (the workspace
 * writer runs it under its lock and opens no second connection).
 */
export async function listLegacyChainRowsTx(
  tx: TransactionSql,
  userId: string,
  threadId: string,
  maxChains: number = WORKSPACE_LIMITS.tabs,
): Promise<StoredSurface[]> {
  if (!UUID_RE.test(threadId) || !UUID_RE.test(userId) || !Number.isFinite(maxChains) || maxChains < 1) return [];
  const limit = Math.floor(maxChains);
  // Heads first (newest `limit` legacy chain heads), then each head's supersedes walk, then
  // the re-renders of every member. user_id and thread_id filter every branch.
  const rows = await tx`
    WITH RECURSIVE heads AS (
      SELECT s.id
      FROM agent_surfaces s
      WHERE s.user_id = ${userId}::uuid AND s.thread_id = ${threadId}::uuid
        AND s.rerender_of IS NULL
        AND NOT (s.variant = 1 AND COALESCE(s.payload->>'version', '') IN ('3', '4'))
        AND NOT EXISTS (
          SELECT 1 FROM agent_surfaces n
          WHERE n.supersedes = s.id AND n.user_id = ${userId}::uuid AND n.thread_id = ${threadId}::uuid
        )
      ORDER BY s.created_at DESC, s.id DESC
      LIMIT ${limit}
    ),
    chain (id, supersedes, depth) AS (
      SELECT s.id, s.supersedes, 1
      FROM agent_surfaces s
      JOIN heads h ON h.id = s.id
      WHERE s.user_id = ${userId}::uuid AND s.thread_id = ${threadId}::uuid
      UNION ALL
      SELECT p.id, p.supersedes, c.depth + 1
      FROM agent_surfaces p
      JOIN chain c ON p.id = c.supersedes
      WHERE p.user_id = ${userId}::uuid AND p.thread_id = ${threadId}::uuid
        AND c.depth < ${LEGACY_CHAIN_DEPTH_MAX}
    )
    SELECT a.id, a.thread_id, a.run_id, a.variant, a.payload, a.fallback_payload, a.gathered, a.outcome, a.failure,
           a.supersedes, a.rerender_of, a.model, a.latency_ms, a.created_at
    FROM agent_surfaces a
    WHERE a.user_id = ${userId}::uuid AND a.thread_id = ${threadId}::uuid
      AND (
        a.id IN (SELECT id FROM chain)
        OR a.rerender_of IN (SELECT id FROM chain)
      )
    ORDER BY a.created_at, a.id`;
  const out: StoredSurface[] = [];
  for (const raw of rows) {
    const s = parseSurfaceRow(raw);
    if (s) out.push(s);
  }
  return out;
}

/** Rows a stored workspace references, read by id, and the earlier rows each one updated. */
export interface ReferencedRows {
  /** The referenced rows of this user and thread that parse; an id of any other row is absent. */
  rows: StoredSurface[];
  /**
   * By referenced row id: the ids of the rows its `supersedes` walk reaches and of the re-renders of
   * it or of any of those rows, all inside the same thread and user.
   */
  earlierIds: Record<string, string[]>;
}

/**
 * The workspace's `CodeView` and `LegacyView` rows in one batched read by id (spec S6.2), inside
 * the caller's transaction, and from each the `supersedes` walk back plus the re-renders of every
 * walked row, so a receipt of an earlier row or of a re-render still finds its tab. user_id and
 * thread_id filter every branch: a row of another thread or another user is not returned and stops
 * the walk. Only the referenced rows carry their jsonb; the others are ids only.
 */
export async function listReferencedRowsTx(
  tx: TransactionSql,
  userId: string,
  threadId: string,
  ids: readonly string[],
): Promise<ReferencedRows> {
  const wanted = [...new Set(ids.filter((id) => UUID_RE.test(id)))];
  if (!UUID_RE.test(threadId) || !UUID_RE.test(userId) || wanted.length === 0) return { rows: [], earlierIds: {} };
  const raw = await tx`
    WITH RECURSIVE walk (id, supersedes, root, depth) AS (
      SELECT s.id, s.supersedes, s.id, 1
      FROM agent_surfaces s
      WHERE s.user_id = ${userId}::uuid AND s.thread_id = ${threadId}::uuid AND s.id = ANY(${wanted}::uuid[])
      UNION ALL
      SELECT p.id, p.supersedes, w.root, w.depth + 1
      FROM agent_surfaces p
      JOIN walk w ON p.id = w.supersedes
      WHERE p.user_id = ${userId}::uuid AND p.thread_id = ${threadId}::uuid
        AND w.depth < ${LEGACY_CHAIN_DEPTH_MAX}
    )
    SELECT w.root, w.depth, a.id, a.thread_id, a.run_id, a.variant,
           CASE WHEN w.depth = 1 THEN a.payload END AS payload,
           CASE WHEN w.depth = 1 THEN a.fallback_payload END AS fallback_payload,
           CASE WHEN w.depth = 1 THEN a.gathered END AS gathered,
           a.outcome, a.failure, a.supersedes, a.rerender_of, a.model, a.latency_ms, a.created_at
    FROM walk w
    JOIN agent_surfaces a ON a.id = w.id
    WHERE a.user_id = ${userId}::uuid AND a.thread_id = ${threadId}::uuid
    UNION ALL
    -- Re-renders of any walked row (Task 2.9), ids only, as the projection maps them.
    SELECT w.root, 0, r.id, NULL, NULL, NULL, NULL::jsonb, NULL::jsonb, NULL::jsonb,
           NULL, NULL, NULL, NULL, NULL, NULL, NULL
    FROM walk w
    JOIN agent_surfaces r ON r.rerender_of = w.id
    WHERE r.user_id = ${userId}::uuid AND r.thread_id = ${threadId}::uuid
    ORDER BY 1, 2`;
  const rows: StoredSurface[] = [];
  const earlierIds: Record<string, string[]> = {};
  const walkRow = z.object({ root: z.string(), depth: z.coerce.number().int(), id: z.string() });
  for (const r of raw) {
    const step = parseOrNull(walkRow, r);
    if (!step) continue;
    if (step.depth === 1) {
      const s = parseSurfaceRow(r);
      if (s) rows.push(s);
    } else if (step.id !== step.root) {
      (earlierIds[step.root] ??= []).push(step.id);
    }
  }
  return { rows, earlierIds };
}

/**
 * Every row of the newest `maxChains` legacy chains of a thread, oldest first. Heads are
 * picked first, then their members. Workspace rows (variant 1 with payload.version 3) and
 * re-renders are excluded from heads.
 */
export async function listLegacyChainRows(
  userId: string,
  threadId: string,
  maxChains: number = WORKSPACE_LIMITS.tabs,
): Promise<StoredSurface[]> {
  if (!UUID_RE.test(threadId)) return [];
  return withUserSql(userId, (tx) => listLegacyChainRowsTx(tx, userId, threadId, maxChains));
}

/**
 * Records that a surface failed to render (outcome fallback, with a short failure code)
 * and returns its stored fallback payload, or null when it has none or is not the
 * caller's. The fallback is envelope-checked only; the variant 1 renderer parses it.
 *
 * Stage 4 review F2 (spec S7.2: a failed code view stays failed). Under the conversation's workspace
 * lock (workspace/lockKey.ts), the one `commitWorkspaceEdit` holds from its mountability check to its
 * insert, so the two are serialised: a failure that commits first makes the edit see a failed row and
 * refuse it; an edit that commits first is followed by this failure, which then also marks the row
 * that edit_code stored from this one, built from the document that failed. That row is a variant 3
 * row of the same user and thread that directly supersedes this one and was stored in the same
 * transaction as a workspace row (same run and `created_at`, the transaction's start): a retired
 * present_visual update also supersedes its row, but stores no workspace row, and keeps its own
 * document, so it is left as it is.
 *
 * Lock order: the workspace lock is the first lock this transaction takes (the thread id is read
 * before it with a plain SELECT, which locks nothing), then the row updates. commitWorkspaceEdit and
 * startRun (runs.ts) also take the workspace lock first, so no cycle can form.
 */
export async function markSurfaceFailed(
  userId: string,
  id: string,
  failure: string,
): Promise<Record<string, unknown> | null> {
  if (!UUID_RE.test(id) || !UUID_RE.test(userId)) return null;
  const code = clamp(failureCode(failure), SURFACE_TEXT_MAX);
  const rows = await withUserSql(userId, async (tx) => {
    const owner = parseOrNull(
      z.object({ thread_id: z.string().regex(UUID_RE) }),
      (await tx`SELECT thread_id::text AS thread_id FROM agent_surfaces WHERE id = ${id}::uuid AND user_id = ${userId}::uuid`)[0],
    );
    if (owner === null) return [];
    const threadId = owner.thread_id;
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${WORKSPACE_LOCK_PREFIX} || ${threadId}::uuid::text, 0))`;
    await tx`SELECT public.agent_set_surface_outcome(${id}::uuid, 'fallback', ${code})`;
    const edited = await tx`
      SELECT e.id::text AS id
      FROM agent_surfaces e
      WHERE e.user_id = ${userId}::uuid AND e.thread_id = ${threadId}::uuid
        AND e.variant = 3 AND e.supersedes = ${id}::uuid
        AND EXISTS (
          SELECT 1 FROM agent_surfaces w
          WHERE w.user_id = ${userId}::uuid AND w.thread_id = ${threadId}::uuid
            AND w.variant = 1 AND w.payload->>'version' = '3'
            AND w.run_id = e.run_id AND w.created_at = e.created_at
        )`;
    for (const raw of edited) {
      const row = parseOrNull(z.object({ id: z.string().regex(UUID_RE) }), raw);
      if (row) await tx`SELECT public.agent_set_surface_outcome(${row.id}::uuid, 'fallback', ${code})`;
    }
    return tx`SELECT fallback_payload FROM agent_surfaces WHERE id = ${id}::uuid AND user_id = ${userId}::uuid AND thread_id = ${threadId}::uuid`;
  });
  if (rows.length === 0) return null;
  return parseOrNull(z.object({ fallback_payload: objectSchema.nullable() }), rows[0])?.fallback_payload ?? null;
}
