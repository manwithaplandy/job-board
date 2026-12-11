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

/**
 * A text field's box: the input background (`field`, a step off the card surface in dark),
 * and its focus, the border and an inner ring in the interaction colour.
 */
const fieldBox = {
  backgroundColor: "var(--color-field)",
  ":focus-within": { borderColor: interaction, boxShadow: `inset 0 0 0 1px ${interaction}` },
};

/**
 * A toggle that is on (aria-pressed), secondary or ghost (Task 8 fix round 3): the soft highlight and a 2px boundary in
 * the interaction colour (plum in light, lilac in dark; 3:1 or better on the fill and on the page).
 * A fill alone read as a hover (the hover fill is one step off the page, the soft one two).
 * It holds under the pointer: the hover and press rules skip a pressed toggle. The primary and destructive toggles keep
 * their own fills (marigold stays a fill only) and show the boundary as an inner ring in their ink.
 */
const pressedToggle = {
  backgroundColor: "var(--color-accent-muted)",
  borderColor: interaction,
  boxShadow: `inset 0 0 0 2px ${interaction}`,
};

/**
 * A button's hover and press (Task 7 fix round 2): the secondary pill, the ghost, the destructive
 * button and the avatar showed no change under the pointer. The secondary pill and the ghost take
 * the muted fill on hover and the border tint on press (the pill's outline darkens too); the
 * destructive button and the avatar, whose fills carry their label's contrast, take an inner ring
 * (1px on hover, 2px pressed). No marigold: in light mode marigold stays the main fill's. Not on
 * a button announced as unavailable.
 */
// Not on a button announced as unavailable (disabled or loading), nor on a toggle that is on
// (its own "on" look must hold under the pointer). The press selector is the more specific, so
// it wins over the hover while the pointer is down.
const HOVER = ':hover:not([aria-disabled="true"]):not([aria-pressed="true"])';
const PRESS = ':hover:active:not([aria-disabled="true"]):not([aria-pressed="true"])';
/**
 * A card's hover and press sit UNDER its content (Task M fix round 1, D1). Astryx paints both as a layer over the
 * whole card, its ::after, in --color-overlay-hover and --color-overlay-pressed: a tint, with the neutral theme's
 * translucent black or white. This theme's two overlay colours are opaque surfaces (see the tokens above: a menu row's
 * highlight, where the colour is the row's own fill and text keeps 4.5:1 on it), so the layer covered the card: the
 * row of the board under the pointer drew its fill and outline and nothing else, no title, company, avatar or badge.
 * The card becomes its own stacking context and the layer goes to z-index -1 inside it: above the card's own fill and
 * border, beneath everything in the card. The hover and the press read as the card's fill changing, as they do on
 * every other control of this theme. (Every Astryx component that paints `--_press-overlay` through a pseudo-element
 * needs this: the two cards here; the Thumbnail does too and is not used. lib/theme/overlayLayer.test.ts holds
 * the list to Astryx's own files.)
 */
const overlayUnderContent = { base: { isolation: "isolate", "::after": { zIndex: "-1" } } };
const pointerStates = (hover: string, press: string, border?: string) => ({
  [HOVER]: { backgroundColor: hover, ...(border ? { borderColor: border } : {}) },
  [PRESS]: { backgroundColor: press, ...(border ? { borderColor: border } : {}) },
});
/** For a button whose fill must keep its label's contrast (destructive, avatar): an inner ring. */
const pointerRing = (colour: string) => ({
  [HOVER]: { boxShadow: `inset 0 0 0 1px ${colour}` },
  [PRESS]: { boxShadow: `inset 0 0 0 2px ${colour}` },
});

/**
 * A 44px square hit area centred on a small control's box (its positioned parent), centred
 * the way Astryx centres the checkbox's own input: from the middle, pulled back by half.
 */
const hitArea = {
  top: "50%",
  left: "50%",
  width: "var(--size-element-md)",
  height: "var(--size-element-md)",
  margin: "0",
  transform: "translate(-50%, -50%)",
  // Square: hit-testing follows the box's shape, and Chrome draws a native radio round
  // whatever its border-radius. The input is invisible (Astryx paints the indicator), so
  // dropping its native appearance changes only its shape.
  appearance: "none",
  borderRadius: "0",
  // The page's default for text inputs (a fill and a text colour, in app/globals.css) must not paint over the
  // box this input sits on: it is a hit area, never drawn.
  backgroundColor: "transparent",
};

