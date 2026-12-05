// The edit_workspace tool (plan Task 3.6, spec 10 S7.1 to S7.5, S6.4): one call applies a list of
// ops to the conversation's workspace and stores the result as its next version, all or nothing.
// The reducer (workspace/ops.ts) and the locked transaction (workspace/store.ts) do the work; this
// file holds the turn's accounting.
//
// The model sees the ops' JSON schema, but the tool's own validation is permissive on purpose, as
// present.ts does it: the SDK checks inputSchema before execute and turns a failure into an
// output-error part, so a strict schema there would keep an invalid call from ever returning its
// error lines and from counting as the turn's repair. OpsInputSchema does the real check inside
// applyOps.
//
// The turn's accounting (ctx.edits, one object per turn):
//   - before the first await, so calls made together in one step see each other: a turn whose
//     repair is spent is refused; a turn with AGENT_LIMITS.maxWorkspaceEditsPerRun slots taken is
//     refused; otherwise the call takes a slot. A call that stores nothing gives its slot back;
//   - an invalid call is counted per model step (the step is the call options' messages.length,
//     as present.ts counts its repair): the first opens the turn's one repair and gets its errors;
//     another in that same step gets its errors too and counts no further (the model has not seen
//     the first error yet); one in a later step spends the repair and gets `limit`, and every call
//     after that is refused;
//   - the code view flag is read when the call runs (loadAppSettings, 60 second cache), so an
//     operator switching it off takes effect within a turn. The schema the model is shown follows
//     the flag as the turn started (ctx.variant3Enabled); the server check is what enforces it.
import { jsonSchema, tool } from "ai";
import type { JSONSchema7 } from "@ai-sdk/provider";
import { loadAppSettings } from "@/lib/appSettings";
import { AGENT_LIMITS } from "@/lib/agent/config";
import type { ToolCtx } from "@/lib/agent/tools";
import { withoutTuples } from "@/lib/agent/tools/present";
import type { EditWorkspaceOutput } from "@/lib/agent/workspace/editOutput";
import { opsInputJsonSchema } from "@/lib/agent/workspace/ops";
import { commitWorkspaceEdit } from "@/lib/agent/workspace/store";
import { WORKSPACE_LIMITS } from "@/lib/agent/workspace/limits";

export type { EditWorkspaceOutput };

/** What a call over the run's cap gets back (spec S6.4). */
export const EDIT_LIMIT_ERROR = `This turn already has ${AGENT_LIMITS.maxWorkspaceEditsPerRun} workspace edits. Finish the answer in text.`;
/** What a call gets back once the turn's one repair is spent (spec S7.4). */
export const EDIT_REPAIR_SPENT = "The workspace edit failed twice. Finish the answer in text.";
/** What a call from a run that is no longer the thread's live turn gets back: nothing was stored. */
export const EDIT_RUN_ENDED = "This turn can no longer change the workspace. Finish the answer in text.";

/** The raw call input: judged by the reducer, never trusted here. */
export type EditWorkspaceInput = unknown;

/** The part of the SDK's tool execution options this tool reads. */
export interface EditCallOptions {
  messages?: readonly unknown[];
}

/** Any object passes; the ops are judged by applyOps. */
function permissive(value: unknown): { success: true; value: EditWorkspaceInput } | { success: false; error: Error } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { success: false, error: new Error("edit_workspace takes an object with an ops list") };
  }
  return { success: true, value };
}

/**
 * The step a call belongs to: the count of messages the model was sent for it. Every call in one
 * step shares it and it grows from step to step. Null for a direct call, which shares no step.
 */
function stepOf(options: EditCallOptions | undefined): number | null {
  return options !== undefined && Array.isArray(options.messages) ? options.messages.length : null;
}

function sameStep(a: number | null, b: number | null): boolean {
  return a !== null && b !== null && a === b;
}

const limit = (error: string): EditWorkspaceOutput => ({ outcome: "limit", errors: [error] });

/** One edit_workspace call under the turn's accounting (the header). */
export async function runEditWorkspace(ctx: ToolCtx, input: EditWorkspaceInput, options?: EditCallOptions): Promise<EditWorkspaceOutput> {
  const edits = ctx.edits;
  // Synchronous, before the first await: parallel calls in one step see each other.
  if (edits.invalid >= 2) return limit(EDIT_REPAIR_SPENT);
  if (edits.reserved >= AGENT_LIMITS.maxWorkspaceEditsPerRun) return limit(EDIT_LIMIT_ERROR);
  edits.reserved += 1;
  const step = stepOf(options);
  let stored = false;
  try {
    const { agentVariant3Enabled } = await loadAppSettings();
    // A repair is a valid call in a later step than the invalid one; one in the same step is just another edit.
    const repaired = edits.invalid === 1 && !sameStep(edits.invalidStep, step);
    const result = await commitWorkspaceEdit(ctx, input, { codeViewsEnabled: agentVariant3Enabled, repaired });
    if (result.ok) {
      stored = true;
      return { outcome: result.repaired ? "repaired" : "valid", surfaceId: result.surfaceId, rev: result.rev, receipt: result.receipt, index: result.index };
    }
    if (result.reason === "run_not_live") return limit(EDIT_RUN_ENDED);
    const invalid: EditWorkspaceOutput = { outcome: "invalid", errors: result.errors, index: result.index };
    if (edits.invalid === 0) {
      edits.invalid = 1;
      edits.invalidStep = step;
      return invalid;
    }
    if (edits.invalid === 1 && sameStep(edits.invalidStep, step)) return invalid;
    edits.invalid = 2;
    return limit(EDIT_REPAIR_SPENT);
  } finally {
    if (!stored) edits.reserved -= 1;
  }
}

/** The tool description: what the call does and how its result reads. Prompt rules are in context.ts. */
export const EDIT_WORKSPACE_DESCRIPTION =
  "Change the conversation's workspace, the one set of tabs the user sees beside the chat. Send ops, applied in order " +
  `and all or nothing (at most ${WORKSPACE_LIMITS.opsPerCall} per call). Name tabs and elements by the ids in the newest ` +
  "workspace_index. Bind only jobs and metrics your tools read this turn. An accepted call returns a receipt and the new " +
  `index. Outcome invalid: nothing changed; fix the listed errors and call once more. Outcome limit: stop editing and ` +
  `finish the answer in text. A turn may make ${AGENT_LIMITS.maxWorkspaceEditsPerRun} accepted edits.`;

export function editWorkspaceTool(ctx: ToolCtx) {
  const codeViews = ctx.variant3Enabled === true;
  return tool({
    description: EDIT_WORKSPACE_DESCRIPTION,
    inputSchema: jsonSchema<EditWorkspaceInput>(() => withoutTuples(opsInputJsonSchema({ codeViews })) as JSONSchema7, { validate: permissive }),
    execute: (input, options): Promise<EditWorkspaceOutput> => runEditWorkspace(ctx, input, options),
  });
}
