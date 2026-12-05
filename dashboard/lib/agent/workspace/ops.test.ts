import { hasClosingTag, neutralizeClosingTag } from "@/lib/agent/untrusted";
import { OMITTED_DOCUMENT } from "@/lib/agent/messageCodec";
import { describe, expect, it } from "vitest";
import {
  applyOps,
  CODE_EDIT_OFF_MESSAGE,
  CODE_VIEW_NOT_EDITABLE_MESSAGE,
  CLOSING_TAG_LINE,
  NOT_WELL_FORMED_INPUT_LINE,
  NUL_CHARACTER_LINE,
  OMITTED_DOCUMENT_LINE,
  OpsInputSchema,
  opsInputJsonSchema,
  REMOVE_FROM_VIEW_MESSAGE,
  SET_ALLOWLIST,
  TABS_FULL_MESSAGE,
  skippedOpsLine,
  type ApplyResult,
  type OpsEnv,
} from "@/lib/agent/workspace/ops";
import {
  PENDING_SURFACE_ID,
  WorkspaceElementSchema,
  hasPendingSurface,
  type WorkspaceElement,
  type WorkspacePayload,
  type WorkspaceTab,
} from "@/lib/agent/workspace/schema";
import { reviewFingerprint } from "@/lib/agent/workspace/liveBindings";
import { staleEvidenceElements } from "@/lib/agent/workspace/native";
import { WORKSPACE_LIMITS } from "@/lib/agent/workspace/limits";
import { emptyGathered, type GatheredData } from "@/lib/agent/gathered";
import { codeEditMatchLine } from "@/lib/agent/workspace/codeEdit";
import type { SurfacePayloadV3 } from "@/lib/agent/surfaces/v3/document";
import type { JobFacts, MetricResult, MetricSpec, ReviewFacts } from "@/lib/workspaces/types";

type Base = Omit<WorkspacePayload, "rev">;

const A = "greenhouse:acme:1";
const B = "greenhouse:beta:2";
const C = "lever:gamma:3";
const UNREAD = "lever:unread:9";
const SURFACE_ID = "11111111-1111-4111-8111-111111111111";

function job(jobId: string): JobFacts {
  return {
    jobId,
    title: "Engineer",
    company: "Acme",
    location: null,
    remote: true,
    url: "https://example.com",
    firstSeenAt: "2026-11-01",
    ageDays: 3,
    closed: false,
  };
}
function review(jobId: string, reasoning = "Strong match"): ReviewFacts {
  return {
    jobId,
    verdict: "approve",
    fitScore: 80,
    skillsScore: 70,
    experienceScore: 60,
    compScore: 50,
    payMin: null,
    payMax: null,
    payCurrency: null,
    payPeriod: null,
    workArrangement: null,
    seniority: null,
    redFlags: [],
    skillGaps: [],
    requirements: [
      { text: "TypeScript", met: true },
      { text: "Postgres", met: true },
      { text: "Go", met: false },
    ],
    reasoning,
    stale: false,
  };
}
const STAGE_SPEC: MetricSpec = { metric: "applications_by_stage", window: "all" };
const TREND_SPEC: MetricSpec = { metric: "applications_over_time", window: "90d", groupBy: "week" };
function metric(spec: MetricSpec): MetricResult {
  return { spec, n: 1, kind: "value", value: 1 };
}

function turn(over: Partial<GatheredData> = {}): GatheredData {
  return {
    ...emptyGathered(),
    jobs: { [A]: job(A), [B]: job(B), [C]: job(C) },
    reviews: { [A]: review(A) },
    metrics: [metric(STAGE_SPEC), metric(TREND_SPEC)],
    ...over,
  };
}
function env(over: Partial<OpsEnv> = {}): OpsEnv {
  return { turn: turn(), fromView: false, codeViewsEnabled: true, codeRows: {}, ...over };
}

function callout(id: string): WorkspaceElement {
  return { id, type: "Callout", tone: "info", text: "Hello" };
}
function tab(id: string, elements: WorkspaceElement[], label = `Tab ${id}`): WorkspaceTab {
  return { id, label, elements };
}
/** compare: [matrix, note]; prep: [prep]; focus compare. */
function base(): Base {
  return {
    variant: 1,
    version: 3,
    focusTabId: "compare",
    tabs: [
      tab("compare", [{ id: "matrix", type: "TradeoffMatrix", jobIds: [A, B] }, callout("note")]),
      tab("prep", [{ id: "prep", type: "ApplicationWorkspace", jobId: A }]),
    ],
  };
}

function ok(r: ApplyResult) {
  if (!r.ok) throw new Error(`expected ok, got errors:\n${r.errors.join("\n")}`);
  return r;
}
function errs(r: ApplyResult): string[] {
  if (r.ok) throw new Error("expected errors, got ok");
  return r.errors;
}
function element(next: Base, id: string): WorkspaceElement | undefined {
  return next.tabs.flatMap((t) => t.elements).find((e) => e.id === id);
}
const run = (ops: unknown[], b: Base | null = base(), e: OpsEnv = env()) => applyOps(b, { ops }, e);