/** The sixteen company-badge colours, `--logo-1` to `--logo-16`. */
const logoTokens = Object.fromEntries(
  Array.from({ length: 16 }, (_, i) => [`--logo-${i + 1}`, pair(`logo${i + 1}` as PaletteKey)]),
);

/** The ink on a solid status fill: white on the dark light-mode fills, aubergine on the pale dark-mode ones. */
const onStatus: [string, string] = [palette.surface[0], palette.page[1]];

/** One status family's Astryx tokens from its palette pair and muted tint. */
function status(s: "success" | "warning" | "error") {
  return {
    [`--color-${s}`]: pair(s),
    [`--color-on-${s}`]: onStatus,
    [`--color-${s}-muted`]: pair(`${s}Muted`),
    [`--color-on-${s}-muted`]: pair(s),
    [`--color-text-${s}`]: pair(s),
    [`--color-icon-${s}`]: pair(s),
    [`--color-border-${s}`]: pair(s),
  };
}

export const colorModes = ["light", "dark"] as const;

export const sunnyTheme = defineTheme({
  name: "sunny",
  extends: neutralTheme,
  typography: {
    scale: { base: 14, ratio: 1.2 },
    body: fontStack,
    heading: fontStack,
  },
  // Theme-local tokens: the interaction colour, the input background, and the app-only
  // families Astryx has no slot for, under the names the app already reads.
  localTokens: {
    "--color-interaction": pair("focus"),
    "--color-main-hover": pair("mainHover"),
    "--color-main-press": pair("mainPress"),
    "--color-on-interaction": pair("onFocus"),
    "--color-field": pair("field"),
    // The neutral base's status accent was blue.
    "--astryx-theme-neutral-color-status-fill-accent": "var(--color-interaction)",
    "--logo-disc": pair("logoDisc"),
    "--logo-centre": pair("logoCentre"),
    "--logo-ink": pair("logoInk"),
    ...logoTokens,
    "--status-ok": pair("statusOk"),
    "--status-warn": pair("statusWarn"),
    "--status-running": pair("statusRunning"),
    "--status-failed": pair("statusFailed"),
    "--status-stale": pair("statusStale"),
    "--status-running-bg": pair("statusRunningBg"),
    "--status-running-text": pair("statusRunningText"),
    "--status-failed-bg": pair("statusFailedBg"),
    "--status-failed-text": pair("statusFailedText"),
    // Fit-score chip tints: lib/rolefit/fit.ts keeps the score's chroma and hue and takes
    // the oklch lightness from these. light-dark() holds colours only, so each lightness is
    // a pair of tokens and fit.ts picks with light-dark(). The dark values sit a step above
    // the aubergine surface (oklch L 0.25), near the reference's good-fit chip (#1f4336).
    "--fit-tint-l": "0.975",
    "--fit-tint-vivid-l": "0.95",
    "--fit-tint-border-l": "0.905",
    "--fit-tint-dark-l": "0.36",
    "--fit-tint-vivid-dark-l": "0.42",
    "--fit-tint-border-dark-l": "0.52",
    "--content-form": "720px",
    "--content-standard": "1200px",
    "--content-workspace": "1600px",
    "--content-reading": "720px",
    "--content-wide": "1200px",
  },
  tokens: {
    "--color-background-body": pair("page"),
    "--color-background-surface": pair("surface"),
    "--color-background-card": pair("surface"),
    "--color-background-popover": pair("surface"),
    "--color-background-muted": pair("muted"),
    "--color-border": pair("border"),
    "--color-border-control": pair("fieldBorder"),
    "--color-border-emphasized": pair("controlBorder"),
    "--color-text-primary": pair("text"),
    "--color-text-secondary": pair("textSecondary"),
    "--color-text-disabled": pair("disabled"),
    "--color-icon-primary": pair("text"),
    "--color-icon-secondary": pair("textSecondary"),
    "--color-icon-disabled": pair("disabled"),
    // Neutral fills: the neutral chip and bubble fill, the loading skeleton.
    "--color-neutral": pair("muted"),
    "--color-skeleton": pair("muted"),
    // The unfilled track of a slider or progress bar, and the switch's off track: a
    // control boundary, so the field border (3:1 on the surface).
    "--color-track": pair("fieldBorder"),
    // Toasts and tooltips. Light mode: the inverse of the page (the text colour as the fill, the
    // error colour for the error toast). Dark mode: a dark fill, the muted surface and the error
    // tint (Task 10 fix round 1, B5). Astryx gives the toast's contents the side whose on-colour
    // contrasts more with the fill and sets that side's color-scheme on them, so a light fill on a
    // dark page painted the contents in the light palette (pink fill, the light text colour as ink).
    "--color-background-inverted": [palette.text[0], palette.muted[1]],
    "--color-background-error-inverted": [palette.error[0], palette.errorMuted[1]],
    // The on-colours are single values, as in Astryx: a side's contents resolve them in that side's
    // mode, never the page's. White reads on both modes' dark fills (it is in both palettes).
    "--color-on-light": palette.text[0],
    "--color-on-dark": palette.surface[0],
    // The neutral Badge (and any other part Astryx paints in its "gray" hue) took the neutral theme's greys
    // (Task 8 fix round 3): the muted surface with the primary text on it, the field border, the secondary icon.
    "--color-background-gray": pair("muted"),
    "--color-text-gray": pair("text"),
    "--color-border-gray": pair("border"),
    "--color-icon-gray": pair("textSecondary"),
    // The hover and press highlight of a row in a menu or a select list (and of the controls that take Astryx's overlay):
    // the neutral theme's translucent black or white (rgb 242 on white) becomes the muted surface, and the soft highlight
    // when pressed. Text keeps 4.5:1 on both (Task 8 fix round 4).
    "--color-overlay-hover": pair("muted"),
    "--color-overlay-pressed": pair("soft"),
    "--color-accent": pair("main"),
    "--color-on-accent": pair("onMain"),
    "--color-accent-muted": pair("soft"),
    "--color-text-accent": pair("link"),
    "--color-icon-accent": pair("link"),
    "--focus-outline-color": pair("focus"),
    // Astryx's inset hover and selected rings and the neutral status accent were blue: the interaction colour
    // and the status colours instead (Task 8 fix round 2; builtStylesheet.test.ts keeps colours in the palette).
    "--shadow-inset-hover": "inset 0px 0px 0px 2px color-mix(in srgb, var(--color-interaction) 30%, transparent)",
    "--shadow-inset-selected": "inset 0px 0px 0px 2px color-mix(in srgb, var(--color-interaction) 50%, transparent)",
    "--shadow-inset-success": "inset 0px 0px 0px 2px color-mix(in srgb, var(--color-success) 30%, transparent)",
    "--shadow-inset-warning": "inset 0px 0px 0px 2px color-mix(in srgb, var(--color-warning) 30%, transparent)",
    "--shadow-inset-error": "inset 0px 0px 0px 2px color-mix(in srgb, var(--color-error) 30%, transparent)",
    // Status families. Each colour is the text, icon, border and muted-tint ink; the
    // solid fill carries the surface colour (white in light, aubergine in dark) as its ink.
    ...status("success"),
    ...status("warning"),
    ...status("error"),
    // Info is neutral: a muted surface, secondary ink, no hue.
    "--color-info": pair("textSecondary"),
    "--color-on-info": onStatus,
    "--color-info-muted": pair("muted"),
    "--color-on-info-muted": pair("text"),
    "--color-text-info": pair("textSecondary"),
    "--color-icon-info": pair("textSecondary"),
    "--color-border-info": pair("controlBorder"),
    // Chart series.
    "--color-data-categorical-purple": pair("data1"),
    "--color-data-categorical-teal": pair("data2"),
    "--color-data-categorical-orange": pair("data3"),
    "--color-data-categorical-blue": pair("data4"),
    "--color-data-categorical-pink": pair("data5"),
    "--color-data-categorical-green": pair("data6"),
    "--size-element-sm": "44px",
    "--size-element-md": "44px",
    "--size-element-lg": "48px",
    "--radius-container": "18px",
  },
  components: {
    // Shape: buttons, fields, chips and tabs are fully rounded.
    // The secondary button is an outline pill: no fill, a hairline in the strong border.
    button: {
      base: { borderRadius: "var(--radius-full)" },
      // Every control takes the theme's focus ring; Astryx gives the destructive one its red.
      "variant:destructive": {
        ":focus-visible": { outlineColor: "var(--focus-outline-color)" },
        // On (aria-pressed; Exclude): its own tone's 2px boundary, the error colour (3:1 or better on the fill and the page),
        // held under the pointer (the hover and press rings skip a pressed toggle). Task 8 fix round 4.
        ':is([aria-pressed="true"])': { borderColor: "var(--color-border-error)", boxShadow: "inset 0 0 0 2px var(--color-border-error)" },
        ...pointerRing("var(--color-border-error)"),
      },
      // The avatar (the account menu's trigger, as in the reference): a circle in the muted
      // fill, the initial in the secondary text colour, no border.
      "variant:avatar": {
        backgroundColor: "var(--color-background-muted)",
        color: "var(--color-text-secondary)",
        borderWidth: "0",
        borderStyle: "none",
        ...pointerRing("var(--color-text-secondary)"),
        // The avatar opens the account menu on pointer down (which keeps :active from ever
        // showing): its press is the open menu, the 2px ring, hovered or not.
        ':is([aria-expanded="true"])': { boxShadow: "inset 0 0 0 2px var(--color-text-secondary)" },
        [`${HOVER}[aria-expanded="true"]`]: { boxShadow: "inset 0 0 0 2px var(--color-text-secondary)" },
      },
      // The main fill: a step deeper under the pointer, two when pressed (palette mainHover and
      // mainPress; the label keeps 4.5:1 on both).
      // A 1px transparent border keeps a primary button the size of a secondary one (which has a
      // border), so a button that changes variant (Save, when a proposal is waiting) does not change size.
      // On: an inner ring in the fill's ink, so it reads as pressed without relying on colour.
      "variant:primary": {
        borderWidth: "1px",
        borderStyle: "solid",
        borderColor: "transparent",
        ':is([aria-pressed="true"])': { boxShadow: "inset 0 0 0 2px var(--color-on-accent)" },
        ...pointerStates("var(--color-main-hover)", "var(--color-main-press)"),
      },
      "variant:secondary": {
        // A toggle that is on (aria-pressed): the soft highlight with the interaction colour's border, held
        // under the pointer (the hover and press rules above skip it). Task 8 fix round 1: it was a
        // per-page rule that beat Astryx's own states.
        ':is([aria-pressed="true"])': pressedToggle,
        backgroundColor: "transparent",
        borderWidth: "1px",
        borderStyle: "solid",
        borderColor: "var(--color-border-emphasized)",
        ...pointerStates("var(--color-background-muted)", "var(--color-border-emphasized)", "var(--color-text-secondary)"),
      },
      // Pressed takes the strong border tint, a step past the hover's muted fill in both modes
      // (the plain border tint equals the muted fill in dark).
      // On: the soft highlight, held under the pointer.
      "variant:ghost": {
        ':is([aria-pressed="true"])': pressedToggle,
        ...pointerStates("var(--color-background-muted)", "var(--color-border-emphasized)"),
      },
    },
    // The selector's trigger and the typeahead's input fill the whole 44px box (Astryx sizes them to their 20px
    // text row inside the box's padding, so a click above or below the text did nothing).
    selector: {
      base: {
        borderRadius: "var(--radius-full)",
        ...fieldBox,
        ':where(*) button[role="combobox"]': { minHeight: "var(--size-element-md)", marginBlock: "calc((var(--size-element-md) - 20px) / -2)" },
      },
    },
    "text-input": { base: { borderRadius: "var(--radius-full)", ...fieldBox } },
    // The location picker: a Typeahead is a field like the others (pill, field fill, and the
    // interaction colour, not the marigold accent, on focus).
    typeahead: {
      base: {
        borderRadius: "var(--radius-full)",
        ...fieldBox,
        ":where(*) input": { minHeight: "var(--size-element-md)", marginBlock: "calc((var(--size-element-md) - 20px) / -2)" },
      },
    },
    "text-area": { base: fieldBox },
    // The shell's "Skip to content" link (Astryx draws it 36px tall when it takes focus; there is no key
    // of its own, so a descendant key reaches it by its test id): a 44px control.
    "app-shell": {
      base: {
        ":where(*) [data-testid='skip-to-content']": {
          minHeight: "var(--size-element-md)",
          display: "inline-flex",
          alignItems: "center",
        },
      },
    },
    // The number and date fields are fields like the others (Task 8 fix round 1): Astryx drew their focus
    // border and ring in the marigold accent. The date's calendar button is 16px: a 44px square pulled back
    // into the field's padding (as the clear button below), so the field stays 44px tall.
    "number-input": {
      base: {
        borderRadius: "var(--radius-full)",
        ...fieldBox,
        // The input fills the whole 44px box (Astryx sizes it to its 20px text row, so a click above or below the
        // text did nothing): a 44px input pulled back over the box's padding keeps the field 44px tall.
        ":where(*) input": { minHeight: "var(--size-element-md)", marginBlock: "calc((var(--size-element-md) - 20px) / -2)" },
      },
    },
    "date-input": {
      base: {
        borderRadius: "var(--radius-full)",
        ...fieldBox,
        ":where(*) input": { minHeight: "var(--size-element-md)", marginBlock: "calc((var(--size-element-md) - 20px) / -2)" },
        // Fix round 3: on a mouse the typed-text input is the field's whole box, laid under the two buttons, so
        // the box's padding and the gaps between the parts focus it too (they were dead strips). Its text keeps
        // its place between the buttons through padding (8px + the 44px button + 8px each side).
        ":where(*) input[role='combobox']": {
          position: "absolute",
          top: "0",
          left: "0",
          width: "100%",
          height: "100%",
          boxSizing: "border-box",
          marginBlock: "0",
          paddingInline: "calc(var(--spacing-2) + var(--size-element-md) + var(--spacing-2))",
        },
        ":where(*) button[aria-label='Open calendar']": {
          minWidth: "var(--size-element-md)",
          minHeight: "var(--size-element-md)",
          marginBlock: "calc((var(--size-element-md) - 16px) / -2)",
          position: "relative",
          zIndex: "1",
        },
        ":where(*) .astryx-input-clear-button": { position: "relative", zIndex: "1", marginInlineStart: "auto" },
      },
    },
    // `highlight` is the soft highlight (the current tab's tint), replacing the old
    // "accent" badge.
    badge: {
      // A chip shows its whole text (Task 7 fix round 2): Astryx's badge keeps one line and cuts
      // the rest with an ellipsis (its full text only in a hover tooltip, out of reach on touch).
      // It wraps instead, breaking a long word if it must.
      // Its height follows the lines (Astryx fixes it at one line's height).
      // Fix round 3: it breaks a word only when the word alone cannot fit (break-word, and a
      // minimum width of its longest word, or its box when that is narrower), so it stays on one
      // line wherever it fits; a one-line badge is 20px as before (2px padding around a 16px
      // line); several lines have 2px clear above and below; a 10px radius is a pill on one line
      // and a rounded rectangle on several.
      base: {
        borderRadius: "calc(var(--spacing-5) / 2)",
        whiteSpace: "normal",
        overflowWrap: "break-word",
        textAlign: "start",
        height: "auto",
        minHeight: "var(--spacing-5)",
        minWidth: "min(100%, min-content)",
        paddingBlock: "2px",
        lineHeight: "calc(var(--spacing-5) - 4px)",
      },
      "variant:highlight": { backgroundColor: "var(--color-accent-muted)", color: "var(--color-text-primary)" },
    },
    // Flat: borders and tints separate surfaces; only floating layers keep a shadow.
    card: {
      base: { boxShadow: "none" },
      // (the neutral theme's colour variants re-point the secondary text at greys: see the note above)
      ...Object.fromEntries(
        ["blue", "cyan", "green", "orange", "pink", "purple", "red", "teal", "yellow"].map((v) => [`variant:${v}`, { "--color-text-secondary": "inherit" }]),
      ),
    },
    // Chat bubbles: 20px corners with one 6px corner, the bottom one on the sender's side
    // (logical, so it follows reading direction). Your own message takes the soft highlight.
    "chat-message-bubble": {
      base: { borderRadius: "20px", borderEndStartRadius: "6px" },
      "sender:user": {
        borderEndStartRadius: "20px",
        borderEndEndRadius: "6px",
        backgroundColor: "var(--color-accent-muted)",
      },
    },
    tab: pill,
    // The track is a palette surface; the selected segment is the soft highlight with primary text and a heavier
    // weight (so it does not rest on colour alone); the others read in the secondary text. Astryx's own rule
    // re-points the item's secondary text at a neutral grey, so it is inherited back from the page's palette.
    "segmented-control": { base: { borderRadius: "var(--radius-full)", backgroundColor: "var(--color-background-muted)" } },
    // The header's destinations (TopNavItem): pills, the current one on the soft highlight,
    // as in the reference (Astryx's is the neutral grey). Raised to 44px below.
    "top-nav-item": {
      base: { borderRadius: "var(--radius-full)", minHeight: "var(--size-element-md)" },
      selected: { backgroundColor: "var(--color-accent-muted)" },
    },

    // Interaction colour for selected, checked and progress states (spec section 2).
    "selectable-card": { ...overlayUnderContent, "selected:true": { borderColor: interaction, boxShadow: `inset 0 0 0 2px ${interaction}` } },
    "clickable-card": overlayUnderContent,
    "checkbox-indicator": { checked: { backgroundColor: interaction, borderColor: interaction, color: onInteraction } },
    // The glyphs drawn on the interaction colour: the check and dash, the switch's thumb.
    "checkbox-indicator-check": { base: { color: onInteraction } },
    "checkbox-indicator-dash": { base: { backgroundColor: onInteraction } },
    // The off track is the field border (3:1 on the surface), the on track the interaction colour.
    switch: { base: { backgroundColor: "var(--color-track)" }, checked: { backgroundColor: interaction } },
    "switch-thumb": { checked: { backgroundColor: onInteraction } },
    "tab-indicator": { selected: { backgroundColor: interaction } },
    "selector-check": { base: { color: interaction } },
    spinner: { base: { "--spinner-color": interaction } },
    // The radio's checked fill and the slider's fill and thumb paint from --color-accent
    // in parts with no theme key of their own (the slider's fill is an unnamed element), so
    // the accent is re-pointed at the interaction colour inside each control.
    "radio-list": { base: { "--color-accent": interaction, "--color-on-accent": onInteraction } },
    slider: { base: { "--color-accent": interaction, "--color-on-accent": onInteraction } },
    // A DropdownMenu's radio and checkbox rows (the board's filter menus) paint their
    // indicators from the accent too (Task 6: the chosen dot came out marigold, and the
    // checkbox indicator's colour was marigold).
    "dropdown-menu-radio": { base: { "--color-accent": interaction, "--color-on-accent": onInteraction } },
    "status-dot": { "variant:accent": { backgroundColor: interaction } },

    // Short controls: Astryx sizes these below --size-element-*, so they are raised to 44px.
    // A standalone Link is a control and gets a 44px box; a link inside running text (an
    // Astryx Text, a paragraph, Markdown) is exempt. Link reflects no attribute for
    // isStandalone, so the rule keys on where it sits: a pseudo-class block, `:not()`.
    link: {
      base: {
        ":not(:where(.astryx-text, .astryx-markdown, p, li, td, th) *)": {
          minHeight: "var(--size-element-md)",
          // A short word ("Terms") is a 44px-wide target too, and stays centred in it.
          minWidth: "var(--size-element-md)",
          alignItems: "center",
          justifyContent: "center",
        },
        // A link inside running text is underlined, so it is not told from the words around it
        // by colour alone. (A standalone link is a control and stays plain.)
        ":where(.astryx-text *, .astryx-markdown *, p *, li *, td *, th *)": {
          textDecorationLine: "underline",
          textUnderlineOffset: "3px",
        },
      },
    },
    // Markdown draws its links as plain anchors with no target class, so they took the
    // browser's focus ring. Same undocumented descendant key as the token's remove button
    // (below); the spec's focus walk covers it.
    markdown: {
      base: {
        // Its links are running text: underlined, as an inline Link is.
        ":where(*) a": { textDecorationLine: "underline", textUnderlineOffset: "3px" },
        ":where(*) a:focus-visible": {
          outlineStyle: "solid",
          outlineWidth: "var(--focus-outline-width)",
          outlineColor: "var(--focus-outline-color)",
          outlineOffset: "var(--focus-outline-offset)",
        },
      },
    },
    // A DropdownMenu's rows (the account menu): Astryx draws them at 36px (padding around
    // one label line); raised to 44px.
    "dropdown-menu-item": { base: { minHeight: "var(--size-element-md)", "--color-accent": interaction, "--color-on-accent": onInteraction } },
    // The menu's height cap is a prop, not a key: components/ui/menuSize.ts says why.
    // The options in a Selector's popover are 30px rows.
    "selector-option-row": { base: { minHeight: "var(--size-element-md)" } },
    // A Typeahead's results (the location picker) are 32px rows.
    "typeahead-option": { base: { minHeight: "var(--size-element-md)" } },
    // A one-word segment ("All" in the board's Remote filter) was 31px wide (Task 6 fix round).
    "segmented-control-item": {
      base: {
        "--color-text-secondary": "inherit",
        color: "var(--color-text-secondary)",
        borderRadius: "var(--radius-full)",
        minHeight: "var(--size-element-md)",
        minWidth: "var(--size-element-md)",
      },
      selected: { backgroundColor: "var(--color-accent-muted)", color: "var(--color-text-primary)", fontWeight: "700" },
    },
    // Neutral-theme rules that re-point a component's secondary text or fill at a grey outside the palette: each
    // takes the palette's again (an inherited custom property is the page's).
    item: { selected: { "--color-text-secondary": "inherit" } },
    "tree-list-item": { selected: { "--color-text-secondary": "inherit" } },
    "file-input": { "mode:dropzone": { "--color-text-secondary": "inherit" } },
    citation: { "variant:number": { "--color-text-secondary": "inherit" } },
    "progress-bar-fill": {
      "variant:neutral": { backgroundColor: "var(--color-text-secondary)" },
      "variant:disabled": { backgroundColor: "var(--color-text-secondary)" },
      "variant:accent": { backgroundColor: interaction },
    },
    // A checkbox or switch toggles from its 24px box and from its label, so the label is
    // the part raised to a 44px row.
    "checkbox-label": { base: { minHeight: "var(--size-element-md)", display: "flex", alignItems: "center" } },
    // The control itself is a 44px target at every pointer type, not only through its label:
    // the hidden native input (what a press lands on) grows to a 44px square centred on the
    // 24px box, or the 40x24 track, reaching across the gap to the label. No theme key
    // reaches the input, so these use the same descendant key as the token's remove button.
    "checkbox-input": { base: { ":where(*) [data-astryx-press-box] > input": hitArea } },
    "switch-field": { base: { ':where(*) input[role="switch"]': hitArea } },
    "radio-list-item": { base: { minHeight: "var(--size-element-md)", ":where(*) [data-astryx-press-box] > input": hitArea } },
    // The switch's 44px input reaches only 2px past its 40px track, which leaves 6px of the
    // 8px gap (--spacing-2) before the label dead. The label's box reaches back across the
    // gap (its text stays put), so the track, the gap and the label are one target.
    "switch-label": {
      base: {
        minHeight: "var(--size-element-md)",
        display: "flex",
        alignItems: "center",
        marginInlineStart: "calc(-1 * var(--spacing-2))",
        paddingInlineStart: "var(--spacing-2)",
      },
    },
    // A radio row (24px) toggles from its whole row, and the slider's control (20px) takes
    // presses along its height: both raised to a 44px band, the track and thumb centred.
    "slider-control": { base: { minHeight: "var(--size-element-md)" } },
    // A thumb (20px) is a 44px target at every pointer (Task 6 fix round: the pay filter's two
    // thumbs). Under a finger Astryx already draws each thumb's ::before as its target, from
    // the --_slider-hit-* insets it sets inline (48pt, stopping half way to the other thumb);
    // under a mouse those are unset and the fallbacks here apply: 12px all round on a single
    // thumb. A range's two thumbs grow 16px away from each other and 8px towards each other:
    // still 44px, and a thumb's target reaches the other thumb only once fewer than 8px
    // separate them (closer still, the 20px thumbs themselves overlap, Astryx's own case).
    // 16px outward stays inside a 16px-padded popover (the board's pay filter).
    "slider-thumb": {
      base: {
        "::before": {
          content: '""',
          position: "absolute",
          top: "var(--_slider-hit-top, -12px)",
          bottom: "var(--_slider-hit-bottom, -12px)",
          insetInlineStart: "var(--_slider-hit-start, -12px)",
          insetInlineEnd: "var(--_slider-hit-end, -12px)",
        },
        // The lower thumb of a range (a thumb followed by another).
        ":has(~ .astryx-slider-thumb)::before": {
          insetInlineStart: "var(--_slider-hit-start, -16px)",
          insetInlineEnd: "var(--_slider-hit-end, -8px)",
        },
        // The upper thumb of a range (a thumb after another).
        ":is(.astryx-slider-thumb ~ *)::before": {
          insetInlineStart: "var(--_slider-hit-start, -8px)",
          insetInlineEnd: "var(--_slider-hit-end, -16px)",
        },
      },
    },
    // The disclosure row (17px) is a 44px target, the whole row.
    // Fix round 3: the row stays a rectangle, so a press anywhere in it (its corners too) lands
    // on the trigger; the focus ring is drawn as a pill on its ::after instead of its own outline.
    "collapsible-trigger": {
      base: {
        minHeight: "var(--size-element-md)",
        position: "relative",
        borderRadius: "0",
        ":focus-visible": { outlineStyle: "none" },
        ":focus-visible::after": {
          content: '""',
          position: "absolute",
          inset: "0",
          borderRadius: "var(--radius-full)",
          outlineStyle: "solid",
          outlineWidth: "var(--focus-outline-width)",
          outlineColor: "var(--focus-outline-color)",
          outlineOffset: "var(--focus-outline-offset)",
          pointerEvents: "none",
        },
      },
    },
    // A field's clear (×) button (NumberInput's hasClear, Task 7)
    // is a 20px glyph button. A 44px square, pulled back into the field's padding so the field
    // stays 44px tall; the theme spec measures it (proof "number-input").
    "input-clear-button": {
      base: {
        minWidth: "var(--size-element-md)",
        minHeight: "var(--size-element-md)",
        marginBlock: "calc((var(--size-element-md) - 20px) / -2)",
      },
    },
    token: {
      base: {
        borderRadius: "var(--radius-full)",
        height: "var(--size-element-md)",
        // The remove button (16px, a 24px hit area) has no theme key of its own. A nested
        // block's key is appended to `.astryx-token` as written, so this reaches it. Not a
        // documented use: tests/theme/theme-contract.spec.ts measures the button, so a
        // future Astryx that stops compiling it fails that spec rather than shrinking it.
        ":where(*) > [data-astryx-token-remove]": { minWidth: "var(--size-element-md)", minHeight: "var(--size-element-md)" },
        // A token that is itself a control (the chosen value in a Typeahead, a button 20px tall
        // inside the 44px token) fills the token's height. Same descendant key; the remove
        // button above is a button too, so this covers it as well.
        ":where(*) > button": { minWidth: "var(--size-element-md)", minHeight: "var(--size-element-md)" },
      },
      "size:lg": { height: "var(--size-element-lg)" },
    },
    // A popover's fallback Close button (shown when keyboard focus reaches it) was 26px wide:
    // its wrapper shrinks to fit. Same undocumented descendant key as the token's remove button;
    // the theme spec measures it.
    popover: {
      base: {
        ":where(*) [data-astryx-popover-fallback-close] button": { minWidth: "max-content" },
      },
    },
  },
});
