// Storing a workspace edit against real Postgres (Task 3.4, spec S6.1, S6.2, S6.3, S14): one
// locked transaction per edit, numbered versions, the head by `rev` only, code view rows stored in
// the same transaction, the legacy projection as the first base, isolation by user and thread, and
// the size of a long conversation. Runs only under `npm run test:db`.
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

// The live reader, unmodified, with a count of its calls: a page load makes exactly one.
const live = vi.hoisted(() => ({ calls: 0 }));
vi.mock("@/lib/agent/workspace/liveData", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/agent/workspace/liveData")>();
  return {
    ...actual,
    loadLiveData: (...args: Parameters<typeof actual.loadLiveData>) => {
      live.calls += 1;
      return actual.loadLiveData(...args);
    },
  };
});

// The legacy reader inside the edit's transaction, with an optional pause after it: two edits that
// both read the base before either stores would race without the lock. The referenced-row reader (an
// edit_code's source rows) gets the same, plus a signal once it has read, so a failure report can be
// sent while the edit holds the lock between its mountability check and its insert (stage 4 review F2).
const pause = vi.hoisted(() => ({ ms: 0 }));
const codePause = vi.hoisted(() => {
  const state: { ms: number; onRead: (() => void) | null } = { ms: 0, onRead: null };
  return state;
});
vi.mock("@/lib/agent/surfaces/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/agent/surfaces/store")>();
  return {
    ...actual,
    listLegacyChainRowsTx: async (...args: Parameters<typeof actual.listLegacyChainRowsTx>) => {
      const rows = await actual.listLegacyChainRowsTx(...args);
      if (pause.ms > 0) await new Promise((resolve) => setTimeout(resolve, pause.ms));
      return rows;
    },
    listReferencedRowsTx: async (...args: Parameters<typeof actual.listReferencedRowsTx>) => {
      const rows = await actual.listReferencedRowsTx(...args);
      if (codePause.ms > 0) {
        codePause.onRead?.();
        await new Promise((resolve) => setTimeout(resolve, codePause.ms));
      }
      return rows;
    },
  };
});

import { openTestDb, seedProfile, USER_A, USER_B, type TestDb } from "@/lib/testing/dbHarness";
import { serviceSql, withUserSql } from "@/lib/db";
import { emptyGathered, type GatheredData } from "@/lib/agent/gathered";
import type { ToolCtx } from "@/lib/agent/tools/index";
import { listLegacyChainRows, markSurfaceFailed } from "@/lib/agent/surfaces/store";
import { FALLBACK_EMPTY_TEXT } from "@/lib/agent/surfaces/v1/fallback";
import { loadThreadWorkspace, legacyTabId } from "@/lib/agent/workspace/host";
import { workspaceIndex } from "@/lib/agent/workspace/index";
import { parseWorkspacePayload, PENDING_SURFACE_ID } from "@/lib/agent/workspace/schema";
import { NOT_WELL_FORMED_INPUT_LINE, NUL_CHARACTER_LINE } from "@/lib/agent/workspace/ops";
import { parseGathered } from "@/lib/agent/gatheredSchema";
import { SurfacePayloadV3Schema } from "@/lib/agent/surfaces/v3/document";
import { parseOrNull } from "@/lib/zodParse";
import {
  commitWorkspaceEdit,
  loadReadableCodeDocuments,
  loadWorkspaceBase,
  readWorkspaceHead,
  WORKSPACE_UNREADABLE_LINE,
  WorkspaceUnreadableError,
  type CommitResult,
} from "@/lib/agent/workspace/store";
import { startRun as startTurn } from "@/lib/agent/runs";
import { STORED_PAYLOAD_MAX_BYTES, storedJsonBytes, workspaceTooLargeLine } from "@/lib/agent/workspace/storedSize";
import type { JobFacts, ReviewFacts } from "@/lib/workspaces/types";

const THREAD_A = "11111111-1111-4111-8111-111111111111";
const THREAD_A2 = "11111111-1111-4111-8111-222222222222";
const THREAD_B = "22222222-2222-4222-8222-222222222222";
const ON = { variant3Enabled: true };
const EDIT = { codeViewsEnabled: true, repaired: false };

const V3_HTML = '<div id="list"></div><script>host.onInit(function (data, theme) { void data; void theme; });</script>';
const V1_PAYLOAD = { variant: 1, blocks: [{ type: "Callout", tone: "info", text: "Old view." }] };

let db: TestDb;
let tick = 0;

beforeAll(async () => {
  db = await openTestDb([]);
});
afterAll(async () => {
  await db?.close();
  await serviceSql.end();
});
beforeEach(async () => {
  tick = 0;
  live.calls = 0;
  pause.ms = 0;
  codePause.ms = 0;
  codePause.onRead = null;
  await db.sql`TRUNCATE agent_runs, agent_messages, agent_surfaces, agent_threads`;
  await db.sql`DELETE FROM profiles WHERE user_id IN (${USER_A}, ${USER_B})`;
  await seedProfile(db.sql, USER_A);
  await db.sql`INSERT INTO agent_threads (id, user_id) VALUES (${THREAD_A}, ${USER_A}), (${THREAD_A2}, ${USER_A}), (${THREAD_B}, ${USER_B})`;
});

/** A live interactive run on the thread (or one in `status`); returns its id. */
async function startRun(thread = THREAD_A, status = "running", user = USER_A): Promise<string> {
  const rows = await db.sql`
    INSERT INTO agent_runs (user_id, thread_id, kind, status, model, variant, started_at)
    VALUES (${user}, ${thread}, 'interactive', ${status}, 'test-model', 1, now())
    RETURNING id`;
  return String(rows[0]?.id);
}

function ctxFor(runId: string, gathered: GatheredData = emptyGathered(), over: Partial<ToolCtx> = {}): ToolCtx {
  return {
    userId: USER_A,
    email: null,
    threadId: THREAD_A,
    runId,
    variant: 1,
    unattended: false,
    gathered,
    repairsLeft: { n: 1 },
    views: { used: 0 },
    edits: { reserved: 0, invalid: 0, invalidStep: null }, documentsRead: { n: 0 },
    fromView: false,
    ...over,
  };
}

const note = (id: string, text = "Note") => ({ id, type: "Callout", tone: "info", text });
const addTab = (tabId: string, label = tabId, elements: object[] = [note(`${tabId}-note`)]) => ({ op: "add_tab", tabId, label, elements });
const codeView = (id: string, title: string) => ({ id, type: "CodeView", title, html: V3_HTML });

