import { beforeEach, describe, expect, test, vi } from "vitest";
import type { ApplicationRow, DocumentMeta, JobFacts, MetricResult, MetricSpec, ReviewFacts, ShortlistRow } from "@/lib/workspaces/types";
import { emptyGathered, type GatheredData } from "@/lib/agent/gathered";
import { METRIC_LABELS } from "@/components/agent/blocks/metricLabels";

const m = vi.hoisted(() => ({
  readJobFactsByIds: vi.fn(),
  readReviewFactsByIds: vi.fn(),
  listShortlist: vi.fn(),
  listApplications: vi.fn(),
  listDocuments: vi.fn(),
  getMemo: vi.fn(),
  runMetric: vi.fn(),
  readProfileSummary: vi.fn(),
}));
vi.mock("@/lib/workspaces/liveFacts", () => ({ readJobFactsByIds: m.readJobFactsByIds, readReviewFactsByIds: m.readReviewFactsByIds }));
vi.mock("@/lib/workspaces/shortlist", () => ({ listShortlist: m.listShortlist, SHORTLIST_STATES: ["suggested", "shortlisted", "later", "skipped"] }));
vi.mock("@/lib/workspaces/applications", () => ({ listApplications: m.listApplications, STAGES: ["preparing", "ready", "applied", "interviewing", "offer", "closed"] }));
vi.mock("@/lib/workspaces/documents", () => ({ listDocuments: m.listDocuments }));
vi.mock("@/lib/workspaces/memo", () => ({ getMemo: m.getMemo }));
vi.mock("@/lib/workspaces/metrics/queries", () => ({ runMetric: m.runMetric, MetricSpecError: class extends Error {} }));
vi.mock("@/lib/agent/tools/read", () => ({
  TEXT_CAPS: { title: 200, company: 120, location: 120, reasoning: 2000, listItem: 300 },
  readProfileSummary: m.readProfileSummary,
}));

import {
  PLACEHOLDER_METRIC_SPEC,
  bindingsOfGathered,
  loadLiveData,
  parseStoredBindings,
  reviewFingerprint,
  type LiveBindings,
} from "./liveData";
import { GatheredDataSchema } from "@/lib/agent/gatheredSchema";
import { EVENTS_PER_APPLICATION_MAX, LIST_ROWS_MAX } from "@/lib/agent/tools/workspaceRead";

const job = (id: string, over: Partial<JobFacts> = {}): JobFacts => ({
  jobId: id, title: `Job ${id}`, company: "Acme", location: null, remote: false, url: `https://x/${id}`,
  firstSeenAt: "2026-11-01T00:00:00.000Z", ageDays: 3, closed: false, ...over,
});
const review = (id: string, over: Partial<ReviewFacts> = {}): ReviewFacts => ({
  jobId: id, verdict: "approve", fitScore: 80, skillsScore: 70, experienceScore: 60, compScore: 50,
  payMin: null, payMax: null, payCurrency: null, payPeriod: null, workArrangement: null, seniority: null,
  redFlags: [], skillGaps: [], requirements: [{ text: "TypeScript", met: true }], reasoning: "ok", stale: false, ...over,
});
const shortlistRow = (id: string): ShortlistRow => ({
  jobId: id, state: "shortlisted", reasonCode: null, reasonText: null, briefWhy: null, briefRisk: null,
  setBy: "user", updatedAt: "2026-11-02T00:00:00.000Z", job: job(id), fitScore: 80,
});
const appRow = (id: string, events = 0): ApplicationRow => ({
  id: `app-${id}`, jobId: id, stage: "applied", closedReason: null, nextStepOn: null, updatedAt: "2026-11-02T00:00:00.000Z",
  job: job(id),
  events: Array.from({ length: events }, (_, i) => ({ id: i, kind: "note" as const, fromStage: null, toStage: null, note: `n${i}`, actor: "user" as const, createdAt: "2026-11-02T00:00:00.000Z" })),
  documents: { resume: false, cover: false, outdated: false },
});
const doc = (id: string): DocumentMeta => ({ id, kind: "resume", filename: `${id}.pdf`, mime: "application/pdf", bytes: 1, extraction: "ok", createdAt: "2026-11-01T00:00:00.000Z" });
const spec = (metric: MetricSpec["metric"], window: MetricSpec["window"] = "30d"): MetricSpec => ({ metric, window });
const resultOf = (s: MetricSpec): MetricResult => ({ spec: s, n: 3, kind: "value", value: 7 });

const none: LiveBindings = { jobIds: [], reviewJobIds: [], metricSpecs: [], shortlistJobIds: [], applicationIds: [], profile: false, memo: false, documentIds: [] };

