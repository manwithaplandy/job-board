// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { useTheme } from "@astryxdesign/core/theme";
import { ThemeProvider, useThemeChoice } from "./ThemeProvider";
import type { ThemeChoice } from "@/lib/theme";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

function mockMatchMedia(prefersDark: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: q.includes("dark") ? prefersDark : false, media: q,
    addEventListener() {}, removeEventListener() {}, addListener() {},
    removeListener() {}, onchange: null, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

/** Reads the choice from our context and the mode from the Astryx Theme it feeds. */
function Probe() {
  const { choice, setChoice } = useThemeChoice();
  const { mode } = useTheme();
  return (
    <div>
      <span data-testid="choice">{choice}</span>
      <span data-testid="astryx-mode">{mode}</span>
      <button onClick={() => setChoice("dark")}>go-dark</button>
      <button onClick={() => setChoice("light")}>go-light</button>
      <button onClick={() => setChoice("system")}>go-system</button>
    </div>
  );
}
const renderProbe = (initialChoice: ThemeChoice) => render(<ThemeProvider initialChoice={initialChoice}><Probe /></ThemeProvider>);
const html = () => document.documentElement;

function clearCookie() { document.cookie = "rolefit-theme=; Max-Age=0; Path=/"; }

beforeEach(() => {
  mockMatchMedia(false);
  clearCookie();
  refresh.mockClear();
  html().removeAttribute("data-theme");
});
afterEach(() => { cleanup(); clearCookie(); });

describe("ThemeProvider / useThemeChoice", () => {
  test("the server's choice is the starting state, and a forced choice reaches the Astryx Theme and <html>", () => {
    renderProbe("dark");
    expect(screen.getByTestId("choice").textContent).toBe("dark");
    expect(screen.getByTestId("astryx-mode").textContent).toBe("dark");
    expect(html().getAttribute("data-theme")).toBe("dark");
  });

  test("an initialChoice of system writes no forced mode: <html> follows the OS", () => {
    mockMatchMedia(true);
    renderProbe("system");
    expect(screen.getByTestId("choice").textContent).toBe("system");
    expect(html().hasAttribute("data-theme")).toBe(false);
    // (Astryx resolves "system" through the page's computed color-scheme, which needs its
    // reset.css; jsdom has none, so the resolved mode is checked in the theme spec.)
    expect(document.cookie).not.toContain("rolefit-theme");
  });

  test("setChoice writes the cookie, re-renders consumers and moves the Astryx Theme and <html>", () => {
    renderProbe("system");
    act(() => screen.getByText("go-dark").click());
    expect(document.cookie).toContain("rolefit-theme=dark");
    expect(screen.getByTestId("choice").textContent).toBe("dark");
    expect(screen.getByTestId("astryx-mode").textContent).toBe("dark");
    expect(html().getAttribute("data-theme")).toBe("dark");
    // The server re-renders the layout for the new cookie (theme-color, <html> attributes).
    expect(refresh).toHaveBeenCalledTimes(1);

    act(() => screen.getByText("go-light").click());
    expect(document.cookie).toContain("rolefit-theme=light");
    expect(html().getAttribute("data-theme")).toBe("light");
    expect(screen.getByTestId("astryx-mode").textContent).toBe("light");

    act(() => screen.getByText("go-system").click());
    expect(document.cookie).toContain("rolefit-theme=system");
    expect(screen.getByTestId("choice").textContent).toBe("system");
    expect(html().hasAttribute("data-theme")).toBe(false);
  });

  test("the cookie lasts a year on every path and is not sent cross-site", () => {
    const writes: string[] = [];
    const descriptor = Object.getOwnPropertyDescriptor(Document.prototype, "cookie")!;
    Object.defineProperty(document, "cookie", {
      configurable: true,
      get: () => descriptor.get!.call(document),
      set: (value: string) => { writes.push(value); descriptor.set!.call(document, value); },
    });
    try {
      renderProbe("system");
      act(() => screen.getByText("go-dark").click());
    } finally {
      delete (document as { cookie?: string }).cookie;
    }
    expect(writes).toEqual(["rolefit-theme=dark; Max-Age=31536000; Path=/; SameSite=Lax"]);
  });

  test("useThemeChoice outside the provider is an error", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Probe />)).toThrow(/ThemeProvider/);
  });
});
