// The present tool (plan Task 1.17): a valid variant 1 payload is stored as is; an
// invalid one is stored as the deterministic fallback with outcome fallback; surfaceId
// supersedes only one of the caller's own surfaces in the thread. saveSurface and the
// database are fakes; validation and the fallback are real.
import { beforeEach, describe, expect, test, vi } from "vitest";

const m = vi.hoisted(() => ({
  saveSurface: vi.fn(async () => "99999999-9999-4999-8999-999999999999"),
  setSurfaceFailure: vi.fn(async () => undefined),
  ownSurfaces: new Set<string>(),
  queries: [] as unknown[][],
}));
vi.mock("@/lib/agent/surfaces/store", () => ({ saveSurface: m.saveSurface, setSurfaceFailure: m.setSurfaceFailure }));
vi.mock("@/lib/db", () => ({
  withUserSql: vi.fn(async (_u: string, fn: (tx: unknown) => unknown) =>
    fn((_s: TemplateStringsArray, ...values: unknown[]) => {
      m.queries.push(values);
      const id = String(values[0]);
      return Promise.resolve(m.ownSurfaces.has(id) ? [{ id }] : []);
    }),
  ),
}));

import type { ToolCtx } from "@/lib/agent/tools";
import { buildTools } from "@/lib/agent/tools";
import { assertNoUserIdInput } from "@/lib/agent/tools/assertNoUserIdInput";
import {
  finishPendingRepair,
  PRESENT_GRAMMAR,
  presentDescription,
  presentJsonSchema,
  presentSchemaFor,
  presentTool,
  presentToolOutput,
  REPAIR_NOT_ATTEMPTED,
  runPresent,
  singlePresentDescription,
  VIEW_LIMIT_ERROR,
} from "@/lib/agent/tools/present";
import { AGENT_LIMITS } from "@/lib/agent/config";
import { ReactiveSurfacePayloadSchema } from "@/lib/agent/surfaces/native/schema";
import { fallbackSurface } from "@/lib/agent/surfaces/v1/fallback";
import { gatheredFixture, JOB_A } from "@/lib/agent/surfaces/v1/testFixtures";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const THREAD = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";
const OLD = "33333333-3333-4333-8333-333333333333";
const NEW = "99999999-9999-4999-8999-999999999999";

function ctx(extra: Partial<ToolCtx> = {}): ToolCtx {
  return {
    userId: USER, email: "me@example.test", threadId: THREAD, runId: RUN, variant: 1, unattended: false,
    gathered: gatheredFixture(), repairsLeft: { n: 1 }, views: { used: 0 }, edits: { reserved: 0, invalid: 0, invalidStep: null }, documentsRead: { n: 0 }, fromView: false, ...extra,
  };
}

type SaveArgs = Record<string, unknown>;
const saved = (): SaveArgs => (m.saveSurface.mock.calls.at(-1) as unknown as [unknown, SaveArgs])[1];

beforeEach(() => {
  vi.clearAllMocks();
  m.ownSurfaces = new Set();
  m.queries = [];
});

