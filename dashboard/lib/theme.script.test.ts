// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { THEME_COLOR, THEME_INIT_SCRIPT, parseThemeChoice, readThemeChoice, themeChoiceFromCookie, writeThemeColor } from "./theme";

// THEME_INIT_SCRIPT is a string injected into <head> (app/layout.tsx): it cannot import
// anything, so it repeats the cookie rule of themeChoiceFromCookie / parseThemeChoice and the
// tags of writeThemeColor by hand. These tests hold the copies together.

const html = () => document.documentElement;
const themeColors = () => [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => `${m.getAttribute("media") ?? "all"} ${m.getAttribute("content")}`);
const SYSTEM_TAGS = [`(prefers-color-scheme: light) ${THEME_COLOR.light}`, `(prefers-color-scheme: dark) ${THEME_COLOR.dark}`];

/** Run the script against a `document.cookie` that reads as `cookieString` (jsdom would tidy a real one). */
function run(cookieString: string | (() => string)) {
  Object.defineProperty(document, "cookie", {
    configurable: true,
    get: typeof cookieString === "function" ? cookieString : () => cookieString,
    set: () => {},
  });
  try {
    new Function(THEME_INIT_SCRIPT)();
  } finally {
    delete (document as { cookie?: string }).cookie;
  }
}

function reset() {
  html().removeAttribute("data-theme");
  html().removeAttribute("data-astryx-scheme");
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.remove();
}
beforeEach(reset);
afterEach(reset);

// Every shape a cookie string takes: the three choices, none, another cookie only, garbage,
// odd spacing, an empty value, a name that only ends or starts like ours, a value with "=".
const COOKIES = [
  "", " ", ";", "=", ";;=;",
  "rolefit-theme=light", "rolefit-theme=dark", "rolefit-theme=system",
  "rolefit-theme=banana", "rolefit-theme=DARK", "rolefit-theme=", "rolefit-theme", "rolefit-theme=dark=1",
  "rolefit-theme=%64ark", 'rolefit-theme="dark"', "rolefit-theme= dark ", " rolefit-theme = dark",
  "a=1; rolefit-theme=dark; b=2", "a=1;rolefit-theme=light", "sb-access=abc.def==; rolefit-theme=dark",
  "xrolefit-theme=dark", "rolefit-theme-old=dark", "not-rolefit-theme=dark; other=light",
  "rolefit-theme=light; rolefit-theme=dark", "rolefit-theme=banana; rolefit-theme=dark",
  "dark", "theme=dark", "rolefit-theme=dark;", "=dark", "rolefit-theme=\u0000",
];