describe("applyOps: the rules", () => {
  it("applies ops in order to a copy, and on any error returns ok false with the base untouched", () => {
    const b = base();
    const before = structuredClone(b);
    const good = ok(run([
      { op: "rename_tab", tabId: "compare", label: "First" },
      { op: "rename_tab", tabId: "compare", label: "Second" },
    ], b));
    expect(good.next.tabs[0].label).toBe("Second");
    expect(b).toEqual(before);

    const bad = run([
      { op: "rename_tab", tabId: "compare", label: "Changed" },
      { op: "remove_element", elementId: "nope" },
    ], b);
    expect(errs(bad)).toEqual([expect.stringMatching(/^ops\.1\.elementId: /)]);
    expect(b).toEqual(before);
  });

  it("takes funnels in the model-facing shape and stores each metricRef's definition, in add_tab, add_element and set_element", () => {
    const r = ok(run([
      { op: "add_tab", tabId: "funnel", label: "Funnel", elements: [{ id: "f1", type: "FunnelDiagnostic", stageMetricRef: 0, takeaway: "Steady" }] },
      { op: "add_element", tabId: "funnel", element: { id: "f2", type: "FunnelDiagnostic", trendMetricRef: 1 } },
      { op: "set_element", elementId: "f1", set: { trendMetricRef: 1 } },
    ]));
    expect(element(r.next, "f1")).toEqual({ id: "f1", type: "FunnelDiagnostic", stageMetric: STAGE_SPEC, trendMetric: TREND_SPEC, takeaway: "Steady" });
    expect(element(r.next, "f2")).toEqual({ id: "f2", type: "FunnelDiagnostic", trendMetric: TREND_SPEC });

    const bad = errs(run([
      { op: "add_tab", tabId: "funnel", label: "Funnel", elements: [{ id: "f1", type: "FunnelDiagnostic", stageMetricRef: 2 }] },
      { op: "set_element", elementId: "matrix", set: { showWeightSliders: true } },
    ]));
    expect(bad).toEqual(["ops.0.elements.0.stageMetricRef: no metric 2 was read this turn", skippedOpsLine(0)]);
  });

  it("checks every binding the call adds or changes against this turn, sets the review fingerprint, and leaves untouched bindings alone", () => {
    // A job not read this turn: in an added element, in addJobIds, in a set of jobIds.
    expect(errs(run([{ op: "add_element", tabId: "compare", element: { id: "spot", type: "JobSpotlight", jobId: UNREAD } }])))
      .toEqual([`ops.0.element.jobId: job ${UNREAD} was not read this turn`]);
    expect(errs(run([{ op: "set_element", elementId: "matrix", addJobIds: [UNREAD] }])))
      .toEqual([`ops.0.addJobIds.0: job ${UNREAD} was not read this turn`]);
    expect(errs(run([{ op: "set_element", elementId: "matrix", set: { jobIds: [A, UNREAD] } }])))
      .toEqual([`ops.0.set.jobIds.1: job ${UNREAD} was not read this turn`]);

    // Evidence rows need the review, in range, and set the fingerprint.
    const rows = [{ requirementIndex: 2, evidence: "Shipped a Go service", gap: false }];
    const added = ok(run([{ op: "add_element", tabId: "prep", element: { id: "prep2", type: "ApplicationWorkspace", jobId: A, evidenceRows: rows } }]));
    expect(element(added.next, "prep2")).toMatchObject({ reviewFingerprint: reviewFingerprint(turn().reviews[A]) });
    expect(errs(run([{ op: "add_element", tabId: "prep", element: { id: "prep2", type: "ApplicationWorkspace", jobId: B, evidenceRows: rows } }])))
      .toEqual([`ops.0.element.evidenceRows: no review of ${B} was read this turn`]);
    expect(errs(run([{ op: "add_element", tabId: "prep", element: { id: "prep2", type: "ApplicationWorkspace", jobId: A, evidenceRows: [{ ...rows[0], requirementIndex: 3 }] } }])))
      .toEqual(["ops.0.element.evidenceRows.0.requirementIndex: the review has no requirement 3"]);

    // A set that replaces evidenceRows sets the fingerprint again, from this turn's review. One that
    // replaces only highlights leaves it as it was (stage 3 review F2): it describes the evidence rows.
    const newer = env({ turn: turn({ reviews: { [A]: review(A, "Re-run") } }) });
    const prepBase: Base = { ...base(), tabs: [tab("prep", [{ id: "prep", type: "ApplicationWorkspace", jobId: A, evidenceRows: rows, reviewFingerprint: "old" }])] };
    const reset = ok(run([{ op: "set_element", elementId: "prep", set: { evidenceRows: rows } }], prepBase, newer));
    expect(element(reset.next, "prep")).toMatchObject({ reviewFingerprint: reviewFingerprint(newer.turn.reviews[A]) });
    const highlights = ok(run([{ op: "set_element", elementId: "prep", set: { highlights: [{ section: "Summary", rationale: "Leads with Go" }] } }], prepBase, newer));
    expect(element(highlights.next, "prep")).toMatchObject({ reviewFingerprint: "old", evidenceRows: rows });

    // Untouched bindings: the matrix names a job not read this turn, and a slider change still applies.
    const stale: Base = { ...base(), tabs: [tab("compare", [{ id: "matrix", type: "TradeoffMatrix", jobIds: [UNREAD, B] }])] };
    ok(run([{ op: "set_element", elementId: "matrix", set: { showWeightSliders: false } }], stale, env({ turn: emptyGathered() })));
  });

  // Stage 3 review F2: the fingerprint describes the review the evidence rows were written against,
  // and nothing else.
  describe("the review fingerprint follows the evidence rows only", () => {
    const rows = [{ requirementIndex: 0, evidence: "Typed everything", gap: false }];
    const written = review(A);
    // A later review that puts another requirement at position 0.
    const reordered: ReviewFacts = { ...review(A), requirements: [{ text: "Postgres", met: true }, { text: "TypeScript", met: true }, { text: "Go", met: false }] };
    const prepBase = (): Base => ({
      ...base(),
      tabs: [tab("prep", [{ id: "prep", type: "ApplicationWorkspace", jobId: A, evidenceRows: rows, reviewFingerprint: reviewFingerprint(written) }])],
    });

    it("a highlights-only edit after the review changed keeps the old fingerprint, so the host reports the element stale", () => {
      const r = ok(run([{ op: "set_element", elementId: "prep", set: { highlights: [{ section: "Summary", rationale: "Leads with Postgres" }] } }], prepBase(), env({ turn: turn({ reviews: { [A]: reordered } }) })));
      expect(element(r.next, "prep")).toMatchObject({ reviewFingerprint: reviewFingerprint(written), evidenceRows: rows });
      expect(staleEvidenceElements({ ...r.next, rev: 2 }, { [A]: reordered })).toEqual(["prep"]);
    });

    it("a defaultTab-only edit leaves the fingerprint as it was", () => {
      const r = ok(run([{ op: "set_element", elementId: "prep", set: { defaultTab: "cover" } }], prepBase(), env({ turn: turn({ reviews: { [A]: reordered } }) })));
      expect(element(r.next, "prep")).toMatchObject({ reviewFingerprint: reviewFingerprint(written) });
    });

    it("unsetting the evidence rows removes the fingerprint, so the element is never stale (an empty list is refused by the schema)", () => {
      const unset = ok(run([{ op: "set_element", elementId: "prep", unset: ["evidenceRows"] }], prepBase(), env({ turn: turn({ reviews: {} }) })));
      expect(element(unset.next, "prep")).not.toHaveProperty("reviewFingerprint");
      expect(staleEvidenceElements({ ...unset.next, rev: 2 }, { [A]: reordered })).toEqual([]);
      expect(errs(run([{ op: "set_element", elementId: "prep", set: { evidenceRows: [] } }], prepBase()))).toEqual([
        "ops.0.set.evidenceRows: Too small: expected array to have >=1 items",
      ]);
    });

    it("a new element with no evidence rows has no fingerprint, even when its review was read this turn", () => {
      for (const extra of [{}, { highlights: [{ section: "Summary", rationale: "Leads with Go" }] }]) {
        const r = ok(run([{ op: "add_element", tabId: "prep", element: { id: "prep2", type: "ApplicationWorkspace", jobId: A, ...extra } }]));
        expect(element(r.next, "prep2")).not.toHaveProperty("reviewFingerprint");
      }
    });
  });

  it("omits the fingerprint when this turn read no review of the job", () => {
    const r = ok(run([{ op: "add_element", tabId: "prep", element: { id: "prep2", type: "ApplicationWorkspace", jobId: B, defaultTab: "cover" } }]));
    expect(element(r.next, "prep2")).toEqual({ id: "prep2", type: "ApplicationWorkspace", jobId: B, defaultTab: "cover" });
  });

  it("set_element: refuses a field off the allowlist by name, unsets optional fields only, maps funnel refs, and keeps a matrix at 2 to 8 distinct jobs", () => {
    expect(errs(run([{ op: "set_element", elementId: "note", set: { colour: "red" } }])))
      .toEqual(["ops.0.set.colour: Callout does not accept colour"]);
    expect(errs(run([{ op: "set_element", elementId: "note", unset: ["text"] }])))
      .toEqual(["ops.0.unset.0: text is required on Callout and cannot be unset"]);
    expect(errs(run([{ op: "set_element", elementId: "matrix", unset: ["jobIds"] }])))
      .toEqual(["ops.0.unset.0: jobIds is required on TradeoffMatrix and cannot be unset"]);
    const unset = ok(run([
      { op: "set_element", elementId: "matrix", set: { verdict: "Acme leads on pay" } },
      { op: "set_element", elementId: "matrix", unset: ["verdict"] },
    ]));
    expect(element(unset.next, "matrix")).toEqual({ id: "matrix", type: "TradeoffMatrix", jobIds: [A, B] });

    // A funnel names its stored definitions by the model-facing ref field only.
    const funnel: Base = { ...base(), tabs: [tab("f", [{ id: "f1", type: "FunnelDiagnostic", stageMetric: STAGE_SPEC }])] };
    expect(errs(run([{ op: "set_element", elementId: "f1", set: { stageMetric: TREND_SPEC } }], funnel)))
      .toEqual(["ops.0.set.stageMetric: FunnelDiagnostic does not accept stageMetric"]);

    // Job list helpers are for a TradeoffMatrix only, and keep 2 to 8 distinct ids.
    expect(errs(run([{ op: "set_element", elementId: "note", addJobIds: [A] }])))
      .toEqual(["ops.0.addJobIds: only a TradeoffMatrix takes addJobIds or removeJobIds"]);
    expect(element(ok(run([{ op: "set_element", elementId: "matrix", addJobIds: [C] }])).next, "matrix"))
      .toEqual({ id: "matrix", type: "TradeoffMatrix", jobIds: [A, B, C] });
    expect(element(ok(run([{ op: "set_element", elementId: "matrix", addJobIds: [C], removeJobIds: [A] }])).next, "matrix"))
      .toEqual({ id: "matrix", type: "TradeoffMatrix", jobIds: [B, C] });
    expect(errs(run([{ op: "set_element", elementId: "matrix", removeJobIds: [A] }])))
      .toEqual(["ops.0.removeJobIds: a TradeoffMatrix needs 2 to 8 jobs"]);
    expect(errs(run([{ op: "set_element", elementId: "matrix", addJobIds: [B] }])))
      .toEqual([`ops.0.addJobIds.0: job ${B} is already in the matrix`]);
    expect(errs(run([{ op: "set_element", elementId: "matrix", removeJobIds: [C] }])))
      .toEqual([`ops.0.removeJobIds.0: job ${C} is not in the matrix`]);
    const nine = Array.from({ length: 9 }, (_, i) => `greenhouse:co${i}:1`);
    const wide = env({ turn: turn({ jobs: Object.fromEntries(nine.map((id) => [id, job(id)])) }) });
    const full: Base = { ...base(), tabs: [tab("compare", [{ id: "matrix", type: "TradeoffMatrix", jobIds: nine.slice(0, 8) }])] };
    expect(errs(run([{ op: "set_element", elementId: "matrix", addJobIds: [nine[8]] }], full, wide)))
      .toEqual(["ops.0.addJobIds: a TradeoffMatrix needs 2 to 8 jobs"]);
  });

  // Final review M1: the raw-input scan refuses an unpaired surrogate anywhere in the call first, with
  // its one line, so the document's own check is not reached from model input.
  it("refuses a new CodeView whose document or host action text is not well-formed (an unpaired surrogate)", () => {
    const view = { id: "calc", type: "CodeView", title: "Calculator", html: "<div>Half \uD83D</div>" };
    expect(errs(run([{ op: "add_element", tabId: "compare", element: view }]))).toEqual([NOT_WELL_FORMED_INPUT_LINE]);
    const action = { name: "shortlist.set", jobId: A, state: "later", reasonText: "Half \uDE00" };
    expect(errs(run([{ op: "add_element", tabId: "compare", element: { ...view, html: "<div>Fine</div>", hostActions: [action] } }])))
      .toEqual([NOT_WELL_FORMED_INPUT_LINE]);
  });

  // Final review M2: the marker that replaces a document in stored history is not a document. A model
  // imitating its own redacted history must write the document or read it, not store "[omitted]".
  it("refuses a new CodeView whose document is exactly the history's omitted marker", () => {
    const view = { id: "calc", type: "CodeView", title: "Calculator", html: OMITTED_DOCUMENT };
    expect(errs(run([{ op: "add_element", tabId: "compare", element: view }]))).toEqual([`ops.0.element.html: ${OMITTED_DOCUMENT_LINE}`]);
    expect(errs(run([{ op: "add_tab", tabId: "calc", label: "Calc", elements: [view] }]))).toEqual([`ops.0.elements.0.html: ${OMITTED_DOCUMENT_LINE}`]);
    // The marker inside a real document is only text.
    ok(run([{ op: "add_element", tabId: "compare", element: { ...view, html: `<p>${OMITTED_DOCUMENT}</p>` } }]));
    expect(OMITTED_DOCUMENT_LINE).toContain("read_workspace");
    expect(OMITTED_DOCUMENT_LINE.length).toBeLessThan(160);
  });

  it("refuses a new CodeView whose document holds the untrusted block's closing tag, in any letter case; nothing is stored", () => {
    const view = (html: string) => ({ id: "calc", type: "CodeView", title: "Calculator", html });
    for (const html of ["<div>a</code_view>b</div>", "<div></CODE_VIEW ></div>", "<div>< / Code_View\n></div>", "<div></code_view foo></div>"]) {
      const r = run([{ op: "add_element", tabId: "compare", element: view(html) }]);
      expect(errs(r)).toEqual([`ops.0.element.${CLOSING_TAG_LINE}`]);
      expect(JSON.stringify(r)).not.toContain("<div>");
    }
    expect(CLOSING_TAG_LINE).toBe("html: the document contains the text </code_view, which is not allowed. Remove it.");
  });

  it("judges <code_view> (an opening tag) and </code_viewer exactly as neutralizeClosingTag does: both are allowed", () => {
    for (const html of ["<div><code_view>x</div>", "<div></code_viewer></div>"]) {
      expect(neutralizeClosingTag(html, "code_view")).toBe(html);
      expect(hasClosingTag("code_view", html)).toBe(false);
      expect(run([{ op: "add_element", tabId: "compare", element: { id: "calc", type: "CodeView", title: "Calculator", html } }]).ok).toBe(true);
    }
    expect(hasClosingTag("code_view", "a</code_view>")).toBe(neutralizeClosingTag("a</code_view>", "code_view") !== "a</code_view>");
  });

  it("refuses a new CodeView when code views are off, validates its document, and returns it to store with a pending surfaceId", () => {
    const view = { id: "calc", type: "CodeView", title: "Calculator", html: "<div>Hello</div>" };
    expect(errs(run([{ op: "add_element", tabId: "compare", element: view }], base(), env({ codeViewsEnabled: false }))))
      .toEqual(["ops.0.element.type: code views are turned off; use a native element"]);
    const bad = errs(run([{ op: "add_element", tabId: "compare", element: { ...view, html: "<iframe></iframe>" } }]));
    expect(bad).toEqual(["ops.0.element.html: <iframe> is not allowed"]);
    expect(errs(run([{ op: "add_element", tabId: "compare", element: { ...view, hostActions: [{ name: "application.prepare", jobId: UNREAD }] } }])))
      .toEqual([`ops.0.element.hostActions.0.jobId: job ${UNREAD} was not read this turn`]);

    const r = ok(run([{ op: "add_element", tabId: "compare", element: { ...view, hostActions: [{ name: "application.prepare", jobId: A }] } }]));
    expect(element(r.next, "calc")).toEqual({ id: "calc", type: "CodeView", title: "Calculator", surfaceId: PENDING_SURFACE_ID });
    expect(r.codeViews).toEqual([
      { elementId: "calc", payload: { variant: 3, title: "Calculator", html: "<div>Hello</div>", hostActions: [{ name: "application.prepare", jobId: A }] } },
    ]);
    expect(hasPendingSurface({ ...r.next, rev: 1 })).toBe(true);
  });

  it("refuses remove_tab and remove_element in a request sent from a view", () => {
    const fromView = env({ fromView: true });
    expect(errs(run([{ op: "remove_tab", tabId: "prep" }], base(), fromView))).toEqual([`ops.0.op: ${REMOVE_FROM_VIEW_MESSAGE}`]);
    expect(errs(run([{ op: "remove_element", elementId: "note" }], base(), fromView))).toEqual([`ops.0.op: ${REMOVE_FROM_VIEW_MESSAGE}`]);
    expect(REMOVE_FROM_VIEW_MESSAGE).toBe("A request sent from a view cannot remove workspace content.");
    ok(run([{ op: "rename_tab", tabId: "prep", label: "Prep" }], base(), fromView));
  });

  it("refuses removing a tab's last element, pointing to remove_tab, and allows removing the last tab", () => {
    expect(errs(run([{ op: "remove_element", elementId: "prep" }])))
      .toEqual(['ops.0.elementId: prep is the last element of tab prep; use remove_tab to remove the tab']);
    const empty = ok(run([{ op: "remove_tab", tabId: "compare" }, { op: "remove_tab", tabId: "prep" }]));
    expect(empty.next.tabs).toEqual([]);
    expect(empty.next.focusTabId).toBeNull();
  });

  it("refuses add_tab at 10 tabs unless a remove_tab earlier in the call made room", () => {
    const ten: Base = { ...base(), focusTabId: null, tabs: Array.from({ length: 10 }, (_, i) => tab(`t${i}`, [callout(`e${i}`)])) };
    const add = { op: "add_tab", tabId: "new", label: "New", elements: [{ id: "n1", type: "Callout", tone: "info", text: "Hi" }] };
    expect(errs(run([add], ten))).toEqual([`ops.0.op: ${TABS_FULL_MESSAGE}`]);
    expect(TABS_FULL_MESSAGE).toBe("The workspace has 10 tabs. Remove one in the same call to add another.");
    expect(ok(run([{ op: "remove_tab", tabId: "t0" }, add], ten)).next.tabs).toHaveLength(10);
  });

  it("clamps labels and titles to 40 characters of safe text, and refuses one that is empty after that", () => {
    const long = "A".repeat(60);
    const r = ok(run([
      { op: "rename_tab", tabId: "compare", label: `  Side‮by\nside  ` },
      { op: "add_element", tabId: "compare", element: { id: "calc", type: "CodeView", title: long, html: "<div>Hi</div>" } },
      { op: "add_tab", tabId: "x", label: long, elements: [callout("x1")] },
    ]));
    expect(r.next.tabs[0].label).toBe("Side by side");
    expect(element(r.next, "calc")).toMatchObject({ title: `${"A".repeat(39)}…` });
    expect(r.next.tabs[2].label).toBe(`${"A".repeat(39)}…`);
    expect(r.codeViews[0].payload.title).toBe(`${"A".repeat(39)}…`);
    expect(errs(run([{ op: "rename_tab", tabId: "compare", label: " ​\n " }]))).toEqual(["ops.0.label: must not be empty"]);
  });

  it("sets focusTabId to the last added tab, else the last changed tab, else keeps it, and null when no tab remains", () => {
    const add = (id: string) => ({ op: "add_tab", tabId: id, label: id, elements: [callout(`${id}-1`)] });
    expect(ok(run([add("a"), { op: "rename_tab", tabId: "prep", label: "P" }, add("b")])).next.focusTabId).toBe("b");
    expect(ok(run([add("a"), { op: "rename_tab", tabId: "prep", label: "P" }])).next.focusTabId).toBe("a");
    expect(ok(run([{ op: "set_element", elementId: "prep", set: { defaultTab: "cover" } }])).next.focusTabId).toBe("prep");
    expect(ok(run([add("a"), { op: "remove_tab", tabId: "a" }])).next.focusTabId).toBe("compare");
    expect(ok(run([{ op: "remove_tab", tabId: "compare" }, { op: "remove_tab", tabId: "prep" }])).next.focusTabId).toBeNull();
  });

  it("checks the final value with WorkspacePayloadSchema, which enforces the workspace limits", () => {
    const specs = distinctSpecs(31);
    const funnels = (from: number, to: number): WorkspaceElement[] => {
      const out: WorkspaceElement[] = [];
      for (let i = from; i < to; i += 1) out.push({ id: `f${i}`, type: "FunnelDiagnostic", stageMetric: specs[i] });
      return out;
    };
    const thirty: Base = {
      ...base(),
      focusTabId: null,
      tabs: [0, 1, 2, 3, 4].map((t) => tab(`t${t}`, funnels(t * 6, t * 6 + 6))),
    };
    const e = env({ turn: turn({ metrics: [metric(specs[30])] }) });
    const r = errs(run([{ op: "add_tab", tabId: "more", label: "More", elements: [{ id: "f30", type: "FunnelDiagnostic", stageMetricRef: 0 }] }], thirty, e));
    expect(r).toEqual([`ops: tabs: at most ${WORKSPACE_LIMITS.metricSpecs} distinct metric definitions per workspace`]);
  });
});

