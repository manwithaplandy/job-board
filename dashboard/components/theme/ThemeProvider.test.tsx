// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { useTheme } from "@astryxdesign/core/theme";
import { ThemeProvider, useThemeChoice } from "./ThemeProvider";
import { THEME_COLOR, THEME_INIT_SCRIPT } from "@/lib/theme";

// The provider must not ask the server for anything; the spy proves a change of mode does not.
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
/** The reader's saved choice is the cookie: the provider reads it as it mounts. */
function save(choice: string) { document.cookie = `rolefit-theme=${choice}; Path=/`; }
const renderProbe = (saved?: string) => {
  if (saved) save(saved);
  return render(<ThemeProvider><Probe /></ThemeProvider>);
};
const html = () => document.documentElement;
const themeColors = () => [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => `${m.getAttribute("media") ?? "all"} ${m.getAttribute("content")}`);

function clearCookie() { document.cookie = "rolefit-theme=; Max-Age=0; Path=/"; }

beforeEach(() => {
  mockMatchMedia(false);
  clearCookie();
  refresh.mockClear();
  html().removeAttribute("data-theme");
  html().removeAttribute("data-astryx-scheme");
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.remove();
});
afterEach(() => { cleanup(); clearCookie(); });

describe("ThemeProvider / useThemeChoice", () => {
  test("a saved Light or Dark is the choice once mounted, and reaches the Astryx Theme and <html>", () => {
    for (const saved of ["dark", "light"] as const) {
      renderProbe(saved);
      expect(screen.getByTestId("choice").textContent).toBe(saved);
      expect(screen.getByTestId("astryx-mode").textContent).toBe(saved);
      expect(html().getAttribute("data-theme")).toBe(saved);
      expect(html().getAttribute("data-astryx-scheme")).toBe(saved);
      cleanup();
    }
  });

  test("no cookie, System, or anything unreadable writes no forced mode: <html> follows the OS", () => {
    mockMatchMedia(true);
    for (const saved of [undefined, "system", "banana", "DARK", ""]) {
      clearCookie();
      renderProbe(saved);
      expect(screen.getByTestId("choice").textContent, String(saved)).toBe("system");
      expect(html().hasAttribute("data-theme"), String(saved)).toBe(false);
      // (Astryx resolves "system" through the page's computed color-scheme, which needs its
      // reset.css; jsdom has none, so the resolved mode is checked in the theme spec.)
      cleanup();
    }
  });

  test("a cookie that cannot be read is System, not a crash", () => {
    Object.defineProperty(document, "cookie", { configurable: true, get: () => { throw new Error("blocked"); }, set: () => {} });
    try {
      render(<ThemeProvider><Probe /></ThemeProvider>);
      expect(screen.getByTestId("choice").textContent).toBe("system");
    } finally {
      delete (document as { cookie?: string }).cookie;
    }
  });

  test("setChoice writes the cookie, re-renders consumers, moves the Astryx Theme and <html> and rewrites theme-color, without asking the server", () => {
    renderProbe();
    act(() => screen.getByText("go-dark").click());
    expect(document.cookie).toContain("rolefit-theme=dark");
    expect(screen.getByTestId("choice").textContent).toBe("dark");
    expect(screen.getByTestId("astryx-mode").textContent).toBe("dark");
    expect(html().getAttribute("data-theme")).toBe("dark");
    expect(themeColors()).toEqual([`all ${THEME_COLOR.dark}`]);

    act(() => screen.getByText("go-light").click());
    expect(document.cookie).toContain("rolefit-theme=light");
    expect(html().getAttribute("data-theme")).toBe("light");
    expect(screen.getByTestId("astryx-mode").textContent).toBe("light");
    expect(themeColors()).toEqual([`all ${THEME_COLOR.light}`]);

    act(() => screen.getByText("go-system").click());
    expect(document.cookie).toContain("rolefit-theme=system");
    expect(screen.getByTestId("choice").textContent).toBe("system");
    expect(html().hasAttribute("data-theme")).toBe(false);
    expect(themeColors()).toEqual([`(prefers-color-scheme: light) ${THEME_COLOR.light}`, `(prefers-color-scheme: dark) ${THEME_COLOR.dark}`]);

    // No layout reads the cookie, so there is nothing for the server to re-render (#89: one
    // function invocation fewer for each change of mode).
    expect(refresh).not.toHaveBeenCalled();
  });

  // The page's HTML is static and rendered for System. A reader whose cookie says Dark has
  // `data-theme="dark"` on <html> from the head script; hydrating as System makes the root
  // Theme take it off, and the provider must put it back inside the same commit. A
  // MutationObserver's callback runs when that commit's work has returned: a correction made
  // in a passive effect has not happened by then, one made in a layout effect has.
  test("hydrating the static markup with a saved Dark: no mismatch, and <html> is never left without the mode once the commit returns", async () => {
    const markup = renderToString(<ThemeProvider><Probe /></ThemeProvider>);
    expect(markup).toContain('<span data-testid="choice">system</span>');
    const container = document.createElement("div");
    container.innerHTML = markup;
    document.body.appendChild(container);

    // What the head script leaves for a saved Dark.
    save("dark");
    new Function(THEME_INIT_SCRIPT)();
    expect(html().getAttribute("data-theme")).toBe("dark");

    const seen: (string | null)[] = [];
    const observer = new MutationObserver(() => seen.push(html().getAttribute("data-theme")));
    observer.observe(html(), { attributes: true });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const act_ = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const before = act_.IS_REACT_ACT_ENVIRONMENT;
    act_.IS_REACT_ACT_ENVIRONMENT = false;
    const root = hydrateRoot(container, <ThemeProvider><Probe /></ThemeProvider>);
    try {
      await vi.waitFor(() => expect(container.querySelector('[data-testid="choice"]')?.textContent).toBe("dark"));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.filter((value) => value !== "dark")).toEqual([]);
      expect(html().getAttribute("data-theme")).toBe("dark");
      expect(html().getAttribute("data-astryx-scheme")).toBe("dark");
      expect(errors.mock.calls.map((call) => String(call[0]))).toEqual([]);
    } finally {
      observer.disconnect();
      root.unmount();
      container.remove();
      act_.IS_REACT_ACT_ENVIRONMENT = before;
      errors.mockRestore();
    }
  });

  // Task M fix round 2, A3. A page restored from the back/forward cache is the old document as it was left: no
  // head script runs and nothing mounts, so the provider still held the choice it read on mount. Choose Dark, go to
  // another page, choose Light in another tab, come Back: the page was Dark, and its control said Dark, against a
  // cookie that said Light. A `pageshow` whose `persisted` is true is that restore: the cookie is read again.
  /** What the browser sends when a page is shown: `persisted` is true only for a restore from the cache. */
  const pageShown = (persisted: boolean) => {
    const event = new Event("pageshow");
    Object.defineProperty(event, "persisted", { value: persisted });
    act(() => { window.dispatchEvent(event); });
  };
  const SYSTEM_COLORS = [`(prefers-color-scheme: light) ${THEME_COLOR.light}`, `(prefers-color-scheme: dark) ${THEME_COLOR.dark}`];

  test("a page restored from the back/forward cache takes the cookie's choice as it is now: Light, then back to System, then Dark", () => {
    renderProbe();
    act(() => screen.getByText("go-dark").click());
    expect(html().getAttribute("data-theme")).toBe("dark");

    // Another tab chose Light while this page sat in the cache.
    save("light");
    pageShown(true);
    expect(screen.getByTestId("choice").textContent).toBe("light");
    expect(screen.getByTestId("astryx-mode").textContent).toBe("light");
    expect(html().getAttribute("data-theme")).toBe("light");
    expect(html().getAttribute("data-astryx-scheme")).toBe("light");
    expect(themeColors()).toEqual([`all ${THEME_COLOR.light}`]);

    // A change back to System takes the forced mode off again, and theme-color is the pair that follows the OS.
    save("system");
    pageShown(true);
    expect(screen.getByTestId("choice").textContent).toBe("system");
    expect(html().hasAttribute("data-theme")).toBe(false);
    expect(themeColors()).toEqual(SYSTEM_COLORS);

    save("dark");
    pageShown(true);
    expect(screen.getByTestId("choice").textContent).toBe("dark");
    expect(html().getAttribute("data-theme")).toBe("dark");
    expect(themeColors()).toEqual([`all ${THEME_COLOR.dark}`]);

    // The cookie gone altogether (cleared in the other tab) is System.
    clearCookie();
    pageShown(true);
    expect(screen.getByTestId("choice").textContent).toBe("system");
    expect(html().hasAttribute("data-theme")).toBe(false);
    expect(themeColors()).toEqual(SYSTEM_COLORS);
    expect(refresh).not.toHaveBeenCalled();
  });

  test("a restore with the cookie unchanged changes nothing, and a first showing of the page (not persisted) does not read the cookie again", () => {
    // The page as a load leaves it: the head script has written the cookie's mode and theme-color, then React mounted.
    save("dark");
    new Function(THEME_INIT_SCRIPT)();
    renderProbe();
    const before = { theme: html().getAttribute("data-theme"), colors: themeColors() };
    expect(before).toEqual({ theme: "dark", colors: [`all ${THEME_COLOR.dark}`] });
    pageShown(true);
    expect(screen.getByTestId("choice").textContent).toBe("dark");
    expect({ theme: html().getAttribute("data-theme"), colors: themeColors() }).toEqual(before);

    // The first pageshow of a load has persisted false: the head script and the mount have already applied the cookie.
    save("light");
    pageShown(false);
    expect(screen.getByTestId("choice").textContent).toBe("dark");
    expect(html().getAttribute("data-theme")).toBe("dark");
  });

  test("the restore's listener goes with the provider", () => {
    const { unmount } = renderProbe("dark");
    unmount();
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.remove();
    save("light");
    pageShown(true);
    expect(themeColors(), "an unmounted provider writes nothing").toEqual([]);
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
      renderProbe();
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
