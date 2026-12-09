"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { List, ListItem } from "@astryxdesign/core/List";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { VStack } from "@astryxdesign/core/Stack";
import { Table } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { badgeVariant, buttonVariant, gapStep } from "@/components/agent/tones";
import { JobLink } from "@/components/workspaces/JobLink";
import { fitLabel } from "@/components/workspaces/ShortlistRowCard";
import { MetricVisual } from "@/components/agent/blocks/MetricChartBlock";
import { METRIC_LABELS, WINDOW_LABELS, countLabel, metricValue } from "@/components/agent/blocks/metricLabels";
import { CHART_FAILED, POSTING_CLOSED, POSTING_GONE } from "@/components/agent/native/liveStates";
import { own, payLabel } from "@/components/agent/blocks/shared";
import type { ActionIntent } from "@/lib/agent/actions/intents";
import type { LiveListName } from "@/components/agent/blocks/types";
import type { GatheredData } from "@/lib/agent/gathered";
import type { V2Node } from "@/lib/agent/surfaces/v2/tree";
import { intentJobIds, isApplyOrPrepIntent } from "@/lib/agent/surfaces/v2/intentJobs";
import { resolveBind, resolveRowBind, resolveRowsBind } from "@/lib/agent/surfaces/v2/bind";
import type { MetricResult } from "@/lib/workspaces/types";
import "./tree-layout.css";

// One component per variant 2 node (plan Task 2.2), over Astryx components (Task 10). The rules:
//   - agent text (headings, text, badges, lists, labels) renders as React text nodes only;
//   - bound atoms read the job by id from the surface's gathered data; PostingLink renders
//     the stored url through JobLink (http and https only);
//   - a bind that no longer resolves, a job that is not in the gathered data, a node past
//     the depth cap or an unknown node renders TREE_NA_TEXT and never throws;
//   - a Button emits only its own closed-enum action (an answer button first sends the
//     surface's Field and Select values, one answer intent each).
// This file is client code: lib/agent/surfaces/v2/tree.ts and lib/agent/actions/intents.ts
// are imported for their types only, so no server module reaches the browser bundle.

/** The fixed placeholder for anything that cannot be drawn from the gathered data. */
export const TREE_NA_TEXT = "n/a";
/** Mirrors V2_LIMITS.maxDepth (a value import of tree.ts would pull server code in). */
export const TREE_RENDER_DEPTH_MAX = 6;
/** Mirrors TABLE_ROWS_MAX in tree.ts. */
const TABLE_ROWS_MAX = 50;
/** The answer intent's cap (ANSWER_MAX in lib/agent/actions/intents.ts). */
const ANSWER_MAX = 2000;

export interface TreeCtx {
  gathered: GatheredData;
  /** Metric slots whose live run failed: their placeholder results are never drawn. */
  metricErrors: readonly number[];
  /** Job ids with no readable row any more: their atoms say so and their buttons are not drawn. */
  missingJobs: readonly string[];
  /** Lists that lost a member the stored record names: a position into one no longer means its row. */
  shrunkLists: readonly LiveListName[];
  values: Record<string, string>;
  setValue: (id: string, value: string) => void;
  press: (action: ActionIntent) => void;
}

export const TreeContext = createContext<TreeCtx | null>(null);

function useTree(): TreeCtx {
  const ctx = useContext(TreeContext);
  if (!ctx) throw new Error("tree nodes render inside TreeRenderer");
  return ctx;
}

function Gone({ type }: { type: string }) {
  return (
    <Text type="supporting" color="secondary" data-tree-node={type}>
      {POSTING_GONE}
    </Text>
  );
}

