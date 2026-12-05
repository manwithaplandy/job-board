// The edit_workspace tool (plan Task 3.6, spec S7.3 to S7.5, S6.4). Storage is an in-memory
// stand-in for commitWorkspaceEdit built from the real reducer, receipt and index, so the per-run
// cap, the one repair per turn and the slot accounting are tested without a database (the locked
// transaction itself is covered by lib/agent/workspace/store.db.test.ts).
import { beforeEach, describe, expect, test, vi } from "vitest";
import { simulateReadableStream, streamText, isStepCount } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";

const m = vi.hoisted(() => ({
  head: null as null | Record<string, unknown>,
  stored: [] as Array<Record<string, unknown>>,
  commits: [] as Array<{ repaired: boolean; codeViewsEnabled: boolean }>,
  notLive: false,
  /** Holds each commit until released, so two calls can be in flight at once. */
  gate: null as null | Promise<void>,
  codeViews: false,
  /** The stored code view rows the stand-in hands the reducer, as the store reads them. */
  codeRows: {} as Record<string, unknown>,
  /** The next commit throws, as a failed transaction does. */
  throwOnce: false,
}));

vi.mock("@/lib/appSettings", () => ({ loadAppSettings: vi.fn(async () => ({ agentVariant3Enabled: m.codeViews })) }));
vi.mock("@/lib/agent/workspace/store", async () => {
  const { applyOps } = await import("@/lib/agent/workspace/ops");
  const { parseWorkspacePayload } = await import("@/lib/agent/workspace/schema");
  const { workspaceIndex } = await import("@/lib/agent/workspace/index");
  const { receiptFor } = await import("@/lib/agent/workspace/receipt");
  const empty = { variant: 1, version: 3, rev: 0, focusTabId: null, tabs: [] };
  return {
    commitWorkspaceEdit: async (ctx: { gathered: never; fromView: boolean }, raw: unknown, env: { codeViewsEnabled: boolean; repaired: boolean }) => {
      if (m.gate) await m.gate;
      if (m.throwOnce) {
        m.throwOnce = false;
        throw new Error("connection lost");
      }
      if (m.notLive) return { ok: false, reason: "run_not_live" };
      const base = m.head === null ? null : parseWorkspacePayload(m.head);
      const { rev: baseRev = 0, ...doc } = base ?? { rev: 0 };
      const result = applyOps(base === null ? null : (doc as never), raw, { turn: ctx.gathered, fromView: ctx.fromView, codeViewsEnabled: env.codeViewsEnabled, codeRows: m.codeRows as never });
      if (!result.ok) return { ok: false, reason: "invalid", errors: result.errors, index: workspaceIndex(parseWorkspacePayload(base ?? empty)!) };
      const payload = parseWorkspacePayload({ ...result.next, rev: baseRev + 1 })!;
      m.head = payload;
      m.stored.push(payload);
      m.commits.push(env);
      const surfaceId = `99999999-9999-4999-8999-${String(m.stored.length).padStart(12, "0")}`;
      return { ok: true, surfaceId, rev: payload.rev, payload, receipt: receiptFor(base === null ? null : (doc as never), payload, result.changes, { jobs: {} }), index: workspaceIndex(payload), repaired: env.repaired };
    },
  };
});

import { asSchema } from "ai";
import { emptyGathered } from "@/lib/agent/gathered";
import type { ToolCtx } from "@/lib/agent/tools";
import { AGENT_LIMITS } from "@/lib/agent/config";
import { WORKSPACE_LIMITS } from "@/lib/agent/workspace/limits";
import { workspaceIndex } from "@/lib/agent/workspace/index";
import { CODE_EDIT_OFF_MESSAGE } from "@/lib/agent/workspace/ops";
import { EditWorkspaceOutputSchema } from "@/lib/agent/workspace/editOutput";
import {
  EDIT_LIMIT_ERROR,
  EDIT_REPAIR_SPENT,
  EDIT_RUN_ENDED,
  editWorkspaceTool,
  runEditWorkspace,
  type EditWorkspaceOutput,
} from "@/lib/agent/tools/editWorkspace";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const THREAD = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";

function ctx(extra: Partial<ToolCtx> = {}): ToolCtx {
  return {
    userId: USER, email: null, threadId: THREAD, runId: RUN, variant: 1, unattended: false, gathered: emptyGathered(),
    repairsLeft: { n: 1 }, views: { used: 0 }, edits: { reserved: 0, invalid: 0, invalidStep: null }, documentsRead: { n: 0 }, fromView: false, ...extra,
  };
}