/** Inserts one row directly, with strictly increasing created_at unless one is given; returns its id. */
async function insertRow(a: {
  user?: string;
  thread?: string;
  variant?: number;
  payload: object;
  fallback?: object | null;
  gathered?: object;
  supersedes?: string | null;
  rerenderOf?: string | null;
  createdAt?: string;
}): Promise<string> {
  tick += 1;
  const created = a.createdAt ?? new Date(Date.parse("2026-11-01T00:00:00Z") + tick * 1000).toISOString();
  const rows = await db.sql`
    INSERT INTO agent_surfaces (user_id, thread_id, variant, payload, fallback_payload, gathered, outcome, supersedes, rerender_of, created_at)
    VALUES (${a.user ?? USER_A}, ${a.thread ?? THREAD_A}, ${a.variant ?? 1}, ${db.sql.json(a.payload as never)},
            ${a.fallback ? db.sql.json(a.fallback as never) : null}, ${db.sql.json((a.gathered ?? emptyGathered()) as never)},
            'valid', ${a.supersedes ?? null}, ${a.rerenderOf ?? null}, ${created}::timestamptz)
    RETURNING id`;
  return String(rows[0]?.id);
}

/** A stored workspace payload with one tab per entry. */
function workspace(rev: number, tabs: Array<{ id: string; elements: object[] }>): object {
  return {
    variant: 1,
    version: 3,
    rev,
    focusTabId: tabs[tabs.length - 1]?.id ?? null,
    tabs: tabs.map((t) => ({ id: t.id, label: t.id, elements: t.elements })),
  };
}

const rowsOf = (thread = THREAD_A) => db.sql`
  SELECT id, variant, payload, supersedes, run_id, outcome, fallback_payload, octet_length(gathered::text) AS gathered_bytes
  FROM agent_surfaces WHERE thread_id = ${thread} ORDER BY created_at, id`;

const v3Title = (raw: unknown) => parseOrNull(SurfacePayloadV3Schema, raw)?.title;

function accepted(r: CommitResult): Extract<CommitResult, { ok: true }> {
  if (!r.ok) throw new Error(`edit refused: ${JSON.stringify(r)}`);
  return r;
}

test("an accepted edit on an empty thread stores rev 1 superseding nothing; the next stores rev 2 superseding it", async () => {
  const run = await startRun();
  const first = accepted(await commitWorkspaceEdit(ctxFor(run), { ops: [addTab("compare", "Compare")] }, EDIT));
  expect(first).toMatchObject({ rev: 1, repaired: false, receipt: { text: "Added tab Compare", tabId: "compare" } });
  expect(first.payload).toMatchObject({ variant: 1, version: 3, rev: 1, focusTabId: "compare" });
  expect(first.index).toBe(workspaceIndex(first.payload));

  const second = accepted(await commitWorkspaceEdit(ctxFor(run), { ops: [addTab("funnel", "Funnel")] }, { ...EDIT, repaired: true }));
  expect(second.rev).toBe(2);
  expect(second.payload.tabs.map((t) => t.id)).toEqual(["compare", "funnel"]);

  const rows = await rowsOf();
  expect(rows).toHaveLength(2);
  expect(rows.map((r) => [r.id, r.supersedes, parseWorkspacePayload(r.payload)?.rev, r.outcome, r.run_id])).toEqual([
    [first.surfaceId, null, 1, "valid", run],
    [second.surfaceId, first.surfaceId, 2, "repaired", run],
  ]);
  for (const r of rows) {
    expect(r.variant).toBe("1");
    expect(r.fallback_payload).toMatchObject({ variant: 1 });
  }
});

test("an invalid edit stores no row and returns the unchanged base's index", async () => {
  const run = await startRun();
  const empty = await commitWorkspaceEdit(ctxFor(run), { ops: [{ op: "remove_tab", tabId: "nope" }] }, EDIT);
  expect(empty).toMatchObject({ ok: false, reason: "invalid" });
  if (empty.ok || empty.reason !== "invalid") throw new Error("expected invalid");
  expect(empty.errors.length).toBeGreaterThan(0);
  expect(empty.index).toContain("empty");
  expect(await rowsOf()).toHaveLength(0);

  const first = accepted(await commitWorkspaceEdit(ctxFor(run), { ops: [addTab("compare")] }, EDIT));
  const bad = await commitWorkspaceEdit(ctxFor(run), { ops: [addTab("other"), { op: "remove_tab", tabId: "nope" }] }, EDIT);
  if (bad.ok || bad.reason !== "invalid") throw new Error("expected invalid");
  expect(bad.index).toBe(workspaceIndex(first.payload));
  expect(await rowsOf()).toHaveLength(1);
});

test("the head is the highest rev that parses, never the newest created_at", async () => {
  const two = await insertRow({ payload: workspace(2, [{ id: "two", elements: [note("n2")] }]), createdAt: "2026-11-01T00:00:00Z" });
  await insertRow({ payload: workspace(1, [{ id: "one", elements: [note("n1")] }]), createdAt: "2026-11-02T00:00:00Z" });
  // Newer and numbered higher, but not a workspace the schema accepts.
  await insertRow({ payload: { ...workspace(1, [{ id: "x", elements: [note("nx")] }]), rev: "x" }, createdAt: "2026-11-03T00:00:00Z" });
  await insertRow({ payload: { ...workspace(9, []), tabs: "nope" }, createdAt: "2026-11-03T00:00:00Z" });
  await insertRow({ payload: { ...workspace(8, [{ id: "dup", elements: [note("d")] }]), focusTabId: "missing" } });

  // The two numbered higher are skipped, each with a warning (final review I2).
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const head = await withUserSql(USER_A, (tx) => readWorkspaceHead(tx, USER_A, THREAD_A));
    expect(head?.id).toBe(two);
    expect(head?.payload.rev).toBe(2);
    expect(head?.payload.tabs.map((t) => t.id)).toEqual(["two"]);
    expect(warn.mock.calls.map((c) => c[1])).toMatchObject([{ rev: 9, issuePath: "tabs" }, { rev: 8, issuePath: "focusTabId" }]);

    const next = accepted(await commitWorkspaceEdit(ctxFor(await startRun()), { ops: [addTab("three")] }, EDIT));
    expect(next.rev).toBe(3);
    expect(next.payload.tabs.map((t) => t.id)).toEqual(["two", "three"]);
    const [stored] = await db.sql`SELECT supersedes FROM agent_surfaces WHERE id = ${next.surfaceId}`;
    expect(stored?.supersedes).toBe(two);
  } finally {
    warn.mockRestore();
  }
});

// Final review I2: a stored workspace the schema no longer reads is never silently dropped.
/** A workspace payload the schema refuses (a callout over its text cap) that holds text no log may show. */
const unreadable = (rev: number) => workspace(rev, [{ id: "bad", elements: [{ ...note("b"), text: `SECRET-NOTE ${"x".repeat(500)}` }] }]);

