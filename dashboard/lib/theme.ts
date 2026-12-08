import { palette } from "@/themes/sunny/palette";

// The appearance choice. It lives in a cookie so the root layout (app/layout.tsx) reads it
// on the server and paints the right mode first time: "light" and "dark" force a mode,
// "system" (and anything unreadable) follows the OS in CSS alone.
export type ThemeChoice = "system" | "light" | "dark";

export const THEME_COOKIE = "rolefit-theme";

/** The browser's theme-color in each mode: the page colour. */
export const THEME_COLOR = { light: palette.page[0], dark: palette.page[1] } as const;

export function parseThemeChoice(raw: unknown): ThemeChoice {
  return raw === "light" || raw === "dark" || raw === "system" ? raw : "system";
}
