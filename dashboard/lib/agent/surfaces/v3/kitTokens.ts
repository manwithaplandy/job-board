// The design tokens the variant 3 kit gives the frame (plan Task 2.5, reskinned in Task 11).
// A srcdoc frame cannot read the app's stylesheet or the Astryx theme, so the values travel
// with the kit, as two token blocks in KIT_CSS (light on :root, dark on
// :root[data-theme="dark"]); the host picks the block by sending the page's resolved mode on
// the port (init, then a theme message), and the kit sets data-theme from it.
//
// Where each value comes from (kit.test.ts holds all of it):
//   KIT_TOKEN_SOURCES  a colour that is a palette entry: the kit's light value is
//                      palette[source][0] and its dark value palette[source][1]. The one place a
//                      kit colour is chosen. themes/sunny/palette.ts is the only colour source.
//   KIT_TOKEN_DERIVED  a colour the kit needs at an alpha (the focus halo, a popup's shadow):
//                      a palette entry's channels with an alpha, built here, never typed.
//   KIT_LITERAL_TOKENS the values with no palette counterpart (type sizes, spacing, radii,
//                      target sizes, motion): the one block of literals, and no colour in it.
// Every one of the 55 names is in exactly one of the three. The names are a contract with
// stored, model-written views: a name never goes, only its value and shape may change.
import { palette, type PaletteKey } from "@/themes/sunny/palette";

export const KIT_TOKEN_NAMES = [
  "--font-size-small", "--font-size-caption", "--font-size-help", "--font-size-control", "--font-size-body",
  "--space-1", "--space-2", "--space-3", "--space-4", "--space-5", "--space-6", "--space-8",
  "--radius-badge", "--radius-control", "--radius-card", "--target-size", "--control-height",
  "--bg-page", "--bg-surface", "--bg-muted", "--border", "--border-strong",
  "--text-primary", "--text-secondary", "--text-muted",
  "--accent", "--accent-hover", "--accent-solid", "--accent-solid-hover", "--accent-bg", "--text-on-accent",
  "--success", "--success-bg", "--warning", "--warning-bg", "--danger", "--danger-bg",
  "--focus-ring", "--focus-halo",
  "--chart-stage", "--chart-good", "--chart-bad", "--chart-amber", "--chart-muted", "--chart-violet",
  // PR 5 (spec 08 S9.1): what a rich view needs beyond the first set.
  "--accent-border", "--success-border", "--warning-border", "--danger-border",
  "--font-size-heading", "--elevation-card", "--shadow-popover", "--motion-fast", "--ease-standard",
  "--control-height-compact",
] as const;

export type KitTokenName = (typeof KIT_TOKEN_NAMES)[number];

/**
 * Each palette-coloured token and the palette entry it takes, in both modes.
 *
 * - The primary fill is the brand's main with onMain on it (marigold with dark ink; lilac with dark ink in dark).
 *   In light, marigold is a fill only, so no text or outline uses --accent-solid: selected, checked and progress states
 *   draw with --focus-ring (the interaction colour, as Astryx does) and text links with --accent.
 * - --border-strong is a control's boundary, so it takes the palette's field border (3:1 on the surface), as the app's
 *   own fields do.
 * - The chart tokens are the categorical data colours, in the pairing the app's charts use
 *   (components/analytics/chartColors.ts): stage blue, good teal, bad pink, amber orange, violet purple, muted green.
 * - Status text, icon and border share one colour on its own muted tint (the palette's note on status).
 */
export const KIT_TOKEN_SOURCES = {
  "--bg-page": "page",
  "--bg-surface": "surface",
  "--bg-muted": "muted",
  "--border": "border",
  "--border-strong": "fieldBorder",
  "--text-primary": "text",
  "--text-secondary": "textSecondary",
  "--text-muted": "textSecondary",
  "--accent": "link",
  "--accent-hover": "link",
  "--accent-solid": "main",
  "--accent-solid-hover": "mainHover",
  "--accent-bg": "soft",
  "--text-on-accent": "onMain",
  "--success": "success",
  "--success-bg": "successMuted",
  "--warning": "warning",
  "--warning-bg": "warningMuted",
  "--danger": "error",
  "--danger-bg": "errorMuted",
  "--focus-ring": "focus",
  "--chart-stage": "data4",
  "--chart-good": "data2",
  "--chart-bad": "data5",
  "--chart-amber": "data3",
  "--chart-muted": "data6",
  "--chart-violet": "data1",
  "--accent-border": "link",
  "--success-border": "success",
  "--warning-border": "warning",
  "--danger-border": "error",
} as const satisfies Partial<Record<KitTokenName, PaletteKey>>;

