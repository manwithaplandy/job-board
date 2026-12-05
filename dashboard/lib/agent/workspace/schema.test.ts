import { describe, expect, it } from "vitest";
import {
  LabelSchema,
  NATIVE_ELEMENT_TYPES,
  SlugSchema,
  WorkspacePayloadSchema,
  PENDING_SURFACE_ID,
  RESERVED_SLUGS,
  hasPendingSurface,
  parseWorkspacePayload,
  type WorkspacePayload,
} from "@/lib/agent/workspace/schema";
import { LEGACY_TAB_PREFIX, legacyTabId, legacyTabLabel } from "@/lib/agent/workspace/legacy";
import { V1_TITLE_MAX } from "@/lib/agent/surfaces/v1/blocks";
import { V2_TITLE_MAX } from "@/lib/agent/surfaces/v2/tree";
import { V3_TITLE_MAX } from "@/lib/agent/surfaces/v3/document";
import { VIEW_TITLE_MAX, WORKSPACE_LIMITS } from "@/lib/agent/workspace/limits";
import type { MetricSpec } from "@/lib/workspaces/types";

const SURFACE_ID = "11111111-1111-4111-8111-111111111111";

function callout(id: string) {
  return { id, type: "Callout" as const, tone: "info" as const, text: "Hello" };
}
function tab(id: string, elementIds: string[]) {
  return { id, label: `Tab ${id}`, elements: elementIds.map(callout) };
}
function payload(over: Record<string, unknown> = {}) {
  return {
    variant: 1,
    version: 3,
    rev: 1,
    focusTabId: "compare",
    tabs: [tab("compare", ["c1"]), tab("prep", ["c2"])],
    ...over,
  };
}
describe("parseWorkspacePayload", () => {
  it("parses a valid two-tab payload", () => {
    const parsed: WorkspacePayload | null = parseWorkspacePayload(payload());
    expect(parsed?.tabs).toHaveLength(2);
  });

  it("parses an empty workspace with a null focus", () => {
    expect(parseWorkspacePayload(payload({ tabs: [], focusTabId: null }))).not.toBeNull();
  });

  it("rejects duplicate element ids across tabs", () => {
    expect(parseWorkspacePayload(payload({ tabs: [tab("a", ["x"]), tab("b", ["x"])], focusTabId: "a" }))).toBeNull();
  });

  it("rejects duplicate tab ids", () => {
    expect(parseWorkspacePayload(payload({ tabs: [tab("a", ["x"]), tab("a", ["y"])], focusTabId: "a" }))).toBeNull();
  });

  it("rejects a focusTabId that is not a tab", () => {
    expect(parseWorkspacePayload(payload({ focusTabId: "nope" }))).toBeNull();
    expect(parseWorkspacePayload(payload({ tabs: [], focusTabId: "compare" }))).toBeNull();
  });

  it("rejects 11 tabs and accepts 10", () => {
    const tabs = (n: number) => Array.from({ length: n }, (_, i) => tab(`t${i}`, [`e${i}`]));
    expect(parseWorkspacePayload(payload({ tabs: tabs(11), focusTabId: null }))).toBeNull();
    expect(parseWorkspacePayload(payload({ tabs: tabs(10), focusTabId: null }))).not.toBeNull();
  });

  it("rejects 7 elements in a tab, 0 elements, and accepts 6", () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `e${i}`);
    expect(parseWorkspacePayload(payload({ tabs: [tab("a", ids(7))], focusTabId: "a" }))).toBeNull();
    expect(parseWorkspacePayload(payload({ tabs: [tab("a", [])], focusTabId: "a" }))).toBeNull();
    expect(parseWorkspacePayload(payload({ tabs: [tab("a", ids(6))], focusTabId: "a" }))).not.toBeNull();
  });

  it("rejects a CodeView with no surfaceId and accepts one with it", () => {
    const view = (extra: object) => ({ id: "cv", type: "CodeView", title: "Calculator", ...extra });
    const withTab = (el: object) => payload({ tabs: [{ id: "a", label: "A", elements: [el] }], focusTabId: "a" });
    expect(parseWorkspacePayload(withTab(view({})))).toBeNull();
    expect(parseWorkspacePayload(withTab(view({ surfaceId: SURFACE_ID })))).not.toBeNull();
  });

  it("requires a uuid surfaceId, and accepts the pending placeholder", () => {
    const view = (surfaceId: string) => ({ id: "cv", type: "CodeView", title: "Calculator", surfaceId });
    const withTab = (el: object) => payload({ tabs: [{ id: "a", label: "A", elements: [el] }], focusTabId: "a" });
    expect(parseWorkspacePayload(withTab(view("")))).toBeNull();
    expect(parseWorkspacePayload(withTab(view("not-a-uuid")))).toBeNull();
    expect(parseWorkspacePayload(withTab({ ...view(SURFACE_ID), type: "LegacyView", surfaceId: "" }))).toBeNull();
    expect(parseWorkspacePayload(withTab(view(PENDING_SURFACE_ID)))).not.toBeNull();
  });

  it("hasPendingSurface sees the placeholder in any view element", () => {
    const withEl = (el: object) =>
      parseWorkspacePayload(payload({ tabs: [{ id: "a", label: "A", elements: [callout("c"), el] }], focusTabId: "a" }));
    const pending = withEl({ id: "cv", type: "CodeView", title: "T", surfaceId: PENDING_SURFACE_ID });
    const stored = withEl({ id: "cv", type: "CodeView", title: "T", surfaceId: SURFACE_ID });
    expect(pending && hasPendingSurface(pending)).toBe(true);
    expect(stored && hasPendingSurface(stored)).toBe(false);
    const plain = parseWorkspacePayload(payload());
    expect(plain && hasPendingSurface(plain)).toBe(false);
  });

  it("accepts a LegacyView and rejects IntakeForm and MemoProposal elements", () => {
    const withTab = (el: object) => payload({ tabs: [{ id: "a", label: "A", elements: [el] }], focusTabId: "a" });
    expect(parseWorkspacePayload(withTab({ id: "lv", type: "LegacyView", title: "Old", surfaceId: SURFACE_ID }))).not.toBeNull();
    expect(
      parseWorkspacePayload(withTab({ id: "q", type: "IntakeForm", questions: [{ id: "q1", label: "Role?", kind: "text" }] })),
    ).toBeNull();
    expect(parseWorkspacePayload(withTab({ id: "m", type: "MemoProposal", proposalId: SURFACE_ID }))).toBeNull();
  });

  it("returns null for a legacy version 2 payload, a cast-prone value and junk", () => {
    expect(parseWorkspacePayload(payload({ version: 2 }))).toBeNull();
    expect(parseWorkspacePayload(null)).toBeNull();
    expect(parseWorkspacePayload("nope")).toBeNull();
  });

  it("reads a double-encoded jsonb string", () => {
    expect(parseWorkspacePayload(JSON.stringify(payload()))).not.toBeNull();
  });

  it("rejects unknown keys on every object", () => {
    expect(parseWorkspacePayload(payload({ extra: 1 }))).toBeNull();
    expect(parseWorkspacePayload(payload({ tabs: [{ ...tab("a", ["x"]), extra: 1 }], focusTabId: "a" }))).toBeNull();
    expect(
      parseWorkspacePayload(payload({ tabs: [{ id: "a", label: "A", elements: [{ ...callout("x"), extra: 1 }] }], focusTabId: "a" })),
    ).toBeNull();
  });

  it("keeps a tab's reactive state", () => {
    const parsed = parseWorkspacePayload(
      payload({ tabs: [{ ...tab("a", ["x"]), state: { remoteOnly: true } }], focusTabId: "a" }),
    );
    expect(parsed?.tabs[0]?.state).toEqual({ remoteOnly: true });
  });
});

