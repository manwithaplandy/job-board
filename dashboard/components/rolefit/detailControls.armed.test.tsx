// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ArmedButton } from "./detailControls";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("an ignored press also loses its default: a submit button does not submit", () => {
  vi.spyOn(performance, "now").mockReturnValue(9e9);
  const onSubmit = vi.fn((event: { preventDefault(): void }) => event.preventDefault());
  render(
    <form onSubmit={onSubmit}>
      <ArmedButton variant="secondary" label="First" type="button" />
      <ArmedButton variant="secondary" label="Apply" type="submit" />
    </form>,
  );
  fireEvent.click(screen.getByRole("button", { name: "First" }));
  // The same instant: a double tap's second tap, which has landed on the submit button.
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(onSubmit).not.toHaveBeenCalled();
});
