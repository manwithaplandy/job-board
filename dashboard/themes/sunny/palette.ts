// The Sunny side identity (docs/superpowers/specs/2026-12-07-astryx-sunny-side-design.md,
// section 2). Every brand colour is written here, and only here, as a [light, dark] pair:
// light is Sunny side (warm white, marigold fills, plum for interaction), dark is
// Aubergine (lilac for fills and interaction). The logo keeps marigold in both modes.
// `focus` is the interaction colour (focus rings, selected and checked states, progress);
// `onFocus` is the check mark or text drawn on a `focus` fill.
// lib/theme/contrast.test.ts holds the contrast floors these values must meet.
export const palette = {
  page: ["#fff8e8", "#1f1431"], surface: ["#ffffff", "#2c1d42"], field: ["#ffffff", "#251839"],
  muted: ["#f6ecd5", "#3c2b57"], border: ["#efe2c5", "#3c2b57"], controlBorder: ["#d8c79f", "#5f4a86"],
  // The boundary of a text field, selector, checkbox, radio or switch: darker than the
  // reference's strong border so it reaches 3:1 on the field and on the page (spec, "Where
  // 3:1 applies").
  fieldBorder: ["#9c8758", "#7d6aa3"],
  text: ["#2a2417", "#f7f2fb"], textSecondary: ["#685d45", "#bdb1cf"],
  // Disabled text and icons: dimmer than secondary text (no contrast floor applies).
  disabled: ["#a89a7c", "#7a6c93"],
  main: ["#f5b83d", "#c8a9ff"], onMain: ["#2a2100", "#22123a"], soft: ["#fdebc6", "#43305f"],
  // The main fill under the pointer and pressed (Task 7 fix round 3): a step and two steps
  // deeper, the label (onMain) above 4.5:1 on each (lib/theme/contrast.test.ts).
  mainHover: ["#e9a92b", "#b896f7"], mainPress: ["#d99a1a", "#a682ec"],
  link: ["#6b3f86", "#dcc8ff"], focus: ["#6b3f86", "#c8a9ff"], onFocus: ["#ffffff", "#22123a"],
  logoDisc: ["#f5b83d", "#f5b83d"], logoCentre: ["#2a2100", "#2a2100"],

  // Status: each colour is the text, icon and border on its own muted tint. Warning leans
  // orange-red, well away from marigold's hue; success stays green and error red.
  success: ["#3d5c1f", "#9fe0b8"], successMuted: ["#e3efd6", "#1f4336"],
  warning: ["#a03a00", "#ffb49a"], warningMuted: ["#fde4d6", "#4a2318"],
  error: ["#b3261e", "#ffaeb0"], errorMuted: ["#fbe3e0", "#4d1d27"],

  // Six chart series, told apart by hue and readable as marks on the page and the surface
  // in both modes: plum, teal, orange, blue, rose, olive.
  data1: ["#7a4fa0", "#c8a9ff"], data2: ["#1f8577", "#5fcfbf"], data3: ["#c96a12", "#f5b83d"],
  data4: ["#3d6fc2", "#8fb2ff"], data5: ["#c0456c", "#f58fae"], data6: ["#5e7d22", "#b3d46a"],

  // App-only families with no Astryx slot, carried over unchanged from the old tokens.
  // Pipeline status dots (vivid, to read at 9px) and the running and failed status chips.
  statusOk: ["#22c55e", "#3ecf74"], statusWarn: ["#f59e0b", "#e6a53c"],
  statusRunning: ["#3b82f6", "#5b93f5"], statusFailed: ["#ef4444", "#f0665f"],
  statusStale: ["#9aa3b0", "#808b9d"],
  statusRunningBg: ["#eaf1fc", "rgba(91,147,245,.16)"], statusRunningText: ["#2f5cc0", "#8fb2f5"],
  statusFailedBg: ["#fdecf1", "rgba(224,96,126,.16)"], statusFailedText: ["#b23a5b", "#ec89a4"],
  // Company badge tiles: opaque, white initials, the same in both modes. Each is dark enough for the initials as
  // small text (4.5:1 with logoInk; lib/theme/contrast.test.ts holds every one to it). Ten of the sixteen were
  // darkened for that, hue kept (Task M fix round 1, D4).
  logo1: ["#3f6695", "#3f6695"], logo2: ["#487e73", "#487e73"], logo3: ["#8669a0", "#8669a0"],
  logo4: ["#a6643e", "#a6643e"], logo5: ["#4a7a52", "#4a7a52"], logo6: ["#8f7032", "#8f7032"],
  logo7: ["#5c7799", "#5c7799"], logo8: ["#9a5b6e", "#9a5b6e"], logo9: ["#586b8c", "#586b8c"],
  logo10: ["#547e5e", "#547e5e"], logo11: ["#9b6a4a", "#9b6a4a"], logo12: ["#597896", "#597896"],
  logo13: ["#80744c", "#80744c"], logo14: ["#7a6aa0", "#7a6aa0"], logo15: ["#487e7b", "#487e7b"],
  logo16: ["#a05f5f", "#a05f5f"],
  // The initials on a company badge tile (the old --text-on-accent, white in both modes).
  logoInk: ["#ffffff", "#ffffff"],
} as const satisfies Record<string, readonly [string, string]>;

export type PaletteKey = keyof typeof palette;
