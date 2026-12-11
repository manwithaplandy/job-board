"use client";

import { useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { CHART_COLOR } from "@/components/analytics/chartColors";
import { pinTile } from "@/components/agent/blocks/MetricChartBlock";
import { metricValue } from "@/components/agent/blocks/metricLabels";
import { pressedMark } from "@/components/agent/blocks/shared";
import type { BlockRows, OnIntent } from "@/components/agent/blocks/types";
import type { GatheredData } from "@/lib/agent/gathered";
import type { ReactiveSection, ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import { CHART_FAILED } from "./liveStates";
import { NativeEmpty, NativeSection, NativeVerdict } from "./NativeParts";

const STAGES = ["preparing", "ready", "applied", "interviewing", "offer", "closed"] as const;

type ApplicationStage = (typeof STAGES)[number];

type FunnelDiagnostic = Extract<ReactiveSection, { type: "FunnelDiagnostic" }>;

const STAGE_LABELS: Record<ApplicationStage, string> = {
  preparing: "Preparing",
  ready: "Ready",
  applied: "Applied",
  interviewing: "Interviewing",
  offer: "Offer",
  closed: "Closed",
};

/** Each stage's data colour (the theme's categorical series, as before: amber, amber, stage, violet, good, muted). */
const STAGE_COLOR: Record<ApplicationStage, string> = {
  preparing: CHART_COLOR.amber,
  ready: CHART_COLOR.amber,
  applied: CHART_COLOR.stage,
  interviewing: CHART_COLOR.violet,
  offer: CHART_COLOR.good,
  closed: CHART_COLOR.muted,
};

const STALE_DAYS = 10;

function daysSince(iso: string, nowMs: number): number {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.floor((nowMs - t) / 86_400_000));
}

export function FunnelDiagnosticSection({
  section,
  gathered,
  rows,
  state,
  onStateChange,
  onIntent,
}: {
  section: FunnelDiagnostic;
  gathered: GatheredData;
  rows: BlockRows;
  state: ReactiveSurfaceState;
  onStateChange: (patch: Partial<ReactiveSurfaceState>) => void;
  onIntent: OnIntent;
}) {
  const [mountNow] = useState(() => Date.now());
  const stageMetric = section.stageMetricRef !== undefined ? gathered.metrics[section.stageMetricRef] : undefined;
  const responseMetric = section.responseRateMetricRef !== undefined ? gathered.metrics[section.responseRateMetricRef] : undefined;
  const trendMetric = section.trendMetricRef !== undefined ? gathered.metrics[section.trendMetricRef] : undefined;
  // A failed slot holds a placeholder result, so only metricErrors tells it from an empty one.
  const failed = (ref: number | undefined) => ref !== undefined && (rows.metricErrors?.includes(ref) ?? false);
  const stageFailed = failed(section.stageMetricRef);
  const responseFailed = failed(section.responseRateMetricRef);
  const trendFailed = failed(section.trendMetricRef);
  const nowMs = rows.now ? Date.parse(rows.now) : mountNow;

  const counts = new Map<ApplicationStage, number>();
  for (const s of STAGES) counts.set(s, 0);
  if (stageMetric && !stageFailed && stageMetric.kind === "rows") {
    for (const r of stageMetric.rows) {
      const k = String(r[0] ?? "").toLowerCase() as ApplicationStage;
      const v = Number(r[1]);
      if (counts.has(k) && Number.isFinite(v)) counts.set(k, v);
    }
  } else {
    for (const a of gathered.applications) {
      counts.set(a.stage, (counts.get(a.stage) ?? 0) + 1);
    }
  }

  const activeStages = STAGES.filter((s) => (counts.get(s) ?? 0) > 0 || s === "applied" || s === "interviewing" || s === "offer");
  const totalCount = [...counts.values()].reduce((acc, n) => acc + n, 0);
  // With the stage tiles gone there is no way to clear a stage filter, so a failed stage metric ignores it.
  const activeStage = stageFailed ? "all" : (state.activeStage ?? "all");

  const visibleApps = gathered.applications.filter((a) => activeStage === "all" || a.stage === activeStage);

  return (
    <NativeSection label="Search funnel diagnostic">
      <div className="native-funnel__kpis">
        {stageFailed && <NativeEmpty>{CHART_FAILED}</NativeEmpty>}
        {!stageFailed && activeStages.map((stage) => {
          const count = counts.get(stage) ?? 0;
          const selected = activeStage === stage;
          return (
            <Button
              key={stage}
              variant="secondary"
              size="sm"
              className="native-funnel__kpi"
              label={`${STAGE_LABELS[stage]} ${count}`}
              icon={pressedMark(selected)}
              aria-pressed={selected}
              onClick={() => onStateChange({ activeStage: selected ? "all" : stage })}
            >
              <VStack as="span" gap={0.5} align="start">
                <HStack as="span" gap={1.5} vAlign="center">
                  <span className="native-funnel__dot" data-ui-contract-geometry="data-viz" style={{ background: STAGE_COLOR[stage] }} aria-hidden="true" />
                  <Text type="supporting" weight="semibold" color="inherit">{STAGE_LABELS[stage]}</Text>
                </HStack>
                {/* A space in the text between the stage and its count: the visible label is the button's name,
                    "Applied 5", word for word (the column draws no text of its own). */}
                {" "}
                <span className="native-funnel__val">{count}</span>
              </VStack>
            </Button>
          );
        })}
        {responseMetric && (
          <div className="native-funnel__rate" role="group" aria-label="Response rate">
            <Text type="supporting" weight="semibold" color="secondary">Response rate</Text>
            {responseFailed ? <NativeEmpty>{CHART_FAILED}</NativeEmpty> : <span className="native-funnel__val">{metricValue(responseMetric)}</span>}
          </div>
        )}
        {trendMetric && (
          <div className="native-funnel__rate" role="group" aria-label="Recent activity">
            <Text type="supporting" weight="semibold" color="secondary">Recent activity</Text>
            {trendFailed ? <NativeEmpty>{CHART_FAILED}</NativeEmpty> : <span className="native-funnel__val">{metricValue(trendMetric)}</span>}
          </div>
        )}
      </div>

      {!stageFailed && totalCount > 0 && (
        <div className="native-funnel__bar" role="img" aria-label={`Pipeline distribution across ${totalCount} applications`}>
          {activeStages.map((stage) => {
            const count = counts.get(stage) ?? 0;
            if (count === 0) return null;
            const pct = Math.max(4, Math.round((count / totalCount) * 100));
            return (
              <span
                key={stage}
                className="native-funnel__seg"
                data-ui-contract-geometry="data-viz"
                style={{ width: `${pct}%`, background: STAGE_COLOR[stage] }}
                title={`${STAGE_LABELS[stage]}: ${count}`}
              />
            );
          })}
        </div>
      )}

      {activeStage !== "all" && (
        <HStack gap={2} vAlign="center" className="native-funnel__filterbar">
          <Text type="supporting" weight="semibold" color="accent">
            Filtered: {STAGE_LABELS[activeStage as ApplicationStage] ?? activeStage} ({visibleApps.length})
          </Text>
          <Button variant="ghost" size="sm" label="Clear" onClick={() => onStateChange({ activeStage: "all" })} />
        </HStack>
      )}

      {visibleApps.length > 0 ? (
        <ul className="native-funnel__list">
          {visibleApps.slice(0, 10).map((app) => {
            const days = daysSince(app.updatedAt, nowMs);
            const stale = app.stage === "applied" && days >= STALE_DAYS;
            return (
              <HStack as="li" key={app.jobId} gap={2} wrap="wrap" justify="between" vAlign="center" className="native-funnel__row">
                <VStack gap={1} className="native-plain-text">
                  <Text weight="semibold">{`${app.job.title} · ${app.job.company}`}</Text>
                  <HStack gap={2} wrap="wrap" vAlign="center">
                    <Badge variant={stale ? "warning" : "neutral"} label={STAGE_LABELS[app.stage]} />
                    <Text type="supporting" color="secondary">{stale ? `${days}d without reply` : `Updated ${days}d ago`}</Text>
                  </HStack>
                </VStack>
                <Button variant="ghost" size="sm" label="Open tracker" onClick={() => onIntent({ name: "open", target: "applications" })} />
              </HStack>
            );
          })}
        </ul>
      ) : activeStage !== "all" ? (
        <NativeEmpty>{`No tracked applications currently in ${STAGE_LABELS[activeStage as ApplicationStage] ?? activeStage}.`}</NativeEmpty>
      ) : null}

      <HStack gap={2} wrap="wrap" justify="between" vAlign="center">
        {section.takeaway && <NativeVerdict>{section.takeaway}</NativeVerdict>}
        {stageMetric && !stageFailed && (
          <Button
            variant="secondary"
            size="sm"
            label="Pin to Analytics"
            onClick={() => onIntent({ name: "analytics.pin", tile: pinTile(stageMetric.spec, "bar", "Applications by stage") })}
          />
        )}
      </HStack>
    </NativeSection>
  );
}
