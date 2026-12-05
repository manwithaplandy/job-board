import { describe, expect, it } from "vitest";
import { RECEIPT_MAX, receiptFor } from "@/lib/agent/workspace/receipt";
import type { ChangeSet } from "@/lib/agent/workspace/ops";
import type { WorkspaceElement, WorkspacePayload, WorkspaceTab } from "@/lib/agent/workspace/schema";

type Base = Omit<WorkspacePayload, "rev">;

const A = "greenhouse:acme:1";
const B = "greenhouse:beta:2";
const C = "lever:gamma:3";
const names = {
  jobs: {
    [A]: { company: "Acme Systems", title: "Engineer" },
    [B]: { company: "Beta", title: "Engineer" },
    [C]: { company: "Gamma", title: "Engineer" },
  },
};

const callout = (id: string, text = "Note"): WorkspaceElement => ({ id, type: "Callout", tone: "info", text });
const matrix = (id: string, jobIds: string[], verdict?: string): WorkspaceElement => ({
  id,
  type: "TradeoffMatrix",
  jobIds,
  ...(verdict === undefined ? {} : { verdict }),
});
const tab = (id: string, label: string, elements: WorkspaceElement[]): WorkspaceTab => ({ id, label, elements });
const ws = (...tabs: WorkspaceTab[]): Base => ({ variant: 1, version: 3, focusTabId: null, tabs });
const changes = (c: Partial<ChangeSet>): ChangeSet => ({ addedTabIds: [], changedTabIds: [], removedTabLabels: [], elementIds: [], ...c });