describe("applyOps: the listed cases", () => {
  const callouts = (n: number) => Array.from({ length: n }, (_, i) => ({ op: "add_element", tabId: "compare", element: { id: `c${i}`, type: "Callout", tone: "info", text: "Hi" } }));

  it("applies a 12-op call", () => {
    const ops = [
      ...callouts(4),
      ...Array.from({ length: 8 }, (_, i) => ({ op: "rename_tab", tabId: "prep", label: `Prep ${i}` })),
    ];
    expect(ops).toHaveLength(12);
    expect(ok(run(ops)).next.tabs[1].label).toBe("Prep 7");
  });

  it("refuses a 13-op call", () => {
    const ops = Array.from({ length: 13 }, (_, i) => ({ op: "rename_tab", tabId: "prep", label: `Prep ${i}` }));
    expect(errs(run(ops))).toEqual([`ops: at most ${WORKSPACE_LIMITS.opsPerCall} ops per call`]);
  });

  it("changes only showWeightSliders when the matrix sets it", () => {
    const b = base();
    const r = ok(run([{ op: "set_element", elementId: "matrix", set: { showWeightSliders: false } }], b));
    expect(element(r.next, "matrix")).toEqual({ id: "matrix", type: "TradeoffMatrix", jobIds: [A, B], showWeightSliders: false });
    expect({ ...r.next, tabs: r.next.tabs.slice(1) }).toEqual({ ...b, tabs: b.tabs.slice(1) });
    expect(r.next.tabs[0].elements[1]).toEqual(b.tabs[0].elements[1]);
  });

  it("refuses a set of surfaceId on a CodeView", () => {
    const b: Base = { ...base(), tabs: [tab("v", [{ id: "cv", type: "CodeView", title: "Calc", surfaceId: SURFACE_ID }])] };
    expect(errs(run([{ op: "set_element", elementId: "cv", set: { surfaceId: "22222222-2222-4222-8222-222222222222" } }], b)))
      .toEqual(["ops.0.set.surfaceId: CodeView does not accept surfaceId"]);
    expect(element(ok(run([{ op: "set_element", elementId: "cv", set: { title: "Pay calculator" } }], b)).next, "cv"))
      .toEqual({ id: "cv", type: "CodeView", title: "Pay calculator", surfaceId: SURFACE_ID });
  });

  it("refuses any set_element on a LegacyView", () => {
    const b: Base = { ...base(), tabs: [tab("v", [{ id: "old", type: "LegacyView", title: "Old view", surfaceId: SURFACE_ID }])] };
    expect(errs(run([{ op: "set_element", elementId: "old", set: { title: "New" } }], b)))
      .toEqual(["ops.0.set.title: LegacyView does not accept title"]);
    expect(SET_ALLOWLIST.LegacyView).toEqual([]);
  });

  it("moves an element to another tab, and to the first position with after null", () => {
    const moved = ok(run([{ op: "move_element", elementId: "note", tabId: "prep" }]));
    expect(moved.next.tabs.map((t) => t.elements.map((e) => e.id))).toEqual([["matrix"], ["prep", "note"]]);
    expect(moved.next.focusTabId).toBe("prep");
    const first = ok(run([{ op: "move_element", elementId: "note", after: null }]));
    expect(first.next.tabs[0].elements.map((e) => e.id)).toEqual(["note", "matrix"]);
    const between = ok(run([{ op: "move_element", elementId: "note", tabId: "prep", after: null }]));
    expect(between.next.tabs[1].elements.map((e) => e.id)).toEqual(["note", "prep"]);
  });

  it("removes trendMetric for unset trendMetricRef on a funnel", () => {
    const b: Base = { ...base(), tabs: [tab("f", [{ id: "f1", type: "FunnelDiagnostic", stageMetric: STAGE_SPEC, trendMetric: TREND_SPEC }])] };
    const r = ok(run([{ op: "set_element", elementId: "f1", unset: ["trendMetricRef"] }], b));
    expect(element(r.next, "f1")).toEqual({ id: "f1", type: "FunnelDiagnostic", stageMetric: STAGE_SPEC });
  });

  it("lets a second op target the tab the first one created", () => {
    const r = ok(run([
      { op: "add_tab", tabId: "stripe-prep", label: "Stripe prep", elements: [callout("s1")] },
      { op: "add_element", tabId: "stripe-prep", element: { id: "s2", type: "JobSpotlight", jobId: C, pitch: "Good team" }, after: null },
    ]));
    expect(r.next.tabs[2].elements.map((e) => e.id)).toEqual(["s2", "s1"]);
    expect(r.changes.addedTabIds).toEqual(["stripe-prep"]);
  });
});

