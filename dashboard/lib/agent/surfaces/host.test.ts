// The agent page's surface host reader (plan Task 1.20, review item M6): the total parse
// with its fallbacks, chain grouping by supersedes, and the row reads keyed by the payload.
import { beforeEach, expect, test, vi } from "vitest";

const db = vi.hoisted(() => ({
  queue: [] as unknown[][],
  calls: [] as { text: string; values: unknown[] }[],
}));
const tx = (strings: TemplateStringsArray, ...values: unknown[]) => {
  db.calls.push({ text: strings.join("?"), values });
  return Promise.resolve(db.queue.shift() ?? []);
};
vi.mock("@/lib/db", () => ({
  withUserSql: vi.fn(async (_userId: string, fn: (t: unknown) => Promise<unknown>) => fn(tx)),
}));
vi.mock("@/lib/catalogClock", () => ({ catalogNow: vi.fn(async () => ({ now: new Date("2026-11-20T00:00:00Z"), frozen: true })) }));
vi.mock("@/lib/workspaces/memo", () => ({ getMemo: vi.fn() }));
// The live loader (Task 2.2) has its own tests; here it records each call and returns what
// the test sets, so the host's wiring of the projection is what is checked.
const live = vi.hoisted(() => ({
  calls: [] as unknown[][],
  next: null as null | ((bindings: unknown[]) => unknown[]),
}));
vi.mock("@/lib/agent/workspace/liveData", () => ({
  loadLiveData: vi.fn(async (_userId: string, bindings: unknown[]) => {
    live.calls.push(bindings);
    if (live.next) return live.next(bindings);
    return bindings.map(() => ({ gathered: emptyGathered(), missingJobIds: [], failedMetricRefs: [], shrunkLists: [] }));
  }),
}));

import { emptyGathered } from "@/lib/agent/gathered";
import { fallbackSurface } from "@/lib/agent/surfaces/v1/fallback";
import { gatheredFixture, JOB_A } from "@/lib/agent/surfaces/v1/testFixtures";
import type { StoredSurface } from "@/lib/agent/surfaces/store";
import { groupChains, loadBlockRows, loadHostSurface, loadThreadSurfaces, parseStoredSurface } from "@/lib/agent/surfaces/host";
import { bindingsOfGathered } from "@/lib/agent/workspace/liveBindings";
import { everyNodePayload } from "@/lib/agent/surfaces/v2/testFixtures";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const THREAD = "22222222-2222-4222-8222-222222222222";
const GOOD = { variant: 1, blocks: [{ type: "Callout", tone: "info", text: "Two jobs match." }] };
const STORED_FALLBACK = { variant: 1, blocks: [{ type: "Callout", tone: "warning", text: "Stored fallback." }] };

function stored(id: string, extra: Partial<StoredSurface> = {}): StoredSurface {
  return {
    id,
    threadId: THREAD,
    runId: null,
    variant: 1,
    payload: GOOD,
    fallbackPayload: null,
    gathered: gatheredFixture() as unknown as Record<string, unknown>,
    outcome: "valid",
    failure: null,
    supersedes: null,
    rerenderOf: null,
    model: null,
    latencyMs: null,
    createdAt: "2026-11-25T10:00:00.000Z",
    ...extra,
  };
}

beforeEach(() => {
  db.queue = [];
  db.calls = [];
  live.calls = [];
  live.next = null;
});

test("a stored payload that parses renders as is", () => {
  const out = parseStoredSurface(stored("s1"));
  expect(out.degraded).toBe(false);
  expect(out.payload).toEqual(GOOD);
});

test("a payload that does not parse falls back to the stored fallback, else one built from gathered", () => {
  const bad = { variant: 1, blocks: [{ type: "Script", src: "x" }] };
  const withStored = parseStoredSurface(stored("s1", { payload: bad, fallbackPayload: STORED_FALLBACK }));
  expect(withStored).toMatchObject({ degraded: true, payload: STORED_FALLBACK });
  const built = parseStoredSurface(stored("s1", { payload: bad, fallbackPayload: { nope: true } }));
  expect(built.degraded).toBe(true);
  expect(built.payload).toEqual(fallbackSurface(gatheredFixture()));
});

test("gathered data that does not parse renders the empty fallback, never the stored payload", () => {
  const out = parseStoredSurface(stored("s1", { gathered: { jobs: "not a list" } }));
  expect(out.degraded).toBe(true);
  expect(out.gathered).toEqual(emptyGathered());
  expect(out.payload).toEqual(fallbackSurface(emptyGathered()));
});

