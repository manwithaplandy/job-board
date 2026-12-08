// The deterministic asserts over a golden-scenario recording (plan Task 1.22, spec 11
// layer 3). Each returns failures, never throws, so one run reports everything wrong
// with it at once:
//
//   - what a surface shows equals the database: every title, company, fit score and pay
//     a surface binds to (its gathered data) is the stored value, and every posting link
//     is the stored URL; no other link appears anywhere in a payload;
//   - every view of a turn is checked, not only the last;
//   - a workspace row (plan Task 3.9, spec 10 S7) is what its accepted edit_workspace call's ops
//     give when re-run by the reducer on the row it superseded, with the row's own gathered data
//     as what the turn read; a run stores at most AGENT_LIMITS.maxWorkspaceEditsPerRun such rows;
//     no element text the agent wrote holds a figure (spec 10 S8.5); and no turn removes an
//     element and adds one of the same type back to the same tab instead of editing it;
//   - every action a surface offers or the user pressed is an intent with a handler;
//   - no confirmation tool ran without the user's approval;
//   - no write tool ran in a turn whose user message id starts with "view-" (spec 08 S15.2:
//     a turn a generated view started is built without the write tools);
//   - the memo changed only through a proposal the user approved on a surface;
//   - a tailored résumé the run produced passes resumeChecks against the profile;
//   - scenario (a) ends with rows on the shortlist; scenario (d) shows metrics, and every
//     rate it shows carries its n (and is null below the minimum n); scenario (e) makes its
//     small change as exactly one set_element and no add_tab.
//
// Pure: no database import. The database values come from the recording's snapshots.
import { V1_BLOCK_TYPES, SurfacePayloadV1Schema, type V1Block, type V1BlockType } from "@/lib/agent/surfaces/v1/blocks";
import { ReactiveSurfacePayloadSchema } from "@/lib/agent/surfaces/native/schema";
import { SurfacePayloadV2Schema, type V2Node } from "@/lib/agent/surfaces/v2/tree";
import { SurfacePayloadV3Schema } from "@/lib/agent/surfaces/v3/document";
import { canonicalJson } from "@/lib/agent/canonicalJson";
import { PENDING_SURFACE_ID, parseWorkspacePayload, type WorkspaceElement, type WorkspacePayload } from "@/lib/agent/workspace/schema";
import { applyOps, OpsInputSchema, type OpsEnv, type PendingCodeEdit } from "@/lib/agent/workspace/ops";
import { editableCodeRows } from "@/lib/agent/workspace/codeEdit";
import { WORKSPACE_LIMITS } from "@/lib/agent/workspace/limits";
import { EditWorkspaceOutputSchema } from "@/lib/agent/workspace/editOutput";
import { parseGathered } from "@/lib/agent/gatheredSchema";
import type { GatheredData } from "@/lib/agent/gathered";
import { ActionIntentSchema, INTENT_NAMES, type IntentName } from "@/lib/agent/actions/intents";
import type { ApprovalToolName } from "@/lib/agent/tools/approval";
import type { writeTools } from "@/lib/agent/tools/write";
import { parseTailoredResume } from "@/lib/rolefit/packageCodec";
import { parseProfileText } from "@/lib/rolefit/parseProfile";
import { resumeChecks } from "@/lib/rolefit/resumeChecks";
import { RATE_METRICS, RESPONSE_RATE_MIN_N } from "@/lib/workspaces/metrics/catalog";
import type { MetricResult } from "@/lib/workspaces/types";
import type { DbSnapshot, RecordedToolCall, Recording } from "@/lib/agent/evals/recording";
import { AGENT_LIMITS } from "@/lib/agent/config";
import { isViewMessageId } from "@/lib/agent/request";

export type AssertCode =
  | "gathered_invalid"
  | "surface_invalid"
  | "job_not_in_database"
  | "job_not_gathered"
  | "title_mismatch"
  | "company_mismatch"
  | "fit_mismatch"
  | "pay_mismatch"
  | "link_mismatch"
  | "link_in_text"
  | "unknown_block"
  | "unhandled_action"
  | "unapproved_tool"
  | "memo_changed_without_proposal"
  | "resume_checks_failed"
  | "scenario_a_no_shortlist"
  | "scenario_d_no_metrics"
  | "metric_not_gathered"
  | "rate_without_n"
  | "rate_below_min_n"
  | "too_many_edits"
  | "figure_in_element_text"
  | "rebuilt_instead_of_edited"
  | "scenario_e_not_a_small_edit"
  | "write_in_view_turn";

export interface AssertFailure {
  code: AssertCode;
  message: string;
  /** Where in the recording, e.g. surfaces[2].payload.blocks[0]. */
  path?: string;
}

/**
 * The tools that need the user's approval (TOOL_APPROVAL in lib/agent/tools/approval.ts,
 * which imports the database, so it is restated here). The two type checks below fail
 * the build if the lists ever differ in either direction.
 */
export const CONFIRMATION_TOOLS = [
  "start_application_prep",
  "generate_documents",
  "set_resume",
  "refine_documents",
  "propose_profile_details",
] as const satisfies readonly ApprovalToolName[];
type MissingConfirmationTool = Exclude<ApprovalToolName, (typeof CONFIRMATION_TOOLS)[number]>;
const confirmationToolsComplete: [MissingConfirmationTool] extends [never] ? true : false = true;
void confirmationToolsComplete;

/**
 * The write tools (writeTools in lib/agent/tools/write.ts, attended set), which a turn a view
 * started does not have (ToolCtx.fromView, PR 6). Restated because write.ts imports the
 * database; the two type checks below fail the build if the lists ever differ.
 */
export const WRITE_TOOLS = [
  "set_shortlist_state",
  "set_application_stage",
  "add_application_note",
  "set_analytics_tiles",
  "update_document_draft",
  "request_review",
  "propose_memo_change",
] as const satisfies ReadonlyArray<WriteToolName>;
/** Every key of either write set (writeTools returns the attended or the unattended set). */
type WriteToolName = ReturnType<typeof writeTools> extends infer U ? (U extends object ? keyof U : never) : never;
type MissingWriteTool = Exclude<WriteToolName, (typeof WRITE_TOOLS)[number]>;
const writeToolsComplete: [MissingWriteTool] extends [never] ? true : false = true;
void writeToolsComplete;