beforeEach(() => {
  vi.resetAllMocks();
  m.readJobFactsByIds.mockImplementation(async (_u: string, ids: string[]) => Object.fromEntries(ids.filter((i) => i !== "gone").map((i) => [i, job(i)])));
  m.readReviewFactsByIds.mockImplementation(async (_u: string, ids: string[]) => Object.fromEntries(ids.filter((i) => i !== "gone").map((i) => [i, review(i)])));
  m.listShortlist.mockResolvedValue([shortlistRow("a"), shortlistRow("b"), shortlistRow("c")]);
  m.listApplications.mockResolvedValue([appRow("a"), appRow("b"), appRow("c")]);
  m.listDocuments.mockResolvedValue([doc("d1"), doc("d2")]);
  m.getMemo.mockResolvedValue(null);
  m.readProfileSummary.mockResolvedValue({ name: "Ann", titles: [], yearsOfExperience: null, education: [], preferredLocations: [], workAuthorized: null, needsSponsorship: null });
  m.runMetric.mockImplementation(async (_u: string, s: MetricSpec) => resultOf(s));
});

describe("bindingsOfGathered", () => {
  test("a record with jobs and nothing else names no shortlist, application or document rows", () => {
    const g: GatheredData = { ...emptyGathered(), jobs: { a: job("a") } };
    expect(bindingsOfGathered({ gathered: g, badMetricRefs: [] })).toEqual({
      jobIds: ["a"], reviewJobIds: [], metricSpecs: [], shortlistJobIds: [], applicationIds: [], profile: false, memo: false, documentIds: [],
    });
  });

  test("names exactly what the record held, and null for a bad metric slot", () => {
    const g: GatheredData = {
      ...emptyGathered(),
      jobs: { a: job("a"), b: job("b") },
      reviews: { a: review("a") },
      shortlist: [shortlistRow("b")],
      applications: [appRow("a")],
      documents: [doc("d2")],
      metrics: [resultOf(spec("response_rate")), resultOf(PLACEHOLDER_METRIC_SPEC)],
    };
    const b = bindingsOfGathered({ gathered: g, badMetricRefs: [1] });
    expect(b.jobIds).toEqual(["a", "b"]);
    expect(b.reviewJobIds).toEqual(["a"]);
    expect(b.shortlistJobIds).toEqual(["b"]);
    expect(b.applicationIds).toEqual(["app-a"]);
    expect(b.documentIds).toEqual(["d2"]);
    expect(b.metricSpecs).toEqual([spec("response_rate"), null]);
    expect(b.profile).toBe(false);
  });
});

describe("parseStoredBindings", () => {
  test("one retired metric does not fail the record", () => {
    const raw = { ...emptyGathered(), jobs: { a: job("a") }, metrics: [resultOf(spec("response_rate")), { spec: { metric: "retired_metric", window: "30d" }, n: 1, kind: "value", value: 1 }] };
    const parsed = parseStoredBindings(raw);
    expect(parsed?.badMetricRefs).toEqual([1]);
    expect(Object.keys(parsed?.gathered.jobs ?? {})).toEqual(["a"]);
    expect(parsed?.gathered.metrics).toHaveLength(2);
    expect(GatheredDataSchema.safeParse(parsed?.gathered).success).toBe(true);
  });

  test("a record that does not match otherwise is null", () => {
    expect(parseStoredBindings("nope")).toBeNull();
    expect(parseStoredBindings({ ...emptyGathered(), jobs: "x" })).toBeNull();
    expect(parseStoredBindings({ ...emptyGathered(), metrics: "x" })).toBeNull();
  });
});

