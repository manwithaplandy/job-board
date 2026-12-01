// The present tool (plan Tasks 1.17 and 2.3, spec 7.1): renders or updates a surface in
// the thread's variant. A turn gathers with the read and write tools, then places up to
// AGENT_LIMITS.maxViewsPerTurn views in its answer (spec 08 S4.4): a call over the cap
// stores nothing and gets outcome `limit` (runPresent has the slot accounting).
//
// The model sees the variant's full JSON schema, but the tool's own validation is
// permissive on purpose: an invalid payload must reach execute, where validateSurface
// decides, instead of the SDK refusing the call. Every surface is stored through
// saveSurface with the turn's gathered data and the deterministic variant 1 fallback
// (D8) beside it, so it can be re-rendered in another variant later and the host has
// something to show if the payload fails to render.
//
// On an invalid payload (spec 7.1 "On failure"):
//   - variant 1: the fallback ("text plus a default block") is stored at once with
//     outcome `fallback`;
//   - variants 2 and 3 (R13): one repair attempt per turn, kept on the turn's context
//     (ctx.repairsLeft, one object per turn). While ctx.repairsLeft.n > 0 the errors go
//     back to the model as the tool output (outcome `invalid`, nothing stored), the count
//     is spent and the attempt is recorded as open; the next payload that validates, in
//     a later step, is stored with outcome `repaired`. Another invalid payload in a later
//     step stores the variant 1 fallback with outcome `fallback` and the short failure
//     code `invalid_after_repair` (the errors themselves go to the model, since the
//     failure column holds codes only). If the turn ends with the attempt still open
//     (an ask_user stop, the step cap, or the model stopping without presenting again),
//     the loop calls finishPendingRepair, which stores the same fallback with the code
//     `repair_not_attempted` (PR J1 review I1);
//   - parallel calls (PR J1 review M2): every present call in the step that spent the
//     repair is part of that one attempt. Another invalid payload from the same step
//     gets `invalid` with its errors and stores nothing; a valid one from the same step
//     is stored with outcome `valid` (it was not a repair) and, since a turn may place
//     several views (spec 08 S4.4), leaves the attempt open: only a later-step call settles
//     it. A step is told apart by the count of messages the model was sent for it, which
//     every call in one step shares and which grows from step to step;
//   - a surface that falls back is stored as a row of the thread's variant (2 or 3) with
//     the variant 1 fallback in both payload and fallback_payload (plan R13). A valid
//     variant 3 surface stores its HTML document as the payload and the fallback beside
//     it; the sandbox frame falls back to it at render time (Task 2.6). Variant 3's gate
//     is its schema and static checks (v3/document.ts, Task 2.4).
//
// The model is shown the schema of the turn's variant (presentSchemaFor, Task 2.8): the
// variant the loop picked for this turn from the thread (lib/agent/variants.ts
// presentVariant), so a switch in the middle of a turn changes only the next turn. The
// grammar's prose is in the instructions (lib/agent/context.ts variantGrammar).
//
// Every stored surface records the run's model (ctx.modelId), so "Re-render as" (Task
// 2.9) calls the same model as the original.
import { jsonSchema, tool } from "ai";
import { z } from "zod";
import type { JSONSchema7 } from "@ai-sdk/provider";
import { AGENT_LIMITS, type Variant } from "@/lib/agent/config";
import type { RepairAttempt, ToolCtx } from "@/lib/agent/tools";
import { withUserSql } from "@/lib/db";
import { parseOrNull } from "@/lib/zodParse";
import { saveSurface, setSurfaceFailure, type SurfaceOutcome } from "@/lib/agent/surfaces/store";
import { V1_TITLE_MAX, type SurfacePayloadV1 } from "@/lib/agent/surfaces/v1/blocks";
import { ReactiveSurfacePayloadSchema } from "@/lib/agent/surfaces/native/schema";
import { SurfacePayloadV2Schema } from "@/lib/agent/surfaces/v2/tree";
import { SurfacePayloadV3Schema } from "@/lib/agent/surfaces/v3/document";
import { validateSurface, type SurfacePayload } from "@/lib/agent/surfaces/v1/validate";
import { fallbackSurface } from "@/lib/agent/surfaces/v1/fallback";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ERRORS_TO_MODEL_MAX = 10;
/** The failure code of a variant 2 surface whose repair also failed. */
export const REPAIR_FAILED = "invalid_after_repair";
/** The failure code of a variant 2 surface whose turn ended before the repair came. */
export const REPAIR_NOT_ATTEMPTED = "repair_not_attempted";
/** What a present call over the turn's cap gets back (spec 08 S4.4). */
export const VIEW_LIMIT_ERROR = `This turn already has ${AGENT_LIMITS.maxViewsPerTurn} views. Finish the answer in text.`;

