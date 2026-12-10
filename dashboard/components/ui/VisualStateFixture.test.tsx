// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { VisualStateFixture } from "./VisualStateFixture";
import { LONG_CONTENT } from "@/components/rolefit/VisualBoardState";
import { VISUAL_ROUTES } from "@/tests/visual/routes";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }), usePathname: () => "/ui-gallery/states/long-content" }));

afterEach(cleanup);

describe("the long-content gallery state", () => {
  test("renders the long title, the long company and the long primary label, in a job card and a job detail", () => {
    render(<VisualStateFixture state="long-content" />);
    expect(LONG_CONTENT).toEqual({
      title: "Principal Staff Software Engineer, Developer Infrastructure and Build Systems (Platform)",
      company: "Consolidated International Holdings Group",
      action: "Generate a tailored résumé and cover letter",
    });
    // The card and the detail both show the title and the company (the card's own text is a visually truncated line).
    expect(screen.getAllByText(LONG_CONTENT.title, { exact: false }).length, "the title: card and detail").toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(LONG_CONTENT.company, { exact: false }).length, "the company: card and detail").toBeGreaterThanOrEqual(2);
    expect(screen.getByRole("button", { name: LONG_CONTENT.action })).not.toBeNull();
  });

  test("is the view's one main-fill action, inside one main landmark", () => {
    const { container } = render(<VisualStateFixture state="long-content" />);
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(container.querySelector('[data-visual-state="long-content"]')).not.toBeNull();
    // No other link-button in the detail takes the main fill: "Apply on …" and "Prefill application" need an apply link and Greenhouse.
    expect(screen.queryByRole("link", { name: /^Apply on/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Prefill application/ })).toBeNull();
  });

  test("is in the visual inventory, served at /ui-gallery/states/long-content", () => {
    const route = VISUAL_ROUTES.find((entry) => entry.state === "long-content");
    expect(route?.path).toBe("/ui-gallery/states/long-content");
    expect(route?.access).toBe("public");
    expect(route?.fixtureFor).toBe("board");
  });

  test("an unknown state is named, not drawn", () => {
    render(<VisualStateFixture state="no-such-state" />);
    expect(within(document.body).getByText("no-such-state")).not.toBeNull();
  });
});