// Task 2.8: the renderer follows the row's recorded variant (R13) and the mount gate (R15).
const V3_HTML = '<div id="list"></div><script>host.onInit(function (data, theme) { void data; void theme; });</script>';
const V3_PAYLOAD = { variant: 3, title: "Picks", html: V3_HTML };
const ON = { variant3Enabled: true };
const OFF = { variant3Enabled: false };

test("the renderer follows the row's own recorded variant: a variant 1 row shows blocks, a variant 2 row its tree", () => {
  // parseStoredSurface takes no thread variant, so a thread switched later cannot change
  // how an older row renders.
  expect(parseStoredSurface(stored("s1"), ON).view).toEqual({ kind: "blocks" });
  const tree = parseStoredSurface(stored("s2", { variant: 2, payload: everyNodePayload() as unknown as Record<string, unknown>, fallbackPayload: STORED_FALLBACK }), OFF);
  expect(tree).toMatchObject({ view: { kind: "tree", tree: everyNodePayload() }, payload: STORED_FALLBACK, degraded: false });
});

test("a variant 2 row whose payload is not a valid tree today renders its variant 1 fallback (R13)", () => {
  // R13: a fallen-back row keeps variant 2 with the variant 1 fallback in payload and fallback_payload.
  const fallenBack = parseStoredSurface(stored("s1", { variant: 2, payload: STORED_FALLBACK, fallbackPayload: STORED_FALLBACK, outcome: "fallback" }));
  expect(fallenBack).toMatchObject({ view: { kind: "blocks" }, payload: STORED_FALLBACK });
  // A tree that binds a job the gathered data does not hold fails the full validator at read time.
  const unbound = { variant: 2, title: "x", root: { type: "Stack", gap: "3", children: [{ type: "JobRow", bind: "/jobs/nope" }] } };
  expect(parseStoredSurface(stored("s1", { variant: 2, payload: unbound, fallbackPayload: STORED_FALLBACK })).view).toEqual({ kind: "blocks" });
});

test("a variant 3 row mounts the sandbox only with the switch on and canMountSandbox passing (R15)", () => {
  const row = stored("s3", { variant: 3, payload: V3_PAYLOAD, fallbackPayload: STORED_FALLBACK });
  expect(parseStoredSurface(row, ON)).toMatchObject({ view: { kind: "sandbox", document: V3_PAYLOAD }, payload: STORED_FALLBACK, degraded: false });
  // Switched off: the stored fallback, never a frame. The default options are off too.
  expect(parseStoredSurface(row, OFF)).toMatchObject({ view: { kind: "blocks" }, payload: STORED_FALLBACK, degraded: false });
  expect(parseStoredSurface(row).view).toEqual({ kind: "blocks" });
});

test("a variant 3 row that failed, fell back, or no longer validates renders its fallback (R13, R15)", () => {
  const base = { variant: 3 as const, payload: V3_PAYLOAD, fallbackPayload: STORED_FALLBACK };
  for (const extra of [
    { failure: "no_handshake" },
    { outcome: "fallback" as const, payload: STORED_FALLBACK },
    { payload: { variant: 3, title: "Picks", html: "<script>fetch('x')</script>" } },
    { payload: { variant: 3, title: "Picks", html: '<a href="x">x</a>' } },
  ]) {
    const out = parseStoredSurface(stored("s3", { ...base, ...extra }), ON);
    expect(out.view, JSON.stringify(extra)).toEqual({ kind: "blocks" });
    expect(out.payload).toEqual(STORED_FALLBACK);
  }
});

test("a variant 3 row mounts only when its stored fallback parses as variant 1 (stricter than canMountSandbox)", () => {
  const out = parseStoredSurface(stored("s3", { variant: 3, payload: V3_PAYLOAD, fallbackPayload: { variant: 1, blocks: "x" } }), ON);
  expect(out.view).toEqual({ kind: "blocks" });
  expect(out.payload).toEqual(fallbackSurface(gatheredFixture()));
});