const note = (id: string) => ({ id, type: "Callout", tone: "info", text: "A note" });
const addTab = (tabId: string) => ({ ops: [{ op: "add_tab", tabId, label: tabId, elements: [note(`${tabId}-n`)] }] });
/** Fails the reducer: the element id is not a slug. */
const BROKEN = { ops: [{ op: "add_tab", tabId: "x", label: "X", elements: [note("Not A Slug")] }] };
/** The SDK's call options for a call made in the step whose prompt had `n` messages. */
const inStep = (n: number) => ({ messages: Array.from({ length: n }, () => ({})) });

beforeEach(() => {
  m.head = null;
  m.stored = [];
  m.commits = [];
  m.notLive = false;
  m.gate = null;
  m.codeViews = false;
  m.codeRows = {};
  m.throwOnce = false;
});

describe("edit_workspace: the limits", () => {
  test("the strings and the cap are the spec's, and the two cap constants agree", () => {
    expect(EDIT_LIMIT_ERROR).toBe("This turn already has 3 workspace edits. Finish the answer in text.");
    expect(EDIT_REPAIR_SPENT).toBe("The workspace edit failed twice. Finish the answer in text.");
    expect(AGENT_LIMITS.maxWorkspaceEditsPerRun).toBe(3);
    expect(AGENT_LIMITS.maxWorkspaceEditsPerRun).toBe(WORKSPACE_LIMITS.editsPerRun);
  });

  test("a fourth accepted edit in a run returns limit and stores nothing", async () => {
    const c = ctx();
    for (const id of ["a", "b", "c"]) expect((await runEditWorkspace(c, addTab(id), inStep(2))).outcome).toBe("valid");
    expect(await runEditWorkspace(c, addTab("d"), inStep(4))).toEqual({ outcome: "limit", errors: [EDIT_LIMIT_ERROR] });
    expect(m.stored).toHaveLength(3);
  });

  test("two calls started together with one slot left: exactly one is stored, the other gets limit", async () => {
    const c = ctx();
    await runEditWorkspace(c, addTab("a"), inStep(2));
    await runEditWorkspace(c, addTab("b"), inStep(4));
    let release!: () => void;
    m.gate = new Promise((resolve) => (release = resolve));
    // Not awaited before the second starts: the slot is taken synchronously.
    const first = runEditWorkspace(c, addTab("c"), inStep(6));
    const second = runEditWorkspace(c, addTab("d"), inStep(6));
    release();
    const outcomes = (await Promise.all([first, second])).map((o) => o.outcome);
    expect(outcomes).toEqual(["valid", "limit"]);
    expect(m.stored).toHaveLength(3);
  });

  test("a call that stored nothing gives its slot back", async () => {
    const c = ctx();
    await runEditWorkspace(c, BROKEN, inStep(2));
    expect(c.edits.reserved).toBe(0);
    m.notLive = true;
    expect(await runEditWorkspace(c, addTab("a"), inStep(4))).toEqual({ outcome: "limit", errors: [EDIT_RUN_ENDED] });
    expect(c.edits.reserved).toBe(0);
  });
});

describe("edit_workspace: a failed store (follow-up, review minor 3)", () => {
  test("a commit that throws gives its slot back, fails the call, and the next valid call is stored", async () => {
    const c = ctx();
    m.throwOnce = true;
    await expect(runEditWorkspace(c, addTab("a"), inStep(2))).rejects.toThrow("connection lost");
    expect(c.edits).toEqual({ reserved: 0, invalid: 0, invalidStep: null });
    expect(await runEditWorkspace(c, addTab("a"), inStep(4))).toMatchObject({ outcome: "valid", rev: 1 });
    expect(m.stored).toHaveLength(1);
    expect(c.edits.reserved).toBe(1);
  });

  test("as the SDK runs it, the throw is the call's tool error", async () => {
    m.throwOnce = true;
    const usage = {
      inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: 1, text: 1, reasoning: undefined },
    };
    const chunks: LanguageModelV4StreamPart[] = [
      { type: "stream-start", warnings: [] },
      { type: "tool-call", toolCallId: "c1", toolName: "edit_workspace", input: JSON.stringify(addTab("a")) },
      { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage },
    ];
    const model = new MockLanguageModelV4({ doStream: async () => ({ stream: simulateReadableStream({ chunks }) }) });
    const c = ctx();
    const result = streamText({ model, prompt: "edit", tools: { edit_workspace: editWorkspaceTool(c) }, stopWhen: isStepCount(1) });
    const content = await result.content;
    expect(content.some((p) => p.type === "tool-error")).toBe(true);
    expect(c.edits.reserved).toBe(0);
  });
});