describe("applyOps: input safety and shape", () => {
  it("starts from an empty workspace when there is none", () => {
    const r = ok(run([{ op: "add_tab", tabId: "a", label: "A", elements: [callout("a1")] }], null));
    expect(r.next).toEqual({ variant: 1, version: 3, focusTabId: "a", tabs: [tab("a", [callout("a1")], "A")] });
  });

  it("reports at most 20 lines, none longer than 200 characters, without echoing long model text", () => {
    const junk = "x".repeat(5000);
    const ops = Array.from({ length: 12 }, () => ({ op: "set_element", elementId: "matrix", set: { [junk]: 1, [`k${junk}`]: 2 } }));
    const r = errs(run(ops));
    expect(r).toHaveLength(3); // op 0's two errors, then the skipped-ops line
    expect(r[2]).toBe(skippedOpsLine(0));
    for (const l of r) {
      expect(l.length).toBeLessThanOrEqual(200);
      expect(l).not.toContain("xxxxxxxxxx");
      expect(l).toMatch(/^ops(\.\d+)?/);
    }
    const unknownKey = errs(applyOps(base(), { ops: [{ op: "remove_tab", tabId: "prep", [junk]: true }] }, env()));
    expect(unknownKey).toHaveLength(1);
    expect(unknownKey[0]).not.toContain("xxxxxxxxxx");
    expect(errs(applyOps(base(), "not an object", env()))).toEqual(["ops: expected an object with an ops list"]);
  });

  it("never stores a broken surrogate pair when a clamp cuts an emoji", () => {
    const label = `${"A".repeat(38)}😀😀`;
    const r = ok(run([{ op: "rename_tab", tabId: "compare", label }]));
    expect(r.next.tabs[0].label.isWellFormed()).toBe(true);
  });

  it("reports what changed for receipts", () => {
    const r = ok(run([
      { op: "add_tab", tabId: "a", label: "A", elements: [callout("a1")] },
      { op: "set_element", elementId: "matrix", set: { showWeightSliders: true } },
      { op: "remove_tab", tabId: "prep" },
    ]));
    expect(r.changes).toEqual({ addedTabIds: ["a"], changedTabIds: ["compare"], removedTabLabels: ["Tab prep"], elementIds: ["a1", "matrix"] });
  });

  it("stores elements that pass the stored element schema", () => {
    const r = ok(run([{ op: "add_tab", tabId: "a", label: "A", elements: [
      { id: "m", type: "TradeoffMatrix", jobIds: [A, C], payFloor: 100000 },
      { id: "p", type: "ProfileSummary", note: "Senior" },
    ] }]));
    for (const e of r.next.tabs.flatMap((t) => t.elements)) expect(WorkspaceElementSchema.safeParse(e).success).toBe(true);
  });

  it("shows the model a JSON schema with or without the code view variant, while the server check keeps it", () => {
    const withViews = JSON.stringify(opsInputJsonSchema({ codeViews: true }));
    const without = JSON.stringify(opsInputJsonSchema({ codeViews: false }));
    expect(withViews).toContain('"CodeView"');
    expect(without).not.toContain('"CodeView"');
    expect(without).toContain('"TradeoffMatrix"');
    const codeOp = { ops: [{ op: "add_element", tabId: "a", element: { id: "v", type: "CodeView", title: "T", html: "<p>x</p>" } }] };
    expect(OpsInputSchema.safeParse(codeOp).success).toBe(true);
  });

  it("shows edit_code only with code views on, while the server check keeps it", () => {
    expect(JSON.stringify(opsInputJsonSchema({ codeViews: true }))).toContain('"edit_code"');
    expect(JSON.stringify(opsInputJsonSchema({ codeViews: false }))).not.toContain('"edit_code"');
    const editOp = { ops: [{ op: "edit_code", elementId: "v", edits: [{ find: "a", replace: "b" }] }] };
    expect(OpsInputSchema.safeParse(editOp).success).toBe(true);
  });
});