export interface PresentInput {
  surfaceId?: string;
  payload: unknown;
}

export type PresentResult =
  | {
      surfaceId: string;
      variant: Variant;
      outcome: SurfaceOutcome;
      payload: SurfacePayload;
      /** Why the payload fell back (only with outcome fallback). */
      errors?: string[];
    }
  | {
      /** Variant 2's one repair attempt: nothing was stored; fix these and present again. */
      variant: Variant;
      outcome: "invalid";
      errors: string[];
    }
  | {
      /** The turn already placed AGENT_LIMITS.maxViewsPerTurn views: nothing was stored. */
      variant: Variant;
      outcome: "limit";
      errors: [typeof VIEW_LIMIT_ERROR];
    };

/** Drops `K` from each member of a union, keeping each member's own fields. */
type OmitEach<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/**
 * What the model gets back from present (spec 08 S4.4, plan D5): the result without the
 * payload it just sent, so a turn with several views does not pay for each payload twice.
 * The page reads only surfaceId; the surface itself is read from its stored row.
 */
export type PresentToolOutput = OmitEach<PresentResult, "payload">;

/** `result` without its payload: every field is copied by name, so nothing else leaks through. */
export function presentToolOutput(result: PresentResult): PresentToolOutput {
  if (!("surfaceId" in result)) return result;
  return {
    surfaceId: result.surfaceId,
    variant: result.variant,
    outcome: result.outcome,
    ...(result.errors !== undefined ? { errors: result.errors } : {}),
  };
}

/** The payload schema of one variant (spec 09 S3.1: variant 1 uses Reactive Native v2). */
export function presentSchemaFor(variant: Variant): z.ZodType {
  if (variant === 2) return SurfacePayloadV2Schema;
  if (variant === 3) return SurfacePayloadV3Schema;
  return ReactiveSurfacePayloadSchema;
}

/**
 * A draft 7 tuple (`items` as a list, with `additionalItems`) rewritten as a fixed-length
 * array: `items` one schema (the list's one schema, or anyOf its distinct schemas) with
 * minItems and maxItems both the tuple's length. Anthropic validates every tool's
 * input_schema against JSON Schema draft 2020-12, where `items` must be one schema, so a
 * draft 7 tuple is refused with a 400 ("tools.N.custom.input_schema: JSON schema is
 * invalid"). This form is valid in both drafts and needs no prefixItems. The tool's own
 * zod check still holds the exact tuple; the model only reads this. Every other node is
 * copied as is.
 */
export function withoutTuples(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(withoutTuples);
  if (node === null || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) out[key] = withoutTuples(value);
  if (Array.isArray(out.items)) {
    const list = out.items as unknown[];
    const distinct = list.filter((s, i) => list.findIndex((t) => JSON.stringify(t) === JSON.stringify(s)) === i);
    out.items = distinct.length === 1 ? distinct[0] : { anyOf: distinct };
    out.minItems = Math.max(typeof out.minItems === "number" ? out.minItems : 0, list.length);
    if (out.additionalItems === false) out.maxItems = list.length;
    delete out.additionalItems;
  }
  return out;
}

/**
 * The JSON schema the model is shown: { surfaceId?, payload } with the variant's grammar.
 * Draft 7 (PR #51 review L1), so no draft 2020-12 prefixItems, which the tool's
 * JSONSchema7 type and some providers do not read; its tuples (JobComparison's two job
 * ids, the compare action's) are then rewritten as fixed-length arrays (withoutTuples),
 * since Anthropic refuses a draft 7 tuple. The variant 2 tree is recursive, so zod emits
 * its node schema under `definitions` with `#/definitions/...` references; those resolve
 * against the document root, so the definitions move to the tool schema's root.
 */
export function presentJsonSchema(variant: Variant = 1): JSONSchema7 {
  const payload = withoutTuples(z.toJSONSchema(presentSchemaFor(variant), { io: "input", target: "draft-7" })) as Record<string, unknown>;
  delete payload.$schema;
  const definitions = payload.definitions;
  delete payload.definitions;
  return {
    type: "object",
    properties: {
      surfaceId: { type: "string", description: "The surface to replace, when updating one shown earlier in this thread." },
      payload: payload as JSONSchema7,
    },
    required: ["payload"],
    additionalProperties: false,
    ...(definitions !== undefined ? { definitions: definitions as Record<string, JSONSchema7> } : {}),
  };
}