describe("stored element variants", () => {
  const withEl = (el: object) => payload({ tabs: [{ id: "a", label: "A", elements: [el] }], focusTabId: "a" });

  it("lists the six native types", () => {
    expect(NATIVE_ELEMENT_TYPES).toEqual([
      "TradeoffMatrix",
      "ApplicationWorkspace",
      "FunnelDiagnostic",
      "JobSpotlight",
      "ProfileSummary",
      "Callout",
    ]);
  });

  it("FunnelDiagnostic holds metric definitions, not refs", () => {
    const ok = withEl({
      id: "f",
      type: "FunnelDiagnostic",
      stageMetric: { metric: "applications_by_stage", window: "all" },
      takeaway: "Most stall at applied",
    });
    expect(parseWorkspacePayload(ok)).not.toBeNull();
    expect(parseWorkspacePayload(withEl({ id: "f", type: "FunnelDiagnostic", stageMetricRef: 0 }))).toBeNull();
  });

  it("FunnelDiagnostic rejects a metric the catalog does not allow", () => {
    expect(
      parseWorkspacePayload(withEl({ id: "f", type: "FunnelDiagnostic", trendMetric: { metric: "response_rate", window: "all", groupBy: "reason" } })),
    ).toBeNull();
  });

  it("ApplicationWorkspace takes an optional reviewFingerprint", () => {
    const el = { id: "w", type: "ApplicationWorkspace", jobId: "greenhouse:acme:123" };
    expect(parseWorkspacePayload(withEl({ ...el, reviewFingerprint: "abc123" }))).not.toBeNull();
    expect(parseWorkspacePayload(withEl(el))).not.toBeNull();
  });
});

