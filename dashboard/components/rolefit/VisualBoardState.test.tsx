// @vitest-environment jsdom

import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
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

  test("the long-content story renders its long title, company and action", () => {
    render(<VisualBoardState state="long-content" />);

    expect(screen.getByRole("heading", { name: LONG_CONTENT.title })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: new RegExp(LONG_CONTENT.company) })).toBeTruthy();
    expect(screen.getByRole("button", { name: LONG_CONTENT.action })).toBeTruthy();
  });
});