describe("edit_workspace: one repair per turn (S7.4)", () => {
  test("invalid, then invalid in a later step: limit with nothing stored, and every later call is refused", async () => {
    const c = ctx();
    const first = await runEditWorkspace(c, BROKEN, inStep(2));
    expect(first.outcome).toBe("invalid");
    expect(first.outcome === "invalid" && first.errors.length).toBeGreaterThan(0);
    expect(await runEditWorkspace(c, BROKEN, inStep(4))).toEqual({ outcome: "limit", errors: [EDIT_REPAIR_SPENT] });
    expect(await runEditWorkspace(c, addTab("ok"), inStep(6))).toEqual({ outcome: "limit", errors: [EDIT_REPAIR_SPENT] });
    expect(m.stored).toHaveLength(0);
  });

  test("two invalid calls in one step are one attempt; a valid call in the next step is stored repaired", async () => {
    const c = ctx();
    const both = await Promise.all([runEditWorkspace(c, BROKEN, inStep(2)), runEditWorkspace(c, BROKEN, inStep(2))]);
    expect(both.map((o) => o.outcome)).toEqual(["invalid", "invalid"]);
    expect(c.edits).toMatchObject({ invalid: 1, invalidStep: 2 });
    const repaired = await runEditWorkspace(c, addTab("ok"), inStep(4));
    expect(repaired).toMatchObject({ outcome: "repaired", rev: 1 });
    expect(m.commits).toEqual([{ codeViewsEnabled: false, repaired: true }]);
  });

  test("an invalid result carries the workspace's index as it stands", async () => {
    const c = ctx();
    await runEditWorkspace(c, addTab("a"), inStep(2));
    const out = await runEditWorkspace(c, BROKEN, inStep(4));
    expect(out).toMatchObject({ outcome: "invalid", index: workspaceIndex(m.stored[0] as never) });
  });
});

describe("edit_workspace: the result", () => {
  test("an accepted edit's output carries the index of the new version and parses as the one output schema", async () => {
    const c = ctx();
    await runEditWorkspace(c, addTab("a"), inStep(2));
    const out = await runEditWorkspace(c, addTab("b"), inStep(4));
    expect(out).toMatchObject({ outcome: "valid", rev: 2, index: workspaceIndex(m.stored[1] as never) });
    expect(out.outcome === "valid" && out.index).toContain('rev="2"');
    expect(EditWorkspaceOutputSchema.safeParse(out).success).toBe(true);
    expect(Object.keys(out).sort()).toEqual(["index", "outcome", "receipt", "rev", "surfaceId"]);
  });

  test("the code view flag is read at call time from the settings, not from the turn", async () => {
    m.codeViews = true;
    await runEditWorkspace(ctx({ variant3Enabled: false }), addTab("a"), inStep(2));
    expect(m.commits).toEqual([{ codeViewsEnabled: true, repaired: false }]);
  });
});

describe("edit_workspace: the tool as the SDK runs it", () => {
  const usage = {
    inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 1, text: 1, reasoning: undefined },
  };
  const callStep = (input: unknown): LanguageModelV4StreamPart[] => [
    { type: "stream-start", warnings: [] },
    { type: "tool-call", toolCallId: "c1", toolName: "edit_workspace", input: JSON.stringify(input) },
    { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage },
  ];

  test("an input that fails the schema outright reaches execute and returns invalid with error lines", async () => {
    const model = new MockLanguageModelV4({ doStream: async () => ({ stream: simulateReadableStream({ chunks: callStep({ ops: "x" }) }) }) });
    const result = streamText({ model, prompt: "edit", tools: { edit_workspace: editWorkspaceTool(ctx()) }, stopWhen: isStepCount(1) });
    const content = await result.content;
    expect(content.some((p) => p.type === "tool-error")).toBe(false);
    const out = content.find((p) => p.type === "tool-result");
    expect(out?.type === "tool-result" && (out.output as EditWorkspaceOutput)).toMatchObject({ outcome: "invalid", errors: [expect.stringContaining("ops")] });
  });

  test("the shown schema leaves the code view out unless the turn started with code views on", async () => {
    const shown = async (on: boolean) => JSON.stringify(await asSchema(editWorkspaceTool(ctx({ variant3Enabled: on })).inputSchema).jsonSchema);
    expect(await shown(false)).not.toContain("CodeView");
    expect(await shown(true)).toContain("CodeView");
    // Draft 2020-12 safe: no tuple-form `items` anywhere.
    expect(await shown(true)).not.toContain('"additionalItems"');
  });
});

