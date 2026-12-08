// The Sunny side identity (docs/superpowers/specs/2026-12-07-astryx-sunny-side-design.md,
// section 2). Every brand colour is written here, and only here, as a [light, dark] pair:
// light is Sunny side (warm white, marigold fills, plum for interaction), dark is
// Aubergine (lilac for fills and interaction). The logo keeps marigold in both modes.
// `focus` is the interaction colour (focus rings, selected and checked states, progress);
// `onFocus` is the check mark or text drawn on a `focus` fill.
export const palette = {
  page: ["#fff8e8", "#1f1431"], surface: ["#ffffff", "#2c1d42"], field: ["#ffffff", "#251839"],
  muted: ["#f6ecd5", "#3c2b57"], border: ["#efe2c5", "#3c2b57"], controlBorder: ["#d8c79f", "#5f4a86"],
  text: ["#2a2417", "#f7f2fb"], textSecondary: ["#685d45", "#bdb1cf"],
  main: ["#f5b83d", "#c8a9ff"], onMain: ["#2a2100", "#22123a"], soft: ["#fdebc6", "#43305f"],
  link: ["#6b3f86", "#dcc8ff"], focus: ["#6b3f86", "#c8a9ff"], onFocus: ["#ffffff", "#22123a"],
  logoDisc: ["#f5b83d", "#f5b83d"], logoCentre: ["#2a2100", "#2a2100"],
} as const satisfies Record<string, readonly [string, string]>;

export type PaletteKey = keyof typeof palette;
