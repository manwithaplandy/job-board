import { describe, expect, test } from "vitest";
import type { HostSurface } from "@/lib/agent/surfaces/host";
import type { HostWorkspace, HostWorkspaceElement, HostWorkspaceTab } from "@/lib/agent/workspace/host";
import { diffWorkspace } from "./diff";

// The diff reads ids only, so a surface is just its id.
const el = (id: string, surfaceId = `s-${id}`): HostWorkspaceElement => ({
  id,
  kind: "stored",
  type: "LegacyView",
  title: id,
  surface: { id: surfaceId } as HostSurface,
});
const tab = (id: string, elements: HostWorkspaceElement[], label = id): HostWorkspaceTab => ({ id, label, elements });
const ws = (tabs: HostWorkspaceTab[]): HostWorkspace =>
  ({ surfaceId: null, rev: 0, focusTabId: null, tabs, gathered: {}, rows: {}, codeViewsEnabled: false, tabOfSurface: {} }) as unknown as HostWorkspace;

const none = { addedTabIds: [], changedTabIds: [], changedElementIds: [], removedTabIds: [] };

describe("diffWorkspace", () => {
  test("identical workspaces differ in nothing", () => {
    const w = ws([tab("a", [el("a1")])]);
    expect(diffWorkspace(w, ws([tab("a", [el("a1")])]))).toEqual(none);
  });

  test("null to a workspace adds every tab and counts its elements as changed", () => {
    expect(diffWorkspace(null, ws([tab("a", [el("a1")]), tab("b", [el("b1"), el("b2")])]))).toEqual({
      addedTabIds: ["a", "b"],
      changedTabIds: [],
      changedElementIds: ["a1", "b1", "b2"],
      removedTabIds: [],
    });
  });

  test("a workspace to null removes every tab", () => {
    expect(diffWorkspace(ws([tab("a", [el("a1")])]), null)).toEqual({ ...none, removedTabIds: ["a"] });
  });

  test("an added tab", () => {
    const d = diffWorkspace(ws([tab("a", [el("a1")])]), ws([tab("a", [el("a1")]), tab("b", [el("b1")])]));
    expect(d).toEqual({ ...none, addedTabIds: ["b"], changedElementIds: ["b1"] });
  });

  test("an element whose surface id differs is changed, and so is its tab", () => {
    const d = diffWorkspace(ws([tab("a", [el("a1", "s1"), el("a2")])]), ws([tab("a", [el("a1", "s2"), el("a2")])]));
    expect(d).toEqual({ ...none, changedTabIds: ["a"], changedElementIds: ["a1"] });
  });

  // Stage 3 review F5: a code view's title is the one field an edit can set on it.
  test("a stored element whose title differs is changed, and so is its tab", () => {
    const view = (title: string): HostWorkspaceElement => ({ id: "a1", kind: "stored", type: "CodeView", title, surface: { id: "s1" } as HostSurface });
    const d = diffWorkspace(ws([tab("a", [view("Old name"), el("a2")])]), ws([tab("a", [view("New name"), el("a2")])]));
    expect(d).toEqual({ ...none, changedTabIds: ["a"], changedElementIds: ["a1"] });
  });

  test("a new element in an existing tab is a changed element and a changed tab", () => {
    const d = diffWorkspace(ws([tab("a", [el("a1")])]), ws([tab("a", [el("a1"), el("a2")])]));
    expect(d).toEqual({ ...none, changedTabIds: ["a"], changedElementIds: ["a2"] });
  });

  test("a reorder changes the tab but no element", () => {
    const d = diffWorkspace(ws([tab("a", [el("a1"), el("a2")])]), ws([tab("a", [el("a2"), el("a1")])]));
    expect(d).toEqual({ ...none, changedTabIds: ["a"] });
  });

  test("a new label changes the tab but no element", () => {
    const d = diffWorkspace(ws([tab("a", [el("a1")], "Old")]), ws([tab("a", [el("a1")], "New")]));
    expect(d).toEqual({ ...none, changedTabIds: ["a"] });
  });

  test("a removed element changes its tab", () => {
    const d = diffWorkspace(ws([tab("a", [el("a1"), el("a2")])]), ws([tab("a", [el("a1")])]));
    expect(d).toEqual({ ...none, changedTabIds: ["a"] });
  });

  test("a removed tab", () => {
    const d = diffWorkspace(ws([tab("a", [el("a1")]), tab("b", [el("b1")])]), ws([tab("a", [el("a1")])]));
    expect(d).toEqual({ ...none, removedTabIds: ["b"] });
  });
});

