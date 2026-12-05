// Views draw from live data (Task 2.3, spec S8.1, S8.3, S14 "live data tests"): a stored
// row's `gathered` names what it shows; the values come from the database when the page
// loads. Every row here stores a snapshot that disagrees with the database, so a value
// read from the snapshot fails. Runs only under `npm run test:db`.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

// The metric reader, unmodified, with a count of how many calls are in flight.
const metrics = vi.hoisted(() => ({ inFlight: 0, maxInFlight: 0, calls: 0 }));
vi.mock("@/lib/workspaces/metrics/queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/workspaces/metrics/queries")>();
  return {
    ...actual,
    runMetric: async (...args: Parameters<typeof actual.runMetric>) => {
      metrics.calls += 1;
      metrics.inFlight += 1;
      metrics.maxInFlight = Math.max(metrics.maxInFlight, metrics.inFlight);
      try {
        // Long enough that calls a second limiter started would overlap.
        await new Promise((resolve) => setTimeout(resolve, 20));
        return await actual.runMetric(...args);
      } finally {
        metrics.inFlight -= 1;
      }
    },
  };
});

import { openTestDb, seedJob, seedProfile, seedReview, USER_A, type TestDb } from "@/lib/testing/dbHarness";
import { serviceSql } from "@/lib/db";
import { emptyGathered, type GatheredData } from "@/lib/agent/gathered";
import { loadHostSurface, loadThreadSurfaces } from "@/lib/agent/surfaces/host";
import { sandboxSnapshot } from "@/lib/agent/surfaces/v3/document";
import { loadThreadWorkspace } from "@/lib/agent/workspace/host";
import { loadLiveData, reviewFingerprint, type LiveBindings } from "@/lib/agent/workspace/liveData";
import { executeIntent } from "@/lib/agent/actions/handlers";
import type { MetricSpec } from "@/lib/workspaces/types";

const THREAD = "11111111-1111-4111-8111-111111111111";
const J = "lever:fixture-co:host-live-j";
const K = "lever:fixture-co:host-live-k";
const L = "lever:fixture-co:host-live-l";
const UNRELATED = [1, 2, 3].map((n) => `lever:fixture-co:host-live-u${n}`);
const APP_A = "00000000-0000-4000-8000-00000000000a";
const APP_B = "00000000-0000-4000-8000-00000000000b";
const M: MetricSpec = { metric: "memo_changes", window: "all" };
const ON = { variant3Enabled: true };

const V3_HTML = '<div id="list"></div><script>host.onInit(function (data, theme) { void data; void theme; });</script>';
const V3_PAYLOAD = { variant: 3, title: "Picks", html: V3_HTML };
const V1_FALLBACK = { variant: 1, blocks: [{ type: "Callout", tone: "info", text: "Picks." }] };
const NATIVE_PAYLOAD = { variant: 1, version: 2, sections: [{ type: "JobSpotlight", jobId: J }] };

let db: TestDb;
let tick = 0;
/** What the turn gathered when the rows were stored: J pays 100,000 at fit 70, A is applied, M counted 3. */
let snapshot: GatheredData;

beforeAll(async () => {
  db = await openTestDb([]);
});
afterAll(async () => {
  await db?.close();
  await serviceSql.end();
});