describe("present", () => {
  test("a valid variant 1 payload is stored as is, with the turn's gathered data and the fallback beside it", async () => {
    const c = ctx();
    const payload = { variant: 1, title: "Top match", blocks: [{ type: "JobCard", jobId: JOB_A }] };
    expect(await runPresent(c, { payload })).toEqual({ surfaceId: NEW, variant: 1, outcome: "valid", payload });
    expect(saved()).toMatchObject({
      threadId: THREAD, runId: RUN, variant: 1, payload, outcome: "valid", supersedes: null, rerenderOf: null,
      gathered: c.gathered, fallbackPayload: fallbackSurface(c.gathered, "Top match"), model: null,
    });
    expect(m.queries).toEqual([]);
  });

  test("an invalid variant 1 payload is stored as the fallback with outcome fallback", async () => {
    const c = ctx();
    const payload = { variant: 1, title: "Picks", blocks: [{ type: "Html", html: "<b>x</b>" }, { type: "JobCard", jobId: "x:y:404" }] };
    const out = await runPresent(c, { payload });
    const expected = fallbackSurface(c.gathered, "Picks");
    expect(out).toMatchObject({ surfaceId: NEW, variant: 1, outcome: "fallback", payload: expected });
    expect(out.errors?.length).toBeGreaterThan(0);
    expect(out.errors?.length).toBeLessThanOrEqual(10);
    expect(saved()).toMatchObject({ payload: expected, fallbackPayload: expected, outcome: "fallback" });
    // Not even an object: still the fallback, never a thrown error.
    expect(await runPresent(c, { payload: "just text" })).toMatchObject({ outcome: "fallback", payload: fallbackSurface(c.gathered) });
  });

  test("present with surfaceId stores a new row that supersedes the old one", async () => {
    m.ownSurfaces.add(OLD);
    const payload = { variant: 1, blocks: [{ type: "JobCard", jobId: JOB_A }] };
    expect(await runPresent(ctx(), { surfaceId: OLD, payload })).toMatchObject({ surfaceId: NEW, outcome: "valid" });
    expect(saved()).toMatchObject({ supersedes: OLD });
    expect(m.queries).toEqual([[OLD, USER, THREAD]]);
    // An id that is not one of the caller's surfaces in this thread, or not a uuid, is ignored.
    await runPresent(ctx(), { surfaceId: "44444444-4444-4444-8444-444444444444", payload });
    expect(saved()).toMatchObject({ supersedes: null });
    await runPresent(ctx(), { surfaceId: "not-a-uuid", payload });
    expect(saved()).toMatchObject({ supersedes: null });
    expect(m.queries).toHaveLength(2);
  });

  test("a surface needs a thread", async () => {
    await expect(runPresent(ctx({ threadId: null, variant: 2 }), { payload: {} })).rejects.toThrow(/thread/);
    await expect(runPresent(ctx({ threadId: null }), { payload: {} })).rejects.toThrow(/thread/);
    expect(m.saveSurface).not.toHaveBeenCalled();
  });

  test("the tool's own validation lets any object through to execute", async () => {
    const t = presentTool(ctx());
    expect(typeof t.execute).toBe("function");
    const schema = t.inputSchema as unknown as { validate?: (v: unknown) => Promise<{ success: boolean }> | { success: boolean } };
    expect(schema.validate).toBeDefined();
    expect((await schema.validate!({ payload: { variant: 9 } })).success).toBe(true);
    expect((await schema.validate!("text")).success).toBe(false);
    await expect(assertNoUserIdInput({ present: t })).resolves.toBeUndefined();
  });

  test("the tool tells the model what to do with an invalid outcome", () => {
    expect(presentTool(ctx()).description).toMatch(/outcome is invalid/);
  });

  test("L1: the input schema is draft 7, with no prefixItems and no other $schema", async () => {
    const t = presentTool(ctx());
    const schema = await (t.inputSchema as unknown as { jsonSchema: unknown | PromiseLike<unknown> }).jsonSchema;
    const text = JSON.stringify(schema);
    expect(text).not.toContain("prefixItems");
    const dialects = [...text.matchAll(/"\$schema":"([^"]*)"/g)].map((x) => x[1]);
    for (const d of dialects) expect(d).toBe("http://json-schema.org/draft-07/schema#");
    // TradeoffMatrix jobIds array is valid in draft 7 and draft 2020-12 (no tuple items).
    const sections = (schema as { properties: { payload: { properties: { sections: { items: { oneOf: unknown[] } } } } } })
      .properties.payload.properties.sections.items.oneOf;
    const matrix = sections.find((b) => JSON.stringify(b).includes('"const":"TradeoffMatrix"')) as {
      properties: { jobIds: { items: unknown; additionalItems?: unknown; minItems: number; maxItems: number } };
    };
    expect(Array.isArray(matrix.properties.jobIds.items)).toBe(false);
    expect(matrix.properties.jobIds.additionalItems).toBeUndefined();
    expect(matrix.properties.jobIds).toMatchObject({ type: "array", minItems: 2, maxItems: 8 });
  });

  // Anthropic refused the whole call with "tools.21.custom.input_schema: JSON schema is
  // invalid. It must match JSON Schema draft 2020-12" while present sent draft 7 tuples.
  test.each([1, 2, 3] as const)("variant %i: no tool schema uses a draft 7 tuple (list items or additionalItems)", async (variant) => {
    // Code views on, so edit_workspace shows its widest schema (Task 3.6).
    const tools = buildTools(ctx({ variant, variant3Enabled: true }));
    const offenders: string[] = [];
    const visit = (node: unknown, path: string): void => {
      if (Array.isArray(node)) return node.forEach((n, i) => visit(n, `${path}/${i}`));
      if (node === null || typeof node !== "object") return;
      const o = node as Record<string, unknown>;
      if (Array.isArray(o.items) || "additionalItems" in o) offenders.push(path);
      for (const [k, v] of Object.entries(o)) visit(v, `${path}/${k}`);
    };
    for (const [name, t] of Object.entries(tools)) {
      visit(await (t.inputSchema as unknown as { jsonSchema: unknown | PromiseLike<unknown> }).jsonSchema, name);
    }
    expect(Object.keys(tools)).toContain("edit_workspace");
    expect(offenders).toEqual([]);
  });
});

