// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import { render, screen } from "@testing-library/react";
import { SlugSchema } from "@/lib/agent/workspace/schema";
import { parsePartialSurfacePreview, pendingTabsOf, StreamingSurfacePreview } from "./StreamingSurfacePreview";

describe("parsePartialSurfacePreview", () => {
  test("extracts streamed title and matrix skeleton from partial present input", () => {
    const p = parsePartialSurfacePreview(
      { payload: { variant: 1, version: 2, title: "Top 3 Roles", sections: [{ type: "TradeoffMatrix", jobIds: ["a"] }] } },
      "present",
    );
    expect(p).toEqual({
      title: "Top 3 Roles",
      sectionTypes: ["TradeoffMatrix"],
      skeleton: "matrix",
      isVisual: false,
    });
  });

  test("handles present_visual partial input with title", () => {
    const p = parsePartialSurfacePreview({ payload: { variant: 3, title: "Career Pivot Map", html: "<div>" } }, "present_visual");
    expect(p).toEqual({
      title: "Career Pivot Map",
      sectionTypes: [],
      skeleton: "visual",
      isVisual: true,
    });
  });

  test("never throws on undefined, null, primitive, or half-formed inputs", () => {
    for (const bad of [undefined, null, "", 42, { payload: null }, { payload: { sections: [null, 123, {}] } }]) {
      expect(() => parsePartialSurfacePreview(bad, "present")).not.toThrow();
      expect(() => parsePartialSurfacePreview(bad, "present_visual")).not.toThrow();
    }
  });
});

describe("StreamingSurfacePreview", () => {
  test("renders streamed title and tailored skeleton kind", () => {
    const { container } = render(
      <StreamingSurfacePreview
        toolName="present"
        input={{ payload: { title: "Stripe Prep", sections: [{ type: "ApplicationWorkspace" }] } }}
      />,
    );
    // The pane's header is the live region (plan Task 1.5); the preview is only marked busy.
    expect(container.querySelector(".rf-view--streaming")?.getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("Stripe Prep")).toBeTruthy();
    expect(container.querySelector("[data-preview-kind='workspace']")).toBeTruthy();
  });

  test("renders fallback heading for present_visual before title arrives", () => {
    const { container } = render(<StreamingSurfacePreview toolName="present_visual" input={undefined} />);
    expect(screen.getByText("Building interactive visual…")).toBeTruthy();
    expect(container.querySelector("[data-preview-kind='visual']")).toBeTruthy();
  });
});

// Plan Task 3.5 (spec S7.7): the edit_workspace input shape, while it streams.
describe("edit_workspace partial input", () => {
  test("the first add_tab label is the title and its element types pick the skeleton", () => {
    const p = parsePartialSurfacePreview(
      { ops: [{ op: "set_element", elementId: "x", set: {} }, { op: "add_tab", tabId: "compare", label: "Compare", elements: [{ id: "m", type: "TradeoffMatrix" }] }] },
      "edit_workspace",
    );
    expect(p).toEqual({ title: "Compare", sectionTypes: ["TradeoffMatrix"], skeleton: "matrix", isVisual: false });
  });

  test("an added element's type counts too; half-formed ops are skipped", () => {
    const p = parsePartialSurfacePreview({ ops: [null, "x", { op: "add_element", tabId: "t", element: { id: "f", type: "FunnelDiagnostic" } }, { op: "add_tab" }] }, "edit_workspace");
    expect(p).toEqual({ title: null, sectionTypes: ["FunnelDiagnostic"], skeleton: "funnel", isVisual: false });
  });

  test("pending tabs: each add_tab whose label has arrived, in order", () => {
    expect(
      pendingTabsOf({
        ops: [
          { op: "add_tab", tabId: "compare", label: "Compare" },
          { op: "add_tab", tabId: "half" },
          { op: "add_tab", label: "  " },
          { op: "rename_tab", tabId: "x", label: "Renamed" },
          { op: "add_tab", label: "No id yet" },
        ],
      }),
    ).toEqual([
      { id: "pending_0", label: "Compare" },
      { id: "pending_4", label: "No id yet" },
    ]);
    for (const junk of [undefined, null, 3, "ops", { ops: "x" }, { ops: [1] }]) expect(pendingTabsOf(junk)).toEqual([]);
  });

  test("a pending tab's id is never a tab slug, so it cannot equal a real tab's id", () => {
    const ids = pendingTabsOf({ ops: Array.from({ length: 12 }, (_, i) => ({ op: "add_tab", tabId: `t${i}`, label: `Tab ${i}` })) }).map((t) => t.id);
    expect(ids).toHaveLength(12);
    for (const id of ids) {
      expect(SlugSchema.safeParse(id).success).toBe(false);
      expect(id).toMatch(/^[A-Za-z][\w-]*$/);
    }
  });

  test("streamed labels and titles are cleaned and capped as stored ones: overrides removed, 40 characters at most", () => {
    const long = `\u202E${"x".repeat(200)}`;
    const [tab] = pendingTabsOf({ ops: [{ op: "add_tab", label: long }] });
    expect(Array.from(tab.label).length).toBeLessThanOrEqual(40);
    expect(tab.label).not.toContain("\u202E");
    expect(parsePartialSurfacePreview({ ops: [{ op: "add_tab", label: long }] }, "edit_workspace").title).toBe(tab.label);
    // Only invisible characters: no pending tab, no title.
    const invisible = "\u200B\u202E\u2066 \uFEFF";
    expect(pendingTabsOf({ ops: [{ op: "add_tab", label: invisible }] })).toEqual([]);
    expect(parsePartialSurfacePreview({ ops: [{ op: "add_tab", label: invisible }] }, "edit_workspace").title).toBeNull();
    // A streamed present title is cleaned too.
    expect(parsePartialSurfacePreview({ payload: { title: `A\u202Eb\u200Bc` } }, "present").title).toBe("A b c");
  });
});
