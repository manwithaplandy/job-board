import { describe, expect, test, vi } from "vitest";
import { emptyGathered } from "@/lib/agent/gathered";

const store = vi.hoisted(() => ({ saveSurface: vi.fn(), setSurfaceFailure: vi.fn() }));
vi.mock("@/lib/db", () => ({ withUserSql: vi.fn((_u: string, fn: (sql: unknown) => unknown) => fn({})) }));
vi.mock("@/lib/agent/surfaces/store", () => store);

import { buildTools, type ToolCtx } from "@/lib/agent/tools";
import { finishPendingRepair, runPresent } from "./present";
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
    edits: { reserved: 0, invalid: 0, invalidStep: null }, documentsRead: { n: 0 },
    fromView: false,
    ...overrides,
  };
}

describe("present_visual tool exposure & schema", () => {
  test("never exposed: edit_workspace replaces it (Task 3.6); its code stays for old conversations", () => {
    expect("present_visual" in buildTools(makeCtx({ variant3Enabled: false }))).toBe(false);
    expect("present_visual" in buildTools(makeCtx({ variant3Enabled: true }))).toBe(false);
    expect("present_visual" in buildTools(makeCtx({ variant3Enabled: true, unattended: true }))).toBe(false);
  });

  test("schema exports without draft-7 array-form tuples", () => {
    const schema = JSON.stringify(presentVisualJsonSchema());
    expect(schema).not.toContain('"items":[');
    expect(schema).toContain('"hostActions"');
    expect(schema).toContain('"displayMode"');
  });

  test("a failed present_visual in a variant 1 turn stores fallback at turn end and does not grant present a free view slot", async () => {
    store.saveSurface.mockReset().mockResolvedValue("33333333-3333-4333-8333-333333333333");
    const ctx = makeCtx({ variant: 1, variant3Enabled: true });
    // Step 1: invalid present_visual opens a variant 3 repair attempt and uses 1 view slot.
    const invalid = await runPresent({ ...ctx, variant: 3 }, { payload: { variant: 3, title: "Bad", html: "<iframe />" } }, { messages: [1] });
    expect(invalid.outcome).toBe("invalid");
    expect(ctx.views.used).toBe(1);
    expect(ctx.repairsLeft.attempt?.variant).toBe(3);

    // Step 2: calling variant 1 `present` must NOT claim the variant 3 repair attempt (takes its own slot).
    await runPresent(ctx, { payload: { variant: 1, blocks: [{ type: "Callout", tone: "info", text: "Hi" }] } }, { messages: [1, 2] });
    expect(ctx.views.used).toBe(2);
    expect(ctx.repairsLeft.attempt?.open).toBe(true);

    // Turn end: finishPendingRepair stores the variant 3 fallback even though ctx.variant === 1.
    const fbId = await finishPendingRepair(ctx);
    expect(fbId).toBe("33333333-3333-4333-8333-333333333333");
    expect(store.saveSurface).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ variant: 3, outcome: "fallback" }),
    );
    expect(store.setSurfaceFailure).toHaveBeenLastCalledWith(
      expect.anything(),
      "33333333-3333-4333-8333-333333333333",
      "repair_not_attempted",
    );
  });
});