// The variant switcher (plan Task 2.8): the present tool's grammar is the turn's variant.
describe("present's schema per variant", () => {
  async function schemaOf(variant: 1 | 2 | 3) {
    const t = presentTool(ctx({ variant }));
    return {
      description: t.description ?? "",
      schema: (await (t.inputSchema as unknown as { jsonSchema: unknown | PromiseLike<unknown> }).jsonSchema) as {
        properties: { payload: { properties: Record<string, unknown> } };
        definitions?: Record<string, unknown>;
      },
    };
  }

  test("each variant's present tool has its own schema and description, and building one leaves another unchanged", async () => {
    // The tool is built from ctx.variant. That the loop reads the variant once per turn is
    // lib/agent/loop.test.ts ("the thread's variant").
    const one = await schemaOf(1);
    const two = await schemaOf(2);
    const three = await schemaOf(3);
    expect(Object.keys(one.schema.properties.payload.properties).sort()).toEqual(["displayMode", "sections", "state", "title", "variant", "version"]);
    expect(Object.keys(two.schema.properties.payload.properties).sort()).toEqual(["root", "title", "variant"]);
    expect(Object.keys(three.schema.properties.payload.properties).sort()).toEqual(["displayMode", "hostActions", "html", "title", "variant"]);
    expect(JSON.stringify((await schemaOf(1)).schema)).toBe(JSON.stringify(one.schema));
    expect(one.description).toMatch(/Reactive Native surface/);
    expect(two.description).toMatch(/tree of layout/);
    expect(three.description).toMatch(/sandboxed frame/);
    for (const d of [one, two, three]) expect(d.description).toMatch(/outcome is invalid/);
  });

  test("the recursive variant 2 schema's references resolve at the tool schema's root", async () => {
    const { schema } = await schemaOf(2);
    const text = JSON.stringify(schema);
    const refs = [...text.matchAll(/"\$ref":"#\/definitions\/([^"]+)"/g)].map((x) => x[1]);
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) expect(schema.definitions?.[ref], ref).toBeDefined();
    expect(JSON.stringify(schema.properties.payload)).not.toContain('"definitions"');
    expect(text).not.toContain('"$schema"');
    expect(text).not.toContain("prefixItems");
  });
});

