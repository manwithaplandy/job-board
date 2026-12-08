// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ThemeProvider } from "./ThemeProvider";
import { AppearanceToggle } from "./AppearanceToggle";
import { THEME_STORAGE_KEY } from "@/lib/theme";

function mockMatchMedia(prefersDark: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: q.includes("dark") ? prefersDark : false, media: q,
    addEventListener() {}, removeEventListener() {}, addListener() {},
    removeListener() {}, onchange: null, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}
const renderToggle = () => render(<ThemeProvider><AppearanceToggle /></ThemeProvider>);

beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute("data-theme"); });
afterEach(cleanup);

describe("AppearanceToggle", () => {
  test("renders three radios in a labelled radiogroup, System checked by default", () => {
    mockMatchMedia(true);
    renderToggle();
    expect(screen.getByRole("radiogroup", { name: /theme/i })).not.toBeNull();
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(screen.getByRole("radio", { name: /system/i }).getAttribute("aria-checked")).toBe("true");
  });

  test("choosing Dark checks it and persists", () => {
    mockMatchMedia(false);
    renderToggle();
    fireEvent.click(screen.getByRole("radio", { name: /dark/i }));
    expect(screen.getByRole("radio", { name: /dark/i }).getAttribute("aria-checked")).toBe("true");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    // Task 1 of the Astryx plan moved <html data-theme> to Astryx's root Theme, driven by
    // the rolefit-theme cookie; the old provider no longer writes it. Task 2 rebuilds the
    // toggle on the cookie and restores a data-theme assertion.
  });

  test("arrow keys move roving focus to the newly-selected radio", () => {
    mockMatchMedia(false);
    renderToggle();
    const system = screen.getByRole("radio", { name: /system/i });
    system.focus();
    fireEvent.keyDown(system, { key: "ArrowRight" });
    const light = screen.getByRole("radio", { name: /light/i });
    expect(light.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(light);
  });

  test("uses shared selected and keyboard focus contracts", () => {
    mockMatchMedia(false);
    renderToggle();
    const selected = screen.getByRole("radio", { name: /system/i });

    expect(selected.getAttribute("aria-checked")).toBe("true");
    expect(selected.classList.contains("rf-segments__item")).toBe(true);
    expect(selected.classList.contains("rf-focusable")).toBe(true);
  });

  test("gives every theme option the shared 44px segment contract", () => {
    mockMatchMedia(false);
    renderToggle();

    for (const option of screen.getAllByRole("radio")) {
      expect(option.classList).toContain("rf-segments__item");
      expect(option.classList).toContain("rf-focusable");
    }
  });
});