test("I2: a newer unparseable workspace row is skipped and logged with its id, rev and first issue path, never its content", async () => {
  const good = await insertRow({ payload: workspace(1, [{ id: "good", elements: [note("g")] }]) });
  const bad = await insertRow({ payload: unreadable(2) });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const head = await withUserSql(USER_A, (tx) => readWorkspaceHead(tx, USER_A, THREAD_A));
    expect(head?.id).toBe(good);
    expect(head?.payload.rev).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(warn.mock.calls[0]);
    expect(logged).toContain(bad);
    expect(warn.mock.calls[0]?.[1]).toMatchObject({ id: bad, rev: 2, issuePath: "tabs.0.elements.0.text" });
    expect(logged).not.toContain("SECRET-NOTE");
  } finally {
    warn.mockRestore();
  }
});

test("I2: ten unparseable rows above a good one still find it, and the next edit builds on it", async () => {
  const good = await insertRow({ payload: workspace(1, [{ id: "good", elements: [note("g")] }]) });
  for (let rev = 2; rev <= 11; rev++) await insertRow({ payload: unreadable(rev) });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    expect((await withUserSql(USER_A, (tx) => readWorkspaceHead(tx, USER_A, THREAD_A)))?.id).toBe(good);
    expect(warn).toHaveBeenCalledTimes(10);
    const next = accepted(await commitWorkspaceEdit(ctxFor(await startRun()), { ops: [addTab("more")] }, EDIT));
    expect(next.payload.tabs.map((t) => t.id)).toEqual(["good", "more"]);
    const [stored] = await db.sql`SELECT supersedes FROM agent_surfaces WHERE id = ${next.surfaceId}`;
    expect(stored?.supersedes).toBe(good);
    const page = await loadThreadWorkspace(USER_A, THREAD_A, ON);
    expect(page?.tabs.map((t) => t.id)).toEqual(["good", "more"]);
  } finally {
    warn.mockRestore();
  }
});

test("I2: a thread whose every workspace row is unparseable refuses an edit, stores nothing and loads as failed; one with none still projects", async () => {
  // A brand-new thread has no workspace; a thread with only a legacy view projects it.
  expect(await loadThreadWorkspace(USER_A, THREAD_A2, ON)).toBeNull();
  await insertRow({ thread: THREAD_A2, payload: V1_PAYLOAD, fallback: V1_PAYLOAD });
  expect((await loadThreadWorkspace(USER_A, THREAD_A2, ON))?.rev).toBe(0);
  // Rows that a later schema refuses, a legacy view beside them: never projected as if there were no workspace.
  await insertRow({ payload: V1_PAYLOAD, fallback: V1_PAYLOAD });
  await insertRow({ payload: unreadable(1) });
  await insertRow({ payload: unreadable(2) });
  const before = await rowsOf();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const r = await commitWorkspaceEdit(ctxFor(await startRun()), { ops: [addTab("fresh")] }, EDIT);
    expect(r).toMatchObject({ ok: false, reason: "invalid", errors: [WORKSPACE_UNREADABLE_LINE] });
    expect(await rowsOf()).toEqual(before);
    await expect(loadThreadWorkspace(USER_A, THREAD_A, ON)).rejects.toBeInstanceOf(WorkspaceUnreadableError);
    await expect(loadWorkspaceBase(USER_A, THREAD_A)).rejects.toBeInstanceOf(WorkspaceUnreadableError);
  } finally {
    warn.mockRestore();
  }
});

test("two edits started together both succeed, one after the other, the second on the first's result", async () => {
  const run = await startRun();
  pause.ms = 100;
  const [a, b] = await Promise.all([
    commitWorkspaceEdit(ctxFor(run), { ops: [addTab("alpha")] }, EDIT),
    commitWorkspaceEdit(ctxFor(run), { ops: [addTab("beta")] }, EDIT),
  ]);
  const results = [accepted(a), accepted(b)].sort((x, y) => x.rev - y.rev);
  expect(results.map((r) => r.rev)).toEqual([1, 2]);
  const firstTab = results[0].payload.tabs[0]?.id;
  expect(results[1].payload.tabs.map((t) => t.id)).toContain(firstTab);
  expect(results[1].payload.tabs).toHaveLength(2);
  const rows = await rowsOf();
  expect(rows.find((r) => r.id === results[1].surfaceId)?.supersedes).toBe(results[0].surfaceId);
});

test("two edits started together with the thread id cased differently still take one lock", async () => {
  // An id with hex letters, so upper-casing it changes its text.
  const thread = "abcdef12-3456-4789-8abc-def123456789";
  await db.sql`INSERT INTO agent_threads (id, user_id) VALUES (${thread}, ${USER_A})`;
  const run = await startRun(thread);
  pause.ms = 100;
  const [a, b] = await Promise.all([
    commitWorkspaceEdit(ctxFor(run, emptyGathered(), { threadId: thread }), { ops: [addTab("alpha")] }, EDIT),
    commitWorkspaceEdit(ctxFor(run, emptyGathered(), { threadId: thread.toUpperCase() }), { ops: [addTab("beta")] }, EDIT),
  ]);
  const results = [accepted(a), accepted(b)].sort((x, y) => x.rev - y.rev);
  expect(results.map((r) => r.rev)).toEqual([1, 2]);
  expect(results[1].payload.tabs.map((t) => t.id)).toContain(results[0].payload.tabs[0]?.id);
  expect(results[1].payload.tabs).toHaveLength(2);
});

test("a call from a run that is no longer live, or of another thread, stores nothing", async () => {
  const aborted = await startRun(THREAD_A, "aborted");
  expect(await commitWorkspaceEdit(ctxFor(aborted), { ops: [addTab("compare")] }, EDIT)).toEqual({ ok: false, reason: "run_not_live" });
  const elsewhere = await startRun(THREAD_A2);
  expect(await commitWorkspaceEdit(ctxFor(elsewhere), { ops: [addTab("compare")] }, EDIT)).toEqual({ ok: false, reason: "run_not_live" });
  expect(await commitWorkspaceEdit(ctxFor(elsewhere, emptyGathered(), { threadId: null }), { ops: [addTab("compare")] }, EDIT)).toEqual({
    ok: false,
    reason: "run_not_live",
  });
  expect(await rowsOf()).toHaveLength(0);
});

// Stage 3 review F3 (spec S6.2: only a live run writes): aborting a stale run and starting its
// replacement takes the same per-thread lock as an edit, so an edit in flight either commits before
// the abort (and the replacement's first read sees it) or finds its run no longer live.
async function staleRun(thread = THREAD_A): Promise<string> {
  const rows = await db.sql`
    INSERT INTO agent_runs (user_id, thread_id, kind, status, model, variant, started_at)
    VALUES (${USER_A}, ${thread}, 'interactive', 'running', 'test-model', 1, now() - interval '1 hour')
    RETURNING id`;
  return String(rows[0]?.id);
}
const runStatus = async (id: string) => String((await db.sql`SELECT status FROM agent_runs WHERE id = ${id}`)[0]?.status);