// Variant 2 (plan Task 2.3): one repair attempt with the errors fed back, then the
// variant 1 fallback (spec 7.1 "On failure").
describe("present, variant 2", () => {
  const tree = (title = "Side by side") => ({
    variant: 2,
    title,
    root: { type: "Stack", gap: "2", children: [{ type: "JobTitle", jobId: JOB_A }, { type: "FitScore", jobId: JOB_A }] },
  });
  const broken = { variant: 2, root: { type: "Stack", gap: "2", children: [{ type: "JobTitle", jobId: "x:y:404" }, { type: "Html", html: "x" }] } };

  test("first invalid payload returns the errors to the model and stores nothing", async () => {
    const c = ctx({ variant: 2 });
    const out = await runPresent(c, { payload: broken });
    expect(out).toEqual({ variant: 2, outcome: "invalid", errors: expect.any(Array) });
    expect(out.errors?.length).toBeGreaterThan(0);
    expect(out.errors?.length).toBeLessThanOrEqual(10);
    for (const e of out.errors ?? []) expect(e.length).toBeLessThan(200);
    expect("surfaceId" in out).toBe(false);
    expect(c.repairsLeft.n).toBe(0);
    expect(m.saveSurface).not.toHaveBeenCalled();
    expect(m.setSurfaceFailure).not.toHaveBeenCalled();
    expect(m.queries).toEqual([]);
    // A variant 1 payload in a variant 2 thread is invalid too, with the reason spelled out.
    const v1 = await runPresent(ctx({ variant: 2 }), { payload: { variant: 1, blocks: [{ type: "JobCard", jobId: JOB_A }] } });
    expect(v1).toMatchObject({ outcome: "invalid" });
    expect(v1.errors).toContain('payload: Unrecognized key: "blocks"');
  });

  test("a valid second payload is stored with outcome repaired", async () => {
    const c = ctx({ variant: 2 });
    await runPresent(c, { payload: broken });
    const payload = tree();
    expect(await runPresent(c, { payload })).toEqual({ surfaceId: NEW, variant: 2, outcome: "repaired", payload });
    expect(m.saveSurface).toHaveBeenCalledTimes(1);
    expect(saved()).toMatchObject({
      threadId: THREAD, runId: RUN, variant: 2, payload, outcome: "repaired", gathered: c.gathered,
      fallbackPayload: fallbackSurface(c.gathered, "Side by side"), supersedes: null, rerenderOf: null,
    });
    expect(m.setSurfaceFailure).not.toHaveBeenCalled();
    // The repair is spent: a later surface in the same turn is plain valid.
    expect(await runPresent(c, { payload: tree("Again") })).toMatchObject({ outcome: "valid" });
  });

  test("a second invalid payload stores the variant 1 fallback with outcome fallback", async () => {
    const c = ctx({ variant: 2 });
    await runPresent(c, { payload: broken });
    const out = await runPresent(c, { payload: { ...broken, title: "Matches" } });
    const expected = fallbackSurface(c.gathered, "Matches");
    expect(out).toMatchObject({ surfaceId: NEW, variant: 2, outcome: "fallback", payload: expected });
    expect(out.errors?.length).toBeGreaterThan(0);
    expect(saved()).toMatchObject({ variant: 2, payload: expected, fallbackPayload: expected, outcome: "fallback" });
    // The reason is recorded as a short code in the same transaction (errors go to the model).
    expect(m.setSurfaceFailure).toHaveBeenCalledTimes(1);
    expect((m.setSurfaceFailure.mock.calls[0] as unknown[]).slice(1)).toEqual([NEW, "invalid_after_repair"]);
    // M1: the very transaction saveSurface got.
    expect((m.setSurfaceFailure.mock.calls[0] as unknown[])[0]).toBe((m.saveSurface.mock.calls[0] as unknown[])[0]);
    expect(c.repairsLeft.attempt?.open).toBe(false);
    // With no repair left from the start, the first invalid payload falls back at once.
    vi.clearAllMocks();
    const none = await runPresent(ctx({ variant: 2, repairsLeft: { n: 0 } }), { payload: broken });
    expect(none).toMatchObject({ outcome: "fallback", payload: fallbackSurface(c.gathered) });
    expect(m.saveSurface).toHaveBeenCalledTimes(1);
  });

  test("a valid first payload stores fallback_payload alongside", async () => {
    const c = ctx({ variant: 2 });
    const payload = tree();
    expect(await runPresent(c, { payload })).toEqual({ surfaceId: NEW, variant: 2, outcome: "valid", payload });
    expect(saved()).toMatchObject({ variant: 2, payload, outcome: "valid", fallbackPayload: fallbackSurface(c.gathered, "Side by side") });
    expect(c.repairsLeft.n).toBe(1);
    expect(m.setSurfaceFailure).not.toHaveBeenCalled();
  });

  test("surfaceId supersedes one of the caller's own surfaces in variant 2 too", async () => {
    m.ownSurfaces.add(OLD);
    await runPresent(ctx({ variant: 2 }), { surfaceId: OLD, payload: tree() });
    expect(saved()).toMatchObject({ supersedes: OLD, variant: 2 });
  });

  test("I1: the repair state lives on the turn's context, one per turn", async () => {
    const turnA = ctx({ variant: 2 });
    const turnB = ctx({ variant: 2 });
    await runPresent(turnA, { payload: { ...broken, title: "Matches" }, surfaceId: OLD });
    expect(turnA.repairsLeft).toEqual({ n: 0, attempt: { variant: 2, step: null, open: true, title: "Matches", surfaceId: OLD, started: expect.any(Number) } });
    // Another turn's context is untouched: its first valid payload is plain valid.
    expect(await runPresent(turnB, { payload: tree() })).toMatchObject({ outcome: "valid" });
    expect(turnB.repairsLeft).toEqual({ n: 1 });
  });

  test("I1: a turn that ends with the repair open stores the fallback once, coded repair_not_attempted", async () => {
    m.ownSurfaces.add(OLD);
    const c = ctx({ variant: 2 });
    await runPresent(c, { surfaceId: OLD, payload: { ...broken, title: "Matches" } });
    expect(m.saveSurface).not.toHaveBeenCalled();
    expect(await finishPendingRepair(c)).toBe(NEW);
    const expected = fallbackSurface(c.gathered, "Matches");
    expect(saved()).toMatchObject({
      threadId: THREAD, runId: RUN, variant: 2, payload: expected, fallbackPayload: expected, outcome: "fallback",
      gathered: c.gathered, supersedes: OLD,
    });
    expect(m.setSurfaceFailure.mock.calls).toEqual([[(m.saveSurface.mock.calls[0] as unknown[])[0], NEW, REPAIR_NOT_ATTEMPTED]]);
    // Once only.
    expect(await finishPendingRepair(c)).toBeNull();
    expect(m.saveSurface).toHaveBeenCalledTimes(1);
  });

  test("I1: nothing is owed at the end after a repair, a fallback, a valid surface or no present at all", async () => {
    const repaired = ctx({ variant: 2 });
    await runPresent(repaired, { payload: broken });
    await runPresent(repaired, { payload: tree() });
    const fellBack = ctx({ variant: 2 });
    await runPresent(fellBack, { payload: broken });
    await runPresent(fellBack, { payload: broken });
    const valid = ctx({ variant: 2 });
    await runPresent(valid, { payload: tree() });
    vi.clearAllMocks();
    for (const c of [repaired, fellBack, valid, ctx({ variant: 2 }), ctx({ variant: 1 })]) {
      expect(await finishPendingRepair(c)).toBeNull();
    }
    expect(m.saveSurface).not.toHaveBeenCalled();
  });

  test("M2: calls from the step that spent the repair are one attempt", async () => {
    const step1 = { messages: [{}, {}] };
    const step2 = { messages: [{}, {}, {}, {}] };
    // Two invalid payloads in one step: both get invalid, nothing is stored.
    const c = ctx({ variant: 2 });
    const [a, b] = await Promise.all([runPresent(c, { payload: broken }, step1), runPresent(c, { payload: broken }, step1)]);
    expect(a).toMatchObject({ outcome: "invalid" });
    expect(b).toMatchObject({ outcome: "invalid" });
    expect(m.saveSurface).not.toHaveBeenCalled();
    expect(c.repairsLeft).toMatchObject({ n: 0, attempt: { step: 2, open: true } });
    // The next step's payload is the repair.
    expect(await runPresent(c, { payload: tree() }, step2)).toMatchObject({ outcome: "repaired" });
    // Invalid then valid in one step: the valid one was not a repair. Since PR 4 it is another
    // view of the turn and leaves the attempt open (spec 08 S4.4): the broken view is still owed.
    const d = ctx({ variant: 2 });
    await runPresent(d, { payload: broken }, step1);
    expect(await runPresent(d, { payload: tree() }, step1)).toMatchObject({ outcome: "valid" });
    expect(await runPresent(d, { payload: broken }, step1)).toMatchObject({ outcome: "invalid" });
    expect(await finishPendingRepair(d)).toBe(NEW);
    // An invalid payload in a later step is the failed repair: the fallback is stored.
    const e = ctx({ variant: 2 });
    await runPresent(e, { payload: broken }, step1);
    expect(await runPresent(e, { payload: broken }, step2)).toMatchObject({ outcome: "fallback" });
    expect((m.setSurfaceFailure.mock.calls.at(-1) as unknown[])[2]).toBe("invalid_after_repair");
  });
});

