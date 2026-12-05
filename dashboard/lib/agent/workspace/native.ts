// A stored workspace's native elements (spec 10 S8.1; plan Task 3.5): what they bind, the section
// each is drawn as, and which elements' evidence notes no longer match the live review. Pure: the
// host, the live loader's callers and client tests import it.
import { canonicalJson } from "@/lib/agent/canonicalJson";
import type { ReactiveSection } from "@/lib/agent/surfaces/native/schema";
import { reviewFingerprint, type LiveBindings } from "@/lib/agent/workspace/liveBindings";
import { NATIVE_ELEMENT_TYPES, type WorkspaceElement, type WorkspacePayload } from "@/lib/agent/workspace/schema";
import type { MetricSpec, ReviewFacts } from "@/lib/workspaces/types";

export type NativeWorkspaceElement = Extract<WorkspaceElement, { type: (typeof NATIVE_ELEMENT_TYPES)[number] }>;
/** The sections a native element is drawn as: every reactive section but the chat cards (G5). */
export type NativeSection = Extract<ReactiveSection, { type: (typeof NATIVE_ELEMENT_TYPES)[number] }>;

/** A native element as the page gets it: the section the app draws, and its stored metric definitions. */
export interface HostNativeElement {
  id: string;
  kind: "native";
  section: NativeSection;
  /**
   * The element's own definitions, stage then trend then response rate (those set). The section
   * holds only indexes into the workspace's metric list, which do not change when one definition
   * is swapped for another, so the diff compares these too.
   */
  metricSpecs: MetricSpec[];
}

const nativeTypes: ReadonlySet<string> = new Set(NATIVE_ELEMENT_TYPES);

export function isNativeElement(e: WorkspaceElement): e is NativeWorkspaceElement {
  return nativeTypes.has(e.type);
}

const metricKey = (spec: MetricSpec): string => JSON.stringify(canonicalJson(spec));

function elementMetrics(e: NativeWorkspaceElement): MetricSpec[] {
  if (e.type !== "FunnelDiagnostic") return [];
  return [e.stageMetric, e.trendMetric, e.responseRateMetric].filter((s): s is MetricSpec => s !== undefined);
}

function elementJobIds(e: NativeWorkspaceElement): string[] {
  if (e.type === "TradeoffMatrix") return e.jobIds;
  if (e.type === "JobSpotlight" || e.type === "ApplicationWorkspace") return [e.jobId];
  return [];
}

function nativeElements(w: WorkspacePayload): NativeWorkspaceElement[] {
  return w.tabs.flatMap((t) => t.elements.filter(isNativeElement));
}

/** Every distinct metric definition the native elements hold, in first-seen order: `gathered.metrics`. */
export function workspaceMetricSpecs(w: WorkspacePayload): MetricSpec[] {
  const byKey = new Map<string, MetricSpec>();
  for (const e of nativeElements(w)) for (const s of elementMetrics(e)) if (!byKey.has(metricKey(s))) byKey.set(metricKey(s), s);
  return [...byKey.values()];
}

/** The position of a definition in `specs` (by value, whatever its key order); -1 when absent. */
export function metricIndexOf(specs: readonly MetricSpec[]): (spec: MetricSpec) => number {
  const index = new Map(specs.map((s, i) => [metricKey(s), i]));
  return (spec) => index.get(metricKey(spec)) ?? -1;
}

/**
 * What a stored workspace's native elements read live (spec S8.1): job ids and metric definitions
 * by element type, each job's review, the profile for a ProfileSummary. A native element is drawn
 * by the app, so it reads the user's current lists in full ("all"). Views (`CodeView`,
 * `LegacyView`) add nothing: each row is read from its own record's bindings.
 */
export function bindingsOfWorkspace(w: WorkspacePayload): LiveBindings {
  const natives = nativeElements(w);
  const jobIds = [...new Set(natives.flatMap(elementJobIds))];
  const any = natives.length > 0;
  return {
    jobIds,
    reviewJobIds: [...jobIds],
    metricSpecs: workspaceMetricSpecs(w),
    shortlistJobIds: any ? "all" : [],
    applicationIds: any ? "all" : [],
    documentIds: any ? "all" : [],
    profile: natives.some((e) => e.type === "ProfileSummary"),
    memo: false,
  };
}

/** The section a stored element is drawn as; `metricIndex` places a definition in the workspace's metric list. */
export function hostNativeElement(e: NativeWorkspaceElement, metricIndex: (spec: MetricSpec) => number): HostNativeElement {
  const metricSpecs = elementMetrics(e);
  switch (e.type) {
    case "FunnelDiagnostic": {
      const { id, stageMetric, trendMetric, responseRateMetric, ...rest } = e;
      const section: NativeSection = {
        ...rest,
        ...(stageMetric ? { stageMetricRef: metricIndex(stageMetric) } : {}),
        ...(trendMetric ? { trendMetricRef: metricIndex(trendMetric) } : {}),
        ...(responseRateMetric ? { responseRateMetricRef: metricIndex(responseRateMetric) } : {}),
      };
      return { id, kind: "native", section, metricSpecs };
    }
    case "ApplicationWorkspace": {
      const { id, reviewFingerprint: _fingerprint, ...section } = e;
      return { id, kind: "native", section, metricSpecs };
    }
    default: {
      const { id, ...section } = e;
      return { id, kind: "native", section, metricSpecs };
    }
  }
}

/** The job ids a native element names. */
export function nativeSectionJobIds(section: NativeSection): string[] {
  if (section.type === "TradeoffMatrix") return section.jobIds;
  if (section.type === "JobSpotlight" || section.type === "ApplicationWorkspace") return [section.jobId];
  return [];
}

/**
 * The ApplicationWorkspace elements whose evidence notes were written against another review than
 * the live one (spec S8.1), by element id: two elements for one job are judged apart. An element
 * with no fingerprint has no evidence rows and is never stale.
 */
export function staleEvidenceElements(w: WorkspacePayload, liveReviews: Record<string, ReviewFacts>): string[] {
  return nativeElements(w).flatMap((e) => {
    if (e.type !== "ApplicationWorkspace" || e.reviewFingerprint === undefined) return [];
    const live = Object.hasOwn(liveReviews, e.jobId) ? liveReviews[e.jobId] : undefined;
    return reviewFingerprint(live) === e.reviewFingerprint ? [] : [e.id];
  });
}
