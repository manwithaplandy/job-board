"use client";

import type { FunnelCounts } from "@/lib/metrics";
import { GLOSSARY } from "@/lib/analyticsLabels";
import { Card } from "@astryxdesign/core/Card";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { InfoTip } from "@/components/analytics/InfoTip";
import { CHART_COLOR } from "@/components/analytics/chartColors";
import "./analytics-layout.css";

type Tone = "stage" | "good" | "bad" | "amber" | "muted";
const TONE_COLOR: Record<Tone, string> = {
  stage: CHART_COLOR.stage, good: CHART_COLOR.good, bad: CHART_COLOR.bad, amber: CHART_COLOR.amber, muted: CHART_COLOR.muted,
};

interface RowSpec {
  label: string;
  value: number;
  tone?: Tone;
  /** base for the "% of X" caption, and (when scaleTo is omitted) the bar length */
  pctBase?: number;
  pctSuffix?: string;
  /** overrides the bar-length denominator when it differs from pctBase */
  scaleTo?: number;
  info?: { term: string; gloss: string };
}

function fmtPct(value: number, base: number): string {
  if (base <= 0) return "";
  const p = (value / base) * 100;
  const s = p < 10 ? p.toFixed(1) : String(Math.round(p));
  return `${s}%`;
}

function Row({ spec, barMax }: { spec: RowSpec; barMax: number }) {
  const tone = spec.tone ?? "stage";
  const frac = barMax > 0 ? spec.value / barMax : 0;
  const caption =
    spec.pctBase != null && spec.pctSuffix
      ? `${fmtPct(spec.value, spec.pctBase)} ${spec.pctSuffix}`
      : "";
  return (
    <div className="analytics-funnel-row" data-ui-contract-geometry-scope="funnel bar data geometry">
      <Text as="div" type="supporting" weight="semibold" className="analytics-funnel-row__label">
        {spec.info ? (
          <InfoTip term={spec.info.term} gloss={spec.info.gloss}>{spec.label}</InfoTip>
        ) : (
          spec.label
        )}
      </Text>
      <div className="analytics-bar-track analytics-bar-track--tall">
        <div
          className="analytics-bar-fill"
          style={{
            width: `${Math.min(100, Math.round(frac * 100))}%`,
            background: TONE_COLOR[tone],
            minWidth: spec.value > 0 ? "3px" : 0,
          }}
        />
      </div>
      <Text as="div" weight="bold" justify="end">{spec.value.toLocaleString()}</Text>
      <Text as="div" type="supporting" justify="end">{caption}</Text>
    </div>
  );
}

function SubHead({ children, info }: { children: React.ReactNode; info?: { term: string; gloss: string } }) {
  return (
    <Text as="div" type="supporting" weight="bold" className="analytics-funnel-subhead">
      {info ? <InfoTip term={info.term} gloss={info.gloss}>{children}</InfoTip> : children}
    </Text>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <VStack gap={2} className="analytics-funnel-panel">
      <Text as="h3" type="large" weight="bold">{title}</Text>
      <VStack gap={2}>{children}</VStack>
    </VStack>
  );
}

