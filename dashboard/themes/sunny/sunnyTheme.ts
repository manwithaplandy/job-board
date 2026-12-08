// The Sunny side theme: Astryx's neutral theme with the palette, type, radius and
// control sizes of docs/superpowers/specs/2026-12-07-astryx-sunny-side-design.md.
// The app imports the built output (themes/sunny/built), never this file:
// `npm run theme:build` regenerates it and `npm run theme:check` fails when it is stale.
// What each override settles is recorded in
// docs/superpowers/plans/2026-12-07-astryx-sunny-side-proof.md.
import { defineTheme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral";
import { palette, type PaletteKey } from "./palette";

/** A palette pair as the [light, dark] tuple defineTheme takes. */
const pair = (key: PaletteKey): [light: string, dark: string] => [palette[key][0], palette[key][1]];

const fontStack = {
  family: "var(--font-outfit)",
  fallbacks: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
};

/**
 * The interaction colour: plum in light, lilac in dark. Astryx paints selected, checked
 * and focused states with --color-accent, which here is the main fill (marigold in light,
 * a fill only), so those states are re-pointed at this token one component at a time.
 */
const interaction = "var(--color-interaction)";
const onInteraction = "var(--color-on-interaction)";

const pill = { base: { borderRadius: "var(--radius-full)" } };

/** A text field's focus: the border and an inner ring in the interaction colour. */
const fieldFocus = {
  base: { ":focus-within": { borderColor: interaction, boxShadow: `inset 0 0 0 1px ${interaction}` } },
};

export const colorModes = ["light", "dark"] as const;

export const sunnyTheme = defineTheme({
  name: "sunny",
  extends: neutralTheme,
  typography: {
    scale: { base: 14, ratio: 1.2 },
    body: fontStack,
    heading: fontStack,
  },
  localTokens: {
    "--color-interaction": pair("focus"),
    "--color-on-interaction": pair("onFocus"),
  },
  tokens: {
    "--color-background-body": pair("page"),
    "--color-background-surface": pair("surface"),
    "--color-background-card": pair("surface"),
    "--color-background-popover": pair("surface"),
    "--color-background-muted": pair("muted"),
    "--color-border": pair("border"),
    "--color-border-control": pair("controlBorder"),
    "--color-border-emphasized": pair("controlBorder"),
    "--color-text-primary": pair("text"),
    "--color-text-secondary": pair("textSecondary"),
    "--color-accent": pair("main"),
    "--color-on-accent": pair("onMain"),
    "--color-accent-muted": pair("soft"),
    "--color-text-accent": pair("link"),
    "--color-icon-accent": pair("link"),
    "--focus-outline-color": pair("focus"),
    "--size-element-sm": "44px",
    "--size-element-md": "44px",
    "--size-element-lg": "48px",
    "--radius-container": "18px",
  },
  components: {
    // Shape: buttons, fields, chips and tabs are fully rounded.
    button: pill,
    selector: { base: { borderRadius: "var(--radius-full)", ...fieldFocus.base } },
    "text-input": { base: { borderRadius: "var(--radius-full)", ...fieldFocus.base } },
    "text-area": fieldFocus,
    badge: pill,
    tab: pill,
    "segmented-control": pill,

    // Interaction colour for selected, checked and progress states (spec section 2).
    "selectable-card": { "selected:true": { borderColor: interaction, boxShadow: `inset 0 0 0 2px ${interaction}` } },
    "checkbox-indicator": { checked: { backgroundColor: interaction, borderColor: interaction, color: onInteraction } },
    switch: { checked: { backgroundColor: interaction } },
    "tab-indicator": { selected: { backgroundColor: interaction } },
    "progress-bar-fill": { "variant:accent": { backgroundColor: interaction } },
    "selector-check": { base: { color: interaction } },

    // Short controls: Astryx sizes these below --size-element-*, so they are raised to 44px.
    // A standalone Link is a control and gets a 44px box; a link inside running text (an
    // Astryx Text, a paragraph, Markdown) is exempt. Link reflects no attribute for
    // isStandalone, so the rule keys on where it sits: a pseudo-class block, `:not()`.
    link: {
      base: {
        ":not(:where(.astryx-text, .astryx-markdown, p, li, td, th) *)": {
          minHeight: "var(--size-element-md)",
          alignItems: "center",
        },
      },
    },
    // Markdown draws its links as plain anchors with no target class, so they took the
    // browser's focus ring. Same undocumented descendant key as the token's remove button
    // (below); the spec's focus walk covers it.
    markdown: {
      base: {
        ":where(*) a:focus-visible": {
          outlineStyle: "solid",
          outlineWidth: "var(--focus-outline-width)",
          outlineColor: "var(--focus-outline-color)",
          outlineOffset: "var(--focus-outline-offset)",
        },
      },
    },
    // The options in a Selector's popover are 30px rows.
    "selector-option-row": { base: { minHeight: "var(--size-element-md)" } },
    "segmented-control-item": { base: { borderRadius: "var(--radius-full)", minHeight: "var(--size-element-md)" } },
    // A checkbox or switch toggles from its 24px box and from its label, so the label is
    // the part raised to a 44px row.
    "checkbox-label": { base: { minHeight: "var(--size-element-md)", display: "flex", alignItems: "center" } },
    "switch-label": { base: { minHeight: "var(--size-element-md)", display: "flex", alignItems: "center" } },
    token: {
      base: {
        borderRadius: "var(--radius-full)",
        height: "var(--size-element-md)",
        // The remove button (16px, a 24px hit area) has no theme key of its own. A nested
        // block's key is appended to `.astryx-token` as written, so this reaches it. Not a
        // documented use: tests/theme/theme-contract.spec.ts measures the button, so a
        // future Astryx that stops compiling it fails that spec rather than shrinking it.
        ":where(*) > [data-astryx-token-remove]": { minWidth: "var(--size-element-md)", minHeight: "var(--size-element-md)" },
      },
      "size:lg": { height: "var(--size-element-lg)" },
    },
  },
});
