// The read_workspace tool (plan Task 3.6, spec S7.3): the index of the workspace as stored, and the
// stored definitions of the named elements. No live values and, in this stage, no HTML. The base
// read is stubbed; its query is covered by lib/agent/workspace/store.db.test.ts.
import { beforeEach, describe, expect, test, vi } from "vitest";

const m = vi.hoisted(() => ({ base: null as unknown, calls: [] as Array<[string, string]> }));
vi.mock("@/lib/agent/workspace/store", () => ({
  loadWorkspaceBase: vi.fn(async (userId: string, threadId: string) => {
    m.calls.push([userId, threadId]);
    return m.base;
  }),
}));

import { emptyGathered } from "@/lib/agent/gathered";
import type { ToolCtx } from "@/lib/agent/tools";
import { workspaceIndex } from "@/lib/agent/workspace/index";
import { parseWorkspacePayload } from "@/lib/agent/workspace/schema";
import { ReadWorkspaceOutputSchema } from "@/lib/agent/workspace/readOutput";
import { READ_WORKSPACE_IDS_MAX, readWorkspaceTool, runReadWorkspace } from "@/lib/agent/tools/readWorkspace";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const THREAD = "11111111-1111-4111-8111-111111111111";
const SURFACE = "33333333-3333-4333-8333-333333333333";

const ctx = (): ToolCtx => ({
  userId: USER, email: null, threadId: THREAD, runId: "22222222-2222-4222-8222-222222222222", variant: 1, unattended: false,
  gathered: emptyGathered(), repairsLeft: { n: 1 }, views: { used: 0 }, edits: { reserved: 0, invalid: 0, invalidStep: null }, fromView: false,
});

const WORKSPACE = parseWorkspacePayload({
  variant: 1,
  version: 3,
  rev: 4,
  focusTabId: "notes",
  tabs: [
    { id: "notes", label: "Notes", elements: [{ id: "tip", type: "Callout", tone: "info", text: "Apply early." }] },
    { id: "old", label: "Earlier view", elements: [{ id: "old-view", type: "LegacyView", title: "Top jobs", surfaceId: SURFACE }] },
  ],
})!;

beforeEach(() => {
  m.base = WORKSPACE;
  m.calls = [];
});

describe("read_workspace", () => {
  test("no ids returns the index and no elements, read as the caller in the caller's thread", async () => {
    const out = await runReadWorkspace(ctx(), {});
    expect(out).toEqual({ rev: 4, index: workspaceIndex(WORKSPACE), elements: [] });
    expect(m.calls).toEqual([[USER, THREAD]]);
    expect(ReadWorkspaceOutputSchema.safeParse(out).success).toBe(true);
  });

  test("named elements come back as stored, in workspace order, with their tab; an unknown id is in no element and is no error", async () => {
    const out = await runReadWorkspace(ctx(), { elementIds: ["old-view", "nope", "tip"] });
    expect(out.elements).toEqual([
      { id: "tip", tabId: "notes", element: WORKSPACE.tabs[0].elements[0] },
      { id: "old-view", tabId: "old", element: WORKSPACE.tabs[1].elements[0] },
    ]);
    expect(JSON.stringify(out)).not.toContain("html");
  });

  test("a thread with no workspace reads as an empty one at rev 0", async () => {
    m.base = null;
    const out = await runReadWorkspace(ctx(), { elementIds: ["tip"] });
    expect(out).toEqual({ rev: 0, index: workspaceIndex({ variant: 1, version: 3, rev: 0, focusTabId: null, tabs: [] }), elements: [] });
  });

  test("the input takes at most 12 ids", async () => {
    expect(READ_WORKSPACE_IDS_MAX).toBe(12);
    const schema = readWorkspaceTool(ctx()).inputSchema as unknown as { safeParse: (v: unknown) => { success: boolean } };
    expect(schema.safeParse({ elementIds: Array.from({ length: 12 }, (_, i) => `e${i}`) }).success).toBe(true);
    expect(schema.safeParse({ elementIds: Array.from({ length: 13 }, (_, i) => `e${i}`) }).success).toBe(false);
    expect(schema.safeParse({}).success).toBe(true);
  });
});

// Task 3.8 (spec S12, G8 item 3): read_workspace returns stored definitions and no HTML, whatever the
// flag says. A code view comes back as its title and the id of its row, never its document.
describe("read_workspace: code views (Task 3.8)", () => {
  test("behaviour 3: a workspace holding a code view reads back its definition and no HTML or document", async () => {
    const ROW = "55555555-5555-4555-8555-555555555555";
    m.base = parseWorkspacePayload({
      variant: 1,
      version: 3,
      rev: 7,
      focusTabId: "calc",
      tabs: [{ id: "calc", label: "Calc", elements: [{ id: "cv", type: "CodeView", title: "Calculator", surfaceId: ROW }] }],
    })!;
    const out = await runReadWorkspace(ctx(), { elementIds: ["cv"] });
    expect(out.elements).toEqual([{ id: "cv", tabId: "calc", element: { id: "cv", type: "CodeView", title: "Calculator", surfaceId: ROW } }]);
    expect(JSON.stringify(out)).not.toMatch(/html|<div|<p>/i);
    expect(ReadWorkspaceOutputSchema.safeParse(out).success).toBe(true);
  });
});