export function FunnelSection({ funnel }: { funnel: FunnelCounts }) {
  const { companies: c, jobs: j } = funnel;

  // ── Companies: sequential stages scaled to Tracked ─────────────────────────
  const companyStageMax = Math.max(1, c.tracked);
  const companyStages: RowSpec[] = [
    { label: "Tracked", value: c.tracked, tone: "stage" },
    { label: "Found by discovery", value: c.discovery_sourced, tone: "stage", pctBase: c.tracked, pctSuffix: "of tracked",
      info: { term: GLOSSARY["discovery-sourced"].label, gloss: GLOSSARY["discovery-sourced"].gloss } },
    { label: "Classified", value: c.reviewed, tone: "stage", pctBase: c.discovery_sourced, pctSuffix: "of found" },
  ];
  const companyVerdicts: RowSpec[] = [
    { label: "Included", value: c.include, tone: "good", pctBase: c.reviewed, pctSuffix: "of classified",
      info: { term: GLOSSARY.included.label, gloss: GLOSSARY.included.gloss } },
    { label: "Excluded", value: c.exclude, tone: "bad", pctBase: c.reviewed, pctSuffix: "of classified",
      info: { term: GLOSSARY.excluded.label, gloss: GLOSSARY.excluded.gloss } },
    { label: "Unknown", value: c.unknown, tone: "muted", pctBase: c.reviewed, pctSuffix: "of classified",
      info: { term: GLOSSARY.unknown.label, gloss: GLOSSARY.unknown.gloss } },
  ];
  const companyVerdictMax = Math.max(1, c.include, c.exclude, c.unknown);

  // ── Jobs: sequential stages scaled to Ever seen ────────────────────────────
  const jobStageMax = Math.max(1, j.ever_seen);
  const jobStages: RowSpec[] = [
    { label: "Jobs ever seen", value: j.ever_seen, tone: "stage" },
    { label: "In discovery", value: j.open, tone: "stage", pctBase: j.ever_seen, pctSuffix: "of ever seen" },
    { label: "Reviewed", value: j.reviewed, tone: "stage", pctBase: j.open, pctSuffix: "of discovery" },
  ];
  const jobOutcomes: RowSpec[] = [
    { label: "Gate-rejected", value: j.gate_rejected, tone: "amber", pctBase: j.reviewed, pctSuffix: "of reviewed",
      info: { term: GLOSSARY["gate-rejected"].label, gloss: GLOSSARY["gate-rejected"].gloss } },
    { label: "Approved", value: j.approved, tone: "good", pctBase: j.reviewed, pctSuffix: "of reviewed",
      info: { term: GLOSSARY.approved.label, gloss: GLOSSARY.approved.gloss } },
    { label: "Denied", value: j.denied, tone: "bad", pctBase: j.reviewed, pctSuffix: "of reviewed",
      info: { term: GLOSSARY.denied.label, gloss: GLOSSARY.denied.gloss } },
    { label: "Manually rejected", value: j.manual_rejected, tone: "bad", pctBase: j.reviewed, pctSuffix: "of reviewed",
      info: { term: GLOSSARY["manual-reject"].label, gloss: GLOSSARY["manual-reject"].gloss } },
    { label: "Errors", value: j.errors, tone: "bad", pctBase: j.reviewed, pctSuffix: "of reviewed",
      info: { term: GLOSSARY.errors.label, gloss: GLOSSARY.errors.gloss } },
  ];
  const jobOutcomeMax = Math.max(1, j.gate_rejected, j.approved, j.denied, j.manual_rejected, j.errors);

  return (
    <VStack gap={3}>
      <Text as="p" type="supporting">
        Current discovery and review pool. Applied totals include retained history beyond discovery expiry. Bars within a group share a scale.
      </Text>
      <Card padding={5}>
      <HStack gap={8} wrap="wrap" align="start">
        <Panel title="Companies — Company Discovery">
          <SubHead>Pipeline stages</SubHead>
          {companyStages.map((s) => <Row key={s.label} spec={s} barMax={companyStageMax} />)}
          <SubHead info={{ term: GLOSSARY["company-verdicts"].label, gloss: GLOSSARY["company-verdicts"].gloss }}>
            Verdicts (share of classified)
          </SubHead>
          {companyVerdicts.map((s) => <Row key={s.label} spec={s} barMax={companyVerdictMax} />)}
          <SubHead>Queue</SubHead>
          <Row
            spec={{
              label: "Awaiting classification", value: c.backlog, tone: "muted",
              info: { term: GLOSSARY["backlog-state"].label, gloss: GLOSSARY["backlog-state"].gloss },
            }}
            barMax={companyStageMax}
          />
        </Panel>

        <Panel title="Jobs — Job Discovery → reviewer">
          <SubHead>Pipeline stages</SubHead>
          {jobStages.map((s) => <Row key={s.label} spec={s} barMax={jobStageMax} />)}
          <SubHead>Outcomes of review (share of reviewed)</SubHead>
          {jobOutcomes.map((s) => <Row key={s.label} spec={s} barMax={jobOutcomeMax} />)}
          <Row
            spec={{
              label: "Applied", value: j.applied, tone: "good",
              info: { term: GLOSSARY.applied.label, gloss: GLOSSARY.applied.gloss },
            }}
            barMax={Math.max(1, j.applied)}
          />
          <SubHead>Queue</SubHead>
          <Row
            spec={{
              label: "Not yet reviewed", value: j.unreviewed, tone: "muted",
              pctBase: j.open, pctSuffix: "of discovery",
              info: { term: GLOSSARY.unreviewed.label, gloss: GLOSSARY.unreviewed.gloss },
            }}
            barMax={Math.max(1, j.open)}
          />
        </Panel>
      </HStack>
      </Card>
    </VStack>
  );
}
