import { describe, expect, test } from "vitest";
import { palette } from "@/themes/sunny/palette";
import { contrast } from "./contrast";

// The palette's contrast floors (spec section 2): body text, secondary text and links
// reach 4.5:1 on every surface they sit on, focus rings and control boundaries 3:1, and
// each status colour 4.5:1 on its own tint.
describe.each([
  ["light", 0],
  ["dark", 1],
] as const)("the %s palette", (_mode, m) => {
  test("text, links and the focus ring read on the page, the surface and the muted fill", () => {
    for (const bg of [palette.page[m], palette.surface[m], palette.muted[m]]) {
      expect(contrast(palette.text[m], bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(palette.textSecondary[m], bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(palette.link[m], bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(palette.focus[m], bg)).toBeGreaterThanOrEqual(3);
    }
  });

  test("text on the main fill, and a field's boundary", () => {
    expect(contrast(palette.onMain[m], palette.main[m])).toBeGreaterThanOrEqual(4.5);
    // The main fill hovered and pressed (Task 7 fix round 3) keeps its label readable, and each
    // state is a different colour.
    expect(contrast(palette.onMain[m], palette.mainHover[m])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.onMain[m], palette.mainPress[m])).toBeGreaterThanOrEqual(4.5);
    expect(new Set([palette.main[m], palette.mainHover[m], palette.mainPress[m]]).size).toBe(3);
    expect(contrast(palette.fieldBorder[m], palette.field[m])).toBeGreaterThanOrEqual(3);
    expect(contrast(palette.fieldBorder[m], palette.page[m])).toBeGreaterThanOrEqual(3);
    // The switch's off track and the slider's unfilled track sit on cards.
    expect(contrast(palette.fieldBorder[m], palette.surface[m])).toBeGreaterThanOrEqual(3);
  });

  test("toasts and tooltips: white ink reads on the inverted fill and on the error toast", () => {
    // Light mode: the text and error colours. Dark mode: the muted surface and the error tint
    // (Task 10 fix round 1, B5). The ink is --color-on-dark, white (palette.surface[0]) in both.
    const [inverted, errorFill] = m === 0 ? [palette.text[0], palette.error[0]] : [palette.muted[1], palette.errorMuted[1]];
    expect(contrast(palette.surface[0], inverted)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.surface[0], errorFill)).toBeGreaterThanOrEqual(4.5);
  });

  test("what is drawn on the interaction colour reads on it", () => {
    expect(contrast(palette.onFocus[m], palette.focus[m])).toBeGreaterThanOrEqual(4.5);
  });

  test("a company badge's initials read on every badge colour", () => {
    // Decorative (the card names the company), bold, and unchanged from the old tiles: 3:1.
    for (let i = 1; i <= 16; i++) {
      expect(contrast(palette.logoInk[m], palette[`logo${i}` as keyof typeof palette][m])).toBeGreaterThanOrEqual(3);
    }
  });

  test("each status colour reads on its own tint", () => {
    for (const s of ["success", "warning", "error"] as const) {
      expect(contrast(palette[s][m], palette[`${s}Muted`][m])).toBeGreaterThanOrEqual(4.5);
    }
  });
});