/** The first sentences of the tool description per variant. Exported for its test. */
export const PRESENT_GRAMMAR: Record<Variant, string> = {
  1:
    "Show the user a Reactive Native surface: { variant: 1, version: 2, title?, displayMode?, state?, sections } " +
    "with 1 to 6 interactive domain sections (TradeoffMatrix, ApplicationWorkspace, FunnelDiagnostic, JobSpotlight, " +
    "MemoProposal, IntakeForm, ProfileSummary, Callout). Sections bind to jobIds, metricRefs and proposalIds your " +
    "tools returned this turn; the app fills in grounded DB values and runs client-side sliders/filters at 60fps.",
  2:
    "Show the user a surface: a tree of layout, content, input and bound nodes styled only by token enums. Bound " +
    "nodes name jobs your tools returned this turn and binds point into the data read this turn; the app fills in " +
    "the values.",
  3:
    "Show the user a bespoke interactive visual: one self-contained HTML document written against the injected " +
    "utility CSS, ui.mount/ui.h/ui.icon helpers, and host.chart, shown in a sandboxed frame with no network. Put " +
    "mutations in hostActions so they render as 1-click host buttons.",
};

/**
 * The tool description for a single present call in one variant, with no per-turn cap:
 * what a re-render (lib/agent/rerender.ts) shows, since it presents exactly once.
 */
export function singlePresentDescription(variant: Variant): string {
  return (
    `${PRESENT_GRAMMAR[variant]} Text is plain (no links). Pass surfaceId to replace a surface shown earlier in ` +
    "this thread. An invalid payload is shown as a default summary instead. If the result's outcome is invalid, " +
    "nothing was shown: fix the listed errors and call present once more."
  );
}

/** The tool description for one variant in a turn: the single-call text plus the per-turn cap. */
export function presentDescription(variant: Variant): string {
  return (
    `${singlePresentDescription(variant)} ` +
    // Spec 08 S4.4, verbatim: the per-turn cap (runPresent) and its outcome. The number follows
    // AGENT_LIMITS.maxViewsPerTurn (fix wave M11), so the prompt and the cap cannot drift.
    `You may show up to ${AGENT_LIMITS.maxViewsPerTurn} views in one turn, each where it belongs in your answer. A result with ` +
    `outcome limit means the turn has its ${AGENT_LIMITS.maxViewsPerTurn} views: do not call present again.`
  );
}

/** Any object passes; the payload is judged in execute. */
function permissive(value: unknown): { success: true; value: PresentInput } | { success: false; error: Error } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { success: false, error: new Error("present takes an object with a payload") };
  }
  const v = value as Record<string, unknown>;
  return {
    success: true,
    value: { ...(typeof v.surfaceId === "string" ? { surfaceId: v.surfaceId } : {}), payload: v.payload },
  };
}

/** The fallback's text: the payload's title when it has one (plain text, capped by fallbackSurface). */
function fallbackText(payload: unknown): string | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const title = (payload as Record<string, unknown>).title;
  return typeof title === "string" ? Array.from(title).slice(0, V1_TITLE_MAX).join("") : undefined;
}

interface StoreArgs {
  threadId: string;
  surfaceId: string | undefined;
  variant: Variant;
  payload: SurfacePayload;
  fallback: SurfacePayloadV1;
  outcome: SurfaceOutcome;
  failure: string | null;
  started: number;
}

/** Stores one surface (and its failure code, if any) in one transaction; returns its id. */
async function storeSurface(ctx: ToolCtx, a: StoreArgs): Promise<string> {
  return withUserSql(ctx.userId, async (tx) => {
    // Only one of the caller's own surfaces in this thread can be superseded; any other
    // id is ignored and the surface is stored as a new one.
    // A re-render (Task 2.9) is a sibling of its original, never an update of any row.
    let supersedes: string | null = null;
    if (ctx.rerenderOf === undefined && a.surfaceId !== undefined && UUID_RE.test(a.surfaceId)) {
      const rows = await tx`
        SELECT id::text AS id FROM agent_surfaces
        WHERE id = ${a.surfaceId}::uuid AND user_id = ${ctx.userId}::uuid AND thread_id = ${a.threadId}::uuid`;
      supersedes = parseOrNull(z.object({ id: z.string().regex(UUID_RE) }), rows[0])?.id ?? null;
    }
    const id = await saveSurface(tx, {
      threadId: a.threadId,
      runId: ctx.runId,
      variant: a.variant,
      payload: a.payload,
      fallbackPayload: a.fallback,
      gathered: ctx.gathered,
      outcome: a.outcome,
      supersedes,
      rerenderOf: ctx.rerenderOf ?? null,
      model: ctx.modelId ?? null,
      latencyMs: Date.now() - a.started,
      outputTokens: null,
    });
    if (a.failure !== null) await setSurfaceFailure(tx, id, a.failure);
    return id;
  });
}

