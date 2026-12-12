import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse, type Root } from "postcss";
import { describe, expect, test } from "vitest";
import { palette } from "@/themes/sunny/palette";

// The token test (themeTokens.test.ts) reads only the theme's root block. Neutral-theme colours can also hide in
// component-level rules and in `color-mix()` arguments, so this reads every declaration of the built theme
// stylesheet and of Astryx's own stylesheet and fails on any colour literal (hex, rgb(), hsl(), oklch(), the
// arguments of light-dark()) that is not a palette value, or on a `color-mix()` that mixes in a literal or a named
// colour, unless the declaration is on the leave-alone list below.

const ROOT = path.resolve(__dirname, "../..");
const FILES = {
  "the built theme": readFileSync(path.join(ROOT, "themes/sunny/built/sunnyTheme.css"), "utf8"),
  "Astryx's stylesheet": readFileSync(path.join(ROOT, "node_modules/@astryxdesign/core/dist/astryx.css"), "utf8"),
};

function customProperties(sheet: Root): Set<string> {
  const names = new Set<string>();
  sheet.walkDecls(/^--/, (decl) => { names.add(decl.prop); });
  return names;
}

test("every var() in the migrated stylesheets names a theme, Astryx or local property, even with a fallback", () => {
  const theme = new Set(Object.values(FILES).flatMap((css) => [...customProperties(parse(css))]));
  // The legacy ui.css still uses the old :root palette and will be removed with it.
  const files = globSync("{app,components,lib}/**/*.css", { cwd: ROOT, exclude: ["app/__fixtures__/**", "components/ui/ui.css"] });
  expect(files).toContain("components/agent/workspace/live-document.css");
  const missing: string[] = [];
  for (const file of files) {
    const sheet = parse(readFileSync(path.join(ROOT, file), "utf8"), { from: file });
    const local = customProperties(sheet);
    // The slider sets its geometry inline.
    if (file === "components/ui/range-slider.css") {
      expect(readFileSync(path.join(ROOT, "components/ui/RangeSlider.tsx"), "utf8")).toMatch(/"--range-half-gap"\s*:/);
      local.add("--range-half-gap");
    }
    sheet.walkDecls((decl) => {
      for (const [, name] of decl.value.matchAll(/\bvar\(\s*(--[\w-]+)/g)) {
        if (!theme.has(name) && !local.has(name)) missing.push(`${file}:${decl.source?.start?.line} ${name}`);
      }
    });
  }
  expect(missing).toEqual([]);
});

/**
 * Declarations that may hold colours from outside the palette, each with its reason. Matched against the whole
 * property name, or against `mask-image` and the like for the alpha-only cases.
 */
const LEAVE_ALONE: { pattern: RegExp; reason: string }[] = [
  { pattern: /^--color-syntax-[a-z-]+$/, reason: "code highlighting; the app shows code only as Markdown inline code, tuned by Astryx against its own background" },
  // Not gray: the neutral Badge (every default badge) reads the gray tokens, and the theme maps them to palette values
  // (Task 8 fix round 3; listing gray here as "unused" let the neutral theme's greys through for two rounds).
  { pattern: /^--color-(background|border|icon|text)-(red|orange|yellow|green|teal|cyan|blue|purple|pink)$/, reason: "named-hue component variants the app does not use (the Badge and Card hue props; the app uses the status tones and the highlight)" },
  { pattern: /^--color-data-(blue|gray|orange|pink|purple|red|shamrock|teal|yellow)-[1-5]$/, reason: "sequential data scales the app does not use" },
  { pattern: /^--color-data-neutral$/, reason: "a data scale's neutral the app does not use" },
  { pattern: /^--color-data-categorical-[a-z]+$/, reason: "categorical colours; the six the app charts are checked by themeTokens.test.ts, the rest are unused" },
  { pattern: /^--color-tint-hover$/, reason: "the base a hover tint is mixed with: black, which darkens what lies under it" },
  { pattern: /^--shadow-(low|med|high)$/, reason: "drop shadows: translucent black (white in dark) with no hue, on floating layers only" },
  { pattern: /^--color-(overlay|overlay-hover|overlay-pressed|shadow)$/, reason: "translucent black or white scrims and the shadow colour: they darken or lighten what lies under them and carry no hue" },
  { pattern: /^(mask|-webkit-mask)(-image)?$/, reason: "an alpha mask: only its transparency is used, never its colour" },
];
/** Single values left alone, with why: Astryx's overlay scrim (a translucent white wash behind a layer, no hue of its own) and the colours of its own contrast-violation fixture (Badge.test-violations), which no app screen renders. */
const LEAVE_ALONE_VALUES = new Set(["color-mix(in srgb,white 60%,transparent)", "rgba(0,0,0,.5)", "#FF0000"]);
const leftAlone = (name: string) => LEAVE_ALONE.some(({ pattern }) => pattern.test(name));

const normalise = (c: string) => c.toLowerCase().replace(/\s+/g, "");
const PALETTE = new Set(Object.values(palette).flat().map(normalise));
const COLOUR = /#[0-9a-fA-F]{3,8}\b|\brgba?\([^)]*\)|\bhsla?\([^)]*\)|\boklch\([^)]*\)|\boklab\([^)]*\)/g;

/** Every `property: value` declaration of a stylesheet (a custom property included). */
function declarations(css: string): Array<{ name: string; value: string }> {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...clean.matchAll(/([-\w]+)\s*:\s*((?:[^;{}()]|\([^)]*(?:\([^)]*\)[^)]*)*\))+?)\s*(?=;|})/g)].map((m) => ({ name: m[1], value: m[2] }));
}

describe("no colour outside the palette hides in a component-level rule", () => {
  for (const [label, css] of Object.entries(FILES)) {
    test(`${label}: every colour literal is a palette value, or on the leave-alone list`, () => {
      const offenders: string[] = [];
      for (const { name, value } of declarations(css)) {
        if (leftAlone(name) || LEAVE_ALONE_VALUES.has(value)) continue;
        // Astryx's own custom properties are its defaults; the theme replaces every one the app reads
        // (themeTokens.test.ts checks each). Its component rules are what is read here.
        if (label === "Astryx's stylesheet" && name.startsWith("--")) continue;
        for (const literal of value.match(COLOUR) ?? []) {
          if (!PALETTE.has(normalise(literal))) offenders.push(`${name}: ${literal}`);
        }
        // color-mix() of a literal or a named colour (white, black).
        for (const mix of value.matchAll(/color-mix\(([^;]*)\)/g)) {
          const args = mix[1].replace(/var\([^)]*\)/g, "").replace(/in\s+\w+/, "");
          if (/\b(white|black|red|green|blue|gray|grey)\b/.test(args)) offenders.push(`${name}: color-mix(${mix[1]})`);
        }
      }
      expect([...new Set(offenders)]).toEqual([]);
    });
  }

  test("the leave-alone list is short and every entry names why", () => {
    expect(LEAVE_ALONE.length).toBeLessThanOrEqual(9);
    for (const entry of LEAVE_ALONE) expect(entry.reason.length).toBeGreaterThan(20);
  });
});
