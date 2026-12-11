import { palette } from "@/themes/sunny/palette";

// The appearance choice. It lives in the `rolefit-theme` cookie: "light" and "dark" force a
// mode, "system" (and anything unreadable) follows the OS in CSS alone. No server code reads
// it: the root layout (app/layout.tsx) is static, so the pages main made static (#89) stay
// static, and the browser applies the choice itself, before first paint, with
// THEME_INIT_SCRIPT below. components/theme/ThemeProvider.tsx takes over once React runs.
export type ThemeChoice = "system" | "light" | "dark";

export const THEME_COOKIE = "rolefit-theme";

/** The browser's theme-color in each mode: the page colour. */
export const THEME_COLOR = { light: palette.page[0], dark: palette.page[1] } as const;

const LIGHT_QUERY = "(prefers-color-scheme: light)";
const DARK_QUERY = "(prefers-color-scheme: dark)";

export function parseThemeChoice(raw: unknown): ThemeChoice {
  return raw === "light" || raw === "dark" || raw === "system" ? raw : "system";
}

/** The choice held in a `document.cookie` string: the first `rolefit-theme` pair, by parseThemeChoice's rule. */
export function themeChoiceFromCookie(cookieString: string): ThemeChoice {
  for (const pair of cookieString.split(";")) {
    const eq = pair.indexOf("=");
    if (eq !== -1 && pair.slice(0, eq).trim() === THEME_COOKIE) return parseThemeChoice(pair.slice(eq + 1).trim());
  }
  return "system";
}

/** The choice in this browser's cookie; "system" where the cookie cannot be read. */
export function readThemeChoice(): ThemeChoice {
  try {
    return themeChoiceFromCookie(document.cookie);
  } catch {
    return "system";
  }
}

/**
 * The browser's theme-color for a choice: one tag for a forced mode, a tag per OS scheme for
 * System. The tags are the script's and this function's own (React renders none, so it never
 * adopts or duplicates them); the old ones go first.
 */
export function writeThemeColor(choice: ThemeChoice): void {
  for (const old of document.querySelectorAll('meta[name="theme-color"]')) old.remove();
  const add = (content: string, media?: string) => {
    const meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    if (media) meta.setAttribute("media", media);
    meta.setAttribute("content", content);
    document.head.appendChild(meta);
  };
  if (choice === "system") {
    add(THEME_COLOR.light, LIGHT_QUERY);
    add(THEME_COLOR.dark, DARK_QUERY);
  } else {
    add(THEME_COLOR[choice]);
  }
}

// Injected verbatim into <head> and run before first paint, so it is self-contained (no
// imports, no closure over this module) and never throws. It reads the cookie by
// themeChoiceFromCookie's rule and writes what the root Theme writes on <html> for a forced
// mode (data-theme, data-astryx-scheme; nothing for System, which the static HTML already
// is) and what writeThemeColor writes. lib/theme.script.test.ts pins the two to agree.
export const THEME_INIT_SCRIPT = `(function(){var c="system";try{var p=document.cookie.split(";");for(var i=0;i<p.length;i++){var e=p[i].indexOf("=");if(e!==-1&&p[i].slice(0,e).trim()===${JSON.stringify(THEME_COOKIE)}){c=p[i].slice(e+1).trim();break}}}catch(x){}try{var f=c==="light"||c==="dark"?c:null,h=document.documentElement;if(f){h.setAttribute("data-theme",f);h.setAttribute("data-astryx-scheme",f)}var a=function(v,m){var t=document.createElement("meta");t.setAttribute("name","theme-color");if(m)t.setAttribute("media",m);t.setAttribute("content",v);document.head.appendChild(t)};if(f)a(f==="dark"?${JSON.stringify(THEME_COLOR.dark)}:${JSON.stringify(THEME_COLOR.light)});else{a(${JSON.stringify(THEME_COLOR.light)},${JSON.stringify(LIGHT_QUERY)});a(${JSON.stringify(THEME_COLOR.dark)},${JSON.stringify(DARK_QUERY)})}}catch(x){}})();`;