test("updates join their chain, the chain shows its latest row, and chains sort by that row", () => {
  const rows = [
    stored("a", { createdAt: "2026-11-25T10:00:00.000Z" }),
    stored("b", { createdAt: "2026-11-25T10:01:00.000Z" }),
    stored("a2", { supersedes: "a", createdAt: "2026-11-25T10:02:00.000Z" }),
    stored("x", { supersedes: "missing", createdAt: "2026-11-25T10:03:00.000Z" }),
    stored("a2", { createdAt: "2026-11-25T10:04:00.000Z" }),
  ];
  const chains = groupChains(rows);
  expect(chains.map((c) => [c.chainId, c.memberIds, c.latest.id])).toEqual([
    ["b", ["b"], "b"],
    ["a", ["a", "a2"], "a2"],
    ["x", ["x"], "x"],
  ]);
});

test("a re-render joins its original's chain as a version and does not move the chain (Task 2.9)", () => {
  const rows = [
    stored("a", { createdAt: "2026-11-25T10:00:00.000Z" }),
    stored("b", { createdAt: "2026-11-25T10:01:00.000Z" }),
    stored("ra", { variant: 2, rerenderOf: "a", createdAt: "2026-11-25T10:02:00.000Z" }),
    stored("a2", { supersedes: "a", createdAt: "2026-11-25T10:03:00.000Z" }),
    stored("ra2", { rerenderOf: "a2", createdAt: "2026-11-25T10:04:00.000Z" }),
    stored("rx", { rerenderOf: "missing", createdAt: "2026-11-25T10:05:00.000Z" }),
  ];
  const chains = groupChains(rows);
  expect(chains.map((c) => [c.chainId, c.memberIds, c.latest.id, c.rerenders.map((r) => r.id)])).toEqual([
    ["b", ["b"], "b", []],
    ["a", ["a", "ra", "a2", "ra2"], "a2", ["ra", "ra2"]],
    // A re-render whose original is not in the thread stands alone rather than vanishing.
    ["rx", ["rx"], "rx", []],
  ]);
});

test("rows are read only for the ids the payload names", async () => {
  expect(await loadBlockRows(USER, GOOD as never)).toEqual({});
  expect(db.calls).toHaveLength(0);

  const prep = { variant: 1, blocks: [{ type: "PrepChecklist", jobId: JOB_A }, { type: "StaleList", rows: [] }] };
  db.queue = [[], []];
  const rows = await loadBlockRows(USER, prep as never);
  expect(rows.now).toBe("2026-11-20T00:00:00.000Z");
  expect(rows.packages).toEqual({});
  const pkgQuery = db.calls.find((c) => c.text.includes("application_packages"));
  expect(pkgQuery?.values).toContainEqual([JOB_A]);
  expect(pkgQuery?.values).toContain(USER);
});

// PR 2 Task 2.1: the host type carries the row's outcome, so the page can caption a
// variant 2 or 3 row that was stored as its fallback.
test("the host surface carries the row's stored outcome", async () => {
  const id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  db.queue = [[{
    id,
    thread_id: THREAD,
    run_id: null,
    variant: 2,
    payload: STORED_FALLBACK,
    fallback_payload: STORED_FALLBACK,
    gathered: gatheredFixture(),
    outcome: "fallback",
    failure: null,
    supersedes: null,
    rerender_of: null,
    model: null,
    latency_ms: null,
    created_at: new Date("2026-11-25T10:00:00.000Z"),
  }]];
  const host = await loadHostSurface(USER, THREAD, id, OFF);
  expect(host?.outcome).toBe("fallback");
  expect(host?.variant).toBe(2);
});

/** A database row of agent_surfaces, as getSurface and listLegacyChainRows read it. */
function dbRow(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    thread_id: THREAD,
    run_id: null,
    variant: 1,
    payload: GOOD,
    fallback_payload: null,
    gathered: gatheredFixture(),
    outcome: "valid",
    failure: null,
    supersedes: null,
    rerender_of: null,
    model: null,
    latency_ms: null,
    created_at: new Date("2026-11-25T10:00:00.000Z"),
    ...extra,
  };
}

// Task 2.3: views draw from live data. The stored record names what to read; the values shown
// are the loader's.
test("a surface shows the live projection with its gone, failed and stale rows, never the stored values", async () => {
  const id = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const stored = gatheredFixture();
  const liveData = { ...emptyGathered(), jobs: { [JOB_A]: { ...stored.jobs[JOB_A], title: "Renamed live" } } };
  const reviewed = Object.keys(stored.reviews);
  live.next = () => [{ gathered: liveData, missingJobIds: ["gone"], failedMetricRefs: [1], shrunkLists: ["applications"] }];
  db.queue = [[dbRow(id)]];
  const host = await loadHostSurface(USER, THREAD, id, OFF);
  expect(live.calls).toEqual([[bindingsOfGathered({ gathered: stored, badMetricRefs: [] })]]);
  expect(host?.gathered).toEqual(liveData);
  expect(host?.degraded).toBe(false);
  expect(host?.rows.missingJobs).toEqual(["gone"]);
  expect(host?.rows.metricErrors).toEqual([1]);
  expect(host?.rows.shrunkLists).toEqual(["applications"]);
  // Every review the record held is missing from the live data, so each is stale.
  expect(host?.rows.staleEvidence).toEqual(reviewed);
});