test("an edit in flight while a replacement run starts: the replacement's first read sees the committed head", async () => {
  const old = await staleRun();
  // The edit holds the thread's lock, past its live check, while the replacement starts.
  pause.ms = 400;
  const edit = commitWorkspaceEdit(ctxFor(old), { ops: [addTab("late")] }, EDIT);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const replacement = await startTurn(USER_A, { threadId: THREAD_A, kind: "interactive", model: "test-model", variant: 1 });
  const firstRead = await loadWorkspaceBase(USER_A, THREAD_A);
  const result = await edit;
  expect(await runStatus(old)).toBe("aborted");
  expect(await runStatus(replacement)).toBe("running");
  // Never an edit committed by a run that was replaced before the replacement read the head.
  expect(result.ok).toBe(true);
  expect(firstRead?.rev).toBe(1);
  expect(firstRead?.tabs.map((t) => t.id)).toEqual(["late"]);
});

test("an edit from a run that a replacement already aborted is refused and stores nothing", async () => {
  const old = await staleRun();
  await startTurn(USER_A, { threadId: THREAD_A, kind: "interactive", model: "test-model", variant: 1 });
  expect(await commitWorkspaceEdit(ctxFor(old), { ops: [addTab("late")] }, EDIT)).toEqual({ ok: false, reason: "run_not_live" });
  expect(await rowsOf()).toHaveLength(0);
});

test("a replacement starting while an edit of another thread holds its lock does not wait for it", async () => {
  await staleRun(THREAD_A2);
  pause.ms = 1500;
  const edit = commitWorkspaceEdit(ctxFor(await startRun()), { ops: [addTab("slow")] }, EDIT);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const started = Date.now();
  await startTurn(USER_A, { threadId: THREAD_A2, kind: "interactive", model: "test-model", variant: 1 });
  expect(Date.now() - started).toBeLessThan(1000);
  accepted(await edit);
});

// Stage 3 review F4 (spec S6.4, S7.4): a workspace the schema accepts can still be over the
// database's payload cap. It is refused in code, with a line the model can act on, and nothing is stored.
const BIG_JOB = "greenhouse:acme:1";
function bigTurn(): GatheredData {
  const job: JobFacts = {
    jobId: BIG_JOB, title: "Engineer", company: "Acme", location: null, remote: true,
    url: "https://example.com", firstSeenAt: "2026-11-01", ageDays: 3, closed: false,
  };
  const review: ReviewFacts = {
    jobId: BIG_JOB, verdict: "approve", fitScore: 80, skillsScore: 70, experienceScore: 60, compScore: 50,
    payMin: null, payMax: null, payCurrency: null, payPeriod: null, workArrangement: null, seniority: null,
    redFlags: [], skillGaps: [], requirements: [{ text: "TypeScript", met: true }], reasoning: "Strong match", stale: false,
  };
  return { ...emptyGathered(), jobs: { [BIG_JOB]: job }, reviews: { [BIG_JOB]: review } };
}
/** Eight tabs of six application elements, each with 20 evidence notes of 300 characters. */
function bigOps(tabs = 8): object[] {
  const evidenceRows = Array.from({ length: 20 }, (_, k) => ({ requirementIndex: 0, evidence: `${k} ${"x".repeat(296)}`.slice(0, 300), gap: false }));
  return Array.from({ length: tabs }, (_, t) => ({
    op: "add_tab",
    tabId: `t${t}`,
    label: `Tab ${t}`,
    elements: Array.from({ length: 6 }, (_, e) => ({ id: `p${t}-${e}`, type: "ApplicationWorkspace", jobId: BIG_JOB, evidenceRows })),
  }));
}

test("size: a workspace over the payload cap is refused with one fixed line, and nothing is stored", async () => {
  const run = await startRun();
  const r = await commitWorkspaceEdit(ctxFor(run, bigTurn()), { ops: bigOps() }, EDIT);
  if (r.ok || r.reason !== "invalid") throw new Error(`expected invalid, got ${JSON.stringify(r).slice(0, 200)}`);
  expect(r.errors).toHaveLength(1);
  expect(r.errors[0]).toMatch(/^The workspace would be \d+ kB; the limit is 256 kB\. Remove a tab or shorten notes\.$/);
  expect(await rowsOf()).toHaveLength(0);
  // Under the cap, the same kind of edit is stored.
  accepted(await commitWorkspaceEdit(ctxFor(run, bigTurn()), { ops: bigOps(4) }, EDIT));
});

test("size: the measure is the one Postgres applies, octet_length of the jsonb's text", async () => {
  const run = await startRun();
  const stored = accepted(await commitWorkspaceEdit(ctxFor(run, bigTurn()), { ops: bigOps(2) }, EDIT));
  const [row] = await db.sql`
    SELECT octet_length(payload::text) AS payload, octet_length(fallback_payload::text) AS fallback, octet_length(gathered::text) AS gathered
    FROM agent_surfaces WHERE id = ${stored.surfaceId}`;
  expect(Number(row?.payload)).toBe(storedJsonBytes(stored.payload));
  expect(Number(row?.gathered)).toBe(storedJsonBytes(bigTurn()));
  const [{ fallback_payload: fallback }] = await db.sql`SELECT fallback_payload FROM agent_surfaces WHERE id = ${stored.surfaceId}`;
  expect(Number(row?.fallback)).toBe(storedJsonBytes(fallback));
  expect(workspaceTooLargeLine(STORED_PAYLOAD_MAX_BYTES + 1)).toContain("257 kB");
});

test("a new code view stores a variant 3 row and the workspace row, or neither when the document is invalid", async () => {
  const run = await startRun();
  const bad = await commitWorkspaceEdit(
    ctxFor(run),
    { ops: [addTab("calc", "Calc", [codeView("calc-view", "Calculator")]), { op: "remove_tab", tabId: "nope" }] },
    EDIT,
  );
  expect(bad).toMatchObject({ ok: false, reason: "invalid" });
  expect(await rowsOf()).toHaveLength(0);

  const r = accepted(await commitWorkspaceEdit(ctxFor(run), { ops: [addTab("calc", "Calc", [codeView("calc-view", "Calculator")])] }, EDIT));
  const rows = await rowsOf();
  expect(rows).toHaveLength(2);
  const v3 = rows.find((row) => row.variant === "3");
  expect(v3).toMatchObject({ supersedes: null, run_id: run, payload: { variant: 3, title: "Calculator", html: V3_HTML } });
  // The code view's own fallback keeps its heading; the workspace row's fallback is the turn's.
  expect(v3?.fallback_payload).toEqual({ variant: 1, blocks: [{ type: "Callout", tone: "info", text: "Calculator" }] });
  expect(rows.find((row) => row.id === r.surfaceId)?.fallback_payload).toEqual({
    variant: 1,
    blocks: [{ type: "Callout", tone: "info", text: FALLBACK_EMPTY_TEXT }],
  });
  expect(r.payload.tabs[0]?.elements[0]).toEqual({ id: "calc-view", type: "CodeView", title: "Calculator", surfaceId: v3?.id });
  expect(JSON.stringify(r.payload)).not.toContain(PENDING_SURFACE_ID);
  const stored = parseWorkspacePayload(rows.find((row) => row.id === r.surfaceId)?.payload);
  expect(stored?.tabs[0]?.elements[0]).toMatchObject({ surfaceId: v3?.id });
});

