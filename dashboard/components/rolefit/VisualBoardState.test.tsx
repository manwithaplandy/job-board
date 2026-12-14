// @vitest-environment jsdom

import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { LONG_CONTENT, VisualBoardState } from "./VisualBoardState";

afterEach(cleanup);

describe("production-backed visual board stories", () => {
  test("the selected story renders the production list card beside its detail", () => {
    const { container } = render(<VisualBoardState state="selected" />);

    // The card is an Astryx SelectableCard: a checkbox named for the role, checked when selected.
    const card = screen.getByRole("checkbox", { name: /Senior Product Engineer/, checked: true });
    expect(card.closest("[data-job-card]")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Senior Product Engineer" })).toBeTruthy();
    expect(container.querySelector("[data-fit-score-ring]")).toBeTruthy();
  });

  test("the error story renders the production retry state", () => {
    render(<VisualBoardState state="error-retry" />);

    expect(screen.getByText("Couldn’t load full job details")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  // Task M fix round 1, D7: the state shows what the public board's detail pane shows for the job, the secondary
  // Apply link among it, and not the retired signed-in "Generate a tailored résumé and cover letter" bar.
  test("the long-content story renders its long title and company, and the detail pane's own Apply link", () => {
    const { container } = render(<VisualBoardState state="long-content" />);

    expect(screen.getByRole("heading", { name: LONG_CONTENT.title })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: new RegExp(LONG_CONTENT.company) })).toBeTruthy();
    const pane = container.querySelector<HTMLElement>(".board-detail-pane")!;
    const apply = within(pane).getByRole("link", { name: "Apply" });
    expect(apply.getAttribute("href")).toMatch(/^https:\/\//);
    expect(apply.getAttribute("data-variant")).toBe("secondary");
    expect(apply.closest(".job-detail"), "Apply is the detail's own, not the state's").not.toBeNull();
    // The pane holds the detail and nothing else: no action of the state's own.
    expect([...pane.children].map((child) => child.className)).toEqual(["job-detail"].map((c) => expect.stringContaining(c)));
    expect(screen.queryByRole("button", { name: /Generate a tailored/ })).toBeNull();
    expect(container.querySelector('[data-variant="primary"]'), "no main fill in the state").toBeNull();
    expect(Object.keys(LONG_CONTENT).sort()).toEqual(["company", "title"]);
  });
});
