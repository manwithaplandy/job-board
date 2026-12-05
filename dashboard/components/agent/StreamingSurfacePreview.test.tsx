// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import { render, screen } from "@testing-library/react";
import { parsePartialSurfacePreview, StreamingSurfacePreview } from "./StreamingSurfacePreview";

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