// Plan Task 3.5: a native element is compared by its section and its metric definitions.
describe("diffWorkspace, native elements", () => {
  const STAGE = { metric: "applications_by_stage" as const, groupBy: "stage" as const, window: "all" as const };
  const OTHER = { metric: "applications_by_stage" as const, groupBy: "stage" as const, window: "30d" as const };
  const RATE = { metric: "response_rate" as const, window: "30d" as const };
  const native = (id: string, section: Extract<HostWorkspaceElement, { kind: "native" }>["section"], metricSpecs: Extract<HostWorkspaceElement, { kind: "native" }>["metricSpecs"] = []): HostWorkspaceElement => ({
    id,
    kind: "native",
    section,
    metricSpecs,
  });
  const matrix = (over: Record<string, unknown> = {}) => native("m", { type: "TradeoffMatrix", jobIds: ["greenhouse:acme:1", "lever:b:2"], ...over });

  test("an equal section, written in another key order, is unchanged", () => {
    const a = native("m", { type: "TradeoffMatrix", jobIds: ["greenhouse:acme:1", "lever:b:2"], showWeightSliders: true });
    const b = native("m", { showWeightSliders: true, jobIds: ["greenhouse:acme:1", "lever:b:2"], type: "TradeoffMatrix" });
    expect(diffWorkspace(ws([tab("a", [a])]), ws([tab("a", [b])]))).toEqual(none);
  });

  test("a section field that changed marks the element and its tab", () => {
    const d = diffWorkspace(ws([tab("a", [matrix()])]), ws([tab("a", [matrix({ showWeightSliders: false })])]));
    expect(d).toEqual({ ...none, changedTabIds: ["a"], changedElementIds: ["m"] });
  });

  test("a funnel whose stage metric is another definition is changed, though its refs are the same", () => {
    const before = native("f", { type: "FunnelDiagnostic", stageMetricRef: 0 }, [STAGE]);
    const after = native("f", { type: "FunnelDiagnostic", stageMetricRef: 0 }, [OTHER]);
    expect(diffWorkspace(ws([tab("a", [before])]), ws([tab("a", [after])])).changedElementIds).toEqual(["f"]);
  });

  test("a funnel whose refs moved only because another element's metric came first is unchanged", () => {
    const before = native("f", { type: "FunnelDiagnostic", responseRateMetricRef: 0 }, [RATE]);
    const after = native("f", { type: "FunnelDiagnostic", responseRateMetricRef: 1 }, [RATE]);
    expect(diffWorkspace(ws([tab("a", [before])]), ws([tab("a", [after])]))).toEqual(none);
  });

  test("a definition moved to another slot is a change", () => {
    const before = native("f", { type: "FunnelDiagnostic", stageMetricRef: 0 }, [STAGE]);
    const after = native("f", { type: "FunnelDiagnostic", trendMetricRef: 0 }, [STAGE]);
    expect(diffWorkspace(ws([tab("a", [before])]), ws([tab("a", [after])])).changedElementIds).toEqual(["f"]);
  });

  test("a stored element replaced by a native one with the same id is changed", () => {
    const d = diffWorkspace(ws([tab("a", [el("m")])]), ws([tab("a", [matrix()])]));
    expect(d.changedElementIds).toEqual(["m"]);
  });
});