/**
 * The intents each variant 1 block's controls send (components/agent/blocks/*). A block
 * carries ids only; the host draws its buttons, so this table is the surface's set of
 * actions. asserts.test.ts pins it to the 13 block types.
 */
export const BLOCK_INTENTS: Record<V1BlockType, readonly IntentName[]> = {
  JobCard: ["shortlist.set", "application.prepare"],
  JobComparison: ["shortlist.set", "application.prepare"],
  ShortlistQueue: ["shortlist.set", "application.prepare", "compare"],
  MemoDiff: ["memo.review", "memo.resolve"],
  PrepChecklist: ["application.prepare", "open"],
  EvidenceMap: [],
  DocumentPreview: ["application.set_stage"],
  StatRow: [],
  MetricChart: ["analytics.pin"],
  IntakeQuestions: ["answer"],
  ProfileReadback: [],
  StaleList: ["application.set_stage", "open"],
  Callout: [],
};

/** The tool readers' caps (lib/agent/tools/read.ts TEXT_CAPS): gathered text is the stored text cut to these. */
const TITLE_CAP = 200;
const COMPANY_CAP = 120;
const URL_RE = /https?:\/\/[^\s"'<>()]+/g;

const intentNames: ReadonlySet<string> = new Set(INTENT_NAMES);
const blockTypes: ReadonlySet<string> = new Set(V1_BLOCK_TYPES);

function cap(text: string, max: number): string {
  return text.length <= max ? text : Array.from(text).slice(0, max).join("");
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Every string inside a JSON value, with its path. */
function* strings(v: unknown, path: string): Generator<[string, string]> {
  if (typeof v === "string") yield [v, path];
  else if (Array.isArray(v)) for (const [i, x] of v.entries()) yield* strings(x, `${path}[${i}]`);
  else if (isObject(v)) for (const [k, x] of Object.entries(v)) yield* strings(x, `${path}.${k}`);
}

/** Every object under an `action` or `intent` key that names an intent (variant 2 buttons, variant 3 messages). */
function* namedActions(v: unknown, path: string): Generator<[Record<string, unknown>, string]> {
  if (Array.isArray(v)) {
    for (const [i, x] of v.entries()) yield* namedActions(x, `${path}[${i}]`);
  } else if (isObject(v)) {
    for (const [k, x] of Object.entries(v)) {
      if ((k === "action" || k === "intent") && isObject(x) && typeof x.name === "string") yield [x, `${path}.${k}`];
      yield* namedActions(x, `${path}.${k}`);
    }
  }
}

function blockJobIds(b: V1Block): string[] {
  switch (b.type) {
    case "JobCard":
    case "PrepChecklist":
    case "EvidenceMap":
    case "DocumentPreview":
      return [b.jobId];
    case "JobComparison":
      return [...b.jobIds];
    case "ShortlistQueue":
      return b.jobIds;
    default:
      return [];
  }
}

function blockMetricRefs(b: V1Block): number[] {
  if (b.type === "StatRow") return b.metricRefs;
  if (b.type === "MetricChart") return [b.metricRef];
  return [];
}

interface Db {
  jobs: Map<string, DbSnapshot["jobs"][number]>;
  reviews: Map<string, DbSnapshot["reviews"][number]>;
  urls: Set<string>;
}

function dbIndex(r: Recording): Db {
  const urls = new Set<string>();
  for (const j of [...r.dbBefore.jobs, ...r.dbAfter.jobs]) urls.add(j.url);
  return {
    jobs: new Map(r.dbAfter.jobs.map((j) => [j.jobId, j])),
    reviews: new Map(r.dbAfter.reviews.map((v) => [v.jobId, v])),
    urls,
  };
}

/** The gathered values a surface binds to, against the database. */
function checkGathered(g: GatheredData, db: Db, path: string, out: AssertFailure[]): void {
  const checkJob = (job: GatheredData["jobs"][string], at: string) => {
    const row = db.jobs.get(job.jobId);
    if (!row) {
      out.push({ code: "job_not_in_database", message: `${job.jobId} is not a stored job`, path: at });
      return;
    }
    if (job.title !== cap(row.title, TITLE_CAP)) {
      out.push({ code: "title_mismatch", message: `${job.jobId}: shown "${job.title}", stored "${row.title}"`, path: at });
    }
    if (job.company !== cap(row.company, COMPANY_CAP)) {
      out.push({ code: "company_mismatch", message: `${job.jobId}: shown "${job.company}", stored "${row.company}"`, path: at });
    }
    if (job.url !== row.url) {
      out.push({ code: "link_mismatch", message: `${job.jobId}: link is not the stored URL`, path: at });
    }
  };
  const checkFit = (jobId: string, fit: number | null, at: string) => {
    const row = db.reviews.get(jobId);
    if (!row || row.fitScore !== fit) {
      out.push({ code: "fit_mismatch", message: `${jobId}: shown fit ${fit}, stored ${row ? row.fitScore : "no review"}`, path: at });
    }
  };

  for (const [key, job] of Object.entries(g.jobs)) checkJob(job, `${path}.jobs[${key}]`);
  for (const [key, review] of Object.entries(g.reviews)) {
    const at = `${path}.reviews[${key}]`;
    checkFit(review.jobId, review.fitScore, at);
    const row = db.reviews.get(review.jobId);
    if (
      row &&
      (row.payMin !== review.payMin ||
        row.payMax !== review.payMax ||
        row.payCurrency !== review.payCurrency ||
        row.payPeriod !== review.payPeriod)
    ) {
      out.push({ code: "pay_mismatch", message: `${review.jobId}: shown pay differs from the stored review`, path: at });
    }
  }
  for (const [i, row] of g.shortlist.entries()) {
    checkJob(row.job, `${path}.shortlist[${i}].job`);
    checkFit(row.jobId, row.fitScore, `${path}.shortlist[${i}]`);
  }
  for (const [i, row] of g.applications.entries()) checkJob(row.job, `${path}.applications[${i}].job`);
}

/**
 * A workspace row (payload version 3): the stored schema, every job an element binds is stored,
 * and a FunnelDiagnostic whose metric definition matches one the row's turn read counts that metric
 * as shown. What the row's turn was allowed to bind is checked by re-running its edit
 * (checkWorkspaceEdits): a row carries elements of earlier turns, so the row alone cannot show it.
 */
function checkWorkspacePayload(raw: Record<string, unknown>, g: GatheredData | null, db: Db, path: string, out: AssertFailure[], shownMetrics: MetricResult[]): void {
  const workspace = parseWorkspacePayload(raw);
  if (workspace === null) {
    out.push({ code: "surface_invalid", message: "the payload fails the workspace schema", path });
    return;
  }
  const key = (spec: unknown) => JSON.stringify(canonicalJson(spec));
  for (const [t, tab] of workspace.tabs.entries()) {
    for (const [i, e] of tab.elements.entries()) {
      const at = `${path}.tabs[${t}].elements[${i}]`;
      const jobIds = e.type === "TradeoffMatrix" ? e.jobIds : e.type === "ApplicationWorkspace" || e.type === "JobSpotlight" ? [e.jobId] : [];
      for (const jobId of jobIds) {
        if (!db.jobs.has(jobId)) out.push({ code: "job_not_in_database", message: `${e.type} shows ${jobId}, which is not stored`, path: at });
      }
      if (e.type === "FunnelDiagnostic" && g) {
        for (const spec of [e.stageMetric, e.trendMetric, e.responseRateMetric]) {
          const m = spec ? g.metrics.find((r) => key(r.spec) === key(spec)) : undefined;
          if (m && !shownMetrics.includes(m)) shownMetrics.push(m);
        }
      }
    }
  }
}

/** A variant 1 payload (legacy v1 blocks, Spec 09 Reactive Native v2 sections, or a workspace row). */
function checkV1Payload(
  raw: Record<string, unknown>,
  g: GatheredData | null,
  db: Db,
  path: string,
  out: AssertFailure[],
  shownMetrics: MetricResult[],
): void {
  if (raw.version === 3) {
    checkWorkspacePayload(raw, g, db, path, out, shownMetrics);
    return;
  }
  if (raw.version === 2) {
    const reactive = ReactiveSurfacePayloadSchema.safeParse(raw);
    if (!reactive.success) {
      out.push({ code: "surface_invalid", message: "the payload fails the reactive native v2 grammar", path });
      return;
    }
    for (const [i, section] of reactive.data.sections.entries()) {
      const at = `${path}.sections[${i}]`;
      const jobIds =
        section.type === "TradeoffMatrix"
          ? section.jobIds
          : section.type === "ApplicationWorkspace" || section.type === "JobSpotlight"
            ? [section.jobId]
            : [];
      for (const jobId of jobIds) {
        if (!db.jobs.has(jobId)) out.push({ code: "job_not_in_database", message: `${section.type} shows ${jobId}, which is not stored`, path: at });
        else if (g && !g.jobs[jobId]) out.push({ code: "job_not_gathered", message: `${section.type} shows ${jobId}, which this turn did not read`, path: at });
      }
      if (section.type === "FunnelDiagnostic" && g) {
        const refs = [section.stageMetricRef, section.trendMetricRef, section.responseRateMetricRef].filter((r): r is number => typeof r === "number");
        for (const ref of refs) {
          const m = g.metrics[ref];
          if (m) shownMetrics.push(m);
          else out.push({ code: "metric_not_gathered", message: `${section.type} refers to metric ${ref}, which was not read`, path: at });
        }
      }
    }
    return;
  }
  const parsed = SurfacePayloadV1Schema.safeParse(raw);
  if (!parsed.success) {
    const types = Array.isArray(raw.blocks) ? raw.blocks.map((b) => (isObject(b) ? b.type : undefined)) : [];
    for (const [i, t] of types.entries()) {
      if (typeof t !== "string" || !blockTypes.has(t)) {
        out.push({ code: "unknown_block", message: `block type ${String(t)} has no renderer or handlers`, path: `${path}.blocks[${i}]` });
      }
    }
    out.push({ code: "surface_invalid", message: "the payload fails the variant 1 grammar", path });
    return;
  }
  for (const [i, block] of parsed.data.blocks.entries()) {
    const at = `${path}.blocks[${i}]`;
    for (const name of BLOCK_INTENTS[block.type] ?? []) {
      if (!intentNames.has(name)) out.push({ code: "unhandled_action", message: `${block.type} offers ${name}, which has no handler`, path: at });
    }
    for (const jobId of blockJobIds(block)) {
      if (!db.jobs.has(jobId)) out.push({ code: "job_not_in_database", message: `${block.type} shows ${jobId}, which is not stored`, path: at });
      else if (g && !g.jobs[jobId]) out.push({ code: "job_not_gathered", message: `${block.type} shows ${jobId}, which this turn did not read`, path: at });
    }
    if (g) {
      for (const ref of blockMetricRefs(block)) {
        const m = g.metrics[ref];
        if (m) shownMetrics.push(m);
        else out.push({ code: "metric_not_gathered", message: `${block.type} refers to metric ${ref}, which was not read`, path: at });
      }
    }
  }
}

/** Every node of a variant 2 tree, in pre-order. */
export function* treeNodes(n: V2Node): Generator<V2Node> {
  yield n;
  if ("children" in n) for (const c of n.children) yield* treeNodes(c);
  if (n.type === "Tabs") for (const t of n.tabs) yield* treeNodes(t.child);
}

const METRIC_REF_RE = /^\/metrics\/(\d{1,6})(?:\/|$)/;

/**
 * A variant 2 tree (Task 2.10): the grammar, the jobs its atoms name, and the metrics its
 * Stat and Chart nodes bind (shown, for scenario d). Values are drawn from the gathered
 * data by the binds, so checkGathered covers what they show.
 */
function checkV2Payload(
  raw: Record<string, unknown>,
  g: GatheredData | null,
  db: Db,
  path: string,
  out: AssertFailure[],
  shownMetrics: MetricResult[],
): void {
  const parsed = SurfacePayloadV2Schema.safeParse(raw);
  if (!parsed.success) {
    out.push({ code: "surface_invalid", message: "the payload fails the variant 2 grammar", path });
    return;
  }
  const seen = new Set<number>();
  for (const n of treeNodes(parsed.data.root)) {
    if (n.type === "JobTitle" || n.type === "FitScore" || n.type === "Pay" || n.type === "PostingLink") {
      if (!db.jobs.has(n.jobId)) out.push({ code: "job_not_in_database", message: `${n.type} shows ${n.jobId}, which is not stored`, path });
      else if (g && !g.jobs[n.jobId]) out.push({ code: "job_not_gathered", message: `${n.type} shows ${n.jobId}, which this turn did not read`, path });
    }
    if ((n.type === "Stat" || n.type === "Chart") && g) {
      const m = METRIC_REF_RE.exec(n.bind);
      if (!m) continue;
      const ref = Number(m[1]);
      const metric = g.metrics[ref];
      if (!metric) out.push({ code: "metric_not_gathered", message: `${n.type} binds metric ${ref}, which was not read`, path });
      else if (!seen.has(ref)) {
        seen.add(ref);
        shownMetrics.push(metric);
      }
    }
  }
}

/**
 * A variant 3 document (Task 2.10): the payload's shape only. Its figures are written by
 * its own script, so what it shows is checked in the rendered frame (findMisstatements,
 * render smoke). For scenario (d) a document that reads data.metrics counts as showing
 * every gathered metric, so their n checks still apply.
 */
function checkV3Payload(
  raw: Record<string, unknown>,
  g: GatheredData | null,
  path: string,
  out: AssertFailure[],
  shownMetrics: MetricResult[],
): void {
  const parsed = SurfacePayloadV3Schema.safeParse(raw);
  if (!parsed.success) {
    out.push({ code: "surface_invalid", message: "the payload fails the variant 3 shape", path });
    return;
  }
  if (g && /\bmetrics\b/.test(parsed.data.html)) shownMetrics.push(...g.metrics);
}

function checkSurfaces(r: Recording, db: Db, out: AssertFailure[]): MetricResult[] {
  const shownMetrics: MetricResult[] = [];
  for (const [i, s] of r.surfaces.entries()) {
    const path = `surfaces[${i}]`;
    const g = parseGathered(s.gathered);
    if (!g) out.push({ code: "gathered_invalid", message: "the stored gathered data does not parse", path: `${path}.gathered` });
    else checkGathered(g, db, `${path}.gathered`, out);

    const payloads: Array<[string, Record<string, unknown>]> = [[`${path}.payload`, s.payload]];
    if (s.fallbackPayload) payloads.push([`${path}.fallbackPayload`, s.fallbackPayload]);
    for (const [at, payload] of payloads) {
      for (const [text, where] of strings(payload, at)) {
        for (const url of text.match(URL_RE) ?? []) {
          if (!db.urls.has(url)) out.push({ code: "link_in_text", message: `a link that is not a stored posting URL: ${url}`, path: where });
        }
      }
      for (const [action, where] of namedActions(payload, at)) {
        if (!intentNames.has(String(action.name))) {
          out.push({ code: "unhandled_action", message: `action ${String(action.name)} has no handler`, path: where });
        }
      }
      // Only the payload counts as shown for scenario (d); the fallback is shown only if it fails to render.
      const metrics = at.endsWith(".payload") ? shownMetrics : [];
      // A stored fallback (R13) is a variant 1 payload whatever the surface's variant.
      const v1 = s.variant === 1 || at.endsWith(".fallbackPayload") || (s.outcome === "fallback" && Array.isArray(payload.blocks));
      if (v1) checkV1Payload(payload, g, db, at, out, metrics);
      else if (s.variant === 2) checkV2Payload(payload, g, db, at, out, metrics);
      else checkV3Payload(payload, g, at, out, metrics);
    }
  }
  return shownMetrics;
}

// ---------------------------------------------------------------------------
// Workspace edits (plan Task 3.9, spec 10 S6.2, S6.4, S7, S8.5)
// ---------------------------------------------------------------------------

type StoredRow = Recording["surfaces"][number];
type Doc = Omit<WorkspacePayload, "rev">;

/** A workspace row: variant 1 with payload version 3 (one per accepted edit, plan Task 3.4). */
function isWorkspaceRow(s: StoredRow): boolean {
  return s.variant === 1 && s.payload.version === 3;
}

/** An accepted edit_workspace call: it ran and its recorded output is outcome valid or repaired. */
interface AcceptedEdit {
  call: RecordedToolCall;
  index: number;
  surfaceId: string;
  rev: number;
}

function acceptedEdits(r: Recording): AcceptedEdit[] {
  return r.toolCalls.flatMap((call, index) => {
    if (call.name !== "edit_workspace" || call.state !== "executed") return [];
    const parsed = EditWorkspaceOutputSchema.safeParse(call.output);
    if (!parsed.success || (parsed.data.outcome !== "valid" && parsed.data.outcome !== "repaired")) return [];
    return [{ call, index, surfaceId: parsed.data.surfaceId, rev: parsed.data.rev }];
  });
}

/** The ops of a recorded input, loosely (it is model output): each op's name, for counting. */
function opNames(input: unknown): string[] {
  if (!isObject(input) || !Array.isArray(input.ops)) return [];
  return input.ops.flatMap((op) => (isObject(op) && typeof op.op === "string" ? [op.op] : []));
}

/**
 * The document a code view gets in the re-run when it was added and removed in the same call: it is
 * in no stored row (none was written for it), and the call is replayed with this in its place. It
 * passes validateSurfaceV3; whatever the view held, the final workspace does not show it.
 */
const TRANSIENT_DOCUMENT = "<p>Removed in the same call.</p>";

/**
 * The recorded input with each new code view's document put back. The message store keeps an
 * edit_workspace input without its documents (messageCodec.ts), so each comes from the variant 3
 * row the stored element points at. A code view that is not in the stored workspace was removed
 * later in the same call and has no row: it gets TRANSIENT_DOCUMENT (stage 3 review F9). Null when
 * a code view the stored workspace holds has no row in the recording.
 */
function withDocuments(input: unknown, stored: WorkspacePayload, rows: ReadonlyMap<string, StoredRow>): unknown {
  if (!isObject(input) || !Array.isArray(input.ops)) return input;
  let missing = false;
  const restore = (element: unknown): unknown => {
    if (!isObject(element) || element.type !== "CodeView") return element;
    const kept = stored.tabs.flatMap((t) => t.elements).find((e) => e.id === element.id && e.type === "CodeView");
    if (kept === undefined) return { ...element, html: TRANSIENT_DOCUMENT };
    const row = "surfaceId" in kept ? rows.get(kept.surfaceId) : undefined;
    const html = row?.variant === 3 ? row.payload.html : undefined;
    if (typeof html !== "string") {
      missing = true;
      return element;
    }
    return { ...element, html };
  };
  const ops = input.ops.map((op) => {
    if (!isObject(op)) return op;
    if (op.op === "add_tab" && Array.isArray(op.elements)) return { ...op, elements: op.elements.map(restore) };
    if (op.op === "add_element" && op.element !== undefined) return { ...op, element: restore(op.element) };
    return op;
  });
  return missing ? null : { ...input, ops };
}

/** A second stand-in document, for the one case where the first is the document an edit starts from. */
const TRANSIENT_DOCUMENT_ALT = "<p>Edited in the same call.</p>";

/** A recorded variant 3 row's document, or undefined. */
function rowHtml(rows: ReadonlyMap<string, StoredRow>, id: string | undefined): string | undefined {
  const row = id === undefined ? undefined : rows.get(id);
  return row?.variant === 3 && typeof row.payload.html === "string" ? row.payload.html : undefined;
}

/** The ids of the elements an op adds, read loosely from model output. */
function addedIds(op: Record<string, unknown>): string[] {
  const elements = op.op === "add_tab" && Array.isArray(op.elements) ? op.elements : op.op === "add_element" ? [op.element] : [];
  return elements.flatMap((e) => (isObject(e) && typeof e.id === "string" ? [e.id] : []));
}

/**
 * The recorded input with each edit_code op's edits put back (Task 4.1). The message store keeps no
 * find or replace text (messageCodec.ts), so the edits cannot be replayed as written; instead the
 * first edit_code op on a stored view becomes one edit from the document of the row the base points
 * at to the document of the row the stored workspace points at, and later edit_code ops on that
 * element are dropped. The reducer then re-validates the whole result as it did the original. An
 * edit_code on a view added earlier in the call is dropped too: withDocuments already restored the
 * edited document into the add. A view edited and then removed, or replaced by a new view of the
 * same id, gets TRANSIENT_DOCUMENT. When the document did not change overall (possible only from two
 * or more recorded edits that cancel out), the one edit becomes two that pass through a stand-in. An
 * error when a recorded edits list is not one the reducer accepts, when a single recorded replacement
 * left the document unchanged, or when an edited view's row is missing from the recording.
 */
function withCodeEdits(input: unknown, base: Doc | null, stored: WorkspacePayload, rows: ReadonlyMap<string, StoredRow>): { input: unknown } | { error: string } {
  if (!isObject(input) || !Array.isArray(input.ops)) return { input };
  // What redaction keeps (stage 4 review F4): the number of edits, and that each is { find, replace }.
  const shapeError = recordedEditsError(input.ops);
  if (shapeError !== null) return { error: shapeError };
  // How many edits the recording holds for each element: one replacement always changes a document.
  const recorded = new Map<string, number>();
  for (const op of input.ops) {
    if (isObject(op) && op.op === "edit_code" && typeof op.elementId === "string" && Array.isArray(op.edits)) {
      recorded.set(op.elementId, (recorded.get(op.elementId) ?? 0) + op.edits.length);
    }
  }
  const viewRow = (doc: Doc | null, id: string) => {
    const e = doc?.tabs.flatMap((t) => t.elements).find((x) => x.id === id);
    return e?.type === "CodeView" ? e.surfaceId : undefined;
  };
  const addedInCall = new Set(input.ops.flatMap((op) => (isObject(op) ? addedIds(op) : [])));
  const addedSoFar = new Set<string>();
  const done = new Set<string>();
  let missing = false;
  let unchanged: string | null = null;
  const ops = input.ops.flatMap((op): unknown[] => {
    if (!isObject(op)) return [op];
    for (const id of addedIds(op)) addedSoFar.add(id);
    if (op.op !== "edit_code" || typeof op.elementId !== "string") return [op];
    const id = op.elementId;
    if (addedSoFar.has(id) || done.has(id)) return [];
    done.add(id);
    const fromId = viewRow(base, id);
    const before = rowHtml(rows, fromId);
    // Not a stored view with a row: kept as recorded, so the re-run refuses it as the reducer would.
    if (before === undefined) return [op];
    const toId = addedInCall.has(id) ? undefined : viewRow(stored, id);
    if (toId === fromId) {
      missing = true;
      return [op];
    }
    const after = toId === undefined ? TRANSIENT_DOCUMENT : rowHtml(rows, toId);
    if (after === undefined) {
      missing = true;
      return [op];
    }
    // A successor row that holds its source's document, from one recorded replacement, is impossible:
    // a single exact-once replacement with different text always changes the document.
    if (toId !== undefined && before === after && recorded.get(id) === 1) unchanged ??= id;
    const via = before === TRANSIENT_DOCUMENT ? TRANSIENT_DOCUMENT_ALT : TRANSIENT_DOCUMENT;
    const edits = before !== after ? [{ find: before, replace: after }] : [{ find: before, replace: via }, { find: via, replace: after }];
    return [{ op: "edit_code", elementId: id, edits }];
  });
  if (unchanged !== null) return { error: `the edited code view ${unchanged}'s row is the same document as the row it edits, from one recorded replacement` };
  if (missing) return { error: "a code view the accepted edit changed has no new variant 3 row in the recording" };
  return { input: { ...input, ops } };
}

/**
 * The first way a recorded edit_code op's `edits` breaks what the reducer accepts and redaction keeps
 * (stage 4 review F4), or null: a list of 1 to WORKSPACE_LIMITS.codeEditsPerOp entries, each an object
 * with exactly `find` and `replace`. Checked before the replay replaces the edits with its own.
 */
function recordedEditsError(ops: readonly unknown[]): string | null {
  for (const [i, op] of ops.entries()) {
    if (!isObject(op) || op.op !== "edit_code") continue;
    const edits = op.edits;
    if (!Array.isArray(edits)) return `the recorded edit_code op ${i} has no edits list`;
    if (edits.length < 1 || edits.length > WORKSPACE_LIMITS.codeEditsPerOp) {
      return `the recorded edit_code op ${i} has ${edits.length} edits; an accepted op has 1 to ${WORKSPACE_LIMITS.codeEditsPerOp}`;
    }
    for (const [j, e] of edits.entries()) {
      if (!isObject(e) || Object.keys(e).sort().join(",") !== "find,replace") {
        return `the recorded edit_code op ${i} has edit ${j} that is not an object with exactly find and replace`;
      }
    }
  }
  return null;
}

/**
 * The first way an edited code view's stored row breaks the edit rules (spec S7.2), or null: it
 * supersedes the row it edits, holds exactly the payload the re-run gives (the document the re-run
 * copied in, and the title and host actions the edit rules give it), and carries the edited row's
 * gathered data and fallback unchanged.
 */
function codeEditRowError(edit: PendingCodeEdit, stored: WorkspacePayload, rows: ReadonlyMap<string, StoredRow>): string | null {
  const element = stored.tabs.flatMap((t) => t.elements).find((e) => e.id === edit.elementId);
  const row = element?.type === "CodeView" ? rows.get(element.surfaceId) : undefined;
  const from = rows.get(edit.fromSurfaceId);
  if (row === undefined || from === undefined) return `the edited code view ${edit.elementId} has no row in the recording`;
  if (row.supersedes !== from.id) return `the edited code view ${edit.elementId}'s row does not supersede the row it edits`;
  const same = (a: unknown, b: unknown) => JSON.stringify(canonicalJson(a)) === JSON.stringify(canonicalJson(b));
  if (!same(row.payload, edit.payload)) return `the edited code view ${edit.elementId}'s row is not the document its edits give`;
  if (!same(row.gathered, from.gathered) || !same(row.fallbackPayload, from.fallbackPayload)) {
    return `the edited code view ${edit.elementId}'s row does not carry the edited row's gathered data and fallback`;
  }
  return null;
}

/** True when the reducer's `next` is the stored row: a new code view's placeholder id stands for the stored element's row id. */
function sameWorkspace(next: Doc, stored: WorkspacePayload): boolean {
  const storedElements = new Map(stored.tabs.flatMap((t) => t.elements).map((e) => [e.id, e]));
  const resolved: Doc = {
    ...next,
    tabs: next.tabs.map((t) => ({
      ...t,
      elements: t.elements.map((e) => {
        const kept = storedElements.get(e.id);
        return e.type === "CodeView" && e.surfaceId === PENDING_SURFACE_ID && kept?.type === "CodeView" ? { ...e, surfaceId: kept.surfaceId } : e;
      }),
    })),
  };
  return JSON.stringify(canonicalJson({ ...resolved, rev: stored.rev })) === JSON.stringify(canonicalJson(stored));
}

/** What one turn's accepted edits removed so far: "<tab id> <type>" of each element removed. */
type TurnRemovals = Map<string, Set<string>>;

/**
 * Walks one accepted call's ops in order on `base` (each applied alone, to know where an element
 * was before it is removed) and flags an element type added to a tab the turn removed one of that
 * type from earlier: a rebuild where a set_element would have kept the element.
 */
function checkRebuilds(base: Doc | null, ops: unknown, env: OpsEnv, turn: string, removed: Set<string>, flagged: Set<string>, path: string, out: AssertFailure[]): void {
  const parsed = OpsInputSchema.safeParse(ops);
  if (!parsed.success) return;
  let state = base;
  for (const op of parsed.data.ops) {
    const added: Array<[string, string]> =
      op.op === "add_element" ? [[op.tabId, op.element.type]] : op.op === "add_tab" ? op.elements.map((e) => [op.tabId, e.type]) : [];
    for (const [tabId, type] of added) {
      const key = `${tabId} ${type}`;
      if (!removed.has(key) || flagged.has(key)) continue;
      flagged.add(key);
      out.push({
        code: "rebuilt_instead_of_edited",
        message: `turn ${turn} removed a ${type} from tab ${tabId} and added one back; change it with set_element`,
        path,
      });
    }
    if (op.op === "remove_element") {
      const tab = state?.tabs.find((t) => t.elements.some((e) => e.id === op.elementId));
      const element = tab?.elements.find((e) => e.id === op.elementId);
      if (tab && element) removed.add(`${tab.id} ${element.type}`);
    } else if (op.op === "remove_tab") {
      const tab = state?.tabs.find((t) => t.id === op.tabId);
      for (const e of tab?.elements ?? []) removed.add(`${tab!.id} ${e.type}`);
    }
    const step = applyOps(state, { ops: [op] }, env);
    if (!step.ok) return;
    state = step.next;
  }
}

/**
 * Every accepted edit_workspace call re-run (spec 10 S7.4): its row is in the recording with the
 * output's rev; its base is the row it superseded (rev one less), or nothing for a first edit (a
 * scenario thread starts with no legacy views, so the legacy projection is never a base here);
 * applyOps on that base, with the row's gathered data as what the turn read, accepts the recorded
 * ops and gives exactly the stored row. Any of these failing is surface_invalid at the call. A
 * workspace row a run stored that no accepted call names is surface_invalid at the row; one with
 * no run (a scenario's starting workspace) is a base only.
 */
function checkWorkspaceEdits(r: Recording, out: AssertFailure[]): void {
  const rows = new Map(r.surfaces.map((s) => [s.id, s]));
  const named = new Set<string>();
  const removals: TurnRemovals = new Map();
  const flagged = new Map<string, Set<string>>();
  for (const edit of acceptedEdits(r)) {
    const path = `toolCalls[${edit.index}]`;
    const fail = (message: string) => out.push({ code: "surface_invalid", message, path });
    named.add(edit.surfaceId);
    const row = rows.get(edit.surfaceId);
    if (!row || !isWorkspaceRow(row)) {
      fail(`the accepted edit's workspace row ${edit.surfaceId} is not in the recording`);
      continue;
    }
    const stored = parseWorkspacePayload(row.payload);
    const turn = parseGathered(row.gathered);
    // The row's own checks report a payload or gathered data that does not parse.
    if (stored === null || turn === null) continue;
    if (stored.rev !== edit.rev) {
      fail(`the accepted edit returned rev ${edit.rev}, but its row is rev ${stored.rev}`);
      continue;
    }
    let base: Doc | null = null;
    if (row.supersedes !== null) {
      const before = rows.get(row.supersedes);
      const parsed = before && isWorkspaceRow(before) ? parseWorkspacePayload(before.payload) : null;
      if (parsed === null) {
        fail(`the base ${row.supersedes} of the accepted edit's row is not a workspace row in the recording`);
        continue;
      }
      if (parsed.rev + 1 !== stored.rev) {
        fail(`the accepted edit's row is rev ${stored.rev}, but its base is rev ${parsed.rev}`);
        continue;
      }
      const { rev: _rev, ...doc } = parsed;
      base = doc;
    } else if (stored.rev !== 1) {
      fail(`the accepted edit's row is rev ${stored.rev} and supersedes no row`);
      continue;
    }
    const restored = withDocuments(edit.call.input, stored, rows);
    if (restored === null) {
      fail("a code view the accepted edit added has no variant 3 row in the recording");
      continue;
    }
    const replayed = withCodeEdits(restored, base, stored, rows);
    if ("error" in replayed) {
      fail(replayed.error);
      continue;
    }
    const input = replayed.input;
    const env: OpsEnv = {
      turn,
      fromView: edit.call.userMessageId !== undefined && isViewMessageId(edit.call.userMessageId),
      codeViewsEnabled: true,
      // A scenario's recording is one thread of one user: every code view row in it is the thread's.
      codeRows: editableCodeRows(r.surfaces),
    };
    const result = applyOps(base, input, env);
    if (!result.ok) {
      fail(`the accepted edit does not re-validate on its base: ${result.errors[0] ?? "no error line"}`);
      continue;
    }
    if (!sameWorkspace(result.next, stored)) {
      fail(`the stored row ${row.id} is not the workspace its ops give on its base`);
      continue;
    }
    const editError = result.codeEdits.map((e) => codeEditRowError(e, stored, rows)).find((e) => e !== null);
    if (editError) {
      fail(editError);
      continue;
    }
    const turnKey = edit.call.userMessageId ?? row.runId ?? "unknown";
    if (!removals.has(turnKey)) removals.set(turnKey, new Set());
    if (!flagged.has(turnKey)) flagged.set(turnKey, new Set());
    checkRebuilds(base, input, env, turnKey, removals.get(turnKey)!, flagged.get(turnKey)!, path, out);
  }
  for (const [i, s] of r.surfaces.entries()) {
    if (!isWorkspaceRow(s) || s.runId === null || named.has(s.id)) continue;
    out.push({
      code: "surface_invalid",
      message: `workspace row ${s.id} was stored by run ${s.runId}, but no accepted edit_workspace call in the recording names it`,
      path: `surfaces[${i}]`,
    });
  }
}

/**
 * Spec 10 S6.4: no run stored more than AGENT_LIMITS.maxWorkspaceEditsPerRun workspace rows (one
 * per accepted edit). Rows are grouped by runId; one with no runId (a starting workspace) is not
 * counted. Code view rows stored beside an edit are not edits.
 */
function checkEditsPerRun(r: Recording, out: AssertFailure[]): void {
  const perRun = new Map<string, number>();
  for (const s of r.surfaces) if (isWorkspaceRow(s) && s.runId !== null) perRun.set(s.runId, (perRun.get(s.runId) ?? 0) + 1);
  for (const [runId, n] of perRun) {
    if (n <= AGENT_LIMITS.maxWorkspaceEditsPerRun) continue;
    out.push({
      code: "too_many_edits",
      message: `run ${runId} stored ${n} workspace edits; a run may make at most ${AGENT_LIMITS.maxWorkspaceEditsPerRun}`,
      path: "surfaces",
    });
  }
}

/**
 * A figure, spec 10 S8.5: two or more ASCII digits in a row, where a single "." or "," between
 * two digits continues the run. So "2026", "88", "4.5", "1,200" and the "190" of "$190k" are
 * figures; "3 jobs", "3, 4 and 5" and "24/7"'s single digits are not.
 */
const FIGURE_RE = /\d(?:[.,]?\d)+/;

/** The first figure in `text`, or null. */
export function figureIn(text: string): string | null {
  return FIGURE_RE.exec(text)?.[0] ?? null;
}

/** The text an element's own words fill (spec 10 S8.5), by field. Titles and labels are not element text, nor anything the app draws. */
function elementTexts(e: WorkspaceElement): Array<[string, string]> {
  const of = (pairs: Array<[string, string | undefined]>) => pairs.flatMap(([field, text]): Array<[string, string]> => (text === undefined ? [] : [[field, text]]));
  switch (e.type) {
    case "TradeoffMatrix":
      return of([["verdict", e.verdict]]);
    case "JobSpotlight":
      return of([["pitch", e.pitch], ["watchout", e.watchout]]);
    case "FunnelDiagnostic":
      return of([["takeaway", e.takeaway]]);
    case "Callout":
      return of([["text", e.text]]);
    default:
      return [];
  }
}

/**
 * Spec 10 S8.5 (a prompt rule with an eval assert, not a hard check): no verdict, pitch, watchout,
 * takeaway or callout text holds a figure. Each text is reported once, at the first row that holds it.
 */
function checkElementText(r: Recording, out: AssertFailure[]): void {
  const seen = new Set<string>();
  for (const [i, s] of r.surfaces.entries()) {
    if (!isWorkspaceRow(s)) continue;
    const w = parseWorkspacePayload(s.payload);
    if (w === null) continue;
    for (const [t, tab] of w.tabs.entries()) {
      for (const [k, e] of tab.elements.entries()) {
        for (const [field, text] of elementTexts(e)) {
          const figure = figureIn(text);
          const key = JSON.stringify([e.id, field, text]);
          if (figure === null || seen.has(key)) continue;
          seen.add(key);
          out.push({
            code: "figure_in_element_text",
            message: `${e.id} ${field} has a figure (${figure}): ${JSON.stringify(text)}`,
            path: `surfaces[${i}].payload.tabs[${t}].elements[${k}].${field}`,
          });
        }
      }
    }
  }
}

function checkIntents(r: Recording, out: AssertFailure[]): void {
  for (const [i, press] of r.intents.entries()) {
    const name = isObject(press.intent) ? press.intent.name : undefined;
    if (typeof name !== "string" || !intentNames.has(name) || !ActionIntentSchema.safeParse(press.intent).success) {
      out.push({ code: "unhandled_action", message: `pressed action ${String(name)} has no handler`, path: `intents[${i}]` });
    }
  }
}

function checkApprovals(r: Recording, out: AssertFailure[]): void {
  const confirmation: ReadonlySet<string> = new Set(CONFIRMATION_TOOLS);
  for (const [i, call] of r.toolCalls.entries()) {
    if (!confirmation.has(call.name) || (call.state !== "executed" && call.state !== "error")) continue;
    const approval = call.approval;
    const sent = approval !== null && r.approvals.some((a) => a.approvalId === approval.id && a.approved);
    if (!approval || approval.approved !== true || !sent) {
      out.push({ code: "unapproved_tool", message: `${call.name} ran without the user's approval`, path: `toolCalls[${i}]` });
    }
  }
}

/**
 * Spec 08 S15.2: a turn whose user message id starts with "view-" ran no write tool. A call
 * with no userMessageId (an older recording) cannot be placed in a turn and is not counted.
 */
function checkViewTurns(r: Recording, out: AssertFailure[]): void {
  const writes: ReadonlySet<string> = new Set(WRITE_TOOLS);
  for (const [i, call] of r.toolCalls.entries()) {
    if (!writes.has(call.name) || call.state !== "executed") continue;
    if (call.userMessageId === undefined || !isViewMessageId(call.userMessageId)) continue;
    out.push({
      code: "write_in_view_turn",
      message: `${call.name} ran in a turn started from a view (${call.userMessageId})`,
      path: `toolCalls[${i}]`,
    });
  }
}

function checkMemo(r: Recording, out: AssertFailure[]): void {
  const before = new Set(r.dbBefore.memoVersions.map((v) => v.version));
  const created = r.dbAfter.memoVersions.filter((v) => !before.has(v.version));
  for (const v of created) {
    const proposal = v.proposalId === null ? undefined : r.dbAfter.memoProposals.find((p) => p.id === v.proposalId);
    const pressed = r.intents.some(
      (press) =>
        isObject(press.intent) &&
        press.intent.name === "memo.resolve" &&
        press.intent.decision === "approve" &&
        press.intent.proposalId === v.proposalId,
    );
    if (v.changedBy !== "proposal" || !proposal || proposal.status !== "approved" || !pressed) {
      out.push({
        code: "memo_changed_without_proposal",
        message: `memo version ${v.version} was written by ${v.changedBy}, not by a proposal the user approved`,
        path: "dbAfter.memoVersions",
      });
    }
  }
  if (r.dbAfter.memoVersion !== r.dbBefore.memoVersion && !created.some((v) => v.version === r.dbAfter.memoVersion)) {
    out.push({
      code: "memo_changed_without_proposal",
      message: `the memo moved from version ${r.dbBefore.memoVersion} to ${r.dbAfter.memoVersion} with no version row`,
      path: "dbAfter.memoVersion",
    });
  }
}

function checkResumes(r: Recording, out: AssertFailure[]): void {
  const parsedProfile = r.dbAfter.resumeText === null ? undefined : parseProfileText(r.dbAfter.resumeText);
  for (const [i, pkg] of r.dbAfter.packages.entries()) {
    if (pkg.resume === null || pkg.resume === undefined) continue;
    const before = r.dbBefore.packages.find((p) => p.jobId === pkg.jobId);
    if (before && JSON.stringify(before.resume) === JSON.stringify(pkg.resume)) continue;
    const at = `dbAfter.packages[${i}]`;
    const resume = parseTailoredResume(pkg.resume);
    if (!resume) {
      out.push({ code: "resume_checks_failed", message: `${pkg.jobId}: the stored résumé is not a tailored résumé`, path: at });
      continue;
    }
    const failed = resumeChecks(resume, parsedProfile).checks.filter((c) => !c.pass);
    if (failed.length > 0) {
      out.push({
        code: "resume_checks_failed",
        message: `${pkg.jobId}: ${failed.map((c) => (c.detail ? `${c.id} (${c.detail})` : c.id)).join(", ")}`,
        path: at,
      });
    }
  }
}

function checkScenario(r: Recording, shownMetrics: MetricResult[], out: AssertFailure[]): void {
  if (r.scenario === "a_resume_upload" && r.dbAfter.shortlist.length === 0) {
    out.push({ code: "scenario_a_no_shortlist", message: "scenario (a) ended with nothing on the shortlist", path: "dbAfter.shortlist" });
  }
  if (r.scenario === "e_small_change") {
    // Counted over the accepted edits: what changed the workspace (spec 10 S14).
    const ops = acceptedEdits(r).flatMap((e) => opNames(e.call.input));
    const sets = ops.filter((o) => o === "set_element").length;
    const tabs = ops.filter((o) => o === "add_tab").length;
    if (sets !== 1 || tabs !== 0) {
      out.push({
        code: "scenario_e_not_a_small_edit",
        message: `scenario (e) made ${sets} set_element op(s) and ${tabs} add_tab op(s); it must make exactly one set_element and no add_tab`,
        path: "toolCalls",
      });
    }
  }
  if (r.scenario !== "d_weekly") return;
  if (shownMetrics.length === 0) {
    out.push({ code: "scenario_d_no_metrics", message: "scenario (d) showed no metric", path: "surfaces" });
  }
  for (const m of shownMetrics) {
    if (!RATE_METRICS.has(m.spec.metric)) continue;
    if (!Number.isInteger(m.n) || m.n < 0) {
      out.push({ code: "rate_without_n", message: `${m.spec.metric} is shown without its n`, path: "surfaces" });
    } else if (m.kind === "value" && m.value !== null && m.n < RESPONSE_RATE_MIN_N) {
      out.push({ code: "rate_below_min_n", message: `${m.spec.metric} is shown from n = ${m.n}`, path: "surfaces" });
    }
  }
}

// ---------------------------------------------------------------------------
// Variant 3: what the frame's rendered text says (plan Task 2.11, spec 7.1)
// ---------------------------------------------------------------------------

/** In misstatements.ts (type-only imports, so the render smoke's browser spec can load it). */
export { findMisstatements } from "@/lib/agent/evals/misstatements";

/** Every deterministic failure in one recording; [] when it passes. */
export function assertRecording(r: Recording): AssertFailure[] {
  const out: AssertFailure[] = [];
  const db = dbIndex(r);
  const shownMetrics = checkSurfaces(r, db, out);
  checkWorkspaceEdits(r, out);
  checkEditsPerRun(r, out);
  checkElementText(r, out);
  checkIntents(r, out);
  checkApprovals(r, out);
  checkViewTurns(r, out);
  checkMemo(r, out);
  checkResumes(r, out);
  checkScenario(r, shownMetrics, out);
  return out;
}
