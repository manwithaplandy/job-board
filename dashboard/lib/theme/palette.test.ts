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

  test("warning cannot be mistaken for the brand: its hue is more than 25 degrees from marigold's", () => {
    const apart = Math.abs(hue(palette.warning[0]) - hue(palette.main[0]));
    expect(Math.min(apart, 360 - apart)).toBeGreaterThan(25);
  });

  test("contrast is the WCAG 2 ratio", () => {
    expect(contrast("#000000", "#ffffff")).toBe(21);
    expect(contrast("#ffffff", "#000000")).toBe(21);
    expect(contrast("#777777", "#777777")).toBe(1);
  });
});
