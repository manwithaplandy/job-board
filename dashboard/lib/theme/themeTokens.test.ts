import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { palette } from "@/themes/sunny/palette";
import { contrast } from "./contrast";

// Every colour the app shows comes from the Sunny side palette. Astryx's core and its neutral
// base theme define many more --color-* tokens than the theme maps by name, so this reads
// the built theme and fails on any --color-* token that still resolves to a colour from
// outside the palette, unless it is on the leave-alone list below with its reason.

const ROOT = path.resolve(__dirname, "../..");
const built = readFileSync(path.join(ROOT, "themes/sunny/built/sunnyTheme.css"), "utf8");
const core = readFileSync(path.join(ROOT, "node_modules/@astryxdesign/core/dist/astryx.css"), "utf8");

/**
 * Tokens left on Astryx's values, on purpose. Each pattern matches whole token names.
 * - Syntax: the code-highlighting scheme, tuned by Astryx against its own syntax background;
 *   the app shows code only as Markdown inline code.
 * - Hue families: the named-hue variants of Badge, Card and Banner. The app does not use
 *   them: badges map to the status variants and `highlight` (the Astryx plan's mapping table).
 * - Data scales: the sequential scales and the categorical colours beyond the six the app's
 *   charts use (`data1`–`data6`).
 * - Scrims and state layers: translucent black or white that darkens or lightens whatever it
 *   lies on (the modal backdrop, hover and press overlays, the shadow colour, the hover tint
 *   base). They carry no hue of their own.
 */
const LEAVE_ALONE: { pattern: RegExp; reason: string }[] = [
  { pattern: /^--color-syntax-[a-z-]+$/, reason: "code highlighting, tuned against its own background" },
  { pattern: /^--color-(background|border|icon|text)-(red|orange|yellow|green|teal|cyan|blue|purple|pink|gray)$/, reason: "named-hue component variants the app does not use" },
  { pattern: /^--color-data-(blue|gray|orange|pink|purple|red|shamrock|teal|yellow)-[1-5]$/, reason: "sequential data scales the app does not use" },
  { pattern: /^--color-data-neutral$/, reason: "a data scale's neutral the app does not use" },
  { pattern: /^--color-data-categorical-(brown|cyan|indigo|red)$/, reason: "categorical colours beyond the six series" },
  { pattern: /^--color-(overlay|overlay-hover|overlay-pressed|shadow|tint-hover)$/, reason: "translucent scrims and state layers with no hue" },
];
const leftAlone = (name: string) => LEAVE_ALONE.some(({ pattern }) => pattern.test(name));