test("an unchanged review is not stale; a retired metric slot is a metric error", async () => {
  const id = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const stored = gatheredFixture();
  const raw = { ...stored, metrics: [...stored.metrics, { spec: { metric: "retired", window: "all" }, n: 1, kind: "value", value: 1 }] };
  const retired = stored.metrics.length;
  live.next = () => [{ gathered: stored, missingJobIds: [], failedMetricRefs: [], shrunkLists: [] }];
  db.queue = [[dbRow(id, { gathered: raw })]];
  const host = await loadHostSurface(USER, THREAD, id, OFF);
  expect(host?.degraded).toBe(false);
  expect(host?.payload).toEqual(GOOD);
  expect(host?.rows.staleEvidence).toEqual([]);
  expect(host?.rows.metricErrors).toEqual([retired]);
});

test("a tree with a chart on a retired metric slot still renders as a tree; only that chart will show the failure", async () => {
  const id = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const stored = gatheredFixture();
  const raw = { ...stored, metrics: [stored.metrics[0], { spec: { metric: "retired", window: "all" }, n: 1, kind: "series", points: [] }] };
  const tree = {
    variant: 2,
    root: { type: "Stack", gap: "2", children: [{ type: "Chart", viz: "line", bind: "/metrics/1", title: "Gone" }, { type: "Stat", label: "Rate", bind: "/metrics/0" }] },
  };
  live.next = () => [{ gathered: stored, missingJobIds: [], failedMetricRefs: [], shrunkLists: [] }];
  db.queue = [[dbRow(id, { variant: 2, payload: tree, fallback_payload: STORED_FALLBACK, gathered: raw })]];
  const host = await loadHostSurface(USER, THREAD, id, OFF);
  expect(host?.view).toMatchObject({ kind: "tree", tree });
  expect(host?.degraded).toBe(false);
  expect(host?.rows.metricErrors).toEqual([1]);
});

test("a record that does not parse is degraded with empty data and adds nothing to the read", async () => {
  const id = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  db.queue = [[dbRow(id, { gathered: { jobs: "not a list" } })]];
  const host = await loadHostSurface(USER, THREAD, id, OFF);
  expect(live.calls).toEqual([]);
  expect(host).toMatchObject({ degraded: true, gathered: emptyGathered(), payload: fallbackSurface(emptyGathered()) });
  expect(host?.rows.missingJobs).toBeUndefined();
});

test("a thread's surfaces are hydrated by one live read, in row order, skipping a record that does not parse", async () => {
  const ids = ["c1", "c2", "c3"].map((n) => `${n}cccccc-cccc-4ccc-8ccc-cccccccccccc`);
  const titled = (title: string) => ({ ...emptyGathered(), jobs: { [JOB_A]: { ...gatheredFixture().jobs[JOB_A], title } } });
  live.next = (bindings) => bindings.map((_, i) => ({ gathered: titled(`live ${i}`), missingJobIds: [], failedMetricRefs: [], shrunkLists: [] }));
  db.queue = [[
    dbRow(ids[0], { created_at: new Date("2026-11-25T10:00:00.000Z") }),
    dbRow(ids[1], { created_at: new Date("2026-11-25T10:01:00.000Z"), gathered: { jobs: "not a list" } }),
    dbRow(ids[2], { created_at: new Date("2026-11-25T10:02:00.000Z"), rerender_of: ids[0], variant: 2 }),
  ]];
  const chains = await loadThreadSurfaces(USER, THREAD, OFF);
  expect(live.calls).toHaveLength(1);
  expect(live.calls[0]).toHaveLength(2);
  const first = chains.find((c) => c.chainId === ids[0]);
  expect(first?.surface.gathered.jobs[JOB_A].title).toBe("live 0");
  expect(first?.rerenders?.[0].gathered.jobs[JOB_A].title).toBe("live 1");
  expect(chains.find((c) => c.chainId === ids[1])?.surface.degraded).toBe(true);
});
