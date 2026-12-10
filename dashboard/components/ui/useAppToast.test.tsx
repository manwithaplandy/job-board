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

// Fix round 4 (B2): a toast given a key replaces the one up with the same key (Astryx's uniqueID, overwrite), so
// repeated presses of one control do not stack toasts over the row. Without a key toasts still stack.
describe("fix round 4, B2: a keyed toast replaces the one with the same key", () => {
  function Keyed() {
    const toast = useAppToast();
    return (
      <>
        <button type="button" onClick={() => toast.info("Shortlisted", { label: "Undo", onAction() {} }, { key: "shortlist.set:j1" })}>keyed</button>
        <button type="button" onClick={() => toast.info("Saved", { label: "Undo", onAction() {} })}>plain</button>
      </>
    );
  }
  const rows = () => document.querySelectorAll("[data-toast-id]").length;
  test("four presses with one key leave one toast", async () => {
    render(<LayerProvider><Keyed /></LayerProvider>);
    for (let i = 0; i < 4; i++) act(() => fireEvent.click(screen.getByRole("button", { name: "keyed" })));
    await waitFor(() => expect(rows()).toBeGreaterThan(0));
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    expect(rows()).toBe(1);
  });
  test("without a key, toasts stack as before", async () => {
    render(<LayerProvider><Keyed /></LayerProvider>);
    for (let i = 0; i < 2; i++) act(() => fireEvent.click(screen.getByRole("button", { name: "plain" })));
    await waitFor(() => expect(rows()).toBe(2));
  });
});
