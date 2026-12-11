import { describe, expect, test } from "vitest";
import { palette } from "@/themes/sunny/palette";
import { parseThemeChoice, THEME_COLOR, THEME_COOKIE, themeChoiceFromCookie } from "./theme";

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

describe("themeChoiceFromCookie", () => {
  test("the rolefit-theme pair of a document.cookie string, by parseThemeChoice's rule", () => {
    expect(themeChoiceFromCookie("rolefit-theme=dark")).toBe("dark");
    expect(themeChoiceFromCookie("a=1; rolefit-theme=light; b=2")).toBe("light");
    expect(themeChoiceFromCookie("a=1;rolefit-theme=system")).toBe("system");
    expect(themeChoiceFromCookie(" rolefit-theme = dark ")).toBe("dark");
  });
  test("no cookie, another cookie, a near name or an unknown value is system", () => {
    for (const cookie of ["", "a=1", "rolefit-theme", "rolefit-theme=", "rolefit-theme=banana", "rolefit-theme=DARK", "xrolefit-theme=dark", "rolefit-theme-old=dark", "rolefit-theme=dark=1", "rolefit-theme=%64ark"]) {
      expect(themeChoiceFromCookie(cookie), cookie).toBe("system");
    }
  });
  test("the first pair of the name decides, as the browser lists the most specific path first", () => {
    expect(themeChoiceFromCookie("rolefit-theme=light; rolefit-theme=dark")).toBe("light");
    expect(themeChoiceFromCookie("rolefit-theme=banana; rolefit-theme=dark")).toBe("system");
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
