// The agent's shared limits: a step of a user's turn may emit 50,000 output tokens; a re-render
// and an eval run's step keep 8,000 (variant 3, code views) or 4,000 (PR 7, inline-UI spec S9.6).
import { describe, expect, test } from "vitest";
import { AGENT_LIMITS, evalStepOutputTokens, outputTokensFor } from "@/lib/agent/config";
import { V3_LIMITS } from "@/lib/agent/surfaces/v3/document";

describe("outputTokensFor", () => {
  test("variant 3 gets maxOutputTokensV3 (8000); variants 1 and 2 keep maxOutputTokens (4000)", () => {
    expect(AGENT_LIMITS.maxOutputTokensV3).toBe(8000);
    expect(AGENT_LIMITS.maxOutputTokens).toBe(4000);
    expect(outputTokensFor(1)).toBe(4000);
    expect(outputTokensFor(2)).toBe(4000);
    expect(outputTokensFor(3)).toBe(8000);
  });
});

describe("a turn's step limit", () => {
  // The prompt allows a code view document of V3_LIMITS.maxBytes. At 8,000 tokens a step could
  // not hold one, and the call was cut off (production, 2026-12-07). Two bytes a token is well
  // under what HTML takes (three to four), so this holds the largest document with room to spare.
  test("holds the largest code view document the prompt allows, in one call", () => {
    expect(AGENT_LIMITS.turnMaxOutputTokens).toBe(50_000);
    expect(AGENT_LIMITS.turnMaxOutputTokens * 2).toBeGreaterThanOrEqual(V3_LIMITS.maxBytes);
  });

  test("an eval run's step keeps the limits its budget is sized against", () => {
    expect(evalStepOutputTokens(3, false)).toBe(8000);
    expect(evalStepOutputTokens(1, true)).toBe(8000);
    expect(evalStepOutputTokens(1, false)).toBe(4000);
    expect(evalStepOutputTokens(2, false)).toBe(4000);
  });
});
