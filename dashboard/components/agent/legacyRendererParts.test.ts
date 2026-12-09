import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";
import { TONES } from "@/lib/agent/surfaces/v2/tree";
import { badgeVariant } from "./tones";

// Carried into Astryx plan Task 10: the agent's renderers (blocks, native, tree, workspace) still drew their chips with
// the old Badge (components/ui/Panel) and their charts with the old --chart-* variables. They take the theme's categorical data colours now (var(--color-data-categorical-*), through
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

describe("the agent's chips are Astryx Badges through the TONES mapping", () => {
  test("no file under components/agent (but the sandbox) imports or re-exports anything from the old Panel module", () => {
    // Any import or re-export (named, default, namespace, type-only; single or double quotes; the @ alias or a
    // relative path) of components/ui/Panel, where the old Badge lives. What chips render is checked in tones.test.tsx.
    const PANEL = /\b(?:import|export)\b[^;]*?\bfrom\s*["'](?:@\/components\/ui\/Panel|(?:\.\.?\/)+(?:components\/)?ui\/Panel)["']|\bimport\(\s*["'][^"']*ui\/Panel["']\s*\)/;
    const found = files(ROOT).filter((path) => PANEL.test(readFileSync(path, "utf8")));
    expect(found.map((path) => relative(ROOT, path))).toEqual([]);
  });

  test("every tone the model can name maps to an Astryx Badge variant", () => {
    expect(Object.fromEntries(TONES.map((tone) => [tone, badgeVariant(tone)]))).toEqual({
      neutral: "neutral",
      accent: "highlight",
      success: "success",
      warning: "warning",
      danger: "error",
    });
  });
});