// Variant 3 (plan Task 2.4, R13): the schema and static checks are its gate, through the
// same one-repair path as variant 2; a fallback is stored as a variant 3 row with the
// variant 1 fallback in payload and fallback_payload and the failure code in the same
// transaction.
describe("present, variant 3", () => {
  const doc = (title = "Top picks") => ({ variant: 3, title, html: "<h1>Picks</h1><script>host.onInit(function () {});</script>" });
  const hostile = { variant: 3, title: "Picks", html: '<form></form><script>fetch("x")</script>' };

  test("a valid document is stored as a variant 3 row with the variant 1 fallback beside it", async () => {
    const c = ctx({ variant: 3 });
    const payload = doc();
    expect(await runPresent(c, { payload })).toEqual({ surfaceId: NEW, variant: 3, outcome: "valid", payload });
    expect(saved()).toMatchObject({
      variant: 3, payload, outcome: "valid", gathered: c.gathered, fallbackPayload: fallbackSurface(c.gathered, "Top picks"),
    });
    expect(m.setSurfaceFailure).not.toHaveBeenCalled();
  });

  test("a document that fails its static checks gets one repair with the errors, then a stored fallback", async () => {
    const c = ctx({ variant: 3 });
    const first = await runPresent(c, { payload: hostile });
    expect(first).toMatchObject({ variant: 3, outcome: "invalid" });
    expect(first.errors).toEqual(expect.arrayContaining(["html: <form> is not allowed", "html: fetch is not allowed"]));
    expect(m.saveSurface).not.toHaveBeenCalled();
    const out = await runPresent(c, { payload: hostile });
    const expected = fallbackSurface(c.gathered, "Picks");
    expect(out).toMatchObject({ surfaceId: NEW, variant: 3, outcome: "fallback", payload: expected });
    expect(saved()).toMatchObject({ variant: 3, payload: expected, fallbackPayload: expected, outcome: "fallback" });
    expect(m.setSurfaceFailure.mock.calls).toEqual([[(m.saveSurface.mock.calls[0] as unknown[])[0], NEW, "invalid_after_repair"]]);
  });

  test("a valid document after the repair is stored with outcome repaired", async () => {
    const c = ctx({ variant: 3 });
    await runPresent(c, { payload: hostile });
    const payload = doc("Fixed");
    expect(await runPresent(c, { payload })).toEqual({ surfaceId: NEW, variant: 3, outcome: "repaired", payload });
    expect(saved()).toMatchObject({ variant: 3, outcome: "repaired", payload });
  });

  test("a variant 3 turn that ends with the repair open stores a variant 3 fallback row", async () => {
    const c = ctx({ variant: 3 });
    await runPresent(c, { payload: hostile });
    expect(await finishPendingRepair(c)).toBe(NEW);
    expect(saved()).toMatchObject({ variant: 3, outcome: "fallback", payload: fallbackSurface(c.gathered, "Picks") });
    expect((m.setSurfaceFailure.mock.calls[0] as unknown[])[2]).toBe(REPAIR_NOT_ATTEMPTED);
  });

  test("a variant 2 tree or a variant 1 payload in a variant 3 thread is invalid", async () => {
    const out = await runPresent(ctx({ variant: 3 }), { payload: { variant: 1, blocks: [{ type: "JobCard", jobId: JOB_A }] } });
    expect(out).toMatchObject({ variant: 3, outcome: "invalid" });
  });
});