test("an edit adding two code views stores two variant 3 rows and points each element at its own", async () => {
  const run = await startRun();
  const r = accepted(
    await commitWorkspaceEdit(
      ctxFor(run),
      { ops: [addTab("one", "One", [codeView("first", "First view")]), addTab("two", "Two", [codeView("second", "Second view")])] },
      EDIT,
    ),
  );
  const v3 = (await rowsOf()).filter((row) => row.variant === "3");
  expect(v3).toHaveLength(2);
  const titleOf = new Map(v3.map((row) => [String(row.id), v3Title(row.payload)]));
  const elements = r.payload.tabs.flatMap((t) => t.elements);
  expect(elements.map((e) => e.type === "CodeView" && [e.id, titleOf.get(e.surfaceId)])).toEqual([
    ["first", "First view"],
    ["second", "Second view"],
  ]);
});

test("on a thread with two legacy chains, the first edit keeps them as LegacyView tabs, supersedes nothing, and the chains still project", async () => {
  const oldest = await insertRow({ payload: { ...V1_PAYLOAD, title: "Shortlist" } });
  const updated = await insertRow({ payload: { ...V1_PAYLOAD, title: "Shortlist v2" }, supersedes: oldest });
  const other = await insertRow({ payload: V1_PAYLOAD });

  const r = accepted(await commitWorkspaceEdit(ctxFor(await startRun()), { ops: [addTab("compare", "Compare")] }, EDIT));
  expect(r.rev).toBe(1);
  expect(r.payload.tabs).toHaveLength(3);
  const legacy = r.payload.tabs.flatMap((t) => t.elements).filter((e) => e.type === "LegacyView");
  expect(legacy.map((e) => e.type === "LegacyView" && e.surfaceId)).toEqual([updated, other]);
  expect(r.payload.tabs.map((t) => t.id)).toEqual([legacyTabId(oldest), legacyTabId(other), "compare"]);
  expect(r.payload.tabs.map((t) => t.label)).toEqual(["Shortlist v2", "View 2", "Compare"]);
  const [row] = await db.sql`SELECT supersedes FROM agent_surfaces WHERE id = ${r.surfaceId}`;
  expect(row?.supersedes).toBeNull();

  // The legacy chain reader still returns both chains: no row supersedes a legacy row.
  expect((await listLegacyChainRows(USER_A, THREAD_A)).map((s) => s.id)).toEqual([oldest, updated, other]);

  // The page now loads the stored head; its legacy elements draw their rows, and the chain's
  // earlier row maps to its tab so an old receipt keeps its Show button.
  const ws = await loadThreadWorkspace(USER_A, THREAD_A, ON);
  expect(ws).toMatchObject({ surfaceId: r.surfaceId, rev: 1, focusTabId: "compare" });
  expect(ws?.tabs.map((t) => t.id)).toEqual([legacyTabId(oldest), legacyTabId(other), "compare"]);
  const viewOf = (e: NonNullable<typeof ws>["tabs"][number]["elements"][number]) => (e.kind === "stored" ? [e.type, e.surface.id, e.surface.degraded] : null);
  expect(ws?.tabs[0]?.elements.map(viewOf)).toEqual([["LegacyView", updated, false]]);
  expect(ws?.tabs[1]?.elements.map(viewOf)).toEqual([["LegacyView", other, false]]);
  // The native element is drawn as its section (Task 3.5).
  expect(ws?.tabs[2]?.elements.map((e) => e.kind)).toEqual(["native"]);
  expect(ws?.tabOfSurface).toEqual({ [oldest]: legacyTabId(oldest), [updated]: legacyTabId(oldest), [other]: legacyTabId(other) });
  expect(live.calls).toBe(1);
});

test("after the first edit, a re-render of a chain's row maps to the chain's tab; one in another thread does not", async () => {
  const oldest = await insertRow({ payload: { ...V1_PAYLOAD, title: "Shortlist" } });
  const updated = await insertRow({ payload: { ...V1_PAYLOAD, title: "Shortlist v2" }, supersedes: oldest });
  const rerender = await insertRow({ variant: 2, payload: { variant: 2, title: "Tree" }, rerenderOf: oldest });
  const rerenderOfHead = await insertRow({ variant: 2, payload: { variant: 2, title: "Tree" }, rerenderOf: updated });
  const foreign = await insertRow({ thread: THREAD_A2, variant: 2, payload: { variant: 2, title: "Tree" }, rerenderOf: updated });
  const before = await loadThreadWorkspace(USER_A, THREAD_A, ON);
  expect(before?.tabOfSurface[rerender]).toBe(legacyTabId(oldest));

  accepted(await commitWorkspaceEdit(ctxFor(await startRun()), { ops: [addTab("compare")] }, EDIT));
  const ws = await loadThreadWorkspace(USER_A, THREAD_A, ON);
  expect(ws?.surfaceId).not.toBeNull();
  expect(ws?.tabOfSurface).toEqual({
    [oldest]: legacyTabId(oldest),
    [updated]: legacyTabId(oldest),
    [rerender]: legacyTabId(oldest),
    [rerenderOfHead]: legacyTabId(oldest),
  });
  expect(ws?.tabOfSurface[foreign]).toBeUndefined();
});

