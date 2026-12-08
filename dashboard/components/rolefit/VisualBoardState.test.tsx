// @vitest-environment jsdom

import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { VisualBoardState } from "./VisualBoardState";

afterEach(cleanup);

describe("production-backed visual board stories", () => {
  test("the selected story renders the production list card beside its detail", () => {
    const { container } = render(<VisualBoardState state="selected" />);

    expect(container.querySelector('.rf-job-card[data-selected="true"]')).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Senior Product Engineer" })).toBeTruthy();
    expect(container.querySelector("[data-fit-score-ring]")).toBeTruthy();
  });

  test("the error story renders the production retry state", () => {
    render(<VisualBoardState state="error-retry" />);

    expect(screen.getByText("Couldn’t load full job details")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });
});
