"use client";

import {
  ResponsiveContainer, BarChart, Bar, LineChart, Line,
  XAxis, YAxis, Tooltip, Legend, CartesianGrid, ReferenceLine,
} from "recharts";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import type { Bar as BarDatum } from "@/lib/metrics";
import { EmptyState } from "@/components/ui/SystemStates";
import { CHART_COLOR } from "@/components/analytics/chartColors";
import "./analytics-layout.css";

export interface SeriesDef { key: string; name: string; color: string }
export interface RefLine { y: number; label: string }

// Axis text, grid and axis line come from the theme's tokens, so they follow light and dark.
const AXIS = { fontSize: 11, fill: "var(--color-text-secondary)" } as const;
const GRID_STROKE = "var(--color-border)";
// recharts draws the hovered band (bars) or the hovered x position (lines) in its own #ccc: the theme's muted
// surface and border instead.
const BAR_CURSOR = { fill: "var(--color-background-muted)", stroke: "none" } as const;
const LINE_CURSOR = { stroke: "var(--color-border)" } as const;
const TOOLTIP_STYLE = { fontSize: 12, borderRadius: 10, border: "1px solid var(--color-border)", background: "var(--color-background-card)" } as const;
const TOOLTIP_TEXT = { color: "var(--color-text-primary)" } as const;

// Compact Y-axis ticks: 120000 → "120K", 28000 → "28K" — keeps the axis narrow and
// readable instead of showing raw "120000" (audit R5-P2). Small values pass through
// unchanged; tooltips still show the full locale-formatted number.
const COMPACT_NUM = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const compactTick = (v: number): string =>
  Number.isFinite(v) && Math.abs(v) >= 1000 ? COMPACT_NUM.format(v) : String(v);

// Render ISO date ticks (e.g. "2026-06-05") as "M/D"; leave non-date categories
// (SimpleBarCard's string labels) untouched.
function formatDateTick(value: string | number): string {
  const s = String(value);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? `${Number(m[2])}/${Number(m[3])}` : s;
}

function Head({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <VStack gap={1} paddingBlockEnd={3}>
      <Text as="div" weight="bold">{title}</Text>
      {subtitle && <Text as="div" type="supporting">{subtitle}</Text>}
    </VStack>
  );
}

function ChartCard(
  { title, subtitle, children, alignStart = false }:
  { title: string; subtitle?: string; children: React.ReactNode; alignStart?: boolean },
) {
  return (
    <Card padding={4} className={alignStart ? "analytics-card analytics-card--start" : "analytics-card"}>
      <Head title={title} subtitle={subtitle} />
      {children}
    </Card>
  );
}

// recharts 3 sorts the built-in Legend payload alphabetically, which desyncs the
// legend order from the series-definition order (title says "found vs closed" but
// legend read "Closed, New"). Render our own legend straight from the bars/lines
// array so swatch order always matches the code and the chart title (audit F15/R2-4).
function LegendList({ items }: { items: SeriesDef[] }) {
  return (
    <HStack as="ul" gap={3} justify="center" wrap="wrap" className="analytics-legend">
      {items.map((it) => (
        <HStack as="li" key={it.key} gap={1.5} align="center">
          <span aria-hidden="true" className="analytics-legend__swatch" style={{ background: it.color }} />
          <Text type="supporting">{it.name}</Text>
        </HStack>
      ))}
    </HStack>
  );
}

// A dot renderer that only marks ISOLATED non-null points (both neighbors missing).
// Dense lines stay clean, but a series with a single run in the window (common for
// the weekly Company Discovery pipeline) renders as a visible dot instead of an
// invisible zero-length segment (audit R2-2).
function makeIsolatedDot(
  data: Array<Record<string, string | number | null>>, key: string, color: string,
) {
  const IsolatedDot = (props: { cx?: number; cy?: number; index?: number }) => {
    const { cx, cy } = props;
    const i = props.index ?? -1;
    const val = i >= 0 ? data[i]?.[key] : null;
    if (typeof cx !== "number" || typeof cy !== "number" || val == null) return <g key={`dot-${i}`} />;
    const prev = i > 0 ? data[i - 1]?.[key] : null;
    const next = i < data.length - 1 ? data[i + 1]?.[key] : null;
    if (prev != null || next != null) return <g key={`dot-${i}`} />;
    return <circle key={`dot-${i}`} cx={cx} cy={cy} r={3} fill={color} stroke="var(--color-background-card)" strokeWidth={1} />;
  };
  // Named + displayName so the recharts `dot` render-prop isn't an anonymous
  // component (react/display-name, enforced as error on main).
  IsolatedDot.displayName = "IsolatedDot";
  return IsolatedDot;
}

function refLineNode(refLine?: RefLine) {
  if (!refLine) return null;
  return (
    <ReferenceLine
      y={refLine.y}
      stroke={CHART_COLOR.amber}
      strokeDasharray="4 4"
      label={{ value: refLine.label, position: "insideTopRight", fontSize: 10, fill: "var(--color-text-warning)" }}
    />
  );
}

