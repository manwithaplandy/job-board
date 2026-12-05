// The live loader (spec section 8): turns what stored views name (LiveBindings) into data read
// from the database now, never from a stored snapshot. Server-only (it imports the readers).
// The pure parts, LiveBindings, bindingsOfGathered and reviewFingerprint, live in liveBindings.ts
// and PLACEHOLDER_METRIC_SPEC, StoredBindings and parseStoredBindings in gatheredSchema.ts; they
// are re-exported here so the loader's surface is one import for server code.
import { emptyGathered, type GatheredData } from "@/lib/agent/gathered";
import { PLACEHOLDER_METRIC_SPEC } from "@/lib/agent/gatheredSchema";
import { readProfileSummary } from "@/lib/agent/tools/read";
import { capApplicationRows, capShortlistRows, LIST_ROWS_MAX } from "@/lib/agent/tools/workspaceRead";
import { canonicalJson } from "@/lib/agent/cache";
import { emptyMemoDoc } from "@/lib/workspaces/memoSchema";
import { listApplications } from "@/lib/workspaces/applications";
import { listDocuments } from "@/lib/workspaces/documents";
import { readJobFactsByIds, readReviewFactsByIds } from "@/lib/workspaces/liveFacts";
import { getMemo } from "@/lib/workspaces/memo";
import { runMetric } from "@/lib/workspaces/metrics/queries";
import { listShortlist } from "@/lib/workspaces/shortlist";
import type { DocumentMeta, JobFacts, MemoDoc, MetricResult, MetricSpec, ProfileSummary, ReviewFacts, ShortlistState } from "@/lib/workspaces/types";
import type { LiveBindings } from "./liveBindings";
import type { LiveListName } from "@/components/agent/blocks/types";

export { PLACEHOLDER_METRIC_SPEC, parseStoredBindings, type StoredBindings } from "@/lib/agent/gatheredSchema";
export { bindingsOfGathered, reviewFingerprint, type LiveBindings } from "./liveBindings";
export { bindingsOfWorkspace } from "./native";

export interface LiveData {
  gathered: GatheredData;
  missingJobIds: string[];
  failedMetricRefs: number[];
  /** Lists of a stored binding that came back without a member it names; never for "all". */
  shrunkLists: LiveListName[];
  /**
   * The current shortlist state of each of the binding's own jobs that passes the posting gate
   * (none for a job with no shortlist row). For host-drawn controls only, never part of
   * `gathered`: a frame is never handed a shortlist row its record did not name.
   */
  shortlistStates: Record<string, ShortlistState>;
}

/** The database pool holds three connections: at most this many reads of one call run at a time. */
const READ_CONCURRENCY = 2;

/** Runs `tasks` with at most `limit` in flight; each task handles its own failure or the first one rejects the call. */
async function runLimited(tasks: Array<() => Promise<void>>, limit: number): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) await tasks[next++]();
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
}

const metricKey = (spec: MetricSpec): string => JSON.stringify(canonicalJson(spec));

function wanted(bindings: readonly LiveBindings[], pick: (b: LiveBindings) => string[] | "all"): boolean {
  return bindings.some((b) => {
    const v = pick(b);
    return v === "all" || v.length > 0;
  });
}

/** "all" in live order; otherwise the named rows that exist, in the binding's (the stored record's) order. */
function keep<T>(rows: readonly T[], ids: string[] | "all", idOf: (row: T) => string): T[] {
  if (ids === "all") return [...rows];
  const byId = new Map(rows.map((r) => [idOf(r), r]));
  return [...new Set(ids)].flatMap((id) => byId.get(id) ?? []);
}

/** How many rows of a list a binding gets: all of them for "all", else the tool's cap (LIST_ROWS_MAX). */
function rowCap(ids: string[] | "all"): number {
  return ids === "all" ? Infinity : LIST_ROWS_MAX;
}

/** Whether a stored binding's list came back without one of the members it names. */
function shrank(ids: string[] | "all", kept: readonly unknown[]): boolean {
  return ids !== "all" && kept.length < new Set(ids).size;
}

