import { describe, expect, test } from "vitest";
import { palette } from "@/themes/sunny/palette";
import { parseThemeChoice, THEME_COLOR, THEME_COOKIE } from "./theme";

describe("parseThemeChoice", () => {
  test("accepts the three valid choices", () => {
    expect(parseThemeChoice("system")).toBe("system");
    expect(parseThemeChoice("light")).toBe("light");
    expect(parseThemeChoice("dark")).toBe("dark");
  });
  test("anything else is system", () => {
    for (const bad of [undefined, "", "DARK", "banana", 42, null, {}]) {
      expect(parseThemeChoice(bad)).toBe("system");
    }
  });
});

describe("theme constants", () => {
  test("the choice is the rolefit-theme cookie", () => {
    expect(THEME_COOKIE).toBe("rolefit-theme");
  });
  test("the browser's theme-color is the page colour of each mode", () => {
    expect(THEME_COLOR).toEqual({ light: "#fff8e8", dark: "#1f1431" });
    expect(THEME_COLOR).toEqual({ light: palette.page[0], dark: palette.page[1] });
  });
});