describe("THEME_INIT_SCRIPT", () => {
  test("it writes on <html> what the cookie rule says, for every cookie string", () => {
    for (const cookie of COOKIES) {
      reset();
      run(cookie);
      const choice = themeChoiceFromCookie(cookie);
      const forced = choice === "system" ? null : choice;
      expect(html().getAttribute("data-theme"), JSON.stringify(cookie)).toBe(forced);
      expect(html().getAttribute("data-astryx-scheme"), JSON.stringify(cookie)).toBe(forced);
    }
  });

  test("its theme-color tags are writeThemeColor's, for every cookie string", () => {
    for (const cookie of COOKIES) {
      reset();
      run(cookie);
      const fromScript = themeColors();
      reset();
      writeThemeColor(themeChoiceFromCookie(cookie));
      expect(fromScript, JSON.stringify(cookie)).toEqual(themeColors());
      expect(fromScript.length, JSON.stringify(cookie)).toBeGreaterThan(0);
    }
  });

  test("Light and Dark are forced over the OS; System, no cookie and garbage leave <html> to the OS", () => {
    run("rolefit-theme=dark");
    expect(html().getAttribute("data-theme")).toBe("dark");
    expect(themeColors()).toEqual([`all ${THEME_COLOR.dark}`]);
    reset();
    run("rolefit-theme=light");
    expect(html().getAttribute("data-theme")).toBe("light");
    expect(themeColors()).toEqual([`all ${THEME_COLOR.light}`]);
    for (const cookie of ["", "rolefit-theme=system", "rolefit-theme=banana"]) {
      reset();
      run(cookie);
      expect(html().hasAttribute("data-theme"), cookie).toBe(false);
      expect(html().hasAttribute("data-astryx-scheme"), cookie).toBe(false);
      expect(themeColors(), cookie).toEqual(SYSTEM_TAGS);
    }
  });

  test("the cookie's value is matched whole: only light, dark and system are choices", () => {
    for (const value of ["light", "dark", "system", "", "Light", "dark ", "darker", "0", "null", "undefined", "true", "light,dark", "<script>"]) {
      reset();
      run(`rolefit-theme=${value}`);
      const expected = parseThemeChoice(value.trim());
      expect(html().getAttribute("data-theme"), value).toBe(expected === "system" ? null : expected);
    }
  });

  test("it never throws: a cookie that cannot be read is System", () => {
    expect(() => run(() => { throw new Error("blocked"); })).not.toThrow();
    expect(html().hasAttribute("data-theme")).toBe(false);
    expect(themeColors()).toEqual(SYSTEM_TAGS);
  });

  test("it never throws when the cookie is not a string, or the document has no head yet", () => {
    for (const odd of [undefined, null, 42, {}]) {
      reset();
      expect(() => run(() => odd as unknown as string), String(odd)).not.toThrow();
      expect(html().hasAttribute("data-theme"), String(odd)).toBe(false);
    }
    const head = document.head;
    head.remove();
    try {
      expect(() => run("rolefit-theme=dark")).not.toThrow();
      // The mode is on <html> before the tags are attempted.
      expect(html().getAttribute("data-theme")).toBe("dark");
    } finally {
      html().insertBefore(head, html().firstChild);
    }
  });

  test("it is self-contained: one expression that runs with nothing in scope and leaves no global", () => {
    expect(THEME_INIT_SCRIPT.startsWith("(function(){")).toBe(true);
    expect(THEME_INIT_SCRIPT.endsWith("})();")).toBe(true);
    expect(THEME_INIT_SCRIPT).not.toMatch(/\bimport\b|\brequire\b|\bexport\b|=>|\bconst\b|\blet\b|`/);
    expect(THEME_INIT_SCRIPT).not.toContain("</");
    expect(THEME_INIT_SCRIPT).not.toContain("\n");
    const before = Object.keys(globalThis).sort();
    run("rolefit-theme=dark");
    expect(Object.keys(globalThis).sort()).toEqual(before);
  });

  test("it carries the cookie's name and the two page colours", () => {
    expect(THEME_INIT_SCRIPT).toContain('"rolefit-theme"');
    expect(THEME_INIT_SCRIPT).toContain(JSON.stringify(THEME_COLOR.light));
    expect(THEME_INIT_SCRIPT).toContain(JSON.stringify(THEME_COLOR.dark));
  });
});

describe("readThemeChoice", () => {
  test("reads this browser's cookie", () => {
    document.cookie = "rolefit-theme=dark; Path=/";
    expect(readThemeChoice()).toBe("dark");
    document.cookie = "rolefit-theme=; Max-Age=0; Path=/";
    expect(readThemeChoice()).toBe("system");
  });
  test("a cookie that cannot be read is System", () => {
    Object.defineProperty(document, "cookie", { configurable: true, get: () => { throw new Error("blocked"); } });
    try {
      expect(readThemeChoice()).toBe("system");
    } finally {
      delete (document as { cookie?: string }).cookie;
    }
  });
});

describe("writeThemeColor", () => {
  test("one tag for a forced mode, a tag per OS scheme for System, and never a stale one", () => {
    writeThemeColor("dark");
    expect(themeColors()).toEqual([`all ${THEME_COLOR.dark}`]);
    writeThemeColor("system");
    expect(themeColors()).toEqual(SYSTEM_TAGS);
    writeThemeColor("light");
    expect(themeColors()).toEqual([`all ${THEME_COLOR.light}`]);
    writeThemeColor("light");
    expect(themeColors()).toEqual([`all ${THEME_COLOR.light}`]);
  });
});