export function BarsCard(
  { title, subtitle, data, xKey, bars, empty = "No data yet.", refLine, valueFormatter, allTicks = false, weekly = false }:
  {
    title: string; subtitle?: string;
    data: Array<Record<string, string | number | null>>; xKey: string; bars: SeriesDef[];
    empty?: string; refLine?: RefLine; valueFormatter?: (v: number) => string; allTicks?: boolean; weekly?: boolean;
  },
) {
  if (data.length === 0) return <ChartCard title={title} subtitle={subtitle}><EmptyState compact title={empty} /></ChartCard>;
  return (
    <ChartCard title={title} subtitle={subtitle}>
      <div role="img" aria-label={`${title} — bar chart`} data-ui-visual="data-viz">
        <ResponsiveContainer width="100%" height={240}>
          <BarChart data={data} margin={{ top: 4, right: 8, bottom: 4, left: -12 }}>
            <CartesianGrid stroke={GRID_STROKE} vertical={false} />
            {/* type="category" is explicit on purpose: recharts 3 dropped XAxis defaultProps, so the
                implicit category/band scale the bar-positioning path relied on is no longer applied —
                without it, weekly/90-day series (mostly-zero buckets) render bars on a wrong band scale
                (spike lands ~a month early). See lib/trend.test.ts for the (correct) binning it feeds.
                allTicks angles the labels (−30°) so adjacent ordinal ranges ("0-9","10-19") don't touch. */}
            <XAxis
              dataKey={xKey} type="category"
              tick={allTicks ? { ...AXIS, fontSize: 10 } : AXIS}
              interval={allTicks ? 0 : undefined}
              angle={allTicks ? -30 : undefined}
              textAnchor={allTicks ? "end" : undefined}
              height={allTicks ? 48 : undefined}
              tickLine={false} axisLine={{ stroke: GRID_STROKE }} tickFormatter={formatDateTick}
            />
            <YAxis
              tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false}
              tickFormatter={valueFormatter ? (v: number) => valueFormatter(v) : compactTick}
            />
            <Tooltip
              cursor={BAR_CURSOR}
              contentStyle={TOOLTIP_STYLE}
              labelStyle={TOOLTIP_TEXT}
              itemStyle={TOOLTIP_TEXT}
              labelFormatter={(label) => (weekly ? "Week of " : "") + formatDateTick(label as string | number)}
              itemSorter={(item) => bars.findIndex((b) => b.key === item.dataKey)}
              // Locale-format the raw value so tooltips read "10,608" like every other
              // number on the page, not "10608" (audit R4-P2).
              formatter={valueFormatter ? (v) => valueFormatter(Number(v)) : (v) => Number(v).toLocaleString()}
            />
            {bars.length > 1 && <Legend content={() => <LegendList items={bars} />} />}
            {refLineNode(refLine)}
            {/* isAnimationActive={false}: without it, toggling Daily→Weekly leaves bars on the
                previous data array's band scale (the final interpolation frame between arrays of
                different lengths) until a hover forces a re-render — misattributing the backfill
                spike to the wrong week (audit R3-2). */}
            {bars.map((b) => <Bar key={b.key} dataKey={b.key} name={b.name} fill={b.color} radius={[3, 3, 0, 0]} isAnimationActive={false} />)}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

export function LinesCard(
  { title, subtitle, data, xKey, lines, percent = false, empty = "No data yet.", refLine, valueFormatter, weekly = false }:
  {
    title: string; subtitle?: string;
    data: Array<Record<string, string | number | null>>; xKey: string; lines: SeriesDef[];
    percent?: boolean; empty?: string; refLine?: RefLine; valueFormatter?: (v: number) => string; weekly?: boolean;
  },
) {
  if (data.length === 0) return <ChartCard title={title} subtitle={subtitle}><EmptyState compact title={empty} /></ChartCard>;
  const yTickFmt = percent
    ? (v: number) => `${Math.round(v * 100)}%`
    : valueFormatter
      ? (v: number) => valueFormatter(v)
      : compactTick;
  const tipFmt = percent
    ? (v: unknown) => `${Math.round(Number(v) * 100)}%`
    : valueFormatter
      ? (v: unknown) => valueFormatter(Number(v))
      // Locale-format the raw value so tooltips match the rest of the page (audit R4-P2).
      : (v: unknown) => Number(v).toLocaleString();
  return (
    <ChartCard title={title} subtitle={subtitle}>
      <div role="img" aria-label={`${title} — line chart`} data-ui-visual="data-viz">
        <ResponsiveContainer width="100%" height={240}>
          <LineChart data={data} margin={{ top: 4, right: 8, bottom: 4, left: -12 }}>
            <CartesianGrid stroke={GRID_STROKE} vertical={false} />
            <XAxis dataKey={xKey} type="category" tick={AXIS} tickLine={false} axisLine={{ stroke: GRID_STROKE }} tickFormatter={formatDateTick} />
            <YAxis
              tick={AXIS} tickLine={false} axisLine={false}
              domain={percent ? [0, 1] : undefined}
              tickFormatter={yTickFmt}
            />
            <Tooltip
              cursor={LINE_CURSOR}
              contentStyle={TOOLTIP_STYLE}
              labelStyle={TOOLTIP_TEXT}
              itemStyle={TOOLTIP_TEXT}
              labelFormatter={(label) => (weekly ? "Week of " : "") + formatDateTick(label as string | number)}
              itemSorter={(item) => lines.findIndex((l) => l.key === item.dataKey)}
              formatter={tipFmt}
            />
            {lines.length > 1 && <Legend content={() => <LegendList items={lines} />} />}
            {refLineNode(refLine)}
            {lines.map((l) => (
              <Line key={l.key} type="monotone" dataKey={l.key} name={l.name} stroke={l.color}
                    dot={makeIsolatedDot(data, l.key, l.color)} activeDot={{ r: 4, stroke: "var(--color-background-card)" }} strokeWidth={2}
                    connectNulls={false} isAnimationActive={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

// A compact "benign zero" card — keeps the metric discoverable while reclaiming the
// ~240px a full chart of pure zeros would waste (audit F7).
export function StateCard({ title, subtitle, note }: { title: string; subtitle?: string; note: string }) {
  return (
    // alignStart keeps a benign-zero card at its own content height instead
    // of stretching to a neighbouring 240px chart's row height (audit P2).
    <ChartCard title={title} subtitle={subtitle} alignStart>
      <HStack gap={2} align="center" className="analytics-state-note">
        <span aria-hidden="true" className="analytics-state-note__dot" />
        <Text weight="semibold" color="inherit">{note}</Text>
      </HStack>
    </ChartCard>
  );
}

// Horizontal HTML bar list for top-N categorical breakdowns — every label stays
// legible (recharts vertical bars drop every other tick on 10-item lists). Same
// row pattern as the funnel. (audit F8)
export function HBarCard(
  { title, subtitle, data, color = CHART_COLOR.stage, empty = "No data yet." }:
  { title: string; subtitle?: string; data: Array<BarDatum & { title?: string }>; color?: string; empty?: string },
) {
  if (data.length === 0) return <ChartCard title={title} subtitle={subtitle}><EmptyState compact title={empty} /></ChartCard>;
  const max = Math.max(1, ...data.map((d) => d.count));
  return (
    <ChartCard title={title} subtitle={subtitle}>
      <VStack gap={2} role="img" aria-label={`${title} — ranked bar list`} data-ui-visual="data-viz" data-ui-contract-geometry-scope="ranked bar data geometry">
        {data.map((d, i) => (
          <HStack key={`${d.label}-${i}`} gap={3} align="center">
            <div title={d.title ?? d.label} className="analytics-hbar__label">
              <Text type="supporting" color="secondary">{d.label}</Text>
            </div>
            <div className="analytics-bar-track">
              <div className="analytics-bar-fill" style={{ width: `${Math.round((d.count / max) * 100)}%`, background: color, minWidth: d.count > 0 ? "2px" : 0 }} />
            </div>
            <div className="analytics-hbar__count">
              <Text weight="bold">{d.count.toLocaleString()}</Text>
            </div>
          </HStack>
        ))}
      </VStack>
    </ChartCard>
  );
}

export function SimpleBarCard(
  { title, subtitle, data, color = CHART_COLOR.stage, empty = "No data yet.", allTicks = false }:
  { title: string; subtitle?: string; data: BarDatum[]; color?: string; empty?: string; allTicks?: boolean },
) {
  return <BarsCard title={title} subtitle={subtitle} data={data as unknown as Array<Record<string, string | number | null>>}
                   xKey="label" bars={[{ key: "count", name: "Count", color }]} empty={empty} allTicks={allTicks} />;
}

export function SimpleTableCard(
  { title, subtitle, data, empty = "No data yet." }:
  { title: string; subtitle?: string; data: BarDatum[]; empty?: string },
) {
  if (data.length === 0) return <ChartCard title={title} subtitle={subtitle}><EmptyState compact title={empty} /></ChartCard>;
  return (
    <ChartCard title={title} subtitle={subtitle}>
      <VStack gap={0}>
        {data.map((row, i) => (
          <div key={`${row.label}-${i}`}>
            {i > 0 && <Divider />}
            <HStack justify="between" gap={3} paddingBlock={1.5}>
              <span title={row.label} className="analytics-clamp">
                <Text color="secondary">{row.label}</Text>
              </span>
              <Text weight="bold">{row.count.toLocaleString()}</Text>
            </HStack>
          </div>
        ))}
      </VStack>
    </ChartCard>
  );
}
