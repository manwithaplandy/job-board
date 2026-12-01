import { describe, expect, test } from "vitest";
import { emptyGathered } from "@/lib/agent/gathered";
import { buildTools, type ToolCtx } from "@/lib/agent/tools";
import { presentVisualJsonSchema } from "./presentVisual";

function makeCtx(overrides: Partial<ToolCtx> = {}): ToolCtx {
  return {
    userId: "u1",
    email: "a@example.com",
    threadId: "11111111-1111-4111-8111-111111111111",
    runId: "22222222-2222-4222-8222-222222222222",
    variant: 1,
    variant3Enabled: false,
    unattended: false,
    gathered: emptyGathered(),
    repairsLeft: { n: 1 },
    views: { used: 0 },
    fromView: false,
    ...overrides,
  };
}

describe("present_visual tool exposure & schema", () => {
  test("exposed only when attended and variant3Enabled is true", () => {
    expect("present_visual" in buildTools(makeCtx({ variant3Enabled: false }))).toBe(false);
    expect("present_visual" in buildTools(makeCtx({ variant3Enabled: true }))).toBe(true);
    expect("present_visual" in buildTools(makeCtx({ variant3Enabled: true, unattended: true }))).toBe(false);
  });

  test("schema exports without draft-7 array-form tuples", () => {
    const schema = JSON.stringify(presentVisualJsonSchema());
    expect(schema).not.toContain('"items":[');
    expect(schema).toContain('"hostActions"');
    expect(schema).toContain('"displayMode"');
  });
});