type Mode = 0 | 1;

/**
 * A #rrggbb palette colour as rgba(r,g,b,alpha). Anything else (#abc, eight digits, an rgba() entry) throws when the
 * module loads: reading channels from the wrong shape would give wrong colours without a sign.
 */
export function withAlpha(hex: string, alpha: number): string {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) throw new Error(`kitTokens: a derived colour needs a #rrggbb palette entry, got "${hex}"`);
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/** A palette colour used at an alpha. `make` gets the entry's colour for the mode and returns the token's value. */
export const KIT_TOKEN_DERIVED = {
  // Astryx draws the focus ring as an outline alone; this stays for views that were written with a halo ring.
  "--focus-halo": { source: "focus", make: (colour: string, mode: Mode) => withAlpha(colour, mode === 0 ? 0.18 : 0.3) },
  // A floating layer's shadow, in the palette's dark ink (onMain is dark in both modes).
  "--shadow-popover": { source: "onMain", make: (colour: string, mode: Mode) => `0 2px 4px ${withAlpha(colour, mode === 0 ? 0.08 : 0.3)}, 0 8px 24px ${withAlpha(colour, mode === 0 ? 0.16 : 0.42)}` },
} as const satisfies Partial<Record<KitTokenName, { source: PaletteKey; make: (colour: string, mode: Mode) => string }>>;

/**
 * The values with no palette counterpart, the same in both modes. Not colours: type sizes, spacing, radii, target sizes
 * and motion. Radii: the card is the theme's 18px container; a control is fully rounded where the kit draws one
 * (--radius-badge, a pill), and --radius-control is the theme's element radius (10px) for what is not a pill. A card is
 * flat, so --elevation-card is none (the token stays for views that name it).
 */
export const KIT_LITERAL_TOKENS = {
  "--font-size-small": "11px",
  "--font-size-caption": "13px",
  "--font-size-help": "14px",
  "--font-size-control": "14px",
  "--font-size-body": "16px",
  "--space-1": "4px",
  "--space-2": "8px",
  "--space-3": "12px",
  "--space-4": "16px",
  "--space-5": "20px",
  "--space-6": "24px",
  "--space-8": "32px",
  "--radius-badge": "999px",
  "--radius-control": "10px",
  "--radius-card": "18px",
  "--target-size": "44px",
  "--control-height": "44px",
  "--font-size-heading": "32px",
  "--elevation-card": "none",
  "--motion-fast": "140ms",
  "--ease-standard": "cubic-bezier(.2,.8,.2,1)",
  // The compact height is the target size too: no control in the kit is under 44px.
  "--control-height-compact": "44px",
} as const satisfies Partial<Record<KitTokenName, string>>;

type Block = Record<KitTokenName, string>;

function build(mode: Mode): Block {
  const out: Partial<Block> = { ...KIT_LITERAL_TOKENS };
  for (const [name, source] of Object.entries(KIT_TOKEN_SOURCES) as Array<[KitTokenName, PaletteKey]>) out[name] = palette[source][mode];
  for (const [name, spec] of Object.entries(KIT_TOKEN_DERIVED) as Array<[KitTokenName, { source: PaletteKey; make: (c: string, m: Mode) => string }]>) {
    out[name] = spec.make(palette[spec.source][mode], mode);
  }
  // Every name, in the contract's order: a missing one is a compile error above and a test failure here.
  return Object.fromEntries(KIT_TOKEN_NAMES.map((n) => [n, out[n] ?? ""])) as Block;
}

export const KIT_TOKENS: { light: Block; dark: Block } = { light: build(0), dark: build(1) };
