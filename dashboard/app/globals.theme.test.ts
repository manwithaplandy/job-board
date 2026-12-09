import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

const css = readFileSync(path.resolve(__dirname, "globals.css"), "utf8");

// Extract the var names declared inside a given selector's first { … } block.
function tokensIn(selector: string): Set<string> {
  const start = css.indexOf(selector);
  if (start === -1) throw new Error(`selector not found: ${selector}`);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  const body = css.slice(open + 1, close);
  return new Set([...body.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
}

// The declarations (name: value) in a given selector's first { … } block.
function declarationsIn(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  if (start === -1) throw new Error(`selector not found: ${selector}`);
  const open = css.indexOf("{", start);
  const body = css.slice(open + 1, css.indexOf("}", open)).replace(/\/\*[\s\S]*?\*\//g, "");
  return Object.fromEntries([...body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

describe("theme tokens", () => {
  test("System mode on a dark OS takes exactly the old dark tokens (the bridge until Task 13)", () => {
    expect(css).toContain("@media (prefers-color-scheme: dark) {\n  :root:not([data-theme]) {");
    const dark = declarationsIn(':root[data-theme="dark"] {');
    expect(Object.keys(dark).length).toBeGreaterThan(50);
    expect(declarationsIn(":root:not([data-theme]) {")).toEqual(dark);
  });

  test("every :root token has a dark override, and vice versa", () => {
    const light = tokensIn(":root {");
    const dark = tokensIn(':root[data-theme="dark"] {');
    expect([...light].sort()).toEqual([...dark].sort());
  });

  test("defines the core semantic tokens", () => {
    const light = tokensIn(":root {");
    for (const t of ["--bg-page", "--text-primary", "--accent", "--danger", "--focus-ring"]) {
      expect(light.has(t)).toBe(true);
    }
  });
});

describe("the page's default fill for text inputs", () => {
  // It once painted the old surface colour over the native input behind every Astryx checkbox, radio and switch
  // (a dark square in dark mode). The rule must leave out the inputs whose box a component draws.
  test("excludes checkbox, radio, file and hidden inputs", () => {
    const rule = css.match(/\n\s*(input[^{]*),\s*textarea,\s*select\s*\{\s*background:/);
    expect(rule, "the reset rule that fills inputs").not.toBeNull();
    for (const type of ["checkbox", "radio", "file", "hidden"]) expect(rule![1]).toContain(`[type="${type}"]`);
  });
});
