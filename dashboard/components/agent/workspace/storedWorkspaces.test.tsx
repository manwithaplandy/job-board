// @vitest-environment jsdom
// Stored workspaces still render (Task 10 fix round 1, A4). Every golden stored payload in
// lib/agent/workspace/__fixtures__ (agent_surfaces rows as the database holds them; frozen, read
// only) goes through the page's own path: parsed by the storage parser, assembled by
// assembleStoredWorkspace with live data for every job and metric it names and a row for every
// view it points at, and drawn by the real WorkspacePane. Each tab is visited in turn. For each:
// nothing throws, nothing falls back to a "can't show this" line (a gone posting, a degraded view,
// a tree placeholder, a failed surface), the panel's first heading is the expected one, and every
// stored element is drawn once, with its own content (so a renderer arm that draws nothing fails).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { useState } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/app/actions/agent", () => ({
  loadWorkspaceAction: vi.fn(),
  describeFrameIntentAction: vi.fn(),
  reportSurfaceFailure: vi.fn(),
  renameThreadAction: vi.fn(),
  newThread: vi.fn(),
  describeApprovalAction: vi.fn(),
}));
vi.mock("@/components/generation/GenerationToastProvider", () => ({ useGenerationTracker: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));

import { emptyGathered, type GatheredData } from "@/lib/agent/gathered";
import type { HostSurface } from "@/lib/agent/surfaces/host";
import { assembleStoredWorkspace } from "@/lib/agent/workspace/assemble";
import { metricIndexOf, workspaceMetricSpecs } from "@/lib/agent/workspace/native";
import { parseWorkspacePayload, type WorkspacePayload } from "@/lib/agent/workspace/schema";
import type { JobFacts, MetricResult, MetricSpec, ReviewFacts } from "@/lib/workspaces/types";
import { FIXTURE_GATHERED, JOBS_FIXTURE_PAYLOAD, JOBS_FIXTURE_ROWS } from "../blocks/agentBlocksFixtureData";
import type { BlockRows } from "../blocks/types";
import { UNAVAILABLE_TEXT } from "../blocks/types";
import { POSTING_GONE } from "../native/liveStates";
import { sandboxChain } from "../sandboxChain";
import { DEGRADED_CAPTION } from "../SurfaceHost";
import { TREE_NA_TEXT } from "../tree/nodes";
import type { WorkspaceState } from "./useWorkspace";
import { WorkspacePane } from "./WorkspacePane";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const DIR = join(__dirname, "../../../lib/agent/workspace/__fixtures__");
const FIXTURES = readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((name) => ({ name, payload: parseWorkspacePayload(JSON.parse(readFileSync(join(DIR, name), "utf8"))) }));

const THREAD = "22222222-2222-4222-8222-222222222222";
const HEAD = "33333333-3333-4333-8333-333333333333";

// ---------------------------------------------------------------------------------------------
// Live data for whatever a payload names: a job and a review per job id, a result per metric.
// ---------------------------------------------------------------------------------------------

function jobIdsOf(p: WorkspacePayload): string[] {
  const ids = p.tabs.flatMap((t) =>
    t.elements.flatMap((e) => ("jobIds" in e && Array.isArray(e.jobIds) ? e.jobIds : "jobId" in e && typeof e.jobId === "string" ? [e.jobId] : [])),
  );
  return [...new Set(ids)];
}

const companyOf = (jobId: string) => `Company ${jobId.split(":")[1]}`;

function job(jobId: string): JobFacts {
  return {
    jobId, title: "Platform Engineer", company: companyOf(jobId), location: "Remote", remote: true, url: "https://example.com/jobs/1",
    firstSeenAt: "2026-11-18T00:00:00.000Z", ageDays: 3, closed: false,
  };
}

function review(jobId: string): ReviewFacts {
  return {
    jobId, verdict: "approve", fitScore: 82, skillsScore: 70, experienceScore: 75, compScore: null,
    payMin: 160000, payMax: 190000, payCurrency: "USD", payPeriod: "year", workArrangement: "remote", seniority: "senior",
    redFlags: [], skillGaps: [], reasoning: null, stale: false,
    requirements: [
      { text: "TypeScript in production", met: true },
      { text: "Payments systems", met: true },
      { text: "Kafka in production", met: false },
    ],
  };
}

function metricResult(spec: MetricSpec): MetricResult {
  if (spec.metric === "applications_by_stage") return { spec, n: 9, kind: "rows", columns: ["stage", "count"], rows: [["applied", 5], ["interviewing", 3], ["offer", 1]] };
  if (spec.metric === "applications_over_time") return { spec, n: 9, kind: "series", points: [{ x: "2026-11-02", y: 3 }, { x: "2026-11-09", y: 6 }] };
  return { spec, n: 14, kind: "value", value: 0.29 };
}

function liveData(p: WorkspacePayload): GatheredData {
  const ids = jobIdsOf(p);
  return {
    ...emptyGathered(),
    profile: FIXTURE_GATHERED.profile,
    jobs: Object.fromEntries(ids.map((id) => [id, job(id)])),
    reviews: Object.fromEntries(ids.map((id) => [id, review(id)])),
    // In workspaceMetricSpecs order: the order a funnel's refs index.
    metrics: workspaceMetricSpecs(p).map(metricResult),
  };
}

const LIVE_ROWS: BlockRows = { now: "2026-11-20T00:00:00.000Z", missingJobs: [], metricErrors: [], staleEvidenceElements: [], shortlistStates: {} };

// The rows a view element shows: a blocks view for a LegacyView, a variant 3 document for a CodeView.
const LEGACY_HEADLINE = "Both postings fit what you asked for.";
function viewOf(type: "CodeView" | "LegacyView", surfaceId: string): HostSurface {
  if (type === "CodeView") {
    return sandboxChain({
      id: surfaceId,
      threadId: THREAD,
      payload: { variant: 3, title: "Take-home pay", html: "<p>Take-home pay</p>" },
      gathered: FIXTURE_GATHERED,
      fallback: JOBS_FIXTURE_PAYLOAD,
      rows: JOBS_FIXTURE_ROWS,
    }).surface;
  }
  return {
    id: surfaceId, threadId: THREAD, supersedes: null, rerenderOf: null, createdAt: "2026-11-25T12:00:00.000Z", variant: 1,
    view: { kind: "blocks" }, payload: JOBS_FIXTURE_PAYLOAD, gathered: FIXTURE_GATHERED, rows: JOBS_FIXTURE_ROWS, degraded: false, outcome: "valid",
  };
}

function workspaceOf(payload: WorkspacePayload) {
  // Every metric the payload names gets a result (metricIndexOf finds each one).
  const index = metricIndexOf(workspaceMetricSpecs(payload));
  for (const spec of workspaceMetricSpecs(payload)) expect(index(spec)).toBeGreaterThanOrEqual(0);
  return assembleStoredWorkspace({
    head: { id: HEAD, threadId: THREAD, createdAt: "2026-11-25T12:00:00.000Z", payload },
    view: (type, surfaceId) => ({ surface: viewOf(type, surfaceId) }),
    gathered: liveData(payload),
    rows: LIVE_ROWS,
    codeViewsEnabled: true,
  });
}

/** The pane with a real active-tab state, as useWorkspace keeps it; everything else inert. */
function Host({ payload }: { payload: WorkspacePayload }) {
  const [workspace] = useState(() => workspaceOf(payload));
  const [active, setActive] = useState<string | null>(workspace.focusTabId ?? workspace.tabs[0]?.id ?? null);
  const [tabStates, setTabStates] = useState<Record<string, NonNullable<WorkspaceState["tabStates"][string]>>>(() =>
    Object.fromEntries(workspace.tabs.map((t) => [t.id, t.state ?? {}])),
  );
  const state: WorkspaceState = {
    workspace,
    memo: null,
    activeTabId: active,
    selectTab: setActive,
    showElement: () => {},
    shown: null,
    markedTabIds: [],
    updatedElementIds: [],
    tabStates,
    changeTabState: (tabId, patch) => setTabStates((s) => ({ ...s, [tabId]: { ...s[tabId], ...patch } })),
    startTurn: () => {},
    hidden: false,
    setHidden: () => {},
    loadError: false,
    refreshing: false,
    refresh: async () => true,
  };
  return (
    <WorkspacePane
      state={state}
      building={null}
      onIntent={() => {}}
      onPrepSettled={() => {}}
      onFallback={() => {}}
      onSteer={() => {}}
      ask={{ send: () => {}, disabledReason: null }}
      reactiveStates={{}}
      onReactiveStateChange={() => {}}
    />
  );
}

// ---------------------------------------------------------------------------------------------
// What each stored element must show: text only its own renderer draws from its own fields.
// ---------------------------------------------------------------------------------------------

type StoredElement = WorkspacePayload["tabs"][number]["elements"][number];

function ownText(e: StoredElement): string {
  switch (e.type) {
    case "Callout":
      return e.text;
    case "TradeoffMatrix":
      return e.verdict ?? companyOf(e.jobIds[0]);
    case "JobSpotlight":
      return e.pitch ?? companyOf(e.jobId);
    case "ApplicationWorkspace":
      return companyOf(e.jobId);
    case "FunnelDiagnostic":
      return e.takeaway ?? "Applied";
    case "ProfileSummary":
      return FIXTURE_GATHERED.profile!.name!;
    case "LegacyView":
      return LEGACY_HEADLINE;
    case "CodeView":
      return "";
    case "LiveDocument":
      return e.title;
  }
}

// The first heading inside each tab's panel: a view's frame title, or the first heading its section
// draws; null where the panel's native sections draw none (the tab's own name is its heading then).
const RESUME_HEADING = "What I read from your résumé";
const FIRST_HEADING: Record<string, Record<string, string | null>> = {
  "application-workspace.json": { "stripe-prep-tab": null },
  "callout.json": { notes: null },
  "code-view.json": { calc: "Take-home pay calculator" },
  "every-element-type.json": {
    compare: null,
    "stripe-prep-tab": null,
    "funnel-tab": RESUME_HEADING,
    calc: "Take-home pay calculator",
    "v-0b9a8c7d6e5f4a3b9c2d1e0f9a8b7c6d": "Top matches this week",
  },
  "funnel-diagnostic.json": { "funnel-tab": null },
  "job-spotlight.json": { acme: null },
  "legacy-view.json": { "v-0b9a8c7d6e5f4a3b9c2d1e0f9a8b7c6d": "Top matches this week" },
  "profile-summary.json": { me: RESUME_HEADING },
  "tradeoff-matrix.json": { compare: null },
};

const FALLBACK_TEXTS = [UNAVAILABLE_TEXT, POSTING_GONE, DEGRADED_CAPTION, TREE_NA_TEXT];

describe("every stored workspace fixture renders through the workspace pane", () => {
  test("the fixtures are all here (so the cases below cannot pass by rendering nothing)", () => {
    expect(FIXTURES.map((f) => f.name)).toEqual([
      "application-workspace.json",
      "callout.json",
      "code-view.json",
      "every-element-type.json",
      "funnel-diagnostic.json",
      "job-spotlight.json",
      "legacy-view.json",
      "profile-summary.json",
      "tradeoff-matrix.json",
    ]);
    for (const f of FIXTURES) expect(f.payload, f.name).not.toBeNull();
  });

  test.each(FIXTURES)("$name: every tab, every element", ({ name, payload }) => {
    const p = payload!;
    expect(() => render(<Host payload={p} />)).not.toThrow();
    const pane = screen.getByRole("complementary");

    for (const tab of p.tabs) {
      if (p.tabs.length > 1) fireEvent.click(within(pane).getByRole("tab", { name: new RegExp(`^${tab.label}`) }));
      const panel = [...pane.querySelectorAll<HTMLElement>('[role="tabpanel"]')].find((el) => el.dataset.tabId === tab.id) ?? null;
      expect(panel, `${name} ${tab.id}: its panel is mounted`).not.toBeNull();
      expect(panel!.hidden, `${name} ${tab.id}: its panel shows`).toBe(false);

      // No "can't show this" line anywhere in the panel.
      const text = panel!.textContent ?? "";
      for (const fallback of FALLBACK_TEXTS) expect(text, `${name} ${tab.id}`).not.toContain(fallback);
      expect(panel!.querySelector("[data-surface-failed]"), `${name} ${tab.id}: no surface failed`).toBeNull();

      // The tab's name heads it: the pane's title for a lone tab, else the selected tab.
      if (p.tabs.length === 1) expect(within(pane).getAllByRole("heading")[0].textContent).toBe(tab.label);
      else expect(within(pane).getByRole("tab", { selected: true }).textContent).toContain(tab.label);
      // Then the panel's own first heading.
      expect(Object.keys(FIRST_HEADING[name] ?? {}), name).toEqual(p.tabs.map((t) => t.id));
      const first = within(panel!).queryAllByRole("heading")[0];
      expect(first?.textContent ?? null, `${name} ${tab.id}: the panel's first heading`).toBe(FIRST_HEADING[name][tab.id]);

      // One drawn element per stored element, in order, each showing its own content.
      const drawn = [...panel!.querySelectorAll<HTMLElement>("[data-workspace-element]")];
      expect(drawn.map((d) => d.dataset.elementId), `${name} ${tab.id}`).toEqual(tab.elements.map((e) => e.id));
      tab.elements.forEach((e, i) => {
        const own = drawn[i];
        const body = e.type === "CodeView" || e.type === "LegacyView" ? [...own.querySelectorAll<HTMLElement>("[data-surface-id]")].find((el) => el.dataset.surfaceId === e.surfaceId) : [...own.querySelectorAll<HTMLElement>("[data-native-element]")].find((el) => el.dataset.nativeElement === e.id);
        expect(body, `${name} ${e.id}: its renderer drew it`).toBeDefined();
        // Content its own renderer draws, not the frame around it: a code view's document frame, else its own text.
        if (e.type === "CodeView") expect(body!.querySelector("iframe"), `${name} ${e.id}: its document frame`).not.toBeNull();
        else expect(body!.textContent, `${name} ${e.id}: shows its own content`).toContain(ownText(e));
      });
    }
  });
});
