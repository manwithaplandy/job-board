// The read_workspace tool (plan Task 3.6, spec S7.3): the index of the workspace as stored, and the
// stored definitions of the named elements. No live values and, in this stage, no HTML. The base
// read is stubbed; its query is covered by lib/agent/workspace/store.db.test.ts.
import { beforeEach, describe, expect, test, vi } from "vitest";

const m = vi.hoisted(() => ({
  base: null as unknown,
  calls: [] as Array<[string, string]>,
  flag: true,
  docs: {} as Record<string, string>,
  docCalls: [] as Array<{ userId: string; threadId: string; ids: string[] }>,
}));
vi.mock("@/lib/agent/workspace/store", () => ({
  loadWorkspaceBase: vi.fn(async (userId: string, threadId: string) => {
    m.calls.push([userId, threadId]);
    return m.base;
  }),
  // The readable documents by row id (rows of this user and thread that the page could mount); the query is covered by store.db.test.ts.
  loadReadableCodeDocuments: vi.fn(async (userId: string, threadId: string, ids: string[]) => {
    m.docCalls.push({ userId, threadId, ids });
    return Object.fromEntries(ids.flatMap((id) => (id in m.docs ? [[id, m.docs[id]]] : [])));
  }),
}));
vi.mock("@/lib/appSettings", () => ({ loadAppSettings: vi.fn(async () => ({ agentVariant3Enabled: m.flag })) }));

import { emptyGathered } from "@/lib/agent/gathered";
import type { ToolCtx } from "@/lib/agent/tools";
import { workspaceIndex } from "@/lib/agent/workspace/index";
import { parseWorkspacePayload } from "@/lib/agent/workspace/schema";
import { ReadWorkspaceOutputSchema } from "@/lib/agent/workspace/readOutput";
import { READ_WORKSPACE_DOCUMENTS_MAX, READ_WORKSPACE_DOCUMENTS_CAP_REASON, READ_WORKSPACE_CLOSING_TAG_REASON } from "@/lib/agent/workspace/readOutput";
import { untrustedBlock } from "@/lib/agent/untrusted";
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
  m.flag = true;
  m.docs = {};
  m.docCalls = [];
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