beforeEach(async () => {
  tick = 0;
  metrics.inFlight = 0;
  metrics.maxInFlight = 0;
  metrics.calls = 0;
  await db.sql`TRUNCATE agent_runs, agent_messages, agent_surfaces, agent_threads`;
  await db.sql`DELETE FROM application_events`;
  await db.sql`DELETE FROM applications`;
  await db.sql`DELETE FROM search_memo_versions`;
  await db.sql`DELETE FROM job_reviews`;
  await db.sql`DELETE FROM profiles WHERE user_id = ${USER_A}`;
  await db.sql`DELETE FROM jobs`;
  await db.sql`INSERT INTO agent_threads (id, user_id) VALUES (${THREAD}, ${USER_A})`;
  await seedProfile(db.sql, USER_A);
  for (const id of [J, K, L, ...UNRELATED]) await seedJob(db.sql, id);
  await seedReview(db.sql, USER_A, J, {
    fit_score: 70,
    pay_min: 100_000,
    pay_max: 100_000,
    requirements: db.sql.json([{ text: "SQL", met: false }]),
  });
  for (const id of [K, L, ...UNRELATED]) await seedReview(db.sql, USER_A, id, { fit_score: 60 });
  await db.sql`INSERT INTO applications (id, user_id, job_id, stage) VALUES (${APP_A}, ${USER_A}, ${J}, 'applied'), (${APP_B}, ${USER_A}, ${L}, 'applied')`;
  for (const v of [1, 2, 3]) {
    await db.sql`INSERT INTO search_memo_versions (user_id, version, doc, changed_by) VALUES (${USER_A}, ${v}, ${db.sql.json({})}, 'user')`;
  }
  // The turn's read: what get_job, get_review, list_applications and run_metric gathered.
  const turn: LiveBindings = {
    jobIds: [J, K, L], reviewJobIds: [J, K, L], metricSpecs: [M], shortlistJobIds: [], applicationIds: [APP_A, APP_B],
    profile: false, memo: false, documentIds: [],
  };
  [{ gathered: snapshot }] = await loadLiveData(USER_A, [turn]);
  expect(snapshot.reviews[J]).toMatchObject({ payMin: 100_000, fitScore: 70 });
  expect(snapshot.applications.find((a) => a.jobId === J)?.stage).toBe("applied");
  expect(snapshot.metrics[0]).toMatchObject({ kind: "value", value: 3 });
  metrics.calls = 0;
  metrics.maxInFlight = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Stores one row with strictly increasing created_at; returns its id. */
async function store(a: { variant: 1 | 2 | 3; payload: object; gathered: object; fallback?: object | null }): Promise<string> {
  tick += 1;
  const fallback = a.fallback === undefined || a.fallback === null ? null : db.sql.json(a.fallback as never);
  const rows = await db.sql`
    INSERT INTO agent_surfaces (user_id, thread_id, variant, payload, fallback_payload, gathered, outcome, created_at)
    VALUES (${USER_A}, ${THREAD}, ${a.variant}, ${db.sql.json(a.payload as never)}, ${fallback},
            ${db.sql.json(a.gathered as never)}, 'valid', '2026-11-01T00:00:00Z'::timestamptz + (${tick} * interval '1 second'))
    RETURNING id`;
  return String(rows[0]?.id);
}

/** The snapshot holding only job J (and its review): the record names one job and no lists. */
function onlyJ(extra: Partial<GatheredData> = {}): GatheredData {
  return { ...emptyGathered(), jobs: { [J]: snapshot.jobs[J] }, reviews: { [J]: snapshot.reviews[J] }, ...extra };
}

async function changeTheDatabase() {
  await db.sql`UPDATE job_reviews SET pay_min = 150000, pay_max = 150000, fit_score = 85 WHERE user_id = ${USER_A} AND job_id = ${J}`;
  await db.sql`UPDATE applications SET stage = 'interviewing' WHERE id = ${APP_A}`;
  await db.sql`UPDATE applications SET stage = 'offer' WHERE id = ${APP_B}`;
  for (const v of [4, 5]) {
    await db.sql`INSERT INTO search_memo_versions (user_id, version, doc, changed_by) VALUES (${USER_A}, ${v}, ${db.sql.json({})}, 'user')`;
  }
}

test("a native row and a code view row show the new pay, score, stage and count, never the snapshot's", async () => {
  const native = await store({ variant: 1, payload: NATIVE_PAYLOAD, gathered: snapshot });
  const code = await store({ variant: 3, payload: V3_PAYLOAD, fallback: V1_FALLBACK, gathered: snapshot });
  await changeTheDatabase();

  for (const id of [native, code]) {
    const host = await loadHostSurface(USER_A, THREAD, id, ON);
    expect(host, id).not.toBeNull();
    const g = host!.gathered;
    expect(g.reviews[J]).toMatchObject({ payMin: 150_000, payMax: 150_000, fitScore: 85 });
    expect(g.applications.find((a) => a.jobId === J)?.stage).toBe("interviewing");
    expect(g.applications.find((a) => a.jobId === L)?.stage).toBe("offer");
    expect(g.metrics[0]).toMatchObject({ kind: "value", value: 5 });
    // No value equals the stored snapshot's.
    expect(g.reviews[J].payMin).not.toBe(snapshot.reviews[J].payMin);
    expect(g.reviews[J].fitScore).not.toBe(snapshot.reviews[J].fitScore);
    expect(g.applications.map((a) => a.stage)).not.toEqual(snapshot.applications.map((a) => a.stage));
    expect(g.metrics[0]).not.toEqual(snapshot.metrics[0]);
    expect(host!.degraded).toBe(false);
  }
  const code3 = await loadHostSurface(USER_A, THREAD, code, ON);
  expect(code3?.view.kind).toBe("sandbox");
  // The frame's data is built from surface.gathered (toSandboxSurface), so it is live too.
  const frame = sandboxSnapshot(code3!.gathered);
  expect(frame.reviews[J]).toMatchObject({ payMin: 150_000, fitScore: 85 });
  expect(frame.applications.find((a) => a.jobId === J)?.stage).toBe("interviewing");
});

test("a deleted job is reported missing and absent from gathered.jobs", async () => {
  const id = await store({ variant: 1, payload: NATIVE_PAYLOAD, gathered: snapshot });
  await db.sql`DELETE FROM jobs WHERE id = ${K}`;
  const host = await loadHostSurface(USER_A, THREAD, id, ON);
  expect(host!.rows.missingJobs).toEqual([K]);
  expect(Object.keys(host!.gathered.jobs).sort()).toEqual([J, L].sort());
  expect(host!.gathered.jobs[K]).toBeUndefined();
});

test("a changed requirement marks the job's evidence stale; an unchanged review does not", async () => {
  const id = await store({ variant: 1, payload: NATIVE_PAYLOAD, gathered: snapshot });
  expect((await loadHostSurface(USER_A, THREAD, id, ON))!.rows.staleEvidence ?? []).toEqual([]);
  await db.sql`UPDATE job_reviews SET requirements = ${db.sql.json([{ text: "SQL", met: true }])} WHERE user_id = ${USER_A} AND job_id = ${J}`;
  const host = await loadHostSurface(USER_A, THREAD, id, ON);
  expect(host!.rows.staleEvidence).toEqual([J]);
  expect(host!.gathered.reviews[J].requirements).toEqual([{ text: "SQL", met: true }]);
});

test("a code view's frame is handed only what its record names, never more", async () => {
  const oneJob = await store({ variant: 3, payload: V3_PAYLOAD, fallback: V1_FALLBACK, gathered: onlyJ() });
  const twoApps = await store({ variant: 3, payload: V3_PAYLOAD, fallback: V1_FALLBACK, gathered: snapshot });
  for (const [i, jobId] of UNRELATED.entries()) {
    await db.sql`INSERT INTO applications (user_id, job_id, stage) VALUES (${USER_A}, ${jobId}, ${i === 0 ? "preparing" : "applied"})`;
  }
  await changeTheDatabase();

  const one = await loadHostSurface(USER_A, THREAD, oneJob, ON);
  expect(one!.view.kind).toBe("sandbox");
  const frameOne = sandboxSnapshot(one!.gathered);
  expect(frameOne.shortlist).toEqual([]);
  expect(frameOne.applications).toEqual([]);
  expect(Object.keys(frameOne.jobs)).toEqual([J]);

  const two = await loadHostSurface(USER_A, THREAD, twoApps, ON);
  const frameTwo = sandboxSnapshot(two!.gathered);
  expect(frameTwo.applications.map((a) => [a.jobId, a.stage]).sort()).toEqual([[J, "interviewing"], [L, "offer"]].sort());
});

test("a row with one retired metric id and one valid job renders the job and reports the metric", async () => {
  const retired = { spec: { metric: "retired_metric", window: "all" }, n: 1, kind: "value", value: 1 };
  const gathered = { ...onlyJ(), metrics: [retired] };
  const blocks = await store({ variant: 1, payload: { variant: 1, blocks: [{ type: "JobCard", jobId: J }] }, gathered });
  const tree = await store({
    variant: 2,
    payload: { variant: 2, title: "Pick", root: { type: "Stack", gap: "3", children: [{ type: "JobTitle", jobId: J }, { type: "Pay", jobId: J }] } },
    fallback: V1_FALLBACK,
    gathered,
  });
  await changeTheDatabase();

  const b = await loadHostSurface(USER_A, THREAD, blocks, ON);
  expect(b).toMatchObject({ degraded: false, view: { kind: "blocks" }, payload: { variant: 1, blocks: [{ type: "JobCard", jobId: J }] } });
  expect(b!.gathered.jobs[J]).toBeDefined();
  expect(b!.gathered.reviews[J].payMin).toBe(150_000);
  expect(b!.rows.metricErrors).toEqual([0]);

  const t = await loadHostSurface(USER_A, THREAD, tree, ON);
  expect(t).toMatchObject({ degraded: false, view: { kind: "tree" } });
  expect(t!.gathered.jobs[J]).toBeDefined();
  expect(t!.gathered.reviews[J].payMin).toBe(150_000);
  expect(t!.rows.metricErrors).toEqual([0]);
});

test("five rows on one thread are hydrated with at most two metric reads in flight", async () => {
  const windows = ["7d", "30d", "90d", "all"] as const;
  for (let i = 0; i < 5; i++) {
    // Distinct definitions, so the one shared read cannot fold them into one.
    const specs: MetricSpec[] = [
      { metric: "memo_changes", window: windows[i % 4] },
      { metric: "applications_by_stage", groupBy: "stage", window: windows[(i + 1) % 4] },
    ];
    const results = specs.map((spec) => ({ ...snapshot.metrics[0], spec }));
    await store({ variant: 1, payload: { variant: 1, blocks: [{ type: "JobCard", jobId: J }] }, gathered: onlyJ({ metrics: results }) });
  }
  const workspace = await loadThreadWorkspace(USER_A, THREAD, ON);
  expect(workspace!.tabs).toHaveLength(5);
  expect(metrics.calls).toBeGreaterThanOrEqual(5);
  expect(metrics.maxInFlight).toBeLessThanOrEqual(2);
  // loadThreadSurfaces makes the same single read.
  metrics.calls = 0;
  metrics.maxInFlight = 0;
  expect(await loadThreadSurfaces(USER_A, THREAD, ON)).toHaveLength(5);
  expect(metrics.calls).toBeGreaterThanOrEqual(5);
  expect(metrics.maxInFlight).toBeLessThanOrEqual(2);
});

test("an application deleted and re-created for the same job is not a member of a record that named the first", async () => {
  // The record read application A for J; A's creation is undone (the undoer deletes the row),
  // then application C is made for J. C is a different application, not the one the turn read.
  const appA = snapshot.applications.find((a) => a.id === APP_A);
  expect(appA).toBeDefined();
  const gathered = onlyJ({ applications: [appA!] });
  const code = await store({ variant: 3, payload: V3_PAYLOAD, fallback: V1_FALLBACK, gathered });
  const blocks = await store({ variant: 1, payload: { variant: 1, blocks: [{ type: "JobCard", jobId: J }] }, gathered });
  const tree = await store({
    variant: 2,
    payload: { variant: 2, title: "Pick", root: { type: "Stack", gap: "3", children: [{ type: "JobTitle", jobId: J }] } },
    fallback: V1_FALLBACK,
    gathered,
  });
  await db.sql`DELETE FROM applications WHERE id = ${APP_A}`;
  const APP_C = "00000000-0000-4000-8000-00000000000c";
  await db.sql`INSERT INTO applications (id, user_id, job_id, stage) VALUES (${APP_C}, ${USER_A}, ${J}, 'interviewing')`;
  await db.sql`INSERT INTO application_events (user_id, application_id, kind, to_stage, actor) VALUES (${USER_A}, ${APP_C}, 'stage', 'interviewing', 'user')`;

  const c = await loadHostSurface(USER_A, THREAD, code, ON);
  expect(c!.view.kind).toBe("sandbox");
  const frame = sandboxSnapshot(c!.gathered);
  expect(frame.applications).toEqual([]);
  expect(JSON.stringify(frame)).not.toContain("interviewing");
  expect(Object.keys(frame.jobs)).toEqual([J]);

  for (const id of [blocks, tree]) {
    const host = await loadHostSurface(USER_A, THREAD, id, ON);
    expect(host!.degraded, id).toBe(false);
    expect(host!.gathered.applications, id).toEqual([]);
  }
});

const GATED_COMPANY = 7;
const S = "lever:gated-co:host-live-s";
const T = "lever:gated-co:host-live-t";
const APP_T = "00000000-0000-4000-8000-00000000000d";

/** A shortlisted job S and a tracked job T at Gated Co, both visible; the record a code view's turn read. */
async function seedGated(): Promise<GatheredData> {
  await db.sql`DELETE FROM company_overrides WHERE user_id = ${USER_A}`;
  await db.sql`INSERT INTO companies (id, name, ats, token) VALUES (${GATED_COMPANY}, 'Gatedcompanyname', 'lever', 'gated-co')
               ON CONFLICT (id) DO NOTHING`;
  await seedJob(db.sql, S, { company_id: GATED_COMPANY, title: "Sigmashortlisttitle" });
  await seedJob(db.sql, T, { company_id: GATED_COMPANY, title: "Tautrackedtitle" });
  await seedReview(db.sql, USER_A, S, { fit_score: 88 });
  await seedReview(db.sql, USER_A, T, { fit_score: 77 });
  await db.sql`INSERT INTO shortlist_items (user_id, job_id, state, set_by) VALUES (${USER_A}, ${S}, 'shortlisted', 'user')`;
  await db.sql`INSERT INTO applications (id, user_id, job_id, stage) VALUES (${APP_T}, ${USER_A}, ${T}, 'applied')`;
  const turn: LiveBindings = {
    jobIds: [J], reviewJobIds: [J], metricSpecs: [], shortlistJobIds: [S], applicationIds: [APP_T],
    profile: false, memo: false, documentIds: [],
  };
  const [{ gathered }] = await loadLiveData(USER_A, [turn]);
  expect(gathered.shortlist.map((r) => r.jobId)).toEqual([S]);
  expect(gathered.applications.map((r) => r.jobId)).toEqual([T]);
  return gathered;
}

for (const [label, gate] of [
  ["the user excludes the company", async () => {
    await db.sql`INSERT INTO company_overrides (user_id, company_id, verdict) VALUES (${USER_A}, ${GATED_COMPANY}, 'exclude')`;
  }],
  ["the user's review is removed", async () => {
    await db.sql`DELETE FROM job_reviews WHERE user_id = ${USER_A} AND job_id IN (${S}, ${T})`;
  }],
] as const) {
  test(`a shortlisted and a tracked job reach no frame once ${label}`, async () => {
    const gathered = await seedGated();
    const code = await store({ variant: 3, payload: V3_PAYLOAD, fallback: V1_FALLBACK, gathered });
    try {
      await gate();
      const host = await loadHostSurface(USER_A, THREAD, code, ON);
      expect(host!.view.kind).toBe("sandbox");
      const text = JSON.stringify(sandboxSnapshot(host!.gathered));
      for (const word of ["Sigmashortlisttitle", "Tautrackedtitle", "Gatedcompanyname", S, T]) expect(text).not.toContain(word);
      expect([...host!.rows.missingJobs!].sort()).toEqual([S, T].sort());

      // A native element's whole lists ("all") follow the same gate.
      const [all] = await loadLiveData(USER_A, [{
        jobIds: [], reviewJobIds: [], metricSpecs: [], shortlistJobIds: "all", applicationIds: "all", profile: false, memo: false, documentIds: [],
      }]);
      expect(all.gathered.shortlist.map((r) => r.jobId)).not.toContain(S);
      expect(all.gathered.applications.map((r) => r.jobId)).not.toContain(T);
      expect(all.gathered.applications.map((r) => r.jobId).sort()).toEqual([J, L].sort());
      expect([...all.missingJobIds].sort()).toEqual([S, T].sort());
    } finally {
      await db.sql`DELETE FROM company_overrides WHERE user_id = ${USER_A}`;
    }
  });
}

test("a code view's footer offers no apply action for a closed job and no action for a job that became unavailable", async () => {
  const payload = {
    ...V3_PAYLOAD,
    hostActions: [
      { name: "application.set_stage", jobId: J, stage: "applied" },
      { name: "shortlist.set", jobId: J, state: "shortlisted" },
      { name: "shortlist.set", jobId: K, state: "shortlisted" },
      { name: "shortlist.set", jobId: L, state: "shortlisted" },
    ],
  };
  const code = await store({ variant: 3, payload, fallback: V1_FALLBACK, gathered: snapshot });
  const before = await loadHostSurface(USER_A, THREAD, code, ON);
  expect(before!.hostActions?.map((a) => a.intent)).toEqual(payload.hostActions);

  // J closes; K's review is removed (K now fails get_job's gates).
  await db.sql`UPDATE jobs SET closed_at = '2026-01-01T00:00:00Z' WHERE id = ${J}`;
  await db.sql`DELETE FROM job_reviews WHERE user_id = ${USER_A} AND job_id = ${K}`;
  const after = await loadHostSurface(USER_A, THREAD, code, ON);
  expect(after!.gathered.jobs[J]?.closed).toBe(true);
  expect(after!.rows.missingJobs).toEqual([K]);
  expect(after!.hostActions?.map((a) => a.intent)).toEqual([
    { name: "shortlist.set", jobId: J, state: "shortlisted" },
    { name: "shortlist.set", jobId: L, state: "shortlisted" },
  ]);
});

test("a record's applications keep its order after an update, and a deleted one marks the list shrunk", async () => {
  const gathered = { ...snapshot, applications: [APP_A, APP_B].map((id) => snapshot.applications.find((a) => a.id === id)!) };
  const id = await store({ variant: 3, payload: V3_PAYLOAD, fallback: V1_FALLBACK, gathered });
  await db.sql`UPDATE applications SET stage = 'offer', updated_at = now() + interval '1 hour' WHERE id = ${APP_B}`;
  const host = await loadHostSurface(USER_A, THREAD, id, ON);
  expect(sandboxSnapshot(host!.gathered).applications.map((a) => [a.jobId, a.stage])).toEqual([[J, "applied"], [L, "offer"]]);
  expect(host!.rows.shrunkLists).toBeUndefined();
  await db.sql`DELETE FROM applications WHERE id = ${APP_A}`;
  const after = await loadHostSurface(USER_A, THREAD, id, ON);
  expect(after!.gathered.applications.map((a) => a.id)).toEqual([APP_B]);
  expect(after!.rows.shrunkLists).toEqual(["applications"]);
});

test("a stored matrix with no shortlist row for J shows J shortlisted after the write and a reload; a code view's frame does not gain the row", async () => {
  await db.sql`DELETE FROM shortlist_items WHERE user_id = ${USER_A}`;
  const record = onlyJ({ jobs: { [J]: snapshot.jobs[J], [K]: snapshot.jobs[K] }, reviews: { [J]: snapshot.reviews[J], [K]: snapshot.reviews[K] } });
  const matrix = await store({
    variant: 1,
    payload: { variant: 1, version: 2, sections: [{ type: "TradeoffMatrix", jobIds: [J, K], showWeightSliders: false }] },
    gathered: record,
  });
  const code = await store({ variant: 3, payload: V3_PAYLOAD, fallback: V1_FALLBACK, gathered: record });
  const before = await loadHostSurface(USER_A, THREAD, matrix, ON);
  expect(before!.view.kind).toBe("reactive");
  expect(before!.rows.shortlistStates).toEqual({});

  // The press, through the agent intent path, then the reload.
  const out = await executeIntent(USER_A, { threadId: THREAD, surfaceId: matrix, raw: { name: "shortlist.set", jobId: J, state: "shortlisted" }, source: "host", email: null });
  expect(out).toMatchObject({ kind: "done", toast: "Shortlist updated." });
  const after = await loadHostSurface(USER_A, THREAD, matrix, ON);
  expect(after!.rows.shortlistStates).toEqual({ [J]: "shortlisted" });
  expect(after!.gathered.shortlist).toEqual([]);

  const frame = await loadHostSurface(USER_A, THREAD, code, ON);
  expect(frame!.view.kind).toBe("sandbox");
  const handed = sandboxSnapshot(frame!.gathered);
  expect(handed.shortlist).toEqual([]);
  expect(JSON.stringify(handed)).not.toContain("shortlisted");
});

// Plan Task 3.5: a stored workspace's native elements, drawn by the app from the same single live
// read as its views. A view keeps its record's membership; a native element sees the current lists.
function workspacePayload(tabs: Array<{ id: string; elements: object[] }>): object {
  return { variant: 1, version: 3, rev: 1, focusTabId: null, tabs: tabs.map((t) => ({ id: t.id, label: t.id, elements: t.elements })) };
}

test("a stored workspace with a native matrix and a code view: the frame is handed what its record names, the matrix the user's current lists", async () => {
  await db.sql`DELETE FROM shortlist_items WHERE user_id = ${USER_A}`;
  await db.sql`INSERT INTO shortlist_items (user_id, job_id, state, set_by) VALUES (${USER_A}, ${K}, 'shortlisted', 'user'), (${USER_A}, ${UNRELATED[0]}, 'later', 'user')`;
  const code = await store({ variant: 3, payload: V3_PAYLOAD, fallback: V1_FALLBACK, gathered: onlyJ() });
  await store({
    variant: 1,
    payload: workspacePayload([
      {
        id: "compare",
        elements: [
          { id: "matrix", type: "TradeoffMatrix", jobIds: [J, K] },
          { id: "picks", type: "CodeView", title: "Picks", surfaceId: code },
        ],
      },
    ]),
    gathered: emptyGathered(),
  });

  const ws = await loadThreadWorkspace(USER_A, THREAD, ON);
  const elements = ws!.tabs[0].elements;
  const view = elements.find((e) => e.id === "picks");
  if (view?.kind !== "stored") throw new Error("the code view is a stored element");
  expect(view.surface.view.kind).toBe("sandbox");
  const handed = sandboxSnapshot(view.surface.gathered);
  expect(Object.keys(handed.jobs)).toEqual([J]);
  expect(handed.shortlist).toEqual([]);
  expect(handed.applications).toEqual([]);

  expect(elements.find((e) => e.id === "matrix")).toEqual({ id: "matrix", kind: "native", section: { type: "TradeoffMatrix", jobIds: [J, K] }, metricSpecs: [] });
  expect(Object.keys(ws!.gathered.jobs).sort()).toEqual([J, K].sort());
  expect(ws!.gathered.reviews[J]).toMatchObject({ fitScore: 70 });
  expect(ws!.gathered.shortlist.map((r) => r.jobId).sort()).toEqual([K, UNRELATED[0]].sort());
  expect(ws!.gathered.applications.map((r) => r.id).sort()).toEqual([APP_A, APP_B].sort());
  // Host-drawn controls read the named jobs' states; the unrelated row is in the list, not here.
  expect(ws!.rows.shortlistStates).toEqual({ [K]: "shortlisted" });
});

test("native funnel definitions run live into the metric list; a prep element reads its package; stale evidence is judged per element", async () => {
  const resume = { name: "Avery Example", headline: "", contact: "", summary: "Platform engineer", skills: [], experience: [], education: [], certifications: [] };
  await db.sql`INSERT INTO application_packages (user_id, job_id, resume_json) VALUES (${USER_A}, ${J}, ${db.sql.json(resume)})`;
  const RATE: MetricSpec = { metric: "response_rate", window: "30d" };
  const evidence = [{ requirementIndex: 0, evidence: "Wrote SQL reports", gap: false }];
  await store({
    variant: 1,
    payload: workspacePayload([
      { id: "funnel", elements: [{ id: "f", type: "FunnelDiagnostic", trendMetric: M, responseRateMetric: RATE }] },
      {
        id: "prep",
        elements: [
          { id: "prep-noted", type: "ApplicationWorkspace", jobId: J, evidenceRows: evidence, reviewFingerprint: reviewFingerprint(snapshot.reviews[J]) },
          { id: "prep-plain", type: "ApplicationWorkspace", jobId: J },
        ],
      },
    ]),
    gathered: emptyGathered(),
  });

  const ws = await loadThreadWorkspace(USER_A, THREAD, ON);
  const funnel = ws!.tabs[0].elements[0];
  if (funnel.kind !== "native" || funnel.section.type !== "FunnelDiagnostic") throw new Error("native funnel");
  expect(funnel.metricSpecs).toEqual([M, RATE]);
  expect(ws!.gathered.metrics[funnel.section.trendMetricRef!]).toMatchObject({ spec: M, kind: "value", value: 3 });
  expect(ws!.gathered.metrics[funnel.section.responseRateMetricRef!]?.spec).toEqual(RATE);
  expect(ws!.rows.metricErrors).toEqual([]);
  expect(typeof ws!.rows.now).toBe("string");
  expect(ws!.rows.packages?.[J]).toMatchObject({ status: "prepared", resume: { name: "Avery Example" } });
  expect(ws!.rows.staleEvidenceElements).toEqual([]);

  await db.sql`UPDATE job_reviews SET requirements = ${db.sql.json([{ text: "SQL", met: true }])} WHERE user_id = ${USER_A} AND job_id = ${J}`;
  const after = await loadThreadWorkspace(USER_A, THREAD, ON);
  // Only the element written against the earlier review; one with no evidence rows is never stale.
  expect(after!.rows.staleEvidenceElements).toEqual(["prep-noted"]);
});

test("a native element's intent, sent for the workspace row, is carried out; one naming a gone posting is refused", async () => {
  await db.sql`DELETE FROM shortlist_items WHERE user_id = ${USER_A}`;
  const head = await store({ variant: 1, payload: workspacePayload([{ id: "compare", elements: [{ id: "matrix", type: "TradeoffMatrix", jobIds: [J, K] }] }]), gathered: emptyGathered() });
  const press = (jobId: string) =>
    executeIntent(USER_A, { threadId: THREAD, surfaceId: head, raw: { name: "shortlist.set", jobId, state: "shortlisted" }, source: "host", email: null });

  expect(await press(J)).toMatchObject({ kind: "done", toast: "Shortlist updated." });
  expect((await loadThreadWorkspace(USER_A, THREAD, ON))!.rows.shortlistStates).toEqual({ [J]: "shortlisted" });

  await db.sql`DELETE FROM jobs WHERE id = ${K}`;
  expect(await press(K)).toMatchObject({ kind: "done", refused: true });
  const ws = await loadThreadWorkspace(USER_A, THREAD, ON);
  expect(ws!.rows.missingJobs).toEqual([K]);
  expect(ws!.rows.shortlistStates).toEqual({ [J]: "shortlisted" });
});
