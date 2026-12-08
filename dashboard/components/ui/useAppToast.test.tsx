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
});