describe("receiptFor", () => {
  it("one added tab", () => {
    const after = ws(tab("compare", "Compare", [callout("c1")]));
    expect(receiptFor(null, after, changes({ addedTabIds: ["compare"], elementIds: ["c1"] }), names)).toEqual({
      text: "Added tab Compare",
      tabId: "compare",
      elementIds: ["c1"],
    });
  });

  it("several added tabs are joined with commas and point at the last one", () => {
    const after = ws(tab("a", "One", [callout("c1")]), tab("b", "Two", [callout("c2")]));
    const r = receiptFor(null, after, changes({ addedTabIds: ["a", "b"], elementIds: ["c1", "c2"] }), names);
    expect(r.text).toBe("Added tabs One, Two");
    expect(r.tabId).toBe("b");
    expect(r.elementIds).toEqual(["c1", "c2"]);
  });

  it("only removals: one tab, then several", () => {
    const before = ws(tab("a", "Funnel", [callout("c1")]), tab("b", "Other", [callout("c2")]));
    const after = ws(tab("b", "Other", [callout("c2")]));
    expect(receiptFor(before, after, changes({ removedTabLabels: ["Funnel"] }), names)).toEqual({
      text: "Removed tab Funnel",
      tabId: null,
      elementIds: [],
    });
    expect(receiptFor(before, ws(), changes({ removedTabLabels: ["Funnel", "Other"] }), names).text).toBe("Removed 2 tabs");
  });

  it("jobs added to a matrix in one changed tab name the companies", () => {
    const before = ws(tab("compare", "Compare", [matrix("m", [A, B])]));
    const after = ws(tab("compare", "Compare", [matrix("m", [A, B, C])]));
    const r = receiptFor(before, after, changes({ changedTabIds: ["compare"], elementIds: ["m"] }), names);
    expect(r).toEqual({ text: "Compare: added Gamma", tabId: "compare", elementIds: ["m"] });

    const before3 = ws(tab("compare", "Compare", [matrix("m", [A, B])]));
    const after3 = ws(tab("compare", "Compare", [matrix("m", [A, B, C, "lever:delta:4"])]));
    const n2 = { jobs: { ...names.jobs, "lever:delta:4": { company: "Delta", title: "x" } } };
    expect(receiptFor(before3, after3, changes({ changedTabIds: ["compare"], elementIds: ["m"] }), n2).text).toBe("Compare: added Gamma, Delta");
  });

  it("a matrix that also changed its verdict is a plain update", () => {
    const before = ws(tab("compare", "Compare", [matrix("m", [A, B])]));
    const after = ws(tab("compare", "Compare", [matrix("m", [A, B, C], "Go")]));
    expect(receiptFor(before, after, changes({ changedTabIds: ["compare"], elementIds: ["m"] }), names).text).toBe("Updated Compare");
  });

  it("a matrix change next to another change in the tab is a plain update", () => {
    const before = ws(tab("compare", "Compare", [matrix("m", [A, B]), callout("c1", "a")]));
    const after = ws(tab("compare", "Compare", [matrix("m", [A, B, C]), callout("c1", "b")]));
    expect(receiptFor(before, after, changes({ changedTabIds: ["compare"], elementIds: ["m", "c1"] }), names).text).toBe("Updated Compare");
  });

  it("jobs added whose names are unknown fall back to a plain update", () => {
    const before = ws(tab("compare", "Compare", [matrix("m", [A, B])]));
    const after = ws(tab("compare", "Compare", [matrix("m", [A, B, C])]));
    expect(receiptFor(before, after, changes({ changedTabIds: ["compare"], elementIds: ["m"] }), { jobs: {} }).text).toBe("Updated Compare");
  });

  it("one changed tab otherwise, and several changed tabs", () => {
    const before = ws(tab("a", "One", [callout("c1", "x")]), tab("b", "Two", [callout("c2", "x")]));
    const after = ws(tab("a", "One", [callout("c1", "y")]), tab("b", "Two", [callout("c2", "y")]));
    expect(receiptFor(before, after, changes({ changedTabIds: ["a"], elementIds: ["c1"] }), names)).toEqual({
      text: "Updated One",
      tabId: "a",
      elementIds: ["c1"],
    });
    const r = receiptFor(before, after, changes({ changedTabIds: ["a", "b"], elementIds: ["c1", "c2"] }), names);
    expect(r.text).toBe("Updated 2 tabs");
    expect(r.tabId).toBeNull();
  });

  it("an added tab wins over a removal", () => {
    const before = ws(tab("a", "Old", [callout("c1")]));
    const after = ws(tab("b", "New", [callout("c2")]));
    expect(receiptFor(before, after, changes({ addedTabIds: ["b"], removedTabLabels: ["Old"], elementIds: ["c2"] }), names).text).toBe(
      "Added tab New",
    );
  });

  it("strips unsafe characters from a company name and a label", () => {
    const before = ws(tab("compare", "Comp‮are", [matrix("m", [A, B])]));
    const after = ws(tab("compare", "Comp‮are", [matrix("m", [A, B, C])]));
    const n = { jobs: { ...names.jobs, [C]: { company: "Gam‮ma\nCorp", title: "x" } } };
    const r = receiptFor(before, after, changes({ changedTabIds: ["compare"], elementIds: ["m"] }), n);
    expect(r.text).toBe("Comp are: added Gam ma Corp");
    expect(r.text).not.toContain("‮");
  });

  it("never holds a lone surrogate", () => {
    const label = `${"a".repeat(39)}😀`;
    const after = ws(tab("x", label, [callout("c1")]));
    const r = receiptFor(null, after, changes({ addedTabIds: ["x"], elementIds: ["c1"] }), names);
    expect(r.text.isWellFormed()).toBe(true);
  });

  it("caps ten 40-character labels at 120 characters and ends cleanly", () => {
    const tabs = Array.from({ length: 10 }, (_, i) => tab(`t${i}`, `${String(i).repeat(40)}`, [callout(`c${i}`)]));
    const r = receiptFor(null, ws(...tabs), changes({ addedTabIds: tabs.map((t) => t.id) }), names);
    expect(Array.from(r.text).length).toBeLessThanOrEqual(RECEIPT_MAX);
    expect(r.text.startsWith("Added tabs 0000")).toBe(true);
    expect(r.text.endsWith("…")).toBe(true);
    expect(r.text).not.toMatch(/[\s,]…$/);
    expect(r.text.isWellFormed()).toBe(true);
  });

  it("drops element ids that no longer exist after the edit", () => {
    const after = ws(tab("a", "One", [callout("c1")]));
    expect(receiptFor(null, after, changes({ addedTabIds: ["a"], elementIds: ["c1", "gone"] }), names).elementIds).toEqual(["c1"]);
  });
});
