"use client";

import { Button } from "@astryxdesign/core/Button";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { CHART_COLOR } from "@/components/analytics/chartColors";
import { BarsCard, HBarCard, LinesCard, SimpleTableCard } from "@/components/analytics/Chart";
import type { GatheredData } from "@/lib/agent/gathered";
import type { V1Block } from "@/lib/agent/surfaces/v1/blocks";
import type { TileSpec } from "@/lib/workspaces/analyticsTiles";
import type { MetricResult, MetricSpec } from "@/lib/workspaces/types";
import { METRIC_GONE_TEXT, METRIC_LABELS, WINDOW_LABELS, countLabel, metricValue } from "./metricLabels";
import { CHART_FAILED } from "@/components/agent/native/liveStates";
import { BlockActions, BlockFrame, BlockNote } from "./shared";
import type { BlockRows, OnIntent } from "./types";

type MetricChart = Extract<V1Block, { type: "MetricChart" }>;
type Viz = MetricChart["viz"];

const SERIES_COLOR = CHART_COLOR.stage;

/** FNV-1a, base 36: a short, stable tile id for the same metric drawn the same way. */
function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/**
 * The analytics tile a "Pin to Analytics" press asks for: the metric request exactly as
 * the turn read it, the block's viz and title. The id depends only on the metric and the
 * viz, so pinning the same chart twice is caught by the analytics.pin handler.
 */
export function pinTile(spec: MetricSpec, viz: Viz, title: string): TileSpec {
  const key = JSON.stringify([spec.metric, spec.groupBy ?? null, spec.filter?.stage ?? null, spec.window, viz]);
  return {
    id: `chart-${shortHash(key)}`,
    metric: spec.metric,
    ...(spec.groupBy === undefined ? {} : { groupBy: spec.groupBy }),
    ...(spec.filter === undefined ? {} : { filter: spec.filter }),
    window: spec.window,
    viz,
    size: viz === "stat" ? "small" : "medium",
    title,
  };
}

function rowBars(m: Extract<MetricResult, { kind: "rows" }>) {
  return m.rows
    .map((r) => ({ label: String(r[0] ?? ""), count: Number(r[1]) }))
    .filter((d) => d.label !== "" && Number.isFinite(d.count));
}

/**
 * The chart for one metric, drawn with the analytics page's own cards. Also drawn by the
 * variant 2 tree's Chart node (components/agent/tree/nodes.tsx).
 */
export function MetricVisual({ m, viz, title, subtitle }: { m: MetricResult; viz: Viz; title: string; subtitle: string }) {
  if (m.kind === "value" || viz === "stat") {
    return (
      <VStack gap={1}>
        <Text as="p" weight="semibold" className="agent-block-wrap">
          {title}
        </Text>
        <Text as="p" className="agent-block-figure">
          {metricValue(m)}
        </Text>
        <BlockNote>{subtitle}</BlockNote>
      </VStack>
    );
  }
  if (m.kind === "series") {
    const data = m.points.map((p) => ({ x: p.x, y: p.y }));
    const series = [{ key: "y", name: METRIC_LABELS[m.spec.metric], color: SERIES_COLOR }];
    const weekly = m.spec.groupBy === "week";
    if (viz === "line" || viz === "sparkline") return <LinesCard title={title} subtitle={subtitle} data={data} xKey="x" lines={series} weekly={weekly} />;
    return <BarsCard title={title} subtitle={subtitle} data={data} xKey="x" bars={series} weekly={weekly} />;
  }
  const bars = rowBars(m);
  if (viz === "table" || viz === "list") return <SimpleTableCard title={title} subtitle={subtitle} data={bars} />;
  return <HBarCard title={title} subtitle={subtitle} data={bars} />;
}

/**
 * One chart of a metric the turn read (spec 5(d)), by index into gathered.metrics. The
 * agent picks the viz (validated against the metric's kind) and writes the title, which
 * renders as plain text; the subtitle and its count line are fixed (metricLabels). "Pin to Analytics" emits
 * analytics.pin with the tile.
 */
export function MetricChartBlock({ block, gathered, rows, onIntent }: { block: MetricChart; gathered: GatheredData; rows: BlockRows; onIntent: OnIntent }) {
  // A failed slot holds a placeholder, so only metricErrors says it failed: no chart, no Pin.
  if (rows.metricErrors?.includes(block.metricRef)) {
    return (
      <BlockFrame title="Chart">
        <BlockNote>{CHART_FAILED}</BlockNote>
      </BlockFrame>
    );
  }
  const m = gathered.metrics[block.metricRef];
  if (!m) {
    return (
      <BlockFrame title="Chart">
        <BlockNote>{METRIC_GONE_TEXT}</BlockNote>
      </BlockFrame>
    );
  }
  const counted = countLabel(m);
  const subtitle = [METRIC_LABELS[m.spec.metric], WINDOW_LABELS[m.spec.window], counted].filter(Boolean).join(" · ");
  return (
    <section aria-label={block.title}>
      <VStack gap={3}>
        <div className="agent-block-visual" data-ui-visual="data-viz">
          <MetricVisual m={m} viz={block.viz} title={block.title} subtitle={subtitle} />
        </div>
        <BlockActions>
          <Button variant="secondary" label="Pin to Analytics" onClick={() => onIntent({ name: "analytics.pin", tile: pinTile(m.spec, block.viz, block.title) })} />
        </BlockActions>
      </VStack>
    </section>
  );
}