test("isolation: a referenced row of another thread or another user loads as failed and the rest is intact", async () => {
  const mine = await insertRow({ payload: V1_PAYLOAD });
  const myCode = await insertRow({ variant: 3, payload: { variant: 3, title: "Mine", html: V3_HTML }, fallback: V1_PAYLOAD });
  const otherThread = await insertRow({ thread: THREAD_A2, variant: 3, payload: { variant: 3, title: "A2", html: V3_HTML }, fallback: V1_PAYLOAD });
  const otherThreadOlder = await insertRow({ thread: THREAD_A2, payload: V1_PAYLOAD });
  const otherThreadNewer = await insertRow({ thread: THREAD_A2, payload: V1_PAYLOAD, supersedes: otherThreadOlder });
  const otherUser = await insertRow({ user: USER_B, thread: THREAD_B, payload: V1_PAYLOAD });
  // A legacy row of mine that supersedes another thread's row: the walk stops at the thread.
  const crossing = await insertRow({ payload: V1_PAYLOAD, supersedes: otherThreadOlder });
  const head = await insertRow({
    payload: workspace(1, [
      { id: "good", elements: [{ id: "good-view", type: "LegacyView", title: "Mine", surfaceId: mine }, { id: "code", type: "CodeView", title: "Code", surfaceId: myCode }] },
      { id: "foreign", elements: [{ id: "foreign-code", type: "CodeView", title: "Theirs", surfaceId: otherThread }, { id: "foreign-legacy", type: "LegacyView", title: "Theirs", surfaceId: otherThreadNewer }] },
      { id: "user-b", elements: [{ id: "b-view", type: "LegacyView", title: "B", surfaceId: otherUser }, note("b-note")] },
      { id: "cross", elements: [{ id: "cross-view", type: "LegacyView", title: "Cross", surfaceId: crossing }] },
    ]),
  });

  const ws = await loadThreadWorkspace(USER_A, THREAD_A, ON);
  expect(ws?.surfaceId).toBe(head);
  const el = (id: string) => {
    const e = ws?.tabs.flatMap((t) => t.elements).find((x) => x.id === id);
    return e?.kind === "stored" ? e : undefined;
  };
  expect(el("good-view")?.surface).toMatchObject({ id: mine, degraded: false });
  expect(el("code")?.surface).toMatchObject({ id: myCode, degraded: false, view: { kind: "sandbox" } });
  for (const id of ["foreign-code", "foreign-legacy", "b-view"]) {
    const s = el(id)?.surface;
    expect(s?.degraded).toBe(true);
    expect(s?.view.kind).toBe("blocks");
    expect(s?.payload.blocks).toEqual([{ type: "Callout", tone: "info", text: FALLBACK_EMPTY_TEXT }]);
    expect(s?.threadId).toBe(THREAD_A);
  }
  expect(el("cross-view")?.surface).toMatchObject({ id: crossing, degraded: false });
  // Only this thread's rows map to tabs.
  expect(ws?.tabOfSurface).toEqual({ [mine]: "good", [myCode]: "good", [crossing]: "cross" });
  expect(live.calls).toBe(1);
});

test("isolation: readWorkspaceHead for thread A never returns another thread's or another user's row", async () => {
  const mine = await insertRow({ payload: workspace(1, [{ id: "mine", elements: [note("m")] }]) });
  await insertRow({ thread: THREAD_A2, payload: workspace(50, [{ id: "a2", elements: [note("a")] }]) });
  await insertRow({ user: USER_B, thread: THREAD_B, payload: workspace(99, [{ id: "b", elements: [note("b")] }]) });
  expect((await withUserSql(USER_A, (tx) => readWorkspaceHead(tx, USER_A, THREAD_A)))?.id).toBe(mine);
  // B's thread read as A, and A's thread read as B, find nothing.
  expect(await withUserSql(USER_A, (tx) => readWorkspaceHead(tx, USER_A, THREAD_B))).toBeNull();
  expect(await withUserSql(USER_B, (tx) => readWorkspaceHead(tx, USER_B, THREAD_A))).toBeNull();
  // A thread with no workspace has none, and loads its (empty) projection.
  expect(await withUserSql(USER_A, (tx) => readWorkspaceHead(tx, USER_A, "33333333-3333-4333-8333-333333333333"))).toBeNull();
});