function Na({ type }: { type?: string }) {
  return (
    <Text type="supporting" color="secondary" data-tree-node={type}>
      {TREE_NA_TEXT}
    </Text>
  );
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** A metric result whose shape metricValue and MetricVisual can read without throwing. */
function asMetric(v: unknown): MetricResult | null {
  if (!isRecord(v) || !isRecord(v.spec) || typeof v.spec.metric !== "string" || typeof v.spec.window !== "string") return null;
  if (typeof v.n !== "number") return null;
  if (v.kind === "value" && (v.value === null || typeof v.value === "number")) return v as unknown as MetricResult;
  if (v.kind === "series" && Array.isArray(v.points)) return v as unknown as MetricResult;
  if (v.kind === "rows" && Array.isArray(v.rows) && Array.isArray(v.columns)) return v as unknown as MetricResult;
  return null;
}

/** A bound value as text, or null when it is not a single value. */
function valueText(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v.toLocaleString("en-US") : null;
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string" || typeof x === "number")) return v.join(", ");
  return null;
}

function metricSubtitle(m: MetricResult): string {
  return [METRIC_LABELS[m.spec.metric], WINDOW_LABELS[m.spec.window], countLabel(m)].filter(Boolean).join(" · ");
}

function Children({ nodes, depth }: { nodes: V2Node[]; depth: number }) {
  return (
    <>
      {nodes.map((n, i) => (
        <TreeNode key={i} node={n} depth={depth + 1} />
      ))}
    </>
  );
}

function TabsNode({ node, depth }: { node: Extract<V2Node, { type: "Tabs" }>; depth: number }) {
  const [selected, setSelected] = useState("0");
  const index = Number(selected);
  const current = node.tabs[index] ?? node.tabs[0];
  return (
    <VStack gap={3} className="tree-tabs" data-tree-node="Tabs">
      <SegmentedControl label="Sections" value={selected} onChange={setSelected}>
        {node.tabs.map((t, i) => (
          <SegmentedControlItem key={i} value={String(i)} label={t.label} />
        ))}
      </SegmentedControl>
      {current && (
        <div className="tree-tabs__panel" role="region" aria-label={current.label}>
          <TreeNode node={current.child} depth={depth + 1} />
        </div>
      )}
    </VStack>
  );
}

function HeadingNode({ node }: { node: Extract<V2Node, { type: "Heading" }> }) {
  // The surface title is h2; tree headings start one level below it (h3, h4, h5, as before).
  return (
    <Heading level={node.level === 1 ? 3 : node.level === 2 ? 4 : 5} className="tree-heading" data-tree-node="Heading">
      {node.text}
    </Heading>
  );
}

/** A bind at or below one metric slot, like /metrics/0 or /metrics/0/n. */
const AT_OR_BELOW_METRIC_RE = /^\/metrics\/(0|[1-9]\d{0,5})(\/|$)/;

/** The metric slot a bind reads (the slot itself or anything below it), or null when it reads something else. */
function metricRefOf(bind: string): number | null {
  const m = AT_OR_BELOW_METRIC_RE.exec(bind);
  return m ? Number(m[1]) : null;
}

/** A bind into a list by position, like /applications/0/stage: the list it indexes, or null. */
const POSITIONAL_BIND_RE = /^\/(shortlist|applications)\/\d+(\/|$)/;

/** Whether a bind reads a row by position from a list that lost a member since the view was written. */
function shiftedPosition(bind: string, shrunk: readonly LiveListName[]): boolean {
  const m = POSITIONAL_BIND_RE.exec(bind);
  return m !== null && (m[1] === "shortlist" || m[1] === "applications") && shrunk.includes(m[1]);
}

function StatView({ label, value }: { label: string; value: string }) {
  // Astryx Text cannot render dt or dd: the elements stay, with Text inside.
  return (
    <dl className="tree-stat" data-tree-node="Stat">
      <dt>
        <Text type="supporting" color="secondary" weight="semibold">
          {label}
        </Text>
      </dt>
      <dd>
        <Text type="large" weight="bold">
          {value}
        </Text>
      </dd>
    </dl>
  );
}

function StatNode({ node }: { node: Extract<V2Node, { type: "Stat" }> }) {
  const { gathered, metricErrors, shrunkLists } = useTree();
  const ref = metricRefOf(node.bind);
  if (ref !== null && metricErrors.includes(ref)) return <StatView label={node.label} value={CHART_FAILED} />;
  const v = shiftedPosition(node.bind, shrunkLists) ? undefined : resolveBind(gathered, node.bind);
  const m = asMetric(v);
  const shown = m ? metricValue(m) : valueText(v);
  return <StatView label={node.label} value={shown ?? TREE_NA_TEXT} />;
}

type TableRow = { id: string; cells: string[] };

function TableNode({ node }: { node: Extract<V2Node, { type: "Table" }> }) {
  const { gathered, metricErrors, shrunkLists } = useTree();
  const ref = metricRefOf(node.rowsBind);
  if (ref !== null && metricErrors.includes(ref)) {
    return (
      <Text as="p" type="supporting" color="secondary" data-tree-node="Table">
        {CHART_FAILED}
      </Text>
    );
  }
  const rows = shiftedPosition(node.rowsBind, shrunkLists) ? undefined : resolveRowsBind(gathered, node.rowsBind);
  if (!Array.isArray(rows)) return <Na type="Table" />;
  const data: TableRow[] = rows.slice(0, TABLE_ROWS_MAX).map((row, r) => ({
    id: String(r),
    cells: node.columns.map((c) => valueText(resolveRowBind(row, c.bind)) ?? TREE_NA_TEXT),
  }));
  const columns = node.columns.map((c, k) => ({ key: `c${k}`, header: c.header, renderCell: (row: TableRow) => row.cells[k] }));
  return (
    <div className="tree-table" data-tree-node="Table">
      <Table<TableRow> aria-label={node.columns.map((c) => c.header).join(", ")} density="compact" idKey="id" data={data} columns={columns} />
    </div>
  );
}

function ChartNode({ node }: { node: Extract<V2Node, { type: "Chart" }> }) {
  const { gathered, metricErrors } = useTree();
  const ref = metricRefOf(node.bind);
  if (ref !== null && metricErrors.includes(ref)) {
    return (
      <section className="tree-chart" aria-label={node.title} data-tree-node="Chart">
        <Text as="p" type="supporting" color="secondary">
          {CHART_FAILED}
        </Text>
      </section>
    );
  }
  const m = asMetric(resolveBind(gathered, node.bind));
  if (!m) return <Na type="Chart" />;
  return (
    <section className="tree-chart" aria-label={node.title} data-tree-node="Chart">
      <div data-ui-visual="data-viz">
        <MetricVisual m={m} viz={node.viz} title={node.title} subtitle={metricSubtitle(m)} />
      </div>
    </section>
  );
}

function ButtonNode({ node }: { node: Extract<V2Node, { type: "Button" }> }) {
  const { press, gathered, missingJobs } = useTree();
  // The tree was validated against the stored record, so a job can be gone or closed since:
  // no action about a gone job, and no apply or prep action for a closed one.
  const ids = intentJobIds(node.action).map(([id]) => id);
  if (ids.some((id) => missingJobs.includes(id))) return null;
  if (isApplyOrPrepIntent(node.action) && ids.some((id) => own(gathered.jobs, id)?.closed)) return null;
  return (
    <span className="tree-button" data-tree-node="Button">
      <Button variant={buttonVariant(node.variant)} label={node.label} onClick={() => press(node.action)} />
    </span>
  );
}

// A number Field was a native number input: the browser took only the characters a number can hold. Astryx's text
// field has no number type, so the same characters are the only ones accepted here; the value is still sent as typed.
const NUMBER_CHARS_RE = /^[0-9.,eE+-]*$/;
// Astryx has no prop for the native maxlength; its input takes it as a plain attribute (as FormFields does).
const NATIVE_ANSWER = { maxLength: ANSWER_MAX };

function FieldNode({ node }: { node: Extract<V2Node, { type: "Field" }> }) {
  const { values, setValue } = useTree();
  const number = node.kind === "number";
  return (
    <div className="tree-field" data-tree-node="Field">
      <TextInput
        label={node.label}
        inputMode={number ? "decimal" : undefined}
        {...NATIVE_ANSWER}
        value={values[node.id] ?? ""}
        onChange={(value) => {
          if (number && !NUMBER_CHARS_RE.test(value)) return;
          setValue(node.id, value);
        }}
      />
    </div>
  );
}

function SelectNode({ node }: { node: Extract<V2Node, { type: "Select" }> }) {
  const { values, setValue } = useTree();
  // One row per distinct option (a repeated option chose the same value before too).
  const options = [{ value: "", label: "Choose one" }, ...[...new Set(node.options)].map((o) => ({ value: o, label: o }))];
  return (
    <div className="tree-field" data-tree-node="Select">
      <Selector label={node.label} options={options} value={values[node.id] ?? ""} onChange={(value) => setValue(node.id, value)} />
    </div>
  );
}

function JobTitleNode({ jobId }: { jobId: string }) {
  const { gathered, missingJobs } = useTree();
  if (missingJobs.includes(jobId)) return <Gone type="JobTitle" />;
  const job = own(gathered.jobs, jobId);
  if (!job) return <Na type="JobTitle" />;
  // A closed posting says so beside its title: that is where its apply and prep buttons went.
  return (
    <>
      <Text weight="bold" className="tree-atom" data-tree-node="JobTitle">
        {job.title}
      </Text>
      {job.closed && (
        <span className="tree-atom">
          <Badge variant="warning" label={POSTING_CLOSED} />
        </span>
      )}
    </>
  );
}

function FitScoreNode({ jobId }: { jobId: string }) {
  const { gathered, missingJobs } = useTree();
  if (missingJobs.includes(jobId)) return <Gone type="FitScore" />;
  const fit = fitLabel(own(gathered.reviews, jobId)?.fitScore ?? null);
  if (!own(gathered.jobs, jobId) || !fit) return <Na type="FitScore" />;
  return (
    <span className="tree-atom" data-tree-node="FitScore">
      <Badge variant={badgeVariant("accent")} label={fit} />
    </span>
  );
}

function PayNode({ jobId }: { jobId: string }) {
  const { gathered, missingJobs } = useTree();
  if (missingJobs.includes(jobId)) return <Gone type="Pay" />;
  const pay = payLabel(own(gathered.reviews, jobId));
  if (!own(gathered.jobs, jobId) || !pay) return <Na type="Pay" />;
  return (
    <Text color="secondary" className="tree-atom" data-tree-node="Pay">
      {pay}
    </Text>
  );
}

function PostingLinkNode({ jobId }: { jobId: string }) {
  const { gathered, missingJobs } = useTree();
  if (missingJobs.includes(jobId)) return <Gone type="PostingLink" />;
  const job = own(gathered.jobs, jobId);
  if (!job) return <Na type="PostingLink" />;
  return (
    <span className="tree-atom" data-tree-node="PostingLink">
      <JobLink url={job.url}>
        View posting<VisuallyHidden>: {job.title}</VisuallyHidden>
      </JobLink>
    </span>
  );
}

/** One node and its subtree. Past the depth cap, or for an unknown type, the placeholder. */
export function TreeNode({ node, depth }: { node: V2Node; depth: number }): ReactNode {
  if (depth > TREE_RENDER_DEPTH_MAX || !isRecord(node)) return <Na />;
  switch (node.type) {
    case "Stack":
      return (
        <VStack gap={gapStep(node.gap)} className="tree-stack" data-tree-node="Stack">
          <Children nodes={node.children} depth={depth} />
        </VStack>
      );
    case "Grid":
      return (
        <Grid columns={node.columns} gap={3} className="tree-grid" data-columns={String(node.columns)} data-tree-node="Grid">
          <Children nodes={node.children} depth={depth} />
        </Grid>
      );
    case "Card":
      return (
        <Card padding={4} className="tree-card" data-tone={node.tone ?? "neutral"} data-tree-node="Card">
          <VStack gap={2}>
            <Children nodes={node.children} depth={depth} />
          </VStack>
        </Card>
      );
    case "Tabs":
      return <TabsNode node={node} depth={depth} />;
    case "Divider":
      return <Divider data-tree-node="Divider" />;
    case "Heading":
      return <HeadingNode node={node} />;
    case "Text":
      return (
        <Text as="p" className="tree-text" data-tone={node.tone ?? "neutral"} data-tree-node="Text">
          {node.text}
        </Text>
      );
    case "Badge":
      return (
        <span className="tree-atom" data-tree-node="Badge">
          <Badge variant={badgeVariant(node.tone)} label={node.text} />
        </span>
      );
    case "List":
      return (
        <List listStyle="disc" density="compact" className="tree-list" data-tree-node="List">
          {node.items.map((item, i) => (
            <ListItem key={i} label={item} />
          ))}
        </List>
      );
    case "Stat":
      return <StatNode node={node} />;
    case "Table":
      return <TableNode node={node} />;
    case "Chart":
      return <ChartNode node={node} />;
    case "Button":
      return <ButtonNode node={node} />;
    case "Field":
      return <FieldNode node={node} />;
    case "Select":
      return <SelectNode node={node} />;
    case "JobTitle":
      return <JobTitleNode jobId={node.jobId} />;
    case "FitScore":
      return <FitScoreNode jobId={node.jobId} />;
    case "Pay":
      return <PayNode jobId={node.jobId} />;
    case "PostingLink":
      return <PostingLinkNode jobId={node.jobId} />;
    default:
      return <Na />;
  }
}
