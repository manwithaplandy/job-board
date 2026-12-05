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