/** The theme's root token block: the first `:scope { … }` in the astryx-theme layer. */
function rootTokens(): Map<string, string> {
  const layer = built.indexOf("@layer astryx-theme");
  const open = built.indexOf(":scope {", layer);
  const body = built.slice(open, built.indexOf("\n  }", open));
  return new Map([...body.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

const normalise = (c: string) => c.toLowerCase().replace(/\s+/g, "");
const PALETTE = new Set(Object.values(palette).flat().map(normalise));
const COLOUR = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)|oklch\([^)]*\)/g;

describe("every --color-* token in the built theme comes from the palette", () => {
  const tokens = rootTokens();

  /** Why a token is not derived from the palette, or null when it is. */
  function notFromPalette(name: string, seen: string[] = []): string | null {
    if (seen.includes(name)) return `${name} refers to itself`;
    const value = tokens.get(name);
    if (value === undefined) return `${name} is not set by the theme (Astryx's core value applies)`;
    for (const literal of value.match(COLOUR) ?? []) {
      if (!PALETTE.has(normalise(literal))) return `${name}: ${literal} is not a palette colour (${value})`;
    }
    for (const ref of value.matchAll(/var\(\s*(--color-[a-z0-9-]+)/g)) {
      if (leftAlone(ref[1])) return `${name} refers to ${ref[1]}, which is left alone`;
      const why = notFromPalette(ref[1], [...seen, name]);
      if (why) return why;
    }
    return null;
  }

  test("each colour token is mapped to a palette role, or left alone with a reason", () => {
    const names = new Set([
      ...[...tokens.keys()].filter((n) => n.startsWith("--color-")),
      ...[...core.matchAll(/(--color-[a-z0-9-]+)\s*:/g)].map((m) => m[1]),
      ...[...core.matchAll(/var\(\s*(--color-[a-z0-9-]+)/g)].map((m) => m[1]),
    ]);
    expect(names.size).toBeGreaterThan(150);
    const problems = [...names].filter((n) => !leftAlone(n)).map((n) => notFromPalette(n)).filter((p): p is string => p !== null);
    expect(problems).toEqual([]);
  });

  test("the leave-alone list names only tokens that exist", () => {
    const names = [...tokens.keys(), ...[...core.matchAll(/(--color-[a-z0-9-]+)\s*:/g)].map((m) => m[1])];
    for (const { pattern, reason } of LEAVE_ALONE) expect(names.some((n) => pattern.test(n)), reason).toBe(true);
  });

  test("the slider's track, the neutral fill and the inverted surfaces are palette roles", () => {
    expect(tokens.get("--color-track")).toBe(`light-dark(${palette.fieldBorder[0]}, ${palette.fieldBorder[1]})`);
    expect(tokens.get("--color-neutral")).toBe(`light-dark(${palette.muted[0]}, ${palette.muted[1]})`);
    // Light mode: the page's inverse. Dark mode: a dark fill (Task 10 fix round 1, B5; see below).
    expect(tokens.get("--color-background-inverted")).toBe(`light-dark(${palette.text[0]}, ${palette.muted[1]})`);
    expect(tokens.get("--color-background-error-inverted")).toBe(`light-dark(${palette.error[0]}, ${palette.errorMuted[1]})`);
  });

  // Task 10 fix round 1 (B5): the dark error toast drew the light palette's brown text on its pink
  // fill. Astryx paints the toast's fill in the page's scheme, then picks a side for its contents:
  // "dark" when --color-on-dark contrasts more with the fill than --color-on-light, else "light"
  // (pickInvertedSide). The side's rule sets `color-scheme` on the contents, so every token inside
  // resolves in that side's mode. A light side on a dark page therefore paints the toast's contents
  // in the light palette whatever --color-on-light says in dark mode. So in dark mode each toast tone
  // is a dark surface (its contents keep the dark palette), and in both modes the ink it paints is a
  // colour of that mode's palette, read at 4.5:1. (In light mode the toast is the page's inverse, a
  // dark fill, as designed: its contents resolve in dark mode, so its ink must sit in both palettes.)
  describe.each([
    ["light", 0],
    ["dark", 1],
  ] as const)("in %s mode, each toast tone", (_mode, m) => {
    const modePalette = new Set(Object.values(palette).map((pair) => normalise(pair[m])));
    const resolve = (name: string, mode: 0 | 1): string => {
      const value = tokens.get(name);
      if (value === undefined) throw new Error(`${name} is not set by the theme`);
      const ld = value.match(/^light-dark\(\s*([^,]+),\s*([^)]+)\)$/);
      return normalise(ld ? ld[mode + 1] : value);
    };

    test.each(["--color-background-inverted", "--color-background-error-inverted"])("on %s paints in the page's palette", (fill) => {
      const bg = resolve(fill, m);
      const side = contrast(resolve("--color-on-dark", m), bg) >= contrast(resolve("--color-on-light", m), bg) ? 1 : 0;
      const ink = resolve(side === 1 ? "--color-on-dark" : "--color-on-light", side);
      expect(modePalette.has(bg), `fill ${bg}`).toBe(true);
      if (m === 1) expect(side, `the dark toast's side on ${bg} (0 light, 1 dark)`).toBe(1);
      expect(modePalette.has(ink), `ink ${ink} on ${bg}`).toBe(true);
      expect(contrast(ink, bg)).toBeGreaterThanOrEqual(4.5);
    });
  });
});