/** The variants with one repair attempt per turn. */
type RepairVariant = 2 | 3;

/** One call's result, and whether that call opened the turn's repair attempt (it then holds a view slot). */
interface Presented {
  result: PresentResult;
  opened: boolean;
}

/**
 * Variants 2 and 3: validate, spend the one repair on the first invalid payload, then fall
 * back. The repair state is read and settled before any await that stores, so parallel
 * calls see each other's changes.
 */
async function presentWithRepair(
  ctx: ToolCtx,
  variant: RepairVariant,
  threadId: string,
  input: PresentInput,
  started: number,
  step: number | null,
): Promise<Presented> {
  const state = ctx.repairsLeft;
  const checked = await validateSurface(input.payload, variant, ctx);
  const attempt = state.attempt;
  if (!checked.ok) {
    const errors = checked.errors.slice(0, ERRORS_TO_MODEL_MAX);
    // Part of the attempt that spent the repair (M2): the same answer, nothing stored.
    if (attempt !== undefined && sameStep(attempt.step, step)) return { result: { variant, outcome: "invalid", errors }, opened: false };
    if (state.n > 0) {
      state.n -= 1;
      const title = fallbackText(input.payload);
      state.attempt = {
        variant,
        step,
        open: true,
        started,
        ...(title !== undefined ? { title } : {}),
        ...(input.surfaceId !== undefined ? { surfaceId: input.surfaceId } : {}),
      };
      return { result: { variant, outcome: "invalid", errors }, opened: true };
    }
    // Only a later-step call reaches here with an attempt (a same-step one returned above).
    if (attempt !== undefined) attempt.open = false;
    const fallback = fallbackSurface(ctx.gathered, fallbackText(input.payload));
    const surfaceId = await storeSurface(ctx, {
      threadId, surfaceId: input.surfaceId, variant, payload: fallback, fallback, outcome: "fallback", failure: REPAIR_FAILED, started,
    });
    return { result: { surfaceId, variant, outcome: "fallback", payload: fallback, errors }, opened: false };
  }
  const outcome: SurfaceOutcome = attempt?.open === true && !sameStep(attempt.step, step) ? "repaired" : "valid";
  // A valid view in the step that opened the attempt is another view of the turn, not the
  // repair: the attempt stays open, so its repair keeps the slot it took and the turn's end
  // still stores its fallback if no repair comes (spec 08 S4.4, PR 4 review I1).
  if (attempt !== undefined && !sameStep(attempt.step, step)) attempt.open = false;
  const fallback = fallbackSurface(ctx.gathered, fallbackText(checked.payload));
  const surfaceId = await storeSurface(ctx, {
    threadId, surfaceId: input.surfaceId, variant, payload: checked.payload, fallback, outcome, failure: null, started,
  });
  return { result: { surfaceId, variant, outcome, payload: checked.payload }, opened: false };
}

/**
 * At the end of a turn (lib/agent/loop.ts): when a variant 2 or 3 repair is still open,
 * store the variant 1 fallback for it with the code `repair_not_attempted`, so the turn
 * still leaves a surface and the failure is counted (PR J1 review I1). Closes the attempt
 * first, so it runs at most once. Returns the stored surface's id, or null when nothing
 * was owed. An attempt is only ever opened in a variant 2 or 3 turn, whose variant the
 * context keeps for the whole turn.
 */
export async function finishPendingRepair(ctx: ToolCtx): Promise<string | null> {
  const attempt = ctx.repairsLeft.attempt;
  if (attempt === undefined || !attempt.open) return null;
  attempt.open = false;
  if (ctx.threadId === null) return null;
  const fallback = fallbackSurface(ctx.gathered, attempt.title);
  return storeSurface(ctx, {
    threadId: ctx.threadId,
    surfaceId: attempt.surfaceId,
    variant: attempt.variant,
    payload: fallback,
    fallback,
    outcome: "fallback",
    failure: REPAIR_NOT_ATTEMPTED,
    started: attempt.started,
  });
}

/**
 * The step a call belongs to: the count of messages the model was sent for that step.
 * Every call in one step shares it and it grows from step to step. Null when the caller
 * gave no messages (a direct call): such a call shares a step with no other.
 */
