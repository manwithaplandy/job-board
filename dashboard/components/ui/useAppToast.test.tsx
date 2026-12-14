// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LayerProvider } from "@astryxdesign/core/Layer";
import { useAppToast } from "./useAppToast";

// The app's one toast interface (app/providers.tsx mounts the LayerProvider that holds the
// toast viewport). info() can carry one action; error() is announced assertively.

beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

function Harness({ onAction }: { onAction: () => void }) {
  const toast = useAppToast();
  return (
    <>
      <button type="button" onClick={() => toast.info("Saved", { label: "Undo", onAction })}>show info</button>
      <button type="button" onClick={() => toast.error("Failed")}>show error</button>
    </>
  );
}

const renderHarness = (onAction = vi.fn()) => {
  render(<LayerProvider><Harness onAction={onAction} /></LayerProvider>);
  return onAction;
};

describe("useAppToast", () => {
  test("info shows the message with an action button that calls onAction once", async () => {
    const onAction = renderHarness();
    act(() => fireEvent.click(screen.getByRole("button", { name: "show info" })));

    // The toast viewport is a popover layer, which jsdom never shows, so roles inside it
    // count as hidden; the toast is found by the row Astryx marks with data-toast-id.
    const toastRow = await waitFor(() => {
      const row = document.querySelector<HTMLElement>("[data-toast-id]");
      expect(row).not.toBeNull();
      return row!;
    });
    expect(within(toastRow).getByText("Saved")).not.toBeNull();
    const undo = within(toastRow).getByRole("button", { name: "Undo", hidden: true });
    act(() => fireEvent.click(undo));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  test("error is announced as an alert", async () => {
    renderHarness();
    act(() => fireEvent.click(screen.getByRole("button", { name: "show error" })));

    // The announcement lands in Astryx's shared assertive region (role="alert").
    await waitFor(() => expect(screen.getAllByRole("alert").some((alert) => alert.textContent?.includes("Failed"))).toBe(true));
    expect(screen.getAllByRole("status").some((status) => status.textContent?.includes("Failed"))).toBe(false);
  });

  // Task M fix round 1, B5: main's failed-generation toast went after ten seconds; on Astryx an error stays until it
  // is dismissed unless it is told how long to stay.
  test("an error given a duration goes by itself after it (onHide runs); one given none stays", async () => {
    // Astryx holds a toast's timer while the window is not focused, and a jsdom window never is.
    const focused = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const hidden = vi.fn();
    function Timed() {
      const toast = useAppToast();
      return (
        <>
          <button type="button" onClick={() => toast.error("Generation failed", undefined, { durationMs: 150, onHide: () => hidden("timed") })}>show timed</button>
          <button type="button" onClick={() => toast.error("Save failed", undefined, { onHide: () => hidden("untimed") })}>show untimed</button>
        </>
      );
    }
    render(<LayerProvider><Timed /></LayerProvider>);
    act(() => fireEvent.click(screen.getByRole("button", { name: "show untimed" })));
    act(() => fireEvent.click(screen.getByRole("button", { name: "show timed" })));
    await waitFor(() => expect(document.querySelectorAll("[data-toast-id]")).toHaveLength(2));
    await waitFor(() => expect(hidden).toHaveBeenCalledWith("timed"), { timeout: 3_000 });
    // Well past the timed one's duration, the other is still up and was never hidden.
    await act(() => new Promise((done) => setTimeout(done, 400)));
    expect(hidden).not.toHaveBeenCalledWith("untimed");
    expect([...document.querySelectorAll("[data-toast-id]")].some((row) => row.textContent?.includes("Save failed"))).toBe(true);
    focused.mockRestore();
  });

  test("info can carry two actions side by side; the first pressed runs once and the other is ignored", async () => {
    const undo = vi.fn();
    const view = vi.fn();
    function Two() {
      const toast = useAppToast();
      return (
        <button type="button" onClick={() => toast.info("Changed", [{ label: "Undo", onAction: undo }, { label: "View", onAction: view }])}>
          show two
        </button>
      );
    }
    render(<LayerProvider><Two /></LayerProvider>);
    act(() => fireEvent.click(screen.getByRole("button", { name: "show two" })));
    const toastRow = await waitFor(() => {
      const row = document.querySelector<HTMLElement>("[data-toast-id]");
      expect(row).not.toBeNull();
      return row!;
    });
    const buttons = within(toastRow).getAllByRole("button", { hidden: true }).map((b) => b.textContent);
    expect(buttons.indexOf("Undo")).toBeGreaterThanOrEqual(0);
    expect(buttons.indexOf("View")).toBeGreaterThan(buttons.indexOf("Undo"));
    act(() => fireEvent.click(within(toastRow).getByRole("button", { name: "View", hidden: true })));
    expect(view).toHaveBeenCalledTimes(1);
    const undoButton = within(toastRow).queryByRole("button", { name: "Undo", hidden: true });
    if (undoButton) act(() => fireEvent.click(undoButton));
    expect(undo).not.toHaveBeenCalled();
  });
});