/** One read for many views: the union is read once, then projected back per binding, in order. */
export async function loadLiveData(userId: string, bindings: readonly LiveBindings[]): Promise<LiveData[]> {
  const jobIds = [...new Set(bindings.flatMap((b) => b.jobIds))];
  const reviewIds = [...new Set(bindings.flatMap((b) => b.reviewJobIds))];
  const specs = new Map<string, MetricSpec>();
  for (const b of bindings) for (const s of b.metricSpecs) if (s) specs.set(metricKey(s), s);

  let jobs: Record<string, JobFacts> = {};
  let reviews: Record<string, ReviewFacts> = {};
  let shortlist: Awaited<ReturnType<typeof listShortlist>> = [];
  let applications: Awaited<ReturnType<typeof listApplications>> = [];
  let documents: DocumentMeta[] = [];
  let profile: ProfileSummary | null = null;
  let memo: MemoDoc | null = null;
  const results = new Map<string, MetricResult | null>();

  const tasks: Array<() => Promise<void>> = [];
  if (jobIds.length > 0) tasks.push(async () => void (jobs = await readJobFactsByIds(userId, jobIds)));
  if (reviewIds.length > 0) tasks.push(async () => void (reviews = await readReviewFactsByIds(userId, reviewIds)));
  // The shortlist list also gives the current state of the jobs a view names (shortlistStates).
  if (wanted(bindings, (b) => b.shortlistJobIds) || jobIds.length > 0) tasks.push(async () => void (shortlist = await listShortlist(userId)));
  if (wanted(bindings, (b) => b.applicationIds)) tasks.push(async () => void (applications = await listApplications(userId)));
  if (wanted(bindings, (b) => b.documentIds)) tasks.push(async () => void (documents = await listDocuments(userId)));
  if (bindings.some((b) => b.profile)) tasks.push(async () => void (profile = await readProfileSummary(userId)));
  if (bindings.some((b) => b.memo)) {
    tasks.push(async () => {
      const read = await getMemo(userId);
      memo = read === null ? emptyMemoDoc() : read.doc;
    });
  }
  for (const [key, spec] of specs) {
    tasks.push(async () => {
      try {
        results.set(key, await runMetric(userId, spec));
      } catch {
        results.set(key, null);
      }
    });
  }
  await runLimited(tasks, READ_CONCURRENCY);

  // One gate for a posting (spec S8.1): a shortlist or application row is returned only when its
  // job passes the gates readJobFactsByIds applies (get_job's, a closed posting still readable).
  // The jobs already read above carry that answer; the rest are read the same way, in the limiter.
  // Only rows some binding keeps are gated: every row for an "all" binding, the named ones otherwise.
  const kept = <T>(rows: readonly T[], pick: (b: LiveBindings) => string[] | "all", idOf: (row: T) => string): T[] => {
    if (bindings.some((b) => pick(b) === "all")) return [...rows];
    const named = new Set(bindings.flatMap((b) => pick(b)).filter((id) => id !== "all"));
    return rows.filter((r) => named.has(idOf(r)));
  };
  const readIds = new Set(jobIds);
  const keptRows = [...kept(shortlist, (b) => b.shortlistJobIds, (r) => r.jobId), ...kept(applications, (b) => b.applicationIds, (r) => r.id)];
  const unread = [...new Set(keptRows.map((r) => r.jobId))].filter((id) => !readIds.has(id));
  let listJobs: Record<string, JobFacts> = {};
  if (unread.length > 0) await runLimited([async () => void (listJobs = await readJobFactsByIds(userId, unread))], READ_CONCURRENCY);
  const visible = (jobId: string): boolean => Object.hasOwn(jobs, jobId) || Object.hasOwn(listJobs, jobId);

  return bindings.map((b): LiveData => {
    const gathered = emptyGathered();
    const missingJobIds: string[] = [];
    for (const id of new Set(b.jobIds)) {
      const facts = jobs[id];
      if (facts) gathered.jobs[id] = facts;
      else missingJobIds.push(id);
    }
    /** The rows whose job passes the gate; the others' job ids are reported missing. */
    const gated = <T extends { jobId: string }>(rows: T[]): T[] =>
      rows.filter((r) => {
        if (visible(r.jobId)) return true;
        if (!missingJobIds.includes(r.jobId)) missingJobIds.push(r.jobId);
        return false;
      });
    for (const id of new Set(b.reviewJobIds)) {
      const review = reviews[id];
      if (review) gathered.reviews[id] = review;
    }
    // A native element's "all" reads the list in full (spec 8.1: a funnel counts it); a stored record
    // keeps the tool's row cap, which bounds what a code view's frame is handed. Per-row caps apply to both.
    gathered.shortlist = capShortlistRows(gated(keep(shortlist, b.shortlistJobIds, (r) => r.jobId)), rowCap(b.shortlistJobIds));
    gathered.applications = capApplicationRows(gated(keep(applications, b.applicationIds, (r) => r.id)), rowCap(b.applicationIds));
    gathered.documents = keep(documents, b.documentIds, (d) => d.id);
    const stateOf = new Map(shortlist.map((r) => [r.jobId, r.state]));
    const shortlistStates: Record<string, ShortlistState> = {};
    for (const id of Object.keys(gathered.jobs)) {
      const state = stateOf.get(id);
      if (state !== undefined) shortlistStates[id] = state;
    }
    const shrunkLists: LiveListName[] = [];
    if (shrank(b.shortlistJobIds, gathered.shortlist)) shrunkLists.push("shortlist");
    if (shrank(b.applicationIds, gathered.applications)) shrunkLists.push("applications");
    if (shrank(b.documentIds, gathered.documents)) shrunkLists.push("documents");
    gathered.profile = b.profile ? profile : null;
    gathered.memo = b.memo ? memo : null;
    const failedMetricRefs: number[] = [];
    gathered.metrics = b.metricSpecs.map((spec, i): MetricResult => {
      const result = spec === null ? null : (results.get(metricKey(spec)) ?? null);
      if (result !== null) return result;
      failedMetricRefs.push(i);
      return { spec: spec ?? PLACEHOLDER_METRIC_SPEC, n: 0, kind: "value", value: null };
    });
    return { gathered, missingJobIds, failedMetricRefs, shrunkLists, shortlistStates };
  });
}
