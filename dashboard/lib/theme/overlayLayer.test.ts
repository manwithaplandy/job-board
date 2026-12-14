import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

// Task M fix round 1, D1. Astryx paints the hover and the press of some components as a layer OVER the component's
// content: a pseudo-element filled with `--_press-overlay`, which resolves to --color-overlay-hover or
// --color-overlay-pressed. In the neutral theme those are translucent, so the layer is a tint. In this theme they are
// opaque surfaces, so the layer hid everything in the card under the pointer (the board's rows went blank on hover).
// The theme now puts that layer under the content for each such component (themes/sunny/sunnyTheme.ts,
// `overlayUnderContent`). This test keeps the list honest against Astryx's own files, so an upgrade that gives
// another component the same layer fails here instead of blanking that component in the browser, and it reads the
// built stylesheet, the file the app loads. (The paint itself is proved in the browser: tests/theme/board.spec.ts.)

const ROOT = path.resolve(__dirname, "../..");
const ASTRYX = path.join(ROOT, "node_modules/@astryxdesign/core/dist");
const BUILT = readFileSync(path.join(ROOT, "themes/sunny/built/sunnyTheme.css"), "utf8");

function filesUnder(dir: string, keep: (file: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name);
    if (name === "node_modules" || name === ".next") return [];
    return statSync(file).isDirectory() ? filesUnder(file, keep) : keep(file) ? [file] : [];
  });
}

/** The theme keys of the Astryx components whose own styles declare the over-content layer's colour. */
function componentsWithTheLayer(): string[] {
  const keys = new Set<string>();
  for (const file of filesUnder(ASTRYX, (f) => f.endsWith(".js"))) {
    const source = readFileSync(file, "utf8");
    if (!source.includes('"--_press-overlay"')) continue;
    const key = /themeProps\('([a-z-]+)'/.exec(source)?.[1];
    keys.add(key ?? `no theme key in ${path.relative(ASTRYX, file)}`);
  }
  return [...keys].sort();
}

/** The declarations the built theme gives one selector, as `property: value` lines. */
function declarationsOf(selector: string): string[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...BUILT.matchAll(new RegExp(`(?:^|[\\s,}])${escaped}\\s*\\{([^}]*)\\}`, "g"))].flatMap((m) =>
    m[1].split(";").map((d) => d.trim().replace(/\s+/g, " ")).filter(Boolean),
  );
}

/** Covered by the theme. */
const UNDER_CONTENT = ["clickable-card", "selectable-card"];
/** Not covered, each with why. */
const NOT_USED: Record<string, string> = {
  thumbnail: "the app draws no Astryx Thumbnail (checked below); its content is an image that fills it, so its layer needs its own answer when it is first used",
};

describe("a hover or press layer never covers a card's content", () => {
  test("every Astryx component that paints the layer over its content is on one of the two lists", () => {
    expect(componentsWithTheLayer()).toEqual([...UNDER_CONTENT, ...Object.keys(NOT_USED)].sort());
  });

  test.each(UNDER_CONTENT)("%s: the built theme makes it a stacking context and puts its ::after under the content", (key) => {
    expect(declarationsOf(`.astryx-${key}`)).toContain("isolation: isolate");
    expect(declarationsOf(`.astryx-${key}::after`)).toContain("z-index: -1");
  });

  test.each(Object.keys(NOT_USED))("%s is drawn nowhere in the app", (key) => {
    const component = key.replace(/(^|-)([a-z])/g, (_, __, c: string) => c.toUpperCase());
    const users = ["app", "components", "lib"].flatMap((dir) =>
      filesUnder(path.join(ROOT, dir), (f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)).filter((f) =>
        new RegExp(`@astryxdesign/core/${component}["']`).test(readFileSync(f, "utf8")),
      ),
    );
    expect(users.map((f) => path.relative(ROOT, f))).toEqual([]);
  });
});