function stepOf(options: PresentCallOptions | undefined): number | null {
  return options !== undefined && Array.isArray(options.messages) ? options.messages.length : null;
}

function sameStep(a: number | null, b: number | null): boolean {
  return a !== null && b !== null && a === b;
}

/** The part of the SDK's tool execution options present reads. */
export interface PresentCallOptions {
  messages?: readonly unknown[];
}

/**
 * The repair attempts whose repair call has arrived (spec 08 S4.4, plan D4): only the first
 * later-step call while an attempt is open fills the slot that attempt took; another call in
 * that step takes a slot of its own. Kept here, beside the slot accounting, not on ToolCtx.
 */
const claimedRepairs = new WeakSet<RepairAttempt>();

/**
 * One present call, under the turn's cap of AGENT_LIMITS.maxViewsPerTurn views (spec 08
 * S4.4, plan D4). Everything before the first await runs synchronously when the call is
 * made, so parallel calls in one step see each other's slots:
 *   - the repair of an open attempt (a later-step call while ctx.repairsLeft.attempt is
 *     open, the first such call) takes no slot: it fills the one its attempt took;
 *   - any other call over the cap stores nothing and gets outcome `limit`;
 *   - any other call takes a slot at once, and gives it back when it stored no row and
 *     opened no repair attempt (an invalid call in the step that spent the repair, or a
 *     call that threw);
 *   - a repair that stored no row gives the attempt's slot back once the attempt is settled
 *     (its store threw after closing it): no fallback is owed for it any more. One that
 *     threw while the attempt is still open releases its claim instead, so the next
 *     later-step call can repair, and the attempt keeps its slot for that repair or the
 *     turn-end fallback.
 */
export async function runPresent(ctx: ToolCtx, input: PresentInput, options?: PresentCallOptions): Promise<PresentResult> {
  const threadId = ctx.threadId;
  if (threadId === null) throw new Error("present: a surface needs a thread");
  const started = Date.now();
  const step = stepOf(options);
  const attempt = ctx.repairsLeft.attempt;
  const isRepair = attempt !== undefined && attempt.open && attempt.variant === ctx.variant && !sameStep(attempt.step, step) && !claimedRepairs.has(attempt);
  if (isRepair) {
    claimedRepairs.add(attempt);
  } else {
    if (ctx.views.used >= AGENT_LIMITS.maxViewsPerTurn) return { variant: ctx.variant, outcome: "limit", errors: [VIEW_LIMIT_ERROR] };
    ctx.views.used += 1;
  }
  let holdsSlot = false;
  try {
    const presented =
      ctx.variant === 2 || ctx.variant === 3
        ? await presentWithRepair(ctx, ctx.variant, threadId, input, started, step)
        : { result: await presentVariant1(ctx, threadId, input, started), opened: false };
    holdsSlot = "surfaceId" in presented.result || presented.opened;
    return presented.result;
  } finally {
    if (isRepair) {
      // A repair that threw before settling its attempt leaves it to the next later-step call.
      if (attempt.open) claimedRepairs.delete(attempt);
      // Settled with nothing stored for it (the store threw): the attempt's slot is free.
      else if (!holdsSlot) ctx.views.used -= 1;
    } else if (!holdsSlot) {
      ctx.views.used -= 1;
    }
  }
}

/** Variant 1: an invalid payload falls back at once. */
async function presentVariant1(ctx: ToolCtx, threadId: string, input: PresentInput, started: number): Promise<PresentResult> {
  const fallback = fallbackSurface(ctx.gathered, fallbackText(input.payload));
  const checked = await validateSurface(input.payload, ctx.variant, ctx);
  const payload = checked.ok ? checked.payload : fallback;
  const outcome = checked.ok ? "valid" : "fallback";
  const surfaceId = await storeSurface(ctx, {
    threadId, surfaceId: input.surfaceId, variant: 1, payload, fallback, outcome, failure: null, started,
  });
  return checked.ok
    ? { surfaceId, variant: 1, outcome, payload }
    : { surfaceId, variant: 1, outcome, payload, errors: checked.errors.slice(0, ERRORS_TO_MODEL_MAX) };
}

/** The present tool in the turn's variant (ctx.variant, fixed for the whole turn). */
export function presentTool(ctx: ToolCtx) {
  const variant = ctx.variant;
  return tool({
    description: presentDescription(variant),
    inputSchema: jsonSchema<PresentInput>(() => presentJsonSchema(variant), { validate: permissive }),
    execute: async (input, options): Promise<PresentToolOutput> => presentToolOutput(await runPresent(ctx, input, options)),
  });
}
