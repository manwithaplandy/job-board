// Reads the custom properties of the two token blocks of a stylesheet (`:root` for light,
// `:root[data-theme="dark"]` for dark). Pure text in, values out: kit.test.ts reads KIT_CSS
// with it and checks the blocks the kit really ships against the kit's token table
// (kitTokens.ts, built from themes/sunny/palette.ts). Test and tooling use only; nothing in
// the app imports it.

export type ThemeTokens = Record<string, string>;

function block(css: string, selector: string): string | null {
  const at = css.indexOf(`${selector} {`);
  if (at === -1) return null;
  const open = css.indexOf("{", at);
  const close = css.indexOf("}", open);
  return close === -1 ? null : css.slice(open + 1, close);
}

function declarations(body: string): ThemeTokens {
  const out: ThemeTokens = {};
  const clean = body.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of clean.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) out[m[1]] = m[2].trim();
  return out;
}

/** The light and dark custom properties of a stylesheet's two token blocks, or null when a block is missing. */
export function parseThemeTokens(css: string): { light: ThemeTokens; dark: ThemeTokens } | null {
  const light = block(css, ":root");
  const dark = block(css, ':root[data-theme="dark"]');
  if (light === null || dark === null) return null;
  return { light: declarations(light), dark: declarations(dark) };
}
