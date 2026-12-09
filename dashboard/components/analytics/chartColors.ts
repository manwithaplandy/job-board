// The dashboard's six data colours, from the theme's categorical palette (themes/sunny/palette.ts,
// data1 to data6). The names are the old chart tokens' (stage, good, bad, amber, muted, violet), kept so a
// series reads the same in the code; the values are the palette's, in light and in dark. Six series, six colours.
export const CHART_COLOR = {
  stage: "var(--color-data-categorical-blue)",
  good: "var(--color-data-categorical-teal)",
  bad: "var(--color-data-categorical-pink)",
  amber: "var(--color-data-categorical-orange)",
  muted: "var(--color-data-categorical-green)",
  violet: "var(--color-data-categorical-purple)",
} as const;

export type ChartTone = keyof typeof CHART_COLOR;
