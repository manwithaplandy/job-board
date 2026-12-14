import { describe, expect, test } from "vitest";
import { palette } from "@/themes/sunny/palette";
import { contrast } from "./contrast";

/** The hue of a #rrggbb colour, in degrees. */
function hue(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => c / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

describe("the Sunny side palette's rules (spec section 2)", () => {
  test("in light mode marigold is a fill only: links and the focus ring are not the main fill", () => {
    expect(palette.link[0]).not.toBe(palette.main[0]);
    expect(palette.focus[0]).not.toBe(palette.main[0]);
  });

  test("warning is told apart by hue from both the main fill and the error colour (at least 15 degrees each), in both modes", () => {
    const gap = (a: string, b: string) => { const d = Math.abs(hue(a) - hue(b)); return Math.min(d, 360 - d); };
    for (const m of [0, 1] as const) {
      expect(gap(palette.warning[m], palette.main[m]), `warning against the main fill (${m})`).toBeGreaterThanOrEqual(15);
      expect(gap(palette.warning[m], palette.error[m]), `warning against error (${m})`).toBeGreaterThanOrEqual(15);
    }
  });

  test("warning text keeps 4.5:1 on its muted fill and on the page and card surfaces, in both modes", () => {
    for (const m of [0, 1] as const) {
      for (const bg of [palette.warningMuted[m], palette.page[m], palette.surface[m]]) {
        expect(contrast(palette.warning[m], bg), `warning on ${bg} (${m})`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test("contrast is the WCAG 2 ratio", () => {
    expect(contrast("#000000", "#ffffff")).toBe(21);
    expect(contrast("#ffffff", "#000000")).toBe(21);
    expect(contrast("#777777", "#777777")).toBe(1);
  });
});