describe("loadLiveData", () => {
  test("two bindings sharing a job read it once", async () => {
    const out = await loadLiveData("u", [
      { ...none, jobIds: ["a", "b"], reviewJobIds: ["a"] },
      { ...none, jobIds: ["b", "c"], reviewJobIds: ["a", "c"] },
    ]);
    expect(m.readJobFactsByIds).toHaveBeenCalledTimes(1);
    expect([...m.readJobFactsByIds.mock.calls[0][1]].sort()).toEqual(["a", "b", "c"]);
    expect(m.readReviewFactsByIds).toHaveBeenCalledTimes(1);
    expect([...m.readReviewFactsByIds.mock.calls[0][1]].sort()).toEqual(["a", "c"]);
    expect(Object.keys(out[0].gathered.jobs)).toEqual(["a", "b"]);
    expect(Object.keys(out[1].gathered.jobs)).toEqual(["b", "c"]);
    expect(Object.keys(out[0].gathered.reviews)).toEqual(["a"]);
    expect(Object.keys(out[1].gathered.reviews).sort()).toEqual(["a", "c"]);
  });

  test("nothing is read for bindings that name nothing", async () => {
    const out = await loadLiveData("u", [none]);
    for (const fn of Object.values(m)) expect(fn).not.toHaveBeenCalled();
    expect(out[0].gathered).toEqual(emptyGathered());
  });

  test("a binding with applicationIds [app-a] gets only that application", async () => {
    const out = await loadLiveData("u", [{ ...none, applicationIds: ["app-a"] }, { ...none, applicationIds: "all" }]);
    expect(out[0].gathered.applications.map((r) => r.jobId)).toEqual(["a"]);
    expect(out[1].gathered.applications).toHaveLength(3);
    expect(m.listApplications).toHaveBeenCalledTimes(1);
  });

  test("a later application for the same job is not the application a binding names", async () => {
    m.listApplications.mockResolvedValue([{ ...appRow("a"), id: "app-a-2" }]);
    const out = await loadLiveData("u", [{ ...none, applicationIds: ["app-a"] }]);
    expect(out[0].gathered.applications).toEqual([]);
  });

  test("a binding with shortlistJobIds [] gets no shortlist rows though the account has three", async () => {
    const out = await loadLiveData("u", [{ ...none, jobIds: ["a"], shortlistJobIds: [] }]);
    expect(out[0].gathered.shortlist).toEqual([]);
    // The list is read once for the named job's current state, which goes to the host's rows only.
    expect(m.listShortlist).toHaveBeenCalledTimes(1);
    expect(out[0].shortlistStates).toEqual({ a: "shortlisted" });
  });

  test("shortlistStates covers exactly the binding's own jobs that pass the gate", async () => {
    m.listShortlist.mockResolvedValue([shortlistRow("a"), shortlistRow("b"), shortlistRow("gone")]);
    const out = await loadLiveData("u", [{ ...none, jobIds: ["a", "c", "gone"] }, none]);
    expect(out[0].shortlistStates).toEqual({ a: "shortlisted" });
    expect(out[0].gathered.shortlist).toEqual([]);
    expect(out[1].shortlistStates).toEqual({});
  });

  test("a binding with documentIds [] gets no document though the account has two", async () => {
    const out = await loadLiveData("u", [{ ...none, documentIds: [] }, { ...none, documentIds: ["d2"] }]);
    expect(out[0].gathered.documents).toEqual([]);
    expect(out[1].gathered.documents.map((d) => d.id)).toEqual(["d2"]);
    expect(m.listDocuments).toHaveBeenCalledTimes(1);
  });

  test("profile and memo are read only for a binding that holds one", async () => {
    const out = await loadLiveData("u", [{ ...none, profile: true, memo: true }, none]);
    expect(out[0].gathered.profile?.name).toBe("Ann");
    expect(out[0].gathered.memo).not.toBeNull();
    expect(out[1].gathered.profile).toBeNull();
    expect(out[1].gathered.memo).toBeNull();
  });

  test("shortlist and application rows keep the tool's per-row caps", async () => {
    m.listApplications.mockResolvedValue([appRow("a", EVENTS_PER_APPLICATION_MAX + 4)]);
    const out = await loadLiveData("u", [{ ...none, shortlistJobIds: "all", applicationIds: "all" }]);
    expect(out[0].gathered.applications[0].events).toHaveLength(EVENTS_PER_APPLICATION_MAX);
    expect(out[0].gathered.applications[0].events[0].id).toBe(4);
  });

  // Final review M4 (spec 8.1): a native element reads the user's current lists in full, so a funnel
  // with no stage metric counts every application. A stored record's binding keeps today's row cap:
  // it bounds what a code view's frame is handed.
  // The funnel with no stage metric counts gathered.applications (FunnelDiagnosticSection), so 60 rows here is a count of 60.
  test('an "all" binding gets every shortlist and application row; a stored record keeps the LIST_ROWS_MAX cap', async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `j${i}`);
    m.listShortlist.mockResolvedValue(ids.map(shortlistRow));
    m.listApplications.mockResolvedValue(ids.map((id) => appRow(id)));
    const [native, record] = await loadLiveData("u", [
      { ...none, shortlistJobIds: "all", applicationIds: "all" },
      { ...none, shortlistJobIds: ids, applicationIds: ids.map((id) => `app-${id}`) },
    ]);
    expect(native.gathered.applications).toHaveLength(60);
    expect(native.gathered.shortlist).toHaveLength(60);
    expect(record.gathered.applications).toHaveLength(LIST_ROWS_MAX);
    expect(record.gathered.shortlist).toHaveLength(LIST_ROWS_MAX);
    expect(record.gathered.applications.map((r) => r.jobId)).toEqual(ids.slice(0, LIST_ROWS_MAX));
  });

  test("a shortlist or application row whose job fails the gates is dropped and its job reported missing", async () => {
    m.listShortlist.mockResolvedValue([shortlistRow("a"), shortlistRow("gone")]);
    m.listApplications.mockResolvedValue([appRow("gone"), appRow("b")]);
    const out = await loadLiveData("u", [
      { ...none, jobIds: ["a"], shortlistJobIds: "all", applicationIds: "all" },
      { ...none, shortlistJobIds: ["gone"], applicationIds: ["app-b"] },
    ]);
    // The rows' jobs not read as bindings' jobs are read through the same gated reader, once.
    expect(m.readJobFactsByIds).toHaveBeenCalledTimes(2);
    expect([...m.readJobFactsByIds.mock.calls[1][1]].sort()).toEqual(["b", "gone"]);
    expect(out[0].gathered.shortlist.map((r) => r.jobId)).toEqual(["a"]);
    expect(out[0].gathered.applications.map((r) => r.jobId)).toEqual(["b"]);
    expect(out[0].missingJobIds).toEqual(["gone"]);
    expect(out[1].gathered.shortlist).toEqual([]);
    expect(out[1].gathered.applications.map((r) => r.jobId)).toEqual(["b"]);
    expect(out[1].missingJobIds).toEqual(["gone"]);
  });

  test("a stored record's lists come back in the record's order, not the live query's", async () => {
    // The live queries order by update time: c was updated last, so it comes first.
    m.listShortlist.mockResolvedValue([shortlistRow("c"), shortlistRow("b"), shortlistRow("a")]);
    m.listApplications.mockResolvedValue([appRow("c"), appRow("b"), appRow("a")]);
    m.listDocuments.mockResolvedValue([doc("d2"), doc("d1")]);
    const out = await loadLiveData("u", [
      { ...none, shortlistJobIds: ["a", "c"], applicationIds: ["app-a", "app-b", "app-c"], documentIds: ["d1", "d2"] },
      { ...none, shortlistJobIds: "all", applicationIds: "all", documentIds: "all" },
    ]);
    expect(out[0].gathered.shortlist.map((r) => r.jobId)).toEqual(["a", "c"]);
    expect(out[0].gathered.applications.map((r) => r.id)).toEqual(["app-a", "app-b", "app-c"]);
    expect(out[0].gathered.documents.map((d) => d.id)).toEqual(["d1", "d2"]);
    expect(out[0].shrunkLists).toEqual([]);
    // "all" (a native element's whole list) keeps the live order and never shrinks.
    expect(out[1].gathered.shortlist.map((r) => r.jobId)).toEqual(["c", "b", "a"]);
    expect(out[1].shrunkLists).toEqual([]);
  });

  test("a list that lost a member the record names is reported shrunk", async () => {
    m.listShortlist.mockResolvedValue([shortlistRow("b")]);
    m.listApplications.mockResolvedValue([appRow("a"), appRow("gone")]);
    m.listDocuments.mockResolvedValue([doc("d1")]);
    const out = await loadLiveData("u", [
      { ...none, shortlistJobIds: ["a", "b"], applicationIds: ["app-a", "app-gone"], documentIds: ["d1", "d1"] },
      { ...none, shortlistJobIds: ["b"], applicationIds: ["app-a"], documentIds: ["d9"] },
    ]);
    // a's shortlist row was removed; gone's application fails the gate (F2).
    expect(out[0].shrunkLists).toEqual(["shortlist", "applications"]);
    expect(out[1].shrunkLists).toEqual(["documents"]);
  });

  test("the posting gate reads only the rows some binding keeps: one named application of 300 gates one id", async () => {
    m.listApplications.mockResolvedValue(Array.from({ length: 300 }, (_, i) => appRow(`j${i}`)));
    m.listShortlist.mockResolvedValue(Array.from({ length: 300 }, (_, i) => shortlistRow(`s${i}`)));
    await loadLiveData("u", [{ ...none, applicationIds: ["app-j7"], shortlistJobIds: ["s3"] }]);
    const gated = m.readJobFactsByIds.mock.calls.flatMap((c) => [...c[1]]);
    expect(gated.sort()).toEqual(["j7", "s3"]);
    // An "all" binding keeps, and so gates, every row.
    m.readJobFactsByIds.mockClear();
    await loadLiveData("u", [{ ...none, applicationIds: "all" }]);
    expect(m.readJobFactsByIds.mock.calls.flatMap((c) => [...c[1]])).toHaveLength(300);
  });

  test("a missing job is reported and absent", async () => {
    const out = await loadLiveData("u", [{ ...none, jobIds: ["a", "gone"], reviewJobIds: ["gone"] }]);
    expect(out[0].missingJobIds).toEqual(["gone"]);
    expect(Object.keys(out[0].gathered.jobs)).toEqual(["a"]);
    expect(out[0].gathered.reviews).toEqual({});
  });

  test("two metrics where the second throws: the slot is filled and flagged", async () => {
    m.runMetric.mockImplementation(async (_u: string, s: MetricSpec) => {
      if (s.metric === "skip_reasons") throw new Error("boom");
      return resultOf(s);
    });
    const out = await loadLiveData("u", [{ ...none, metricSpecs: [spec("response_rate"), spec("skip_reasons")] }]);
    expect(out[0].failedMetricRefs).toEqual([1]);
    expect(out[0].gathered.metrics[0]).toEqual(resultOf(spec("response_rate")));
    expect(out[0].gathered.metrics[1]).toEqual({ spec: spec("skip_reasons"), n: 0, kind: "value", value: null });
    expect(GatheredDataSchema.safeParse(out[0].gathered).success).toBe(true);
  });

  test("a null definition fails its slot with the placeholder spec, without running", async () => {
    const out = await loadLiveData("u", [{ ...none, metricSpecs: [null, spec("response_rate")] }]);
    expect(out[0].failedMetricRefs).toEqual([0]);
    expect(out[0].gathered.metrics[0]).toEqual({ spec: PLACEHOLDER_METRIC_SPEC, n: 0, kind: "value", value: null });
    expect(METRIC_LABELS[PLACEHOLDER_METRIC_SPEC.metric]).toBeTruthy();
    expect(m.runMetric).toHaveBeenCalledTimes(1);
  });

  test("a metric shared by bindings runs once", async () => {
    const out = await loadLiveData("u", [
      { ...none, metricSpecs: [spec("response_rate")] },
      { ...none, metricSpecs: [{ window: "30d", metric: "response_rate" }, spec("skip_reasons")] },
    ]);
    expect(m.runMetric).toHaveBeenCalledTimes(2);
    expect(out[1].gathered.metrics.map((r) => r.spec.metric)).toEqual(["response_rate", "skip_reasons"]);
  });

  test("never more than two metrics in flight across five bindings", async () => {
    let inFlight = 0;
    let peak = 0;
    m.runMetric.mockImplementation(async (_u: string, s: MetricSpec) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return resultOf(s);
    });
    const windows: MetricSpec["window"][] = ["7d", "30d", "90d", "all"];
    const bindings = Array.from({ length: 5 }, (_, i) => ({
      ...none,
      metricSpecs: [spec("response_rate", windows[i % 4]), spec("skip_reasons", windows[(i + 1) % 4]), spec("time_in_stage", windows[(i + 2) % 4])],
    }));
    const out = await loadLiveData("u", bindings);
    expect(m.runMetric.mock.calls.length).toBeGreaterThan(4);
    expect(peak).toBe(2);
    expect(out.every((o) => o.failedMetricRefs.length === 0)).toBe(true);
  });
});

describe("reviewFingerprint", () => {
  test("empty for no review, stable for equal reviews", () => {
    expect(reviewFingerprint(undefined)).toBe("");
    expect(reviewFingerprint(review("a"))).toBe(reviewFingerprint(review("a")));
    expect(reviewFingerprint(review("a"))).not.toBe("");
  });

  test("changes with a requirement's text, its met, the fit score, the verdict or the reasoning", () => {
    const base = reviewFingerprint(review("a"));
    expect(reviewFingerprint(review("a", { requirements: [{ text: "Rust", met: true }] }))).not.toBe(base);
    expect(reviewFingerprint(review("a", { requirements: [{ text: "TypeScript", met: false }] }))).not.toBe(base);
    expect(reviewFingerprint(review("a", { fitScore: 81 }))).not.toBe(base);
    expect(reviewFingerprint(review("a", { verdict: "deny" }))).not.toBe(base);
    expect(reviewFingerprint(review("a", { reasoning: "different" }))).not.toBe(base);
  });

  test("ignores what is not the assessment", () => {
    expect(reviewFingerprint(review("a", { stale: true, payMin: 5 }))).toBe(reviewFingerprint(review("a")));
  });
});
