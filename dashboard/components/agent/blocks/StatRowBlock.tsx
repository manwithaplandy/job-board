import type { GatheredData } from "@/lib/agent/gathered";
import type { V1Block } from "@/lib/agent/surfaces/v1/blocks";
import { METRIC_GONE_TEXT, METRIC_LABELS, WINDOW_LABELS, countLabel, metricValue } from "./metricLabels";
import { CHART_FAILED } from "@/components/agent/native/liveStates";
import { Text } from "@astryxdesign/core/Text";
import { BlockFrame } from "./shared";
import type { BlockRows } from "./types";

type StatRow = Extract<V1Block, { type: "StatRow" }>;

/**
 * Up to four headline figures (spec 5(d)), each a metric the turn read, by index into
 * gathered.metrics. Labels are fixed per metric. A rate shows "n = X", its denominator;
 * any other count is named for what it counts ("from 14 stage moves"), and a metric with
 * no single figure says so rather than showing its count as the figure. A rate with too
 * few records reads "Not enough data yet".
 */
export function StatRowBlock({ block, gathered, rows }: { block: StatRow; gathered: GatheredData; rows: BlockRows }) {
  return (
    <BlockFrame title="At a glance">
      <dl className="agent-block-stats">
        {block.metricRefs.map((ref, i) => {
          const m = gathered.metrics[ref];
          if (rows.metricErrors?.includes(ref)) {
            return (
              <div key={i}>
                <dt>
                  <Text type="supporting" color="secondary" weight="semibold">
                    Figure unavailable
                  </Text>
                </dt>
                <dd className="agent-block-meta">{CHART_FAILED}</dd>
              </div>
            );
          }
          if (!m) {
            return (
              <div key={i}>
                <dt>
                  <Text type="supporting" color="secondary" weight="semibold">
                    Figure unavailable
                  </Text>
                </dt>
                <dd className="agent-block-meta">{METRIC_GONE_TEXT}</dd>
              </div>
            );
          }
          const counted = countLabel(m);
          return (
            <div key={i}>
              <dt>
                <Text type="supporting" color="secondary" weight="semibold" className="agent-block-wrap">
                  {METRIC_LABELS[m.spec.metric]}
                </Text>
              </dt>
              <dd className="agent-block-figure">{metricValue(m)}</dd>
              <dd className="agent-block-meta">{counted ? `${counted} · ${WINDOW_LABELS[m.spec.window]}` : WINDOW_LABELS[m.spec.window]}</dd>
            </div>
          );
        })}
      </dl>
    </BlockFrame>
  );
}
