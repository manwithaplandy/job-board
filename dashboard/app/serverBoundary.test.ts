import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, test } from "vitest";

// The server/client boundary of the pages Task 9 migrated (the admin consoles and the analytics page). A module with no
// "use client" that a server page imports runs on the server; if it uses a hook, creates a context or puts an event
// handler (or any function) on an element, the request fails ("Event handlers cannot be passed to Client Component
// props") although `next build` and every jsdom test pass. Task 9 fix round 2 shipped exactly that: `onFocus` on the
// `<nav>` of SectionLinks, rendered from the server component AdminNav, and all three admin pages returned an error page.
//
// This test walks the imports of each real page, stopping at every module that starts with "use client" (the boundary),
// and fails on any module inside the server part that does what only a client module may. The browser spec
// tests/theme/secondary.spec.ts loads the same pages from a server-rendered harness and asserts a 200.

const ROOT = resolve(__dirname, "..");
const PAGES = [
  "app/admin/tenants/page.tsx",
  "app/admin/invites/page.tsx",
  "app/admin/classification/page.tsx",
  "app/analytics/page.tsx",
  "app/ui-gallery/secondary/page.tsx",
  // Task 10: the agent page and its harness.
  "app/agent/page.tsx",
  "app/ui-gallery/agent/page.tsx",
];

const isClient = (source: string) => /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(source);

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? join(ROOT, spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(from), spec) : null;
  if (!base) return null;
  for (const candidate of [base, `${base}.tsx`, `${base}.ts`, join(base, "index.tsx"), join(base, "index.ts")]) {
    if (existsSync(candidate) && /\.(tsx?)$/.test(candidate)) return candidate;
  }
  return null;
}

/** Every module of the server part: reachable from the page without crossing a "use client" module. */
function serverModules(page: string): Map<string, string> {
  const seen = new Map<string, string>();
  const queue = [join(ROOT, page)];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    const source = readFileSync(file, "utf8");
    if (isClient(source) && file !== join(ROOT, page)) continue;
    seen.set(file, source);
    for (const m of source.matchAll(/(?:import|export)\s[^"']*?from\s+["']([^"']+)["']|import\(["']([^"']+)["']\)/g)) {
      const target = resolveImport(file, m[1] ?? m[2]);
      if (target && !target.endsWith(".css")) queue.push(target);
    }
  }
  return seen;
}

const CLIENT_ONLY: Array<[RegExp, string]> = [
  [/\b(?:useState|useEffect|useLayoutEffect|useRef|useMemo|useCallback|useReducer|useContext|useId|useTransition|useOptimistic|useActionState|useRouter|usePathname|useSearchParams)\s*\(/, "a hook"],
  [/\bcreateContext\s*\(/, "a context"],
  [/\bon[A-Z][A-Za-z]*\s*=\s*\{/, "an event handler on an element"],
  [/\b[a-z][A-Za-z]*\s*=\s*\{\s*(?:async\s*)?\([^)]*\)\s*=>/, "a function passed as a prop"],
  [/\b[a-z][A-Za-z]*\s*=\s*\{\s*(?:async\s*)?function\b/, "a function passed as a prop"],
];

describe("the server part of each page uses nothing that only a client module may", () => {
  test.each(PAGES)("%s", (page) => {
    const offences: string[] = [];
    for (const [file, source] of serverModules(page)) {
      if (/\.test\./.test(file)) continue;
      const body = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
      for (const [pattern, what] of CLIENT_ONLY) if (pattern.test(body)) offences.push(`${file.slice(ROOT.length + 1)} has ${what} but is not a client module (add "use client")`);
    }
    expect(offences).toEqual([]);
  });

  test("the walk sees the shared pieces (so it cannot pass by walking nothing)", () => {
    const seen = [...serverModules("app/admin/tenants/page.tsx").keys()].map((f) => f.slice(ROOT.length + 1));
    expect(seen).toEqual(expect.arrayContaining(["app/admin/tenants/page.tsx", "components/admin/AdminPage.tsx", "components/admin/AdminNav.tsx", "components/shell/AppShell.tsx"]));
    expect(seen, "SectionLinks is a client module, the walk stops there").not.toContain("components/ui/SectionLinks.tsx");
  });
});
