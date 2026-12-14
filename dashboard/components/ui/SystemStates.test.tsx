// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "@astryxdesign/core/Button";
import { Alert, EmptyState, ErrorState, LoadingState } from "./SystemStates";

afterEach(cleanup);

// Astryx keeps shared, empty live regions (a role="status" and a role="alert") in the body
// once anything announces, so a test picks the region of a role that holds its text.
const withRole = (role: "alert" | "status", text: string) =>
  screen.getAllByRole(role).filter((element) => element.textContent?.includes(text));

describe("shared system states", () => {
  it("announces danger alerts and exposes their title and action", () => {
    render(
      <Alert tone="danger" title="Could not save" action={<Button href="/profile" label="Review profile" />}>
        Check the highlighted fields and try again.
      </Alert>,
    );

    expect(withRole("alert", "Check the highlighted fields and try again.")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Could not save" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Review profile" }).getAttribute("href")).toBe("/profile");
  });

  it("announces success alerts as polite status messages", () => {
    render(<Alert tone="success">Your account and data have been permanently deleted.</Alert>);

    expect(withRole("status", "Your account and data have been permanently deleted.")).toHaveLength(1);
    expect(screen.queryAllByRole("alert").filter((element) => element.textContent)).toEqual([]);
  });

  it("gives empty states a specific next action", () => {
    render(
      <EmptyState
        title="No roles match your filters"
        description="Try removing one or more filters."
        action={<Button type="button" label="Clear filters" />}
      />,
    );

    expect(screen.getByRole("heading", { name: "No roles match your filters" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeTruthy();
  });

  it("supports a compact empty state inside fixed-height data cards", () => {
    render(<EmptyState compact title="No trend data yet" description="Run a review to populate this chart." />);

    expect(screen.getByRole("heading", { name: "No trend data yet" })).toBeTruthy();
    expect(screen.getByText("Run a review to populate this chart.")).toBeTruthy();
  });

  it("exposes loading progress without using a raw text-only placeholder", () => {
    render(<LoadingState label="Loading role details" />);

    const status = screen.getByRole("status", { name: "Loading role details" });
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toContain("Loading role details");
    // A drawn indicator beside the text, hidden from assistive technology.
    expect(status.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it("uses an alert role for recoverable error states", () => {
    render(
      <ErrorState
        title="This role couldn't be displayed"
        description="Pick another role, or reload the page to try again."
      />,
    );

    expect(withRole("alert", "This role couldn't be displayed")).toHaveLength(1);
    expect(screen.getByText(/pick another role/i)).toBeTruthy();
  });
});
