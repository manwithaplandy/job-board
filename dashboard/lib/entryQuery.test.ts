// @vitest-environment jsdom
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ENTRY_QUERY_ATTRIBUTE, ENTRY_QUERY_INIT_SCRIPT, ENTRY_QUERY_PARAMS, ENTRY_QUERY_PATHS, ENTRY_QUERY_REVEAL_MS, showEntryQueryPage } from "./entryQuery";

// Task M fix round 1, D9: /signup?code= and /signup?error= (and /login?error=) painted the static, query-less form
// before the page for the query. ENTRY_QUERY_INIT_SCRIPT is a string in <head>; it cannot import anything, so these
// tests hold it to the constants beside it and to the pages that read a query.

const html = () => document.documentElement;
const pending = () => html().getAttribute(ENTRY_QUERY_ATTRIBUTE);
const run = (url: string) => {
  window.history.replaceState(null, "", url);
  new Function(ENTRY_QUERY_INIT_SCRIPT)();
};
const root = join(__dirname, "..");
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

beforeEach(() => {
  vi.useFakeTimers();
  html().removeAttribute(ENTRY_QUERY_ATTRIBUTE);
});
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  html().removeAttribute(ENTRY_QUERY_ATTRIBUTE);
  window.history.replaceState(null, "", "/");
});

describe("ENTRY_QUERY_INIT_SCRIPT", () => {
  test("an entry page with a query it reads is marked pending, for every page and parameter", () => {
    for (const path of ENTRY_QUERY_PATHS) {
      for (const param of ENTRY_QUERY_PARAMS) {
        for (const url of [`${path}?${param}=RF-AAAA-2222`, `${path}/?${param}=1`, `${path}?utm=x&${param}=${encodeURIComponent("That invite code is not valid.")}`, `${path}?${param}=1#top`]) {
          html().removeAttribute(ENTRY_QUERY_ATTRIBUTE);
          run(url);
          expect(pending(), url).toBe("pending");
        }
      }
    }
  });

  test("with no query, an empty value or a parameter no entry page reads, the static page is left to paint at once", () => {
    for (const path of ENTRY_QUERY_PATHS) {
      for (const url of [path, `${path}?`, `${path}?code=`, `${path}?code`, `${path}?error=&sent=`, `${path}?next=%2Fprofile`, `${path}?codes=1`, `${path}#code=1`]) {
        run(url);
        expect(pending(), url).toBeNull();
      }
    }
  });

  test("any other page is never marked, whatever its query", () => {
    for (const url of ["/?code=1", "/?error=x", "/profile?sent=1", "/signup/extra?code=1", "/loginx?error=1", "/auth/login?error=1", "/ui-gallery/states/entry-login?error=1"]) {
      run(url);
      expect(pending(), url).toBeNull();
    }
  });

  test("if nothing takes the mark off, the script does, after the reveal time and not before", () => {
    run("/signup?code=RF-AAAA-2222");
    vi.advanceTimersByTime(ENTRY_QUERY_REVEAL_MS - 1);
    expect(pending()).toBe("pending");
    vi.advanceTimersByTime(1);
    expect(pending()).toBeNull();
  });

  test("it never throws: a location it cannot read leaves the page unmarked", () => {
    const real = Object.getOwnPropertyDescriptor(window, "URLSearchParams");
    Object.defineProperty(window, "URLSearchParams", { configurable: true, value: undefined });
    try {
      expect(() => run("/signup?code=1")).not.toThrow();
      expect(pending()).toBeNull();
    } finally {
      if (real) Object.defineProperty(window, "URLSearchParams", real);
    }
  });

  test("showEntryQueryPage takes the mark off", () => {
    run("/login?error=Nope");
    showEntryQueryPage();
    expect(pending()).toBeNull();
  });
});

describe("the script's lists match the app", () => {
  // Every page that draws something from its query through AuthEntryQueryState, and every parameter read there.
  const pages = (dir: string, route: string): Array<{ route: string; source: string }> =>
    readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
      if (entry.isDirectory()) return pages(join(dir, entry.name), `${route}/${entry.name}`);
      return entry.name === "page.tsx" ? [{ route: route || "/", source: code(readFileSync(join(root, dir, entry.name), "utf8")) }] : [];
    });
  const readers = pages("app", "").filter((p) => p.source.includes("@/components/auth/AuthEntryQueryState"));
  const component = code(readFileSync(join(root, "components/auth/AuthEntryQueryState.tsx"), "utf8"));

  test("the paths are the pages that read a query, no more and no fewer", () => {
    expect(readers.map((p) => p.route).sort()).toEqual([...ENTRY_QUERY_PATHS].sort());
  });

  test("the parameters are the ones those pages and their components read", () => {
    const read = new Set<string>();
    for (const m of component.matchAll(/\.get\("([a-z_]+)"\)/g)) read.add(m[1]);
    for (const m of component.matchAll(/<QueryParamAlert param="([a-z_]+)"/g)) read.add(m[1]);
    for (const p of readers) for (const m of p.source.matchAll(/<QueryPresenceGate param="([a-z_]+)"/g)) read.add(m[1]);
    expect([...read].sort()).toEqual([...ENTRY_QUERY_PARAMS].sort());
  });

  test("every component that reads the query takes the mark off, in a layout effect", () => {
    expect(component).toMatch(/function useEntryQueryDrawn\(\) \{\s*useLayoutEffect\(showEntryQueryPage, \[\]\);\s*\}/);
    const readersOfQuery = component.split(/\nfunction /).filter((body) => body.includes("useSearchParams()"));
    expect(readersOfQuery.length).toBe(4);
    for (const body of readersOfQuery) expect(body, body.slice(0, 40)).toContain("useEntryQueryDrawn();");
  });

  test("the script is in the root layout's <head>, the shell carries the mark's target, and the stylesheet hides it while pending", () => {
    const layout = code(readFileSync(join(root, "app/layout.tsx"), "utf8"));
    const head = layout.slice(layout.indexOf("<head>"), layout.indexOf("</head>"));
    expect(head).toContain("dangerouslySetInnerHTML={{ __html: ENTRY_QUERY_INIT_SCRIPT }}");
    expect(code(readFileSync(join(root, "components/ui/SystemStates.tsx"), "utf8"))).toMatch(/<VStack as="main" [^>]*data-entry-shell=""/);
    const globals = code(readFileSync(join(root, "app/globals.css"), "utf8"));
    expect(globals).toContain('@import "../components/ui/entry-shell.css";');
    const css = code(readFileSync(join(root, "components/ui/entry-shell.css"), "utf8"));
    expect(css).toMatch(new RegExp(`:root\\[${ENTRY_QUERY_ATTRIBUTE}="pending"\\] \\[data-entry-shell\\] \\{ visibility: hidden; \\}`));
  });
});