// The per-turn cap (spec 08 S4.4, plan D4): a call takes a slot at entry, before any await,
// so parallel calls in one step see each other; a call that stores nothing and opens no
// repair gives its slot back; the repair of an open attempt fills the slot its attempt took.
describe("present, at most 3 views per turn", () => {
  const blocks = (title = "Top match") => ({ variant: 1, title, blocks: [{ type: "JobCard", jobId: JOB_A }] });
  const doc = (title = "Top picks") => ({ variant: 3, title, html: "<h1>Picks</h1><script>host.onInit(function () {});</script>" });
  const hostile = { variant: 3, title: "Picks", html: '<form></form><script>fetch("x")</script>' };
  const step1 = { messages: [{}, {}] };
  const step2 = { messages: [{}, {}, {}, {}] };
  const step3 = { messages: [{}, {}, {}, {}, {}, {}] };

  test("the cap is 3 and the limit error is the spec's sentence", () => {
    expect(AGENT_LIMITS.maxViewsPerTurn).toBe(3);
    expect(VIEW_LIMIT_ERROR).toBe("This turn already has 3 views. Finish the answer in text.");
  });

  test("three stores take three slots; the fourth returns limit and stores nothing", async () => {
    const c = ctx();
    for (const title of ["One", "Two", "Three"]) {
      expect(await runPresent(c, { payload: blocks(title) })).toMatchObject({ outcome: "valid" });
    }
    expect(c.views.used).toBe(3);
    const fourth = await runPresent(c, { payload: blocks("Four") });
    expect(fourth).toEqual({ variant: 1, outcome: "limit", errors: [VIEW_LIMIT_ERROR] });
    expect(c.views.used).toBe(3);
    expect(m.saveSurface).toHaveBeenCalledTimes(3);
  });

  test("three parallel calls plus a fourth in one step: exactly three store", async () => {
    const c = ctx({ variant: 3 });
    const results = await Promise.all(["A", "B", "C", "D"].map((t) => runPresent(c, { payload: doc(t) }, step1)));
    expect(results.map((r) => r.outcome)).toEqual(["valid", "valid", "valid", "limit"]);
    expect(results.filter((r) => r.outcome === "limit")).toHaveLength(1);
    expect(m.saveSurface).toHaveBeenCalledTimes(3);
    expect(c.views.used).toBe(3);
  });

  test("an open repair attempt holds one slot and its repair does not take a second", async () => {
    const c = ctx({ variant: 3 });
    expect(await runPresent(c, { payload: hostile }, step1)).toMatchObject({ outcome: "invalid" });
    expect(c.views.used).toBe(1);
    expect(await runPresent(c, { payload: doc("Fixed") }, step2)).toMatchObject({ outcome: "repaired" });
    expect(c.views.used).toBe(1);
    expect(m.saveSurface).toHaveBeenCalledTimes(1);
    // At the cap, the repair still goes through: it fills the slot its attempt took.
    const full = ctx({ variant: 3 });
    await runPresent(full, { payload: doc("One") }, step1);
    await runPresent(full, { payload: doc("Two") }, step1);
    await runPresent(full, { payload: hostile }, step1);
    expect(full.views.used).toBe(3);
    expect(await runPresent(full, { payload: doc("Fixed") }, step2)).toMatchObject({ outcome: "repaired" });
    expect(full.views.used).toBe(3);
    // Once settled, nothing is held open: the next call is over the cap.
    expect(await runPresent(full, { payload: doc("Four") }, step3)).toMatchObject({ outcome: "limit" });
    expect(m.saveSurface).toHaveBeenCalledTimes(4);
  });

  test("two later-step calls while a repair is open: only the first is the repair", async () => {
    const c = ctx({ variant: 3 });
    await runPresent(c, { payload: doc("One") }, step1);
    await runPresent(c, { payload: doc("Two") }, step1);
    await runPresent(c, { payload: hostile }, step1);
    vi.clearAllMocks();
    const [a, b] = await Promise.all([runPresent(c, { payload: doc("A") }, step2), runPresent(c, { payload: doc("B") }, step2)]);
    expect(a).toMatchObject({ outcome: "repaired" });
    expect(b).toEqual({ variant: 3, outcome: "limit", errors: [VIEW_LIMIT_ERROR] });
    expect(m.saveSurface).toHaveBeenCalledTimes(1);
    expect(c.views.used).toBe(3);
  });

  test("an update takes a slot", async () => {
    m.ownSurfaces.add(OLD);
    const c = ctx();
    expect(await runPresent(c, { surfaceId: OLD, payload: blocks() })).toMatchObject({ outcome: "valid" });
    expect(saved()).toMatchObject({ supersedes: OLD });
    expect(c.views.used).toBe(1);
  });

  test("an invalid same-step call that stores nothing and opens no attempt releases its slot", async () => {
    const c = ctx({ variant: 3 });
    expect(await runPresent(c, { payload: hostile }, step1)).toMatchObject({ outcome: "invalid" });
    expect(c.views.used).toBe(1);
    expect(await runPresent(c, { payload: hostile }, step1)).toMatchObject({ outcome: "invalid" });
    expect(c.views.used).toBe(1);
    // In parallel too: the call that opened the attempt keeps its slot, the other gives it back.
    const p = ctx({ variant: 3 });
    await Promise.all([runPresent(p, { payload: hostile }, step1), runPresent(p, { payload: hostile }, step1)]);
    expect(p.views.used).toBe(1);
    expect(m.saveSurface).not.toHaveBeenCalled();
  });

  test("after the repair is spent, an invalid v3 payload stores the v1 fallback at once and takes a slot", async () => {
    const c = ctx({ variant: 3 });
    await runPresent(c, { payload: hostile }, step1);
    await runPresent(c, { payload: doc("Fixed") }, step2);
    expect(c.views.used).toBe(1);
    const out = await runPresent(c, { payload: hostile }, step3);
    expect(out).toMatchObject({ surfaceId: NEW, variant: 3, outcome: "fallback", payload: fallbackSurface(c.gathered, "Picks") });
    expect(c.views.used).toBe(2);
    expect(m.saveSurface).toHaveBeenCalledTimes(2);
  });

  // Fix round 1 (review I1): a valid view in the step that opened the attempt is another
  // view, not the repair; it must not close the attempt, or the repair loses its slot.
  test("(a) [invalid A, valid B] in one step, then A's repair: repaired, 2 rows, 2 slots", async () => {
    const c = ctx({ variant: 3 });
    expect(await runPresent(c, { payload: hostile }, step1)).toMatchObject({ outcome: "invalid" });
    expect(await runPresent(c, { payload: doc("B") }, step1)).toMatchObject({ outcome: "valid" });
    expect(c.repairsLeft.attempt?.open).toBe(true);
    expect(await runPresent(c, { payload: doc("A fixed") }, step2)).toMatchObject({ outcome: "repaired" });
    expect(m.saveSurface).toHaveBeenCalledTimes(2);
    expect(c.views.used).toBe(2);
    expect(await finishPendingRepair(c)).toBeNull();
  });

  test("(b) [invalid A, valid B, valid C] in parallel in one step, then A's repair goes through at the cap", async () => {
    const c = ctx({ variant: 3 });
    const first = await Promise.all([
      runPresent(c, { payload: hostile }, step1),
      runPresent(c, { payload: doc("B") }, step1),
      runPresent(c, { payload: doc("C") }, step1),
    ]);
    expect(first.map((r) => r.outcome)).toEqual(["invalid", "valid", "valid"]);
    expect(c.views.used).toBe(3);
    expect(await runPresent(c, { payload: doc("A fixed") }, step2)).toMatchObject({ outcome: "repaired" });
    expect(m.saveSurface).toHaveBeenCalledTimes(3);
    expect(c.views.used).toBe(3);
    expect(await runPresent(c, { payload: doc("D") }, step3)).toMatchObject({ outcome: "limit" });
    expect(m.saveSurface).toHaveBeenCalledTimes(3);
  });

  test("(c) [invalid A, valid B] in one step and no repair: the turn's end stores A's fallback", async () => {
    const c = ctx({ variant: 3 });
    await runPresent(c, { payload: hostile }, step1);
    await runPresent(c, { payload: doc("B") }, step1);
    expect(await finishPendingRepair(c)).toBe(NEW);
    expect(saved()).toMatchObject({ variant: 3, outcome: "fallback", payload: fallbackSurface(c.gathered, "Picks") });
    expect((m.setSurfaceFailure.mock.calls.at(-1) as unknown[])[2]).toBe(REPAIR_NOT_ATTEMPTED);
    expect(m.saveSurface).toHaveBeenCalledTimes(2);
    expect(c.views.used).toBe(2);
  });

  test("a repair whose store fails after it closed the attempt frees the attempt's slot; the cap still holds", async () => {
    const c = ctx({ variant: 3 });
    await runPresent(c, { payload: doc("One") }, step1);
    await runPresent(c, { payload: doc("Two") }, step1);
    await runPresent(c, { payload: hostile }, step1);
    expect(c.views.used).toBe(3);
    m.saveSurface.mockRejectedValueOnce(new Error("db down"));
    await expect(runPresent(c, { payload: doc("Fixed") }, step2)).rejects.toThrow(/db down/);
    // Nothing was stored for the attempt and it is settled (no fallback is owed), so its slot is free.
    expect(c.repairsLeft.attempt?.open).toBe(false);
    expect(c.views.used).toBe(2);
    expect(await finishPendingRepair(c)).toBeNull();
    // One more view fits, then the cap: never more stored rows than 3.
    expect(await runPresent(c, { payload: doc("Three") }, step3)).toMatchObject({ outcome: "valid" });
    expect(await runPresent(c, { payload: doc("Four") }, step3)).toMatchObject({ outcome: "limit" });
    expect(c.views.used).toBe(3);
    // Four store calls: "One", "Two" and "Three" stored, the repair's rejected.
    expect(m.saveSurface).toHaveBeenCalledTimes(4);
  });

  test("a repair that throws while the attempt is still open releases its claim", async () => {
    const c = ctx({ variant: 3 });
    await runPresent(c, { payload: hostile }, step1);
    expect(c.views.used).toBe(1);
    // A payload whose read throws: validation rejects before the attempt is settled.
    const exploding = Object.defineProperty({}, "variant", { enumerable: true, get: () => { throw new Error("boom"); } });
    await expect(runPresent(c, { payload: exploding }, step2)).rejects.toThrow(/boom/);
    expect(c.repairsLeft.attempt?.open).toBe(true);
    expect(c.views.used).toBe(1);
    // The claim is released: the next later-step call is the repair and takes no new slot.
    expect(await runPresent(c, { payload: doc("Fixed") }, step3)).toMatchObject({ outcome: "repaired" });
    expect(c.views.used).toBe(1);
    expect(m.saveSurface).toHaveBeenCalledTimes(1);
  });

  test("a call whose store throws gives its slot back", async () => {
    const c = ctx();
    m.saveSurface.mockRejectedValueOnce(new Error("db down"));
    await expect(runPresent(c, { payload: blocks() })).rejects.toThrow(/db down/);
    expect(c.views.used).toBe(0);
  });
});