describe("metric definition limit", () => {
  function funnels(specs: MetricSpec[]) {
    // Three metrics per FunnelDiagnostic, six per tab, so 30 fit in one tab and 31 need two.
    const elements = [];
    for (let i = 0; i < specs.length; i += 3) {
      const [stageMetric, trendMetric, responseRateMetric] = specs.slice(i, i + 3);
      elements.push({
        id: `f${i / 3}`,
        type: "FunnelDiagnostic",
        ...(stageMetric ? { stageMetric } : {}),
        ...(trendMetric ? { trendMetric } : {}),
        ...(responseRateMetric ? { responseRateMetric } : {}),
      });
    }
    const tabs = [];
    for (let i = 0; i < elements.length; i += 6) tabs.push({ id: `t${i / 6}`, label: "Funnels", elements: elements.slice(i, i + 6) });
    return payload({ tabs, focusTabId: null });
  }
  const distinct = (n: number): MetricSpec[] => {
    const out: MetricSpec[] = [];
    for (const window of ["7d", "30d", "90d", "all"] as const) {
      for (const stage of [undefined, "preparing", "ready", "applied", "interviewing", "offer", "closed"] as const) {
        out.push({ metric: "applications_by_stage", window, ...(stage ? { filter: { stage: [stage] } } : {}) });
      }
    }
    for (const window of ["7d", "30d", "90d", "all"] as const) out.push({ metric: "applications_over_time", window, groupBy: "week" });
    if (n > out.length) throw new Error(`distinct() builds at most ${out.length} definitions, asked for ${n}`);
    return out.slice(0, n);
  };

  it("accepts 30 distinct definitions and rejects 31", () => {
    expect(distinct(31)).toHaveLength(31);
    expect(parseWorkspacePayload(funnels(distinct(WORKSPACE_LIMITS.metricSpecs)))).not.toBeNull();
    expect(parseWorkspacePayload(funnels(distinct(WORKSPACE_LIMITS.metricSpecs + 1)))).toBeNull();
  });

  it("counts a repeated definition once, whatever its key order", () => {
    const a: MetricSpec = { metric: "applications_by_stage", window: "all" };
    const reordered = JSON.parse('{"window":"all","metric":"applications_by_stage"}') as MetricSpec;
    const specs = [a, reordered, ...distinct(31).slice(1, 31)];
    expect(parseWorkspacePayload(funnels(specs))).not.toBeNull();
  });
});

describe("SlugSchema and LabelSchema", () => {
  it("follows SLUG_RE", () => {
    expect(SlugSchema.safeParse("stripe-prep").success).toBe(true);
    expect(SlugSchema.safeParse("a".repeat(40)).success).toBe(true);
    for (const bad of ["", "-a", "A", "a_b", "a".repeat(41)]) expect(SlugSchema.safeParse(bad).success).toBe(false);
  });

  it("counts a label in code points, so a projected 40-character label passes", () => {
    const title = "\u{1F680}".repeat(60) + "\u{1D54F}".repeat(5);
    const projected = legacyTabLabel(title, 0);
    expect(Array.from(projected)).toHaveLength(40);
    expect(projected.length).toBeGreaterThan(40);
    expect(LabelSchema.safeParse(projected).success).toBe(true);
    expect(LabelSchema.safeParse("\u{1F680}".repeat(40)).success).toBe(true);
    expect(LabelSchema.safeParse("\u{1F680}".repeat(41)).success).toBe(false);
  });

  it("rejects an empty or blank label", () => {
    expect(LabelSchema.safeParse("").success).toBe(false);
    expect(LabelSchema.safeParse("   ").success).toBe(false);
  });

  it("is used by tabs", () => {
    expect(WorkspacePayloadSchema.safeParse(payload({ tabs: [{ ...tab("a", ["x"]), label: "x".repeat(41) }], focusTabId: "a" })).success).toBe(false);
  });
});

describe("VIEW_TITLE_MAX", () => {
  it("covers every surface variant's title limit", () => {
    for (const max of [V1_TITLE_MAX, V2_TITLE_MAX, V3_TITLE_MAX]) expect(VIEW_TITLE_MAX).toBeGreaterThanOrEqual(max);
  });
});

describe("SlugSchema reserved names", () => {
  it("refuses constructor and accepts constructor-1", () => {
    expect(RESERVED_SLUGS).toEqual(["constructor"]);
    expect(SlugSchema.safeParse("constructor").success).toBe(false);
    expect(SlugSchema.safeParse("constructor-1").success).toBe(true);
  });

  it("refuses a stored payload with a reserved tab id", () => {
    expect(parseWorkspacePayload(payload({ tabs: [tab("constructor", ["c1"])], focusTabId: null }))).toBeNull();
  });

  it("can never be produced by legacyTabId, whose ids all start with the legacy prefix", () => {
    expect(legacyTabId("11111111-1111-4111-8111-111111111111")).toMatch(/^v-[0-9a-f]+$/);
    for (const s of RESERVED_SLUGS) expect(s.startsWith(LEGACY_TAB_PREFIX)).toBe(false);
  });
});
