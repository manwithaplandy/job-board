// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ArmedButton } from "./detailControls";

afterEach(cleanup);

describe("ArmedButton", () => {
  test("separate presses act; a double press's second press does not, on the same button or the one that replaced it", () => {
    let now = 10_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<ArmedButton label="Mark as applied" onClick={first} />);
    fireEvent.click(screen.getByRole("button"), { detail: 1 });
    expect(first).toHaveBeenCalledTimes(1);
    // The pressed control is replaced in the same spot; the second tap 150ms later is ignored.
    rerender(<ArmedButton key="undo" label="Undo" onClick={second} />);
    now += 150;
    fireEvent.click(screen.getByRole("button", { name: "Undo" }), { detail: 1 });
    expect(second).not.toHaveBeenCalled();
    // A click the browser counts as a double click is ignored whenever it comes.
    now += 1_000;
    fireEvent.click(screen.getByRole("button", { name: "Undo" }), { detail: 2 });
    expect(second).not.toHaveBeenCalled();
    // A separate press, or a key press (detail 0), acts.
    now += 1_000;
    fireEvent.click(screen.getByRole("button", { name: "Undo" }), { detail: 0 });
    expect(second).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });
});