// Task 3.8 (spec S12, G8): the code view flag. The schema the model is shown follows the flag as the
// turn started; the call itself is judged by the flag as it is when the call runs.
describe("edit_workspace: the code view flag (Task 3.8)", () => {
  const CODE_VIEW = { id: "calc", type: "CodeView", title: "Calculator", html: "<div>Hello</div>" };
  const addCodeView = { ops: [{ op: "add_tab", tabId: "calc-tab", label: "Calc", elements: [CODE_VIEW] }] };
  const STORED_ROW = "99999999-0000-4999-8999-000000000001";
  /** A stored workspace that holds a code view next to a note. */
  const withCodeView = () => ({
    variant: 1,
    version: 3,
    rev: 5,
    focusTabId: "mixed",
    tabs: [{ id: "mixed", label: "Mixed", elements: [note("tip"), { id: "cv", type: "CodeView", title: "Calculator", surfaceId: STORED_ROW }] }],
  });
  const shown = async (on: boolean) => JSON.stringify(await asSchema(editWorkspaceTool(ctx({ variant3Enabled: on })).inputSchema).jsonSchema);

  test("behaviour 1: with the flag off the shown schema has no CodeView element and no html field; with it on both appear", async () => {
    const off = await shown(false);
    expect(off).not.toContain("CodeView");
    expect(off).not.toContain('"html"');
    const on = await shown(true);
    expect(on).toContain("CodeView");
    expect(on).toContain('"html"');
  });

  test("behaviour 2: with the flag off at call time an add_element or add_tab carrying a CodeView is invalid, and nothing is stored", async () => {
    m.codeViews = false;
    const c = ctx({ variant3Enabled: false });
    const addElement = { ops: [{ op: "add_tab", tabId: "t", label: "T", elements: [note("n")] }, { op: "add_element", tabId: "t", element: CODE_VIEW }] };
    for (const input of [addCodeView, addElement]) {
      const out = await runEditWorkspace(c, input, inStep(2));
      expect(out).toMatchObject({ outcome: "invalid", errors: [expect.stringContaining("code views are turned off")] });
    }
    expect(m.stored).toHaveLength(0);
    expect(c.edits.reserved).toBe(0);
  });

  test("behaviour 2, on then off: a turn that started with the flag on is refused when it is off at call time", async () => {
    m.codeViews = false;
    const out = await runEditWorkspace(ctx({ variant3Enabled: true }), addCodeView, inStep(2));
    expect(out).toMatchObject({ outcome: "invalid", errors: [expect.stringContaining("code views are turned off")] });
    expect(m.stored).toHaveLength(0);
  });

  test("behaviour 2, off then on: the shown schema had no CodeView, so a call carrying one is the model's mistake, and the server judges it by the call-time flag (accepted when on)", async () => {
    expect(await shown(false)).not.toContain("CodeView");
    m.codeViews = true;
    const out = await runEditWorkspace(ctx({ variant3Enabled: false }), addCodeView, inStep(2));
    expect(out.outcome).toBe("valid");
    expect(m.commits).toEqual([{ codeViewsEnabled: true, repaired: false }]);
    expect(JSON.stringify(m.stored[0])).toContain("CodeView");
  });

  // Task 4.1: edit_code follows the same flag, shown with the turn's flag and judged by the call-time one.
  const editCode = { ops: [{ op: "edit_code", elementId: "cv", edits: [{ find: "Hello", replace: "Hi" }] }] };
  const storedRow = () => ({ [STORED_ROW]: { payload: { variant: 3, title: "Calculator", html: "<div>Hello</div>" }, gathered: emptyGathered(), mountable: true } });

  test("edit_code is in the shown schema only when the turn started with the flag on", async () => {
    expect(await shown(false)).not.toContain('"edit_code"');
    expect(await shown(true)).toContain('"edit_code"');
  });

  test("edit_code, on then off: a turn that started with the flag on is refused when it is off at call time, and nothing is stored", async () => {
    m.codeViews = false;
    m.head = withCodeView();
    m.codeRows = storedRow();
    const out = await runEditWorkspace(ctx({ variant3Enabled: true }), editCode, inStep(2));
    expect(out).toEqual({ outcome: "invalid", errors: [`ops.0.op: ${CODE_EDIT_OFF_MESSAGE}`], index: workspaceIndex(withCodeView() as never) });
    expect(m.stored).toHaveLength(0);
  });

  test("edit_code, off then on: judged by the call-time flag, and accepted when it is on", async () => {
    m.codeViews = true;
    m.head = withCodeView();
    m.codeRows = storedRow();
    const out = await runEditWorkspace(ctx({ variant3Enabled: false }), editCode, inStep(2));
    expect(out).toMatchObject({ outcome: "valid", rev: 6, receipt: { text: "Updated Mixed", elementIds: ["cv"] } });
    expect(m.commits).toEqual([{ codeViewsEnabled: true, repaired: false }]);
  });

  test("behaviour 6: a workspace holding a CodeView still parses and accepts a set_element on another element with the flag off, leaving the code view untouched", async () => {
    m.codeViews = false;
    m.head = withCodeView();
    const out = await runEditWorkspace(ctx({ variant3Enabled: false }), { ops: [{ op: "set_element", elementId: "tip", set: { text: "Apply early" } }] }, inStep(2));
    expect(out).toMatchObject({ outcome: "valid", rev: 6 });
    const stored = m.stored[0] as { tabs: Array<{ elements: Array<Record<string, unknown>> }> };
    expect(stored.tabs[0].elements).toEqual([
      { id: "tip", type: "Callout", tone: "info", text: "Apply early" },
      { id: "cv", type: "CodeView", title: "Calculator", surfaceId: STORED_ROW },
    ]);
  });

  // Task 3.8 rulings: with the flag off a user can still have a code view renamed, moved or removed (the
  // title is in the workspace payload, not the document); only the allowlist limits set_element.
  describe("with the flag off, on a stored CodeView", () => {
    const run = async (ops: unknown[]) => {
      m.codeViews = false;
      m.head = withCodeView();
      return runEditWorkspace(ctx({ variant3Enabled: false }), { ops }, inStep(2));
    };
    const elementsOf = () => (m.stored[0] as { tabs: Array<{ id: string; elements: Array<{ id: string; title?: string; surfaceId?: string }> }> }).tabs;

    test("remove_element succeeds, and the stored row is not touched (only the workspace row is stored)", async () => {
      const out = await run([{ op: "remove_element", elementId: "cv" }]);
      expect(out.outcome).toBe("valid");
      expect(elementsOf()[0].elements.map((e) => e.id)).toEqual(["tip"]);
      expect(m.stored).toHaveLength(1);
    });

    test("remove_tab of the tab holding it succeeds", async () => {
      m.head = null;
      m.codeViews = false;
      const out = await run([{ op: "add_tab", tabId: "other", label: "Other", elements: [note("o")] }, { op: "remove_tab", tabId: "mixed" }]);
      expect(out.outcome).toBe("valid");
      expect(elementsOf().map((t) => t.id)).toEqual(["other"]);
    });

    test("move_element succeeds", async () => {
      const out = await run([{ op: "move_element", elementId: "cv", after: null }]);
      expect(out.outcome).toBe("valid");
      expect(elementsOf()[0].elements.map((e) => e.id)).toEqual(["cv", "tip"]);
    });

    test("a title-only set_element succeeds and keeps the row id", async () => {
      const out = await run([{ op: "set_element", elementId: "cv", set: { title: "Pay calculator" } }]);
      expect(out.outcome).toBe("valid");
      expect(elementsOf()[0].elements[1]).toEqual({ id: "cv", type: "CodeView", title: "Pay calculator", surfaceId: STORED_ROW });
    });

    test("a set_element of anything but the title is refused by the allowlist", async () => {
      for (const field of ["surfaceId", "html", "type"]) {
        const out = await run([{ op: "set_element", elementId: "cv", set: { [field]: "x" } }]);
        expect(out).toMatchObject({ outcome: "invalid", errors: [expect.stringContaining(`CodeView does not accept ${field}`)] });
      }
      expect(m.stored).toHaveLength(0);
    });
  });

  test("the round trip: edits made with the flag off keep the code view, and with it back on a new code view is accepted beside it", async () => {
    m.head = withCodeView();
    m.codeViews = false;
    await runEditWorkspace(ctx(), { ops: [{ op: "set_element", elementId: "tip", set: { text: "Off edit" } }] }, inStep(2));
    m.codeViews = true;
    const out = await runEditWorkspace(ctx({ variant3Enabled: true }), { ops: [{ op: "add_element", tabId: "mixed", element: CODE_VIEW }] }, inStep(4));
    expect(out.outcome).toBe("valid");
    const types = (m.stored[1] as { tabs: Array<{ elements: Array<{ id: string; type: string }> }> }).tabs[0].elements.map((e) => `${e.id}:${e.type}`);
    expect(types).toEqual(["tip:Callout", "cv:CodeView", "calc:CodeView"]);
  });
});
