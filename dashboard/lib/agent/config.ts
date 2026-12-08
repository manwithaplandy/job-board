// Shared agent configuration (plan "Shared types"). Pure constants and types, safe to
// import from client and server code alike.
// A relative .ts path: scripts/eval-agent.mjs loads this file under plain Node, with no path alias.
import { WORKSPACE_LIMITS } from "./workspace/limits.ts";

export type Variant = 1 | 2 | 3;
// Every kind but interactive may have no thread.
export type RunKind = "interactive" | "background" | "rerender" | "eval" | "vision" | "transcription";
export type RunStatus = "pending" | "running" | "done" | "failed" | "aborted" | "over_budget";

// Andrew 2026-11-20: start on Sonnet. The OpenRouter slug is [Unverified]: Spike A
// (Task 0.2) did not run, so no live call has confirmed it.
export const AGENT_MODEL_DEFAULT = "anthropic/claude-sonnet-5.5";

// Models the eval matrix sweeps for cost/benefit (Task 2.10). Add entries freely; each
// needs a PRICE_PER_MTOK_MICROS row in lib/agent/budget.ts.
export const AGENT_EVAL_MODELS = ["anthropic/claude-sonnet-5.5", "anthropic/claude-haiku-5.5"] as const;

// PR J7 (Andrew 2026-11-26: "max $2-3 per pass total, ideally without compromising
// quality"): the evals default to Haiku 5.5. A matrix or injection run on any other model
// needs an explicit flag (eval-agent.mjs --allow-non-haiku), and Sonnet 5.5 runs only as
// the opt-in spot check (--matrix --spot-check). Production's model stays AGENT_MODEL_DEFAULT.
export const AGENT_EVAL_DEFAULT_MODEL = "anthropic/claude-haiku-5.5";
export const AGENT_SPOT_CHECK_MODEL = "anthropic/claude-sonnet-5.5";

export const AGENT_LIMITS = {
  maxSteps: 8,
  // The output limit of one step of a user's turn (loop.ts), whatever the variant (Andrew
  // 2026-12-07: "high enough that this should never be an issue"). Found in production that day:
  // at 8,000 tokens a code view was cut off inside its edit_workspace call, although the prompt
  // allows a 60,000 byte document (about 20,000 tokens), and a cut-off call makes no call at all,
  // so the turn had no answer and no workspace change. 50,000 leaves room for the largest
  // document, the step's reasoning and its other ops. Both models allow 128,000. The wall clock
  // (wallClockMs) still ends a step that runs on: those turns wrote about 130 tokens a second, so
  // it is reached near 30,000 tokens. A step that does hit this limit fails its turn (OUTPUT_LIMIT_CODE).
  turnMaxOutputTokens: 50_000,
  // The output limit of a re-render (rerender.ts, one view per call) and of a step of an eval run
  // (evalStepOutputTokens), in variants 1 and 2. The eval pass budgets are sized against these
  // (evals/matrixPlan.ts): the look-ahead reserves each call's whole limit.
  maxOutputTokens: 4000,
  // PR 7 (inline-UI spec S9.6): the same, for variant 3 and for an eval step with code views on. A
  // view built from the kit is typically 5 to 12 KB, and 4,000 tokens cut anything past about 12 to 16 KB.
  maxOutputTokensV3: 8000,
  wallClockMs: 240_000,
  backgroundMaxSteps: 6,
  staleTurnMs: 300_000,
  // The history window sent to the model (PR C batch 3 review M5): the newest stored
  // messages, at most 40 of them and at most 120,000 characters of serialized parts
  // (roughly 30k tokens), cut so the window starts at a user message. Every step of a
  // turn re-sends it, so this bounds one step's input. Older turns stay stored and
  // shown; past summarizeAboveMessages they are summarised (Task 1.21, lib/agent/summary.ts).
  historyMaxMessages: 40,
  historyMaxChars: 120_000,
  // A thread longer than this is sent as a summary plus its newest summaryKeepMessages.
  summarizeAboveMessages: 40,
  summaryKeepMessages: 12,
  // The summary call's own limit, well inside wallClockMs (which it also counts against).
  // On timeout the turn goes on with the unsummarised window.
  summaryTimeoutMs: 25_000,
  // The most views (present calls that store a row or open a repair) one turn may place
  // (spec 08 S4.4). Checked in runPresent before any await, so parallel calls see it.
  maxViewsPerTurn: 3,
  // Spec 10 S6.4: accepted edit_workspace calls one run may make. Defined from the workspace
  // limits, so the tool's cap and the spec's table cannot drift. Checked in runEditWorkspace
  // before any await, so parallel calls see it.
  maxWorkspaceEditsPerRun: WORKSPACE_LIMITS.editsPerRun,
} as const;

/**
 * The output limit of one re-render call in `variant` (spec 08 S9.6): 8000 for variant 3, else 4000.
 * A user's turn uses AGENT_LIMITS.turnMaxOutputTokens instead.
 */
export function outputTokensFor(variant: Variant): number {
  return variant === 3 ? AGENT_LIMITS.maxOutputTokensV3 : AGENT_LIMITS.maxOutputTokens;
}

/**
 * The output limit of one step of an eval run's turn (the live harness, evals/harness.ts): 8000
 * when code views are on or the turn presents as variant 3 (spec 09 S3.1), else 4000. These are
 * the limits a user's turn had before turnMaxOutputTokens. The eval plan is sized against them:
 * at 50,000 the look-ahead reserve alone refuses the standard $2.49 pass before its first call.
 */
export function evalStepOutputTokens(variant: Variant, codeViews: boolean): number {
  return codeViews || variant === 3 ? AGENT_LIMITS.maxOutputTokensV3 : outputTokensFor(variant);
}

/**
 * The reason code of a turn whose last step the provider cut off at its output limit (the step's
 * maxOutputTokens): stored on the run (agent_runs.error) and sent to the browser as the stream's
 * error text. A step cut off inside a tool call made no call at all, so the turn has no answer.
 */
export const OUTPUT_LIMIT_CODE = "output_limit";

// usage_counters.kind for agent spend; n is in micro-dollars.
export const USAGE_KIND_AGENT = "agent_micros";