test("size: over 30 edits the last row's gathered data is no larger than the first's plus its own turn's reads", async () => {
  const run = await startRun();
  const turnRead = (i: number): GatheredData => {
    const jobId = `lever:fixture-co:size-${String(i).padStart(2, "0")}`;
    return {
      ...emptyGathered(),
      jobs: {
        [jobId]: {
          jobId,
          title: `Role ${String(i).padStart(2, "0")}`,
          company: "Fixture Co",
          location: null,
          remote: true,
          url: `https://example.com/${i}`,
          firstSeenAt: "2026-11-01T00:00:00.000Z",
          ageDays: 3,
          closed: false,
        },
      },
    };
  };
  accepted(await commitWorkspaceEdit(ctxFor(run, turnRead(1)), { ops: [addTab("log", "Log")] }, EDIT));
  for (let i = 2; i <= 30; i++) {
    accepted(await commitWorkspaceEdit(ctxFor(run, turnRead(i)), { ops: [{ op: "set_element", elementId: "log-note", set: { text: `Edit ${i}` } }] }, EDIT));
  }
  const rows = await rowsOf();
  expect(rows).toHaveLength(30);
  expect(rows.map((r) => parseWorkspacePayload(r.payload)?.rev)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
  const first = Number(rows[0]?.gathered_bytes);
  const last = Number(rows[29]?.gathered_bytes);
  const ownRead = Buffer.byteLength(JSON.stringify(turnRead(30)));
  expect(last).toBeLessThanOrEqual(first + ownRead);
  // And no earlier turn's read is carried along.
  const [stored] = await db.sql`SELECT gathered FROM agent_surfaces WHERE id = ${rows[29]?.id}`;
  expect(Object.keys(parseGathered(stored?.gathered)?.jobs ?? {})).toEqual(["lever:fixture-co:size-30"]);
});

// Plan Task 4.1 (spec S7.2): edit_code stores a new variant 3 row that supersedes the edited one,
// with the old row's gathered data and fallback carried over byte for byte; the old row is untouched.
const PAY_JOB = "greenhouse:acme:1";
const PAY_HTML = '<div id="pay">Pay</div><script>host.onInit(function (data, theme) { void data; void theme; });</script>';
/** What the turn that built the view read: one job, plus a key no current reader knows, kept as stored. */
const rowRead = {
  ...emptyGathered(),
  jobs: {
    [PAY_JOB]: {
      jobId: PAY_JOB, title: "Engineer", company: "Acme", location: null, remote: true,
      url: "https://example.com", firstSeenAt: "2026-11-01", ageDays: 3, closed: false,
    },
  },
  laterField: { kept: [1, 2.5, "x"] },
};
const PAY_FALLBACK = { variant: 1, blocks: [{ type: "Callout", tone: "info", text: "Pay" }] };

/** A head with one tab: a stored code view (bound to PAY_JOB through a host action) and a note. */
async function codeViewHead(over: { thread?: string; user?: string } = {}): Promise<{ code: string; head: string }> {
  const code = await insertRow({
    ...over,
    variant: 3,
    payload: { variant: 3, title: "Pay view", html: PAY_HTML, hostActions: [{ name: "application.prepare", jobId: PAY_JOB }] },
    fallback: PAY_FALLBACK,
    gathered: rowRead,
  });
  const head = await insertRow({
    payload: workspace(1, [{ id: "calc", elements: [{ id: "pay-view", type: "CodeView", title: "Pay", surfaceId: code }, note("calc-note")] }]),
  });
  return { code, head };
}
const editPay = (find: string, replace: string) => ({ op: "edit_code", elementId: "pay-view", edits: [{ find, replace }] });
const rowText = async (id: string) =>
  (await db.sql`SELECT variant, payload::text AS payload, fallback_payload::text AS fallback, gathered::text AS gathered, supersedes, failure, outcome FROM agent_surfaces WHERE id = ${id}`)[0];

test("edit_code stores a superseding variant 3 row carrying the old row's gathered data and fallback byte for byte", async () => {
  const { code, head } = await codeViewHead();
  const before = await rowText(code);
  const run = await startRun();
  // This turn read nothing: the host action is grounded in the row's own data, not the turn's.
  const r = accepted(await commitWorkspaceEdit(ctxFor(run), { ops: [editPay(">Pay<", ">Salary<")] }, EDIT));
  expect(r).toMatchObject({ rev: 2, receipt: { text: "Updated calc", tabId: "calc", elementIds: ["pay-view"] } });

  const element = r.payload.tabs[0]?.elements[0];
  if (element?.type !== "CodeView") throw new Error("expected the code view");
  expect(element).toMatchObject({ id: "pay-view", title: "Pay" });
  expect(element.surfaceId).not.toBe(code);
  const after = await rowText(element.surfaceId);
  expect(after).toMatchObject({ variant: "3", supersedes: code, failure: null, outcome: "valid" });
  expect(after?.gathered).toBe(before?.gathered);
  expect(after?.fallback).toBe(before?.fallback);
  expect(JSON.parse(String(after?.payload))).toEqual({
    variant: 3,
    title: "Pay view",
    html: PAY_HTML.replace(">Pay<", ">Salary<"),
    hostActions: [{ name: "application.prepare", jobId: PAY_JOB }],
  });
  // The old row is never modified; the workspace row supersedes only the head.
  expect(await rowText(code)).toEqual(before);
  const [ws] = await db.sql`SELECT supersedes FROM agent_surfaces WHERE id = ${r.surfaceId}`;
  expect(ws?.supersedes).toBe(head);
  expect(await rowsOf()).toHaveLength(4);

  // The page mounts the new row.
  const page = await loadThreadWorkspace(USER_A, THREAD_A, ON);
  const shown = page?.tabs[0]?.elements[0];
  expect(shown?.kind === "stored" && shown.surface).toMatchObject({ id: element.surfaceId, degraded: false, view: { kind: "sandbox" } });
});

test("edit_code: two ops on one element store one new row; an invalid edit stores nothing", async () => {
  const { code } = await codeViewHead();
  const run = await startRun();
  const missed = await commitWorkspaceEdit(ctxFor(run), { ops: [editPay("Nowhere", "x")] }, EDIT);
  expect(missed).toMatchObject({ ok: false, reason: "invalid", errors: ["ops.0.edits.0.find: matched 0 times; it must match exactly once"] });
  expect(await rowsOf()).toHaveLength(2);

  const r = accepted(await commitWorkspaceEdit(ctxFor(run), { ops: [editPay(">Pay<", ">Net<"), editPay(">Net<", ">Gross<")] }, EDIT));
  const v3 = (await rowsOf()).filter((row) => row.variant === "3");
  expect(v3.map((row) => row.supersedes)).toEqual([null, code]);
  const element = r.payload.tabs[0]?.elements[0];
  expect(element?.type === "CodeView" && element.surfaceId).toBe(v3[1]?.id);
  expect(parseOrNull(SurfacePayloadV3Schema, v3[1]?.payload)?.html).toBe(PAY_HTML.replace(">Pay<", ">Gross<"));
});

test("edit_code is refused on a failed row, on a row of another thread or user, and with code views off; nothing is stored", async () => {
  const run = await startRun();
  const refused = async (ops: object[], env = EDIT) => {
    const r = await commitWorkspaceEdit(ctxFor(run), { ops }, env);
    if (r.ok || r.reason !== "invalid") throw new Error(`expected invalid, got ${JSON.stringify(r).slice(0, 200)}`);
    return r.errors;
  };
  const notEditable = ["ops.0.elementId: This code view failed and cannot be edited. Replace it with a new one."];

  const { code } = await codeViewHead();
  expect(await refused([editPay(">Pay<", ">Salary<")], { ...EDIT, codeViewsEnabled: false })).toEqual([
    "ops.0.op: code views are turned off; edit_code is not available",
  ]);
  await db.sql`UPDATE agent_surfaces SET failure = 'frame_error' WHERE id = ${code}`;
  expect(await refused([editPay(">Pay<", ">Salary<")])).toEqual(notEditable);
  expect((await rowsOf()).filter((row) => row.variant === "3")).toHaveLength(1);

  // The head points at another thread's row, then at another user's: neither is loaded.
  await db.sql`TRUNCATE agent_surfaces`;
  await codeViewHead({ thread: THREAD_A2 });
  expect(await refused([editPay(">Pay<", ">Salary<")])).toEqual(notEditable);
  await db.sql`TRUNCATE agent_surfaces`;
  await codeViewHead({ user: USER_B, thread: THREAD_B });
  expect(await refused([editPay(">Pay<", ">Salary<")])).toEqual(notEditable);
  expect(await rowsOf(THREAD_A)).toHaveLength(1);
});

// Stage 4 review F2 (spec S7.2: a failed code view stays failed): a failure report takes the
// conversation's workspace lock, so it never lands between an edit's mountability check and its insert.
test("a failure reported while an edit holds the lock waits; then it marks the source and the edit's row failed, and the page shows the fallback", async () => {
  const { code } = await codeViewHead();
  const run = await startRun();
  codePause.ms = 300;
  const reached = new Promise<void>((resolve) => {
    codePause.onRead = resolve;
  });
  const edit = commitWorkspaceEdit(ctxFor(run), { ops: [editPay(">Pay<", ">Salary<")] }, EDIT);
  await reached;
  // The edit has read the source as mountable and now holds the lock until it commits.
  const failure = markSurfaceFailed(USER_A, code, "frame_error");
  const [r, fallback] = await Promise.all([edit, failure]);
  const stored = accepted(r);
  expect(fallback).toEqual(PAY_FALLBACK);
  const element = stored.payload.tabs[0]?.elements[0];
  if (element?.type !== "CodeView") throw new Error("expected the code view");
  expect(await rowText(code)).toMatchObject({ outcome: "fallback", failure: "frame_error" });
  expect(await rowText(element.surfaceId)).toMatchObject({ supersedes: code, outcome: "fallback", failure: "frame_error" });
  const page = await loadThreadWorkspace(USER_A, THREAD_A, ON);
  const shown = page?.tabs[0]?.elements[0];
  expect(shown?.kind === "stored" && shown.surface).toMatchObject({ id: element.surfaceId, view: { kind: "blocks" } });
  // And the next edit of it is refused.
  const again = await commitWorkspaceEdit(ctxFor(run), { ops: [editPay(">Salary<", ">Net<")] }, EDIT);
  expect(again).toMatchObject({ ok: false, reason: "invalid", errors: ["ops.0.elementId: This code view failed and cannot be edited. Replace it with a new one."] });
});

test("a failure committed before an edit: the edit is refused and stores nothing", async () => {
  const { code } = await codeViewHead();
  const run = await startRun();
  expect(await markSurfaceFailed(USER_A, code, "frame_error")).toEqual(PAY_FALLBACK);
  const r = await commitWorkspaceEdit(ctxFor(run), { ops: [editPay(">Pay<", ">Salary<")] }, EDIT);
  expect(r).toMatchObject({ ok: false, reason: "invalid", errors: ["ops.0.elementId: This code view failed and cannot be edited. Replace it with a new one."] });
  expect(await rowsOf()).toHaveLength(2);
});

test("a failure marks only the row an edit_code stored from it: not a legacy update of it, not another user's or thread's row", async () => {
  const { code } = await codeViewHead();
  // A retired present_visual update: a variant 3 row superseding the code view, stored with no workspace row.
  const update = await insertRow({ variant: 3, payload: { variant: 3, title: "New", html: PAY_HTML }, fallback: PAY_FALLBACK, supersedes: code });
  const r = accepted(await commitWorkspaceEdit(ctxFor(await startRun()), { ops: [editPay(">Pay<", ">Salary<")] }, EDIT));
  const element = r.payload.tabs[0]?.elements[0];
  if (element?.type !== "CodeView") throw new Error("expected the code view");
  // Another user cannot mark it, and nothing of user A changes.
  expect(await markSurfaceFailed(USER_B, code, "frame_error")).toBeNull();
  expect(await rowText(code)).toMatchObject({ outcome: "valid", failure: null });
  await markSurfaceFailed(USER_A, code, "frame_error");
  expect(await rowText(element.surfaceId)).toMatchObject({ outcome: "fallback", failure: "frame_error" });
  expect(await rowText(update)).toMatchObject({ outcome: "valid", failure: null });
});

test("a document that is not well-formed text is refused with a line, never a database error, on both paths", async () => {
  const { code } = await codeViewHead();
  await db.sql`UPDATE agent_surfaces SET payload = jsonb_set(payload, '{html}', to_jsonb(${PAY_HTML.replace(">Pay<", ">Pay \u{1F600}<")}::text)) WHERE id = ${code}`;
  const run = await startRun();
  // Final review M1: the lone surrogate is in the call itself, so the raw-input scan refuses it first.
  const split = await commitWorkspaceEdit(ctxFor(run), { ops: [editPay("\uD83D", "x")] }, EDIT);
  expect(split).toMatchObject({ ok: false, reason: "invalid", errors: [NOT_WELL_FORMED_INPUT_LINE] });
  const fresh = { id: "half", type: "CodeView", title: "Half", html: "<div>\uD83D</div>" };
  const added = await commitWorkspaceEdit(ctxFor(run), { ops: [{ op: "add_element", tabId: "calc", element: fresh }] }, EDIT);
  expect(added).toMatchObject({ ok: false, reason: "invalid", errors: [NOT_WELL_FORMED_INPUT_LINE] });
  expect(await rowsOf()).toHaveLength(2);
});

// Final review M1: a lone surrogate in native element text or a tab state value is refused with the
// fixed line, never a database error, and stores nothing.
test("an unpaired surrogate in a callout, a verdict or a tab state value is refused with a line, never a database error", async () => {
  await insertRow({ payload: workspace(1, [{ id: "notes", elements: [note("n1")] }]) });
  const run = await startRun();
  for (const ops of [
    [{ op: "add_element", tabId: "notes", element: { ...note("n2"), text: "Half \uD83D" } }],
    [{ op: "set_element", elementId: "n1", set: { text: "End \uDE00" } }],
    [{ op: "set_tab_state", tabId: "notes", state: { focus: "\uD83D" } }],
  ]) {
    const r = await commitWorkspaceEdit(ctxFor(run), { ops }, EDIT);
    expect(r).toMatchObject({ ok: false, reason: "invalid", errors: [NOT_WELL_FORMED_INPUT_LINE] });
  }
  expect(await rowsOf()).toHaveLength(1);
});

// Stage 4 review F3: an add then an edit_code that puts U+0000 in the document gets the invalid line
// back, never a database error, and stores nothing.
test("a NUL character in an edit is refused with a line, never a database error", async () => {
  await codeViewHead();
  const run = await startRun();
  const fresh = { id: "fresh", type: "CodeView", title: "Fresh", html: "<div>Draft</div>" };
  const r = await commitWorkspaceEdit(
    ctxFor(run),
    { ops: [{ op: "add_element", tabId: "calc", element: fresh }, { op: "edit_code", elementId: "fresh", edits: [{ find: "Draft", replace: "Dr\u0000aft" }] }] },
    EDIT,
  );
  expect(r).toMatchObject({ ok: false, reason: "invalid", errors: [NUL_CHARACTER_LINE] });
  expect(await rowsOf()).toHaveLength(2);
});

// Task 4.2: a document is readable exactly when edit_code could edit it, for this user and thread only.
test("loadReadableCodeDocuments returns the documents edit_code could edit, and no other row's", async () => {
  const { code } = await codeViewHead();
  const legacy = await insertRow({ variant: 1, payload: V1_PAYLOAD });
  const ids = [code, legacy];
  expect(await loadReadableCodeDocuments(USER_A, THREAD_A, ids)).toEqual({ [code]: PAY_HTML });
  // Another thread, another user, and an empty or malformed id list read nothing.
  expect(await loadReadableCodeDocuments(USER_A, THREAD_A2, ids)).toEqual({});
  expect(await loadReadableCodeDocuments(USER_B, THREAD_A, ids)).toEqual({});
  expect(await loadReadableCodeDocuments(USER_A, THREAD_A, [])).toEqual({});
  expect(await loadReadableCodeDocuments(USER_A, THREAD_A, ["nope"])).toEqual({});
  // The same failure edit_code refuses (no fallback, a failure recorded) hides the document.
  await db.sql`UPDATE agent_surfaces SET failure = 'frame_error' WHERE id = ${code}`;
  expect(await loadReadableCodeDocuments(USER_A, THREAD_A, ids)).toEqual({});
  await db.sql`UPDATE agent_surfaces SET failure = NULL, fallback_payload = NULL WHERE id = ${code}`;
  expect(await loadReadableCodeDocuments(USER_A, THREAD_A, ids)).toEqual({});
});