describe("applyOps: follow-up rules", () => {
  const view = (title: string, html: string) => ({ id: "v", type: "CodeView", title, html });

  it("stops at the first failing op, reports all of that op's errors, and says later ops were not checked", () => {
    const ten: Base = { ...base(), focusTabId: null, tabs: Array.from({ length: 10 }, (_, i) => tab(`t${i}`, [callout(`e${i}`)])) };
    const r = errs(run([
      { op: "remove_tab", tabId: "nope" },
      { op: "add_tab", tabId: "new", label: "New", elements: [callout("n1")] },
      { op: "add_element", tabId: "new", element: callout("n2") },
    ], ten));
    expect(r).toEqual(["ops.0.tabId: no tab nope", "ops.1 and later were not checked. Fix ops.0 and send the whole call again."]);

    const several = errs(run([
      { op: "rename_tab", tabId: "prep", label: "Fine" },
      { op: "add_tab", tabId: "compare", label: " ", elements: [
        { id: "x1", type: "JobSpotlight", jobId: UNREAD },
        { id: "x2", type: "FunnelDiagnostic", trendMetricRef: 7 },
      ] },
      { op: "remove_tab", tabId: "nope" },
    ]));
    expect(several).toEqual([
      "ops.1.tabId: a tab compare already exists",
      "ops.1.label: must not be empty",
      `ops.1.elements.0.jobId: job ${UNREAD} was not read this turn`,
      "ops.1.elements.1.trendMetricRef: no metric 7 was read this turn",
      skippedOpsLine(1),
    ]);
  });

  it("returns one pending code view per element, the document of the element that is in the final workspace", () => {
    const r = ok(run([
      { op: "add_element", tabId: "compare", element: view("First", "<div>First</div>") },
      { op: "remove_element", elementId: "v" },
      { op: "add_element", tabId: "prep", element: view("Second", "<div>Second</div>") },
    ]));
    expect(r.codeViews).toEqual([{ elementId: "v", payload: { variant: 3, title: "Second", html: "<div>Second</div>" } }]);

    const replaced = ok(run([
      { op: "add_element", tabId: "compare", element: view("First", "<div>First</div>") },
      { op: "remove_element", elementId: "v" },
      { op: "add_element", tabId: "compare", element: { id: "v", type: "Callout", tone: "info", text: "Native now" } },
    ]));
    expect(replaced.codeViews).toEqual([]);
  });

  it("keeps a pending code view's title in step with a later set_element on it", () => {
    const r = ok(run([
      { op: "add_element", tabId: "compare", element: view("Draft", "<div>Hi</div>") },
      { op: "set_element", elementId: "v", set: { title: "Pay calculator" } },
    ]));
    expect(element(r.next, "v")).toMatchObject({ title: "Pay calculator" });
    expect(r.codeViews).toEqual([{ elementId: "v", payload: { variant: 3, title: "Pay calculator", html: "<div>Hi</div>" } }]);
  });

  it("keeps the existing fingerprint when highlights are replaced and this turn read no review of the job", () => {
    const rows = [{ requirementIndex: 0, evidence: "Typed everything", gap: false }];
    const b: Base = { ...base(), tabs: [tab("prep", [{ id: "prep", type: "ApplicationWorkspace", jobId: A, evidenceRows: rows, reviewFingerprint: "pinned" }])] };
    const r = ok(run([{ op: "set_element", elementId: "prep", set: { highlights: [{ section: "Summary", rationale: "Leads with TypeScript" }] } }], b, env({ turn: turn({ reviews: {} }) })));
    expect(element(r.next, "prep")).toMatchObject({ reviewFingerprint: "pinned", evidenceRows: rows });
  });

  it("refuses prototype keys, lookups of prototype names, duplicate ids in one add_tab, and a move after itself, each with a clear line", () => {
    const protoSet = applyOps(base(), JSON.parse('{"ops":[{"op":"set_element","elementId":"matrix","set":{"__proto__":{"verdict":"x"}}}]}'), env());
    expect(errs(protoSet)).toEqual(["ops.0.set: __proto__ is not a field name"]);
    expect(errs(run([{ op: "set_element", elementId: "matrix", unset: ["constructor"] }])))
      .toEqual(["ops.0.unset.0: TradeoffMatrix does not accept constructor"]);
    expect(errs(run([{ op: "set_element", elementId: "constructor", set: { verdict: "x" } }])))
      .toEqual(["ops.0.elementId: this id is reserved; pick another"]);
    expect(errs(run([{ op: "rename_tab", tabId: "constructor", label: "X" }])))
      .toEqual(["ops.0.tabId: this id is reserved; pick another"]);
    expect(errs(run([{ op: "add_tab", tabId: "constructor", label: "A", elements: [callout("a1")] }])))
      .toEqual(["ops.0.tabId: this id is reserved; pick another"]);
    expect(errs(run([{ op: "add_element", tabId: "compare", element: callout("constructor") }])))
      .toEqual(["ops.0.element.id: this id is reserved; pick another"]);
    expect(errs(run([{ op: "add_tab", tabId: "a", label: "A", elements: [callout("same"), callout("same")] }])))
      .toEqual(["ops.0.elements.1.id: an element same already exists"]);
    expect(errs(run([{ op: "move_element", elementId: "note", after: "note" }])))
      .toEqual(["ops.0.after: no other element note in tab compare"]);
  });
});