// The tool output (spec 08 S4.4, plan D5): the model gets { surfaceId, variant, outcome,
// errors? } and never the payload it just sent; runPresent's callers still get it.
describe("present's tool output", () => {
  const payload = { variant: 1, title: "Top match", blocks: [{ type: "JobCard", jobId: JOB_A }] };

  test("presentToolOutput of a stored result has surfaceId, variant and outcome and no payload", async () => {
    const stored = await runPresent(ctx(), { payload });
    expect(stored).toMatchObject({ payload });
    const out = presentToolOutput(stored);
    expect(out).toEqual({ surfaceId: NEW, variant: 1, outcome: "valid" });
    expect("payload" in out).toBe(false);
    // A fallback keeps its errors.
    const fellBack = presentToolOutput(await runPresent(ctx(), { payload: "just text" }));
    expect(fellBack).toEqual({ surfaceId: NEW, variant: 1, outcome: "fallback", errors: expect.any(Array) });
    expect("payload" in fellBack).toBe(false);
  });

  test("an invalid or limit result is passed on as it is", () => {
    expect(presentToolOutput({ variant: 2, outcome: "invalid", errors: ["x"] })).toEqual({ variant: 2, outcome: "invalid", errors: ["x"] });
    expect(presentToolOutput({ variant: 3, outcome: "limit", errors: [VIEW_LIMIT_ERROR] })).toEqual({ variant: 3, outcome: "limit", errors: [VIEW_LIMIT_ERROR] });
  });

  test("the tool built by presentTool(ctx) resolves execute without payload", async () => {
    const c = ctx();
    const t = presentTool(c);
    const out: unknown = await t.execute!({ payload }, { toolCallId: "p1", messages: [] } as never);
    expect(out).toEqual({ surfaceId: NEW, variant: 1, outcome: "valid" });
    expect(m.saveSurface).toHaveBeenCalledTimes(1);
    expect(saved()).toMatchObject({ payload });
    expect(c.views.used).toBe(1);
  });
});

