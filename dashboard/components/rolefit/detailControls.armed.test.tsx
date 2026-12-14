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

// Task 8 review follow-up (F2): keyboard activation is not exempt from the window. A held Enter repeats, and the
// press replaces the control under focus (Start preparing -> Undo), so a key-repeat click must be ignored too.
test("a keyboard-generated click (detail 0) inside the window is ignored, and one after the window acts", () => {
  const now = vi.spyOn(performance, "now").mockReturnValue(5e10);
  const apply = vi.fn();
  const undo = vi.fn();
  render(
    <>
      <ArmedButton variant="secondary" label="Start preparing" onClick={apply} />
      <ArmedButton variant="secondary" label="Undo" onClick={undo} />
    </>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Start preparing" }), { detail: 0 });
  expect(apply).toHaveBeenCalledTimes(1);
  // A repeat of the held key, 120ms later, lands on the Undo that replaced it.
  now.mockReturnValue(5e10 + 120);
  fireEvent.click(screen.getByRole("button", { name: "Undo" }), { detail: 0 });
  expect(undo).not.toHaveBeenCalled();
  // After the window, a key press acts.
  now.mockReturnValue(5e10 + 120 + 400);
  fireEvent.click(screen.getByRole("button", { name: "Undo" }), { detail: 0 });
  expect(undo).toHaveBeenCalledTimes(1);
});