// Plan Task 4.1, spec S7.2: find-and-replace edits on a stored code view.
describe("applyOps: edit_code", () => {
  const ROW = "22222222-2222-4222-8222-222222222222";
  const OTHER_ROW = "33333333-3333-4333-8333-333333333333";
  const DOC = '<div id="pay">Pay</div><script>host.onInit(function (data) { void data; });</script>';
  const stored: SurfacePayloadV3 = { variant: 3, title: "Stored title", html: DOC, hostActions: [{ name: "application.prepare", jobId: B }] };
  /** The row's own gathered data: it read B, which this turn did not. */
  const rowRead = turn({ jobs: { [B]: job(B) } });
  const viewBase = (): Base => ({
    ...base(),
    tabs: [...base().tabs, tab("calc", [{ id: "pay-view", type: "CodeView", title: "Pay", surfaceId: ROW }, callout("calc-note")], "Calc")],
  });
  const codeEnv = (over: Partial<OpsEnv> = {}) =>
    env({ turn: turn({ jobs: { [A]: job(A) } }), codeRows: { [ROW]: { payload: stored, gathered: rowRead, mountable: true } }, ...over });
  const edit = (edits: unknown[], elementId = "pay-view") => ({ op: "edit_code", elementId, edits });
  const runEdit = (ops: unknown[], e: OpsEnv = codeEnv()) => run(ops, viewBase(), e);

  it("replaces the one match and returns a code edit from the old row, the element pending its new row", () => {
    const r = ok(runEdit([edit([{ find: ">Pay<", replace: ">Salary<" }])]));
    expect(r.codeEdits).toEqual([
      { elementId: "pay-view", fromSurfaceId: ROW, payload: { ...stored, html: DOC.replace(">Pay<", ">Salary<") } },
    ]);
    expect(r.codeViews).toEqual([]);
    // The element keeps its own title; the row keeps the old row's title and host actions.
    expect(element(r.next, "pay-view")).toEqual({ id: "pay-view", type: "CodeView", title: "Pay", surfaceId: PENDING_SURFACE_ID });
    expect(r.changes).toMatchObject({ changedTabIds: ["calc"], elementIds: ["pay-view"] });
    expect(r.next.focusTabId).toBe("calc");
  });

  it("fails on zero and two matches with the count, prefixed with the op, and never echoes the text", () => {
    expect(errs(runEdit([edit([{ find: "Nowhere-to-be-found", replace: "x" }])]))).toEqual([`ops.0.${codeEditMatchLine(0, 0)}`]);
    const twice = errs(runEdit([edit([{ find: "data", replace: "rows-secret" }])]));
    expect(twice).toEqual([`ops.0.${codeEditMatchLine(0, 2)}`]);
    expect(twice.join()).not.toContain("secret");
  });

  it("the second edit sees the first's result", () => {
    const r = ok(runEdit([edit([{ find: ">Pay<", replace: ">Net pay<" }, { find: "Net pay", replace: "Take-home pay" }])]));
    expect(r.codeEdits[0]?.payload.html).toBe(DOC.replace(">Pay<", ">Take-home pay<"));
  });

  it("refuses a result over 60,000 bytes, and one that fails the static check", () => {
    const big = errs(runEdit([edit([{ find: ">Pay<", replace: `>${"é".repeat(30_000)}<` }])]));
    expect(big[0]).toMatch(/^ops\.0\.html: \d+ bytes is over the 60000 byte cap$/);
    expect(errs(runEdit([edit([{ find: ">Pay<", replace: ">https://example.com<" }])]))).toContain("ops.0.html: an http: or https: URL is not allowed");
  });

  it("refuses a row that cannot be mounted, a missing row, and a row of another thread alike", () => {
    const failed = codeEnv({ codeRows: { [ROW]: { payload: stored, gathered: rowRead, mountable: false } } });
    expect(errs(runEdit([edit([{ find: ">Pay<", replace: ">Salary<" }])], failed))).toEqual([`ops.0.elementId: ${CODE_VIEW_NOT_EDITABLE_MESSAGE}`]);
    expect(CODE_VIEW_NOT_EDITABLE_MESSAGE).toBe("This code view failed and cannot be edited. Replace it with a new one.");
    // Not loaded: the row is missing, or of another thread or user (the store loads none of those).
    const missing = codeEnv({ codeRows: { [OTHER_ROW]: { payload: stored, gathered: rowRead, mountable: true } } });
    expect(errs(runEdit([edit([{ find: ">Pay<", replace: ">Salary<" }])], missing))).toEqual([`ops.0.elementId: ${CODE_VIEW_NOT_EDITABLE_MESSAGE}`]);
  });

  it("is refused with code views off, whatever the schema showed, and accepted once they are back on", () => {
    const ops = [edit([{ find: ">Pay<", replace: ">Salary<" }])];
    expect(errs(runEdit(ops, codeEnv({ codeViewsEnabled: false })))).toEqual([`ops.0.op: ${CODE_EDIT_OFF_MESSAGE}`]);
    ok(runEdit(ops, codeEnv({ codeViewsEnabled: true })));
  });

  it("refuses an element that is not a code view, or not there", () => {
    expect(errs(runEdit([edit([{ find: "a", replace: "b" }], "calc-note")]))).toEqual(["ops.0.elementId: calc-note is a Callout; edit_code changes only a CodeView"]);
    expect(errs(runEdit([edit([{ find: "a", replace: "b" }], "nope")]))).toEqual(["ops.0.elementId: no element nope"]);
  });

  it("allows at most 8 edits per op and refuses an empty find or a no-op edit", () => {
    const nine = Array.from({ length: 9 }, (_, i) => ({ find: `f${i}`, replace: `r${i}` }));
    expect(WORKSPACE_LIMITS.codeEditsPerOp).toBe(8);
    expect(errs(runEdit([edit(nine)]))[0]).toMatch(/^ops\.0\.edits: /);
    expect(errs(runEdit([edit([])]))[0]).toMatch(/^ops\.0\.edits: /);
    expect(errs(runEdit([edit([{ find: "", replace: "b" }])]))).toEqual(["ops.0.edits.0.find: must not be empty"]);
    expect(errs(runEdit([edit([{ find: ">Pay<", replace: ">Pay<" }])]))).toEqual(["ops.0.edits.0.replace: is the same as find; the edit changes nothing"]);
  });

  it("validates host actions against the old row's gathered data, not this turn's", () => {
    // B is bound by the stored row and is not in this turn's reads: still valid.
    ok(runEdit([edit([{ find: ">Pay<", replace: ">Salary<" }])]));
    const unread = codeEnv({ codeRows: { [ROW]: { payload: stored, gathered: turn({ jobs: {} }), mountable: true } } });
    expect(errs(runEdit([edit([{ find: ">Pay<", replace: ">Salary<" }])], unread))).toEqual([`ops.0.hostActions.0.jobId: job ${B} was not read this turn`]);
  });

  it("two edit_code ops on one element apply in order and make one code edit", () => {
    const r = ok(runEdit([edit([{ find: ">Pay<", replace: ">Net<" }]), { op: "rename_tab", tabId: "calc", label: "Calculator" }, edit([{ find: ">Net<", replace: ">Gross<" }])]));
    expect(r.codeEdits).toEqual([{ elementId: "pay-view", fromSurfaceId: ROW, payload: { ...stored, html: DOC.replace(">Pay<", ">Gross<") } }]);
  });

  it("an edit_code on a code view added earlier in the call edits the pending document: one code view, no code edit", () => {
    const r = ok(runEdit([
      { op: "add_element", tabId: "compare", element: { id: "fresh", type: "CodeView", title: "Fresh", html: "<div>Draft</div>" } },
      edit([{ find: "Draft", replace: "Final" }], "fresh"),
    ]));
    expect(r.codeViews).toEqual([{ elementId: "fresh", payload: { variant: 3, title: "Fresh", html: "<div>Final</div>" } }]);
    expect(r.codeEdits).toEqual([]);
  });

  it("an edited view removed later in the call, or replaced by a new view of the same id, makes no code edit", () => {
    const removed = ok(runEdit([edit([{ find: ">Pay<", replace: ">Net<" }]), { op: "remove_element", elementId: "pay-view" }]));
    expect(removed.codeEdits).toEqual([]);
    const replaced = ok(runEdit([
      edit([{ find: ">Pay<", replace: ">Net<" }]),
      { op: "remove_element", elementId: "pay-view" },
      { op: "add_element", tabId: "calc", element: { id: "pay-view", type: "CodeView", title: "New", html: "<div>New</div>" } },
    ]));
    expect(replaced.codeEdits).toEqual([]);
    expect(replaced.codeViews).toEqual([{ elementId: "pay-view", payload: { variant: 3, title: "New", html: "<div>New</div>" } }]);
  });

  // Final review M2: an edit's find or replace that is exactly the omitted marker copied from history.
  it("refuses an edit_code whose find or replace is exactly the history's omitted marker", () => {
    expect(errs(runEdit([edit([{ find: OMITTED_DOCUMENT, replace: DOC }])]))).toEqual([`ops.0.edits.0.find: ${OMITTED_DOCUMENT_LINE}`]);
    expect(errs(runEdit([edit([{ find: ">Pay<", replace: ">Salary<" }, { find: ">Salary<", replace: OMITTED_DOCUMENT }])])))
      .toEqual([`ops.0.edits.1.replace: ${OMITTED_DOCUMENT_LINE}`]);
  });

  it("refuses an edit_code whose result would hold the closing tag", () => {
    const e = codeEnv({ codeRows: { [ROW]: { payload: { ...stored, html: '<div id="pay">Pay</div>' }, gathered: rowRead, mountable: true } } });
    const bad = errs(run([edit([{ find: ">Pay<", replace: "></Code_View><" }])], viewBase(), e));
    expect(bad).toEqual([`ops.0.${CLOSING_TAG_LINE}`]);
  });

  it("refuses an edited document that is not well-formed text (a split surrogate pair), before anything is stored", () => {
    const pair = '<div id="pay">Pay \u{1F600}</div>';
    const b: Base = { ...viewBase() };
    const e = codeEnv({ codeRows: { [ROW]: { payload: { ...stored, html: pair }, gathered: rowRead, mountable: true } } });
    // A find of the lone high surrogate splits the pair: the low half is left alone.
    // Final review M1: a lone surrogate in a find or a replace is refused by the raw-input scan first.
    expect(errs(run([edit([{ find: "\uD83D", replace: "x" }])], b, e))).toEqual([NOT_WELL_FORMED_INPUT_LINE]);
    expect(errs(run([edit([{ find: "Pay \u{1F600}", replace: "Pay \uDE00" }])], b, e))).toEqual([NOT_WELL_FORMED_INPUT_LINE]);
  });

  it("a title-only set_element on a code view edited in the same call gives the new row the element's new title, in either order", () => {
    for (const ops of [
      [edit([{ find: ">Pay<", replace: ">Salary<" }]), { op: "set_element", elementId: "pay-view", set: { title: "Salary" } }],
      [{ op: "set_element", elementId: "pay-view", set: { title: "Salary" } }, edit([{ find: ">Pay<", replace: ">Salary<" }])],
    ]) {
      const r = ok(runEdit(ops));
      expect(element(r.next, "pay-view")).toMatchObject({ title: "Salary", surfaceId: PENDING_SURFACE_ID });
      expect(r.codeEdits).toEqual([{ elementId: "pay-view", fromSurfaceId: ROW, payload: { ...stored, title: "Salary", html: DOC.replace(">Pay<", ">Salary<") } }]);
    }
    // Without a title change in the call, the row keeps the old row's title, whatever the element says.
    expect(ok(runEdit([edit([{ find: ">Pay<", replace: ">Salary<" }])])).codeEdits[0]?.payload.title).toBe("Stored title");
  });

  it("a request sent from a view may edit a code view", () => {
    ok(runEdit([edit([{ find: ">Pay<", replace: ">Salary<" }])], codeEnv({ fromView: true })));
  });

  // Stage 4 review F3: PostgreSQL refuses U+0000 in a jsonb string, so a NUL anywhere in the call (a
  // value or a key, at any depth) is refused with one fixed line before any op is applied, never a
  // database error that would lose the invalid response the model needs (spec S7.4).
  it("refuses a NUL character anywhere in the call with one fixed line, before any op is applied", () => {
    const nul = "\u0000";
    const cases: unknown[][] = [
      [{ op: "add_element", tabId: "calc", element: { id: "fresh", type: "CodeView", title: "Fresh", html: `<div>A${nul}B</div>` } }],
      [edit([{ find: ">Pay<", replace: `>Pay${nul}<` }])],
      [{ op: "add_element", tabId: "calc", element: { ...callout("tip"), text: `Hello${nul}there` } }],
      [{ op: "rename_tab", tabId: "calc", label: `Calc${nul}` }],
      [{ op: "set_element", elementId: "calc-note", set: { [`te${nul}xt`]: "x" } }],
      // Deeper than any schema allows: still found.
      [{ op: "rename_tab", tabId: "calc", label: "Calc", extra: Array.from({ length: 40 }).reduce<unknown>((inner) => [inner], nul) }],
      // A valid op first: nothing is applied.
      [{ op: "rename_tab", tabId: "calc", label: "Calculator" }, edit([{ find: ">Pay<", replace: `>${nul}<` }])],
    ];
    for (const ops of cases) {
      const r = runEdit(ops);
      expect(r.ok).toBe(false);
      expect(errs(r)).toEqual([NUL_CHARACTER_LINE]);
    }
    // The same text without the NUL is accepted.
    ok(runEdit([edit([{ find: ">Pay<", replace: ">Pay ok<" }])]));
    expect(NUL_CHARACTER_LINE).toBe("ops: the call holds a NUL character (U+0000), which cannot be stored. Remove it and send the call again.");
  });

  // Final review M1: jsonb refuses an unpaired surrogate as it refuses U+0000, so one anywhere in the
  // call (native element text, a tab state value, a key) is refused with one fixed line that quotes
  // none of the input, before any op is applied.
  it("refuses an unpaired surrogate anywhere in the call with one fixed line, before any op is applied", () => {
    const cases: unknown[][] = [
      [{ op: "set_element", elementId: "matrix", set: { verdict: "Acme \uD83D leads" } }],
      [{ op: "add_element", tabId: "calc", element: { ...callout("tip"), text: "Half \uDE00" } }],
      [{ op: "add_tab", tabId: "notes", label: "Notes", elements: [{ ...callout("n1"), text: "End \uD83D" }] }],
      [{ op: "set_tab_state", tabId: "calc", state: { focus: "\uDE00" } }],
      [{ op: "set_element", elementId: "calc-note", set: { [`te\uD83Dxt`]: "x" } }],
      [{ op: "rename_tab", tabId: "calc", label: "Calc \uD83D" }],
      [edit([{ find: "\uD83D", replace: "x" }])],
      // A valid op first: nothing is applied.
      [{ op: "rename_tab", tabId: "calc", label: "Calculator" }, edit([{ find: ">Pay<", replace: ">\uDE00<" }])],
    ];
    for (const ops of cases) {
      const r = runEdit(ops);
      expect(r.ok).toBe(false);
      expect(errs(r)).toEqual([NOT_WELL_FORMED_INPUT_LINE]);
    }
    // A whole pair is well-formed and accepted.
    ok(run([{ op: "set_element", elementId: "matrix", set: { verdict: "Acme \u{1F600} leads" } }]));
    expect(NOT_WELL_FORMED_INPUT_LINE).not.toMatch(/[\uD800-\uDFFF]/);
  });
});