// PR 4 (spec 08 S4.4): the tool description tells the model about the cap and the limit outcome.
test.each([1, 2, 3] as const)("variant %i: present's description allows up to 3 views and explains outcome limit", (variant) => {
  const description = presentTool(ctx({ variant })).description ?? "";
  expect(description).toContain(
    "You may show up to 3 views in one turn, each where it belongs in your answer. A result with " +
    "outcome limit means the turn has its 3 views: do not call present again.",
  );
  expect(description).toContain("You may show up to 3 views in one turn");
  expect(description).toContain("outcome limit");
});

// Spec 09: reactive native v2 grammar for variant 1 and bespoke visual grammar for variant 3.
describe("the model's present schema leaves questions and memo proposals to the chat cards (Task 1.7)", () => {
  const intake = {
    variant: 1,
    version: 2,
    sections: [{ type: "IntakeForm", questions: [{ id: "q1", label: "Where?", kind: "text" }] }],
  };
  const memo = { variant: 1, version: 2, sections: [{ type: "MemoProposal", proposalId: "55555555-5555-4555-8555-555555555555" }] };
  test("presentSchemaFor(1) rejects IntakeForm and MemoProposal; the storage schema still accepts them", () => {
    for (const payload of [intake, memo]) {
      expect(presentSchemaFor(1).safeParse(payload).success).toBe(false);
      expect(ReactiveSurfacePayloadSchema.safeParse(payload).success).toBe(true);
    }
    expect(presentSchemaFor(1).safeParse({ variant: 1, version: 2, sections: [{ type: "Callout", tone: "info", text: "hi" }] }).success).toBe(true);
  });
  test("the JSON schema shown to the model names neither section", () => {
    const json = JSON.stringify(presentJsonSchema(1));
    expect(json).not.toContain("IntakeForm");
    expect(json).not.toContain("MemoProposal");
  });
});

describe("PRESENT_GRAMMAR (Spec 09)", () => {
  test("variant 1 describes reactive native sections, variant 3 describes bespoke visual, variant 2 is unchanged", () => {
    expect(PRESENT_GRAMMAR[3]).toContain("bespoke interactive visual");
    expect(presentDescription(3)).toContain("bespoke interactive visual");
    expect(singlePresentDescription(3)).toContain("bespoke interactive visual");
    expect(PRESENT_GRAMMAR[1]).toContain("Reactive Native surface");
    expect(PRESENT_GRAMMAR[1]).toContain("TradeoffMatrix");
    expect(PRESENT_GRAMMAR[2]).toBe(
      "Show the user a surface: a tree of layout, content, input and bound nodes styled only by token enums. Bound " +
        "nodes name jobs your tools returned this turn and binds point into the data read this turn; the app fills in " +
        "the values.",
    );
  });
});
