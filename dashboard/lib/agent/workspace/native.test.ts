// Native workspace elements (plan Task 3.5, spec S8.1): what a stored workspace's native elements
// bind (job ids, metric definitions, the profile, the user's current lists), the section each one is
// drawn as, and which elements' evidence notes no longer match the live review.
import { describe, expect, test } from "vitest";
import { reviewFacts } from "@/lib/agent/surfaces/v1/testFixtures";
import { reviewFingerprint } from "@/lib/agent/workspace/liveBindings";
import { WorkspacePayloadSchema, type WorkspaceElement, type WorkspacePayload } from "@/lib/agent/workspace/schema";
import type { MetricSpec } from "@/lib/workspaces/types";
import { bindingsOfWorkspace, hostNativeElement, isNativeElement, metricIndexOf, staleEvidenceElements, workspaceMetricSpecs } from "./native";

const A = "greenhouse:acme:101";
const B = "lever:globex:202";
const C = "lever:initech:303";
const STAGE: MetricSpec = { metric: "applications_by_stage", groupBy: "stage", window: "all" };
const RATE: MetricSpec = { metric: "response_rate", window: "30d" };
const VIEW_ID = "aaaaaaaa-0000-4000-8000-0000000000a1";

function payload(elements: WorkspaceElement[][]): WorkspacePayload {
  const w = {
    variant: 1 as const,
    version: 3 as const,
    rev: 1,
    focusTabId: null,
    tabs: elements.map((els, i) => ({ id: `t${i}`, label: `Tab ${i}`, elements: els })),
  };
  return WorkspacePayloadSchema.parse(w);
}

describe("bindingsOfWorkspace", () => {
  test("job ids and metric definitions by element type; reviews follow jobs; the lists are all", () => {
    const w = payload([
      [
        { id: "matrix", type: "TradeoffMatrix", jobIds: [A, B] },
        { id: "spot", type: "JobSpotlight", jobId: C },
      ],
      [
        { id: "prep", type: "ApplicationWorkspace", jobId: A },
        { id: "funnel", type: "FunnelDiagnostic", stageMetric: STAGE, responseRateMetric: RATE },
        { id: "funnel-2", type: "FunnelDiagnostic", stageMetric: { window: "all", groupBy: "stage", metric: "applications_by_stage" } },
        { id: "note", type: "Callout", tone: "info", text: "Hi." },
      ],
    ]);
    const b = bindingsOfWorkspace(w);
    expect(b.jobIds).toEqual([A, B, C]);
    expect(b.reviewJobIds).toEqual(b.jobIds);
    // The same definition written in another key order is one read.
    expect(b.metricSpecs).toEqual([STAGE, RATE]);
    expect(b.profile).toBe(false);
    expect(b.memo).toBe(false);
    expect(b.shortlistJobIds).toBe("all");
    expect(b.applicationIds).toBe("all");
    expect(b.documentIds).toBe("all");
  });

  test("a ProfileSummary reads the profile", () => {
    expect(bindingsOfWorkspace(payload([[{ id: "me", type: "ProfileSummary" }]])).profile).toBe(true);
  });

  test("a workspace of views only binds nothing: a view's row is hydrated from its own record", () => {
    const b = bindingsOfWorkspace(payload([[{ id: "v", type: "CodeView", title: "Picks", surfaceId: VIEW_ID }]]));
    expect(b).toEqual({ jobIds: [], reviewJobIds: [], metricSpecs: [], shortlistJobIds: [], applicationIds: [], documentIds: [], profile: false, memo: false });
  });
});

describe("hostNativeElement", () => {
  test("a stored funnel becomes the section's metric refs into the workspace's list, and keeps its definitions", () => {
    const w = payload([
      [
        { id: "a", type: "FunnelDiagnostic", trendMetric: RATE },
        { id: "b", type: "FunnelDiagnostic", stageMetric: STAGE, responseRateMetric: RATE, takeaway: "Steady." },
      ],
    ]);
    const index = metricIndexOf(workspaceMetricSpecs(w));
    const b = w.tabs[0].elements[1];
    if (!isNativeElement(b)) throw new Error("native");
    expect(hostNativeElement(b, index)).toEqual({
      id: "b",
      kind: "native",
      section: { type: "FunnelDiagnostic", stageMetricRef: 1, responseRateMetricRef: 0, takeaway: "Steady." },
      metricSpecs: [STAGE, RATE],
    });
  });

  test("an application workspace drops its review fingerprint and its id from the section", () => {
    const e: WorkspaceElement = { id: "prep", type: "ApplicationWorkspace", jobId: A, reviewFingerprint: "abc" };
    if (!isNativeElement(e)) throw new Error("native");
    expect(hostNativeElement(e, () => 0)).toEqual({ id: "prep", kind: "native", section: { type: "ApplicationWorkspace", jobId: A }, metricSpecs: [] });
  });

  test("views are not native", () => {
    expect(isNativeElement({ id: "v", type: "LegacyView", title: "Old", surfaceId: VIEW_ID })).toBe(false);
  });
});

describe("staleEvidenceElements", () => {
  const current = reviewFacts(A);
  const earlier = { ...current, requirements: [{ text: "Something else", met: true }] };

  test("an element is stale only when its fingerprint differs from the live review's, judged per element", () => {
    const w = payload([
      [
        { id: "now", type: "ApplicationWorkspace", jobId: A, reviewFingerprint: reviewFingerprint(current) },
        { id: "before", type: "ApplicationWorkspace", jobId: A, reviewFingerprint: reviewFingerprint(earlier) },
      ],
    ]);
    expect(staleEvidenceElements(w, { [A]: current })).toEqual(["before"]);
  });

  test("an element with no fingerprint (no evidence rows) is never stale, whatever the review did", () => {
    const w = payload([[{ id: "plain", type: "ApplicationWorkspace", jobId: A }]]);
    expect(staleEvidenceElements(w, { [A]: earlier })).toEqual([]);
    expect(staleEvidenceElements(w, {})).toEqual([]);
  });

  test("an element whose review is gone is stale", () => {
    const w = payload([[{ id: "x", type: "ApplicationWorkspace", jobId: A, reviewFingerprint: reviewFingerprint(current) }]]);
    expect(staleEvidenceElements(w, {})).toEqual(["x"]);
  });
});