describe("token size (S14)", () => {
  it("keeps the hide-the-sliders call under 200 characters", () => {
    expect(JSON.stringify({ ops: [{ op: "set_element", elementId: "matrix", set: { showWeightSliders: false } }] }).length).toBeLessThan(200);
  });

  it("keeps the add-one-job call with a 60-character job id under 600 characters", () => {
    const id = `greenhouse:acme:${"1".repeat(60 - "greenhouse:acme:".length)}`;
    expect(id).toHaveLength(60);
    const call = { ops: [{ op: "set_element", elementId: "matrix", addJobIds: [id] }] };
    expect(OpsInputSchema.safeParse(call).success).toBe(true);
    expect(JSON.stringify(call).length).toBeLessThan(600);
  });
});

function distinctSpecs(n: number): MetricSpec[] {
  const out: MetricSpec[] = [];
  for (const window of ["7d", "30d", "90d", "all"] as const) {
    for (const stage of [undefined, "preparing", "ready", "applied", "interviewing", "offer", "closed"] as const) {
      out.push({ metric: "applications_by_stage", window, ...(stage ? { filter: { stage: [stage] } } : {}) });
    }
  }
  for (const window of ["7d", "30d", "90d", "all"] as const) out.push({ metric: "applications_over_time", window, groupBy: "week" });
  return out.slice(0, n);
}
