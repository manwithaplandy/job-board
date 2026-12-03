// The present_visual tool (spec 09 S3.1): renders a bespoke sandboxed micro-visualizer
// (variant 3) for open-ended visual explanations, skill-bridge diagrams, or calculators
// that the Reactive Native composites in `present` do not cover. Shares the turn's
// 3-view cap (ctx.views) and 1-repair budget (ctx.repairsLeft) with `present`.
import { jsonSchema, tool } from "ai";
import type { JSONSchema7 } from "@ai-sdk/provider";
import { AGENT_LIMITS } from "@/lib/agent/config";
import type { ToolCtx } from "@/lib/agent/tools";
import {
  presentJsonSchema,
  presentToolOutput,
  runPresent,
  type PresentCallOptions,
  type PresentInput,
  type PresentResult,
  type PresentToolOutput,
} from "@/lib/agent/tools/present";

export function presentVisualJsonSchema(): JSONSchema7 {
  return presentJsonSchema(3);
}

export function presentVisualDescription(): string {
  return (
    "Show the user a bespoke interactive visual in a sandboxed frame (no network): one self-contained HTML " +
    "document written against the injected utility CSS, ui.mount/ui.h/ui.icon helpers, and host.chart. " +
    "Use this only for novel diagrams, career-pivot skill maps, or custom calculators that `present` does not cover. " +
    "Put mutations (shortlist, prepare, open) in `hostActions` so they render as 1-click host buttons. " +
    `Shares the turn's ${AGENT_LIMITS.maxViewsPerTurn}-view cap with present.`
  );
}

function permissive(value: unknown): { success: true; value: PresentInput } | { success: false; error: Error } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { success: false, error: new Error("present_visual takes an object with a payload") };
  }
  const v = value as Record<string, unknown>;
  return {
    success: true,
    value: { ...(typeof v.surfaceId === "string" ? { surfaceId: v.surfaceId } : {}), payload: v.payload },
  };
}

export async function runPresentVisual(
  ctx: ToolCtx,
  input: PresentInput,
  options?: PresentCallOptions,
): Promise<PresentResult> {
  return runPresent({ ...ctx, variant: 3 }, input, options);
}

export function presentVisualTool(ctx: ToolCtx) {
  return tool({
    description: presentVisualDescription(),
    inputSchema: jsonSchema<PresentInput>(() => presentVisualJsonSchema(), { validate: permissive }),
    execute: async (input, options): Promise<PresentToolOutput> => presentToolOutput(await runPresentVisual(ctx, input, options)),
  });
}
