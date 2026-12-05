"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Panel";
import { pinTile } from "@/components/agent/blocks/MetricChartBlock";
import { metricValue } from "@/components/agent/blocks/metricLabels";
import type { BlockRows, OnIntent } from "@/components/agent/blocks/types";
import type { GatheredData } from "@/lib/agent/gathered";
import type { ReactiveSection, ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import { CHART_FAILED } from "./liveStates";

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

const STAGE_BAR_CLASS: Record<ApplicationStage, string> = {
  preparing: "rf-native-funnel__seg--preparing",
  ready: "rf-native-funnel__seg--ready",
  applied: "rf-native-funnel__seg--applied",
  interviewing: "rf-native-funnel__seg--interviewing",
  offer: "rf-native-funnel__seg--offer",
  closed: "rf-native-funnel__seg--closed",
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
    <section className="rf-native-section rf-native-funnel" aria-label="Search funnel diagnostic">
      <div className="rf-native-funnel__kpis">
        {stageFailed && <p className="rf-native-empty">{CHART_FAILED}</p>}
        {!stageFailed && activeStages.map((stage) => {
          const count = counts.get(stage) ?? 0;
          const selected = activeStage === stage;
          return (
            <Button
              key={stage}
              variant={selected ? "primary" : "outline"}
              size="sm"
              className="rf-native-funnel__kpi"
              aria-pressed={selected}
              onClick={() => onStateChange({ activeStage: selected ? "all" : stage })}
            >
              <span className="rf-native-funnel__kpi-label">
                <span className={`rf-native-funnel__dot rf-native-funnel__dot--${stage}`} aria-hidden="true" />
                <span>{STAGE_LABELS[stage]}</span>
              </span>
              <span className="rf-native-funnel__kpi-val">{count}</span>
            </Button>
          );
        })}
        {responseMetric && (
          <div className="rf-native-funnel__rate">
            <span className="rf-native-funnel__kpi-label">Response rate</span>
            {responseFailed ? (
              <span className="rf-native-empty">{CHART_FAILED}</span>
            ) : (
              <span className="rf-native-funnel__kpi-val">{metricValue(responseMetric)}</span>
            )}
          </div>
        )}
        {trendMetric && (
          <div className="rf-native-funnel__rate">
            <span className="rf-native-funnel__kpi-label">Recent activity</span>
            {trendFailed ? (
              <span className="rf-native-empty">{CHART_FAILED}</span>
            ) : (
              <span className="rf-native-funnel__kpi-val">{metricValue(trendMetric)}</span>
            )}
          </div>
        )}
      </div>

      {!stageFailed && totalCount > 0 && (
        <div className="rf-native-funnel__bar" role="img" aria-label={`Pipeline distribution across ${totalCount} applications`}>
          {activeStages.map((stage) => {
            const count = counts.get(stage) ?? 0;
            if (count === 0) return null;
            const pct = Math.max(4, Math.round((count / totalCount) * 100));
            return (
              <span
                key={stage}
                className={`rf-native-funnel__seg ${STAGE_BAR_CLASS[stage]}`}
                data-ui-contract-geometry="data-viz"
                style={{ width: `${pct}%` }}
                title={`${STAGE_LABELS[stage]}: ${count}`}
              />
            );
          })}
        </div>
      )}

      {activeStage !== "all" && (
        <div className="rf-native-funnel__filterbar">
          <span className="rf-native-funnel__filter-label">
            Filtered: {STAGE_LABELS[activeStage as ApplicationStage] ?? activeStage} ({visibleApps.length})
          </span>
          <Button variant="ghost" size="sm" onClick={() => onStateChange({ activeStage: "all" })}>
            Clear
          </Button>
        </div>
      )}

      {visibleApps.length > 0 ? (
        <ul className="rf-native-funnel__list">
          {visibleApps.slice(0, 10).map((app) => {
            const days = daysSince(app.updatedAt, nowMs);
            const stale = app.stage === "applied" && days >= STALE_DAYS;
            return (
              <li key={app.jobId} className="rf-native-funnel__row">
                <div className="rf-native-funnel__row-main">
                  <span className="rf-native-funnel__row-title">{`${app.job.title} · ${app.job.company}`}</span>
                  <div className="rf-native-funnel__row-meta">
                    <Badge tone={stale ? "warning" : "neutral"}>{STAGE_LABELS[app.stage]}</Badge>
                    <span>{stale ? `${days}d without reply` : `Updated ${days}d ago`}</span>
                  </div>
                </div>
                <Button variant="ghost" size="sm" onClick={() => onIntent({ name: "open", target: "applications" })}>
                  Open tracker
                </Button>
              </li>
            );
          })}
        </ul>
      ) : activeStage !== "all" ? (
        <p className="rf-native-empty">{`No tracked applications currently in ${STAGE_LABELS[activeStage as ApplicationStage] ?? activeStage}.`}</p>
      ) : null}

      <div className="rf-native-funnel__footer">
        {section.takeaway && <p className="rf-native-verdict">{section.takeaway}</p>}
        {stageMetric && !stageFailed && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onIntent({ name: "analytics.pin", tile: pinTile(stageMetric.spec, "bar", "Applications by stage") })}
          >
            Pin to Analytics
          </Button>
        )}
      </div>
    </section>
  );
}
