import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";

// Carried into Astryx plan Task 10: the agent's renderers (blocks, native, tree, workspace) still drew with the old
// --chart-* variables. They take the theme's categorical data colours now (var(--color-data-categorical-*), through
// components/analytics/chartColors.ts), as the analytics charts do. The sandbox (components/agent/sandbox, Task 11's)
// and the model-facing kit inside the view frame (lib/agent/surfaces/v3) are not part of this check.

const ROOT = join(__dirname);
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "sandbox" ? [] : files(path);
    return /\.(tsx?|css)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });

describe("the agent's renderers draw with the theme's data colours", () => {
  test("no file under components/agent (but the sandbox) names an old --chart-* variable", () => {
    const found = files(ROOT).flatMap((path) =>
      readFileSync(path, "utf8")
        .split("\n")
        .flatMap((line, i) => (/--chart-[a-z]/.test(line) ? [`${relative(ROOT, path)}:${i + 1}: ${line.trim()}`] : [])),
    );
    expect(found).toEqual([]);
  });
});
