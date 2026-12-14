// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ThemeProvider } from "./ThemeProvider";
import { AppearanceToggle } from "./AppearanceToggle";
import type { ThemeChoice } from "@/lib/theme";


function mockMatchMedia(prefersDark: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: q.includes("dark") ? prefersDark : false, media: q,
    addEventListener() {}, removeEventListener() {}, addListener() {},
    removeListener() {}, onchange: null, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}
// The reader's saved choice is the cookie; the provider reads it as it mounts.
const renderToggle = (saved: ThemeChoice = "system") => {
  if (saved !== "system") document.cookie = `rolefit-theme=${saved}; Path=/`;
  return render(<ThemeProvider><AppearanceToggle /></ThemeProvider>);
};
const radio = (name: RegExp) => screen.getByRole("radio", { name });

beforeEach(() => {
  mockMatchMedia(false);
  document.cookie = "rolefit-theme=; Max-Age=0; Path=/";
  document.documentElement.removeAttribute("data-theme");
});
afterEach(cleanup);

describe("AppearanceToggle", () => {
  test("three options in a radiogroup named Theme, the current choice checked", () => {
    renderToggle("light");
    expect(screen.getByRole("radiogroup", { name: /theme/i })).not.toBeNull();
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(radio(/light/i).getAttribute("aria-checked")).toBe("true");
    expect(radio(/system/i).getAttribute("aria-checked")).toBe("false");
    expect(radio(/dark/i).getAttribute("aria-checked")).toBe("false");
  });

  test("System is checked when the server read no choice", () => {
    renderToggle();
    expect(radio(/system/i).getAttribute("aria-checked")).toBe("true");
  });

  test("choosing Dark checks it, writes the cookie and puts <html> in dark", () => {
    renderToggle();
    fireEvent.click(radio(/dark/i));
    expect(radio(/dark/i).getAttribute("aria-checked")).toBe("true");
    expect(document.cookie).toContain("rolefit-theme=dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  test("choosing System from a forced mode removes the forced mode from <html>", () => {
    renderToggle("dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    fireEvent.click(radio(/system/i));
    expect(radio(/system/i).getAttribute("aria-checked")).toBe("true");
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  });
});