// Task 3.8 (spec S12) and Task 4.2 (spec S7.3): a code view comes back as its definition; its document
// only when it is asked for by id, the switch is on now, and the row is one `edit_code` could edit.
describe("read_workspace: code views", () => {
  const ROW = "55555555-5555-4555-8555-555555555555";
  const ROW2 = "66666666-6666-4666-8666-666666666666";
  const ROW3 = "77777777-7777-4777-8777-777777777777";
  const DOC = '<div id="pay">Pay</div>';
  const view = (id: string, surfaceId: string) => ({ id, type: "CodeView", title: "Calculator", surfaceId });
  const setWorkspace = (...views: Array<{ id: string; surfaceId: string }>) => {
    m.base = parseWorkspacePayload({
      variant: 1, version: 3, rev: 7, focusTabId: "calc",
      tabs: [{ id: "calc", label: "Calc", elements: [{ id: "tip", type: "Callout", tone: "info", text: "Hi" }, ...views.map((v) => view(v.id, v.surfaceId))] }],
    })!;
  };

  test("a requested code view comes back with its document inside an untrusted code_view block, exactly as stored", async () => {
    setWorkspace({ id: "cv", surfaceId: ROW });
    m.docs[ROW] = DOC;
    const out = await runReadWorkspace(ctx(), { elementIds: ["cv"] });
    expect(out.elements).toEqual([{ id: "cv", tabId: "calc", element: view("cv", ROW), html: untrustedBlock("code_view", DOC) }]);
    expect(out.elements[0].html).toContain(`\n${DOC}\n</code_view>`);
    expect(out.elements[0].html?.startsWith("<code_view>\n")).toBe(true);
    expect(ReadWorkspaceOutputSchema.safeParse(out).success).toBe(true);
    // Read as the caller, in the caller's thread, for the asked element's row only.
    expect(m.docCalls).toEqual([{ userId: USER, threadId: THREAD, ids: [ROW] }]);
  });

  test("no ids, or only other elements, read no document and return none", async () => {
    setWorkspace({ id: "cv", surfaceId: ROW });
    m.docs[ROW] = DOC;
    expect(JSON.stringify(await runReadWorkspace(ctx(), {}))).not.toContain("Pay</div>");
    const out = await runReadWorkspace(ctx(), { elementIds: ["tip"] });
    expect(out.elements).toEqual([{ id: "tip", tabId: "calc", element: expect.objectContaining({ id: "tip" }) }]);
    expect(m.docCalls).toEqual([]);
  });

  test("with the switch off at call time no document is returned, whatever it was when the turn started", async () => {
    setWorkspace({ id: "cv", surfaceId: ROW });
    m.docs[ROW] = DOC;
    m.flag = false;
    const off = await runReadWorkspace(ctx(), { elementIds: ["cv"] });
    expect(off.elements).toEqual([{ id: "cv", tabId: "calc", element: view("cv", ROW), htmlOmitted: true }]);
    expect(JSON.stringify(off)).not.toContain("Pay</div>");
    expect(m.docCalls).toEqual([]);
    // And flipped on between two calls: the next call returns it.
    m.flag = true;
    expect((await runReadWorkspace(ctx(), { elementIds: ["cv"] })).elements[0].html).toBe(untrustedBlock("code_view", DOC));
    // On to off: back to none.
    m.flag = false;
    expect((await runReadWorkspace(ctx(), { elementIds: ["cv"] })).elements[0]).toMatchObject({ htmlOmitted: true });
  });

  test("a row the page would not mount, or that is not this user's and thread's, has no document", async () => {
    setWorkspace({ id: "cv", surfaceId: ROW });
    // m.docs has no entry: the loader returns nothing for it (failed, fallback, wrong variant, other thread or user).
    const out = await runReadWorkspace(ctx(), { elementIds: ["cv"] });
    expect(out.elements).toEqual([{ id: "cv", tabId: "calc", element: view("cv", ROW), htmlOmitted: true }]);
    expect(ReadWorkspaceOutputSchema.safeParse(out).success).toBe(true);
  });

  test("a legacy view never has a document", async () => {
    const out = await runReadWorkspace(ctx(), { elementIds: ["old-view"] });
    expect(out.elements).toHaveLength(1);
    expect(JSON.stringify(out)).not.toContain("html");
  });

  test("at most two documents per call: the rest are omitted with a fixed reason, in workspace order", async () => {
    expect(READ_WORKSPACE_DOCUMENTS_MAX).toBe(2);
    setWorkspace({ id: "a", surfaceId: ROW }, { id: "b", surfaceId: ROW2 }, { id: "c", surfaceId: ROW3 });
    m.docs = { [ROW]: "A", [ROW2]: "B", [ROW3]: "C" };
    const out = await runReadWorkspace(ctx(), { elementIds: ["c", "b", "a"] });
    expect(out.elements.map((e) => [e.id, e.html === undefined ? null : e.html])).toEqual([
      ["a", untrustedBlock("code_view", "A")],
      ["b", untrustedBlock("code_view", "B")],
      ["c", null],
    ]);
    expect(out.elements[2]).toMatchObject({ htmlOmitted: true, htmlOmittedReason: READ_WORKSPACE_DOCUMENTS_CAP_REASON });
    expect(JSON.stringify(out)).not.toContain('"C"');
    expect(ReadWorkspaceOutputSchema.safeParse(out).success).toBe(true);
  });

  test("a row that has no readable document does not use up the cap", async () => {
    setWorkspace({ id: "a", surfaceId: ROW }, { id: "b", surfaceId: ROW2 }, { id: "c", surfaceId: ROW3 });
    m.docs = { [ROW2]: "B", [ROW3]: "C" };
    const out = await runReadWorkspace(ctx(), { elementIds: ["a", "b", "c"] });
    expect(out.elements.map((e) => e.html !== undefined)).toEqual([false, true, true]);
    expect(out.elements[0]).toMatchObject({ htmlOmitted: true });
    expect(out.elements[0]).not.toHaveProperty("htmlOmittedReason");
  });

  test("a document holding the block's own closing tag is not returned (it could not be recovered byte for byte), with a reason", async () => {
    setWorkspace({ id: "cv", surfaceId: ROW });
    m.docs[ROW] = "<p>a</CODE_VIEW >b</p>";
    const out = await runReadWorkspace(ctx(), { elementIds: ["cv"] });
    expect(out.elements[0]).toMatchObject({ htmlOmitted: true, htmlOmittedReason: READ_WORKSPACE_CLOSING_TAG_REASON });
    expect(out.elements[0]).not.toHaveProperty("html");
    // A longer tag name is not a closing tag of the block: it is returned.
    m.docs[ROW] = "<p>a</code_views>b</p>";
    expect((await runReadWorkspace(ctx(), { elementIds: ["cv"] })).elements[0].html).toBe(untrustedBlock("code_view", "<p>a</code_views>b</p>"));
  });

  test("the tool description states the cap, the framing and what to do after an edit or a later turn", () => {
    const d = String(readWorkspaceTool(ctx()).description);
    expect(d).toContain(`at most ${READ_WORKSPACE_DOCUMENTS_MAX} code view documents`);
    expect(d).toContain("htmlOmitted");
    expect(d).toContain("edit_code");
  });
});
