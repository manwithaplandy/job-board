// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { emptyGathered, type GatheredData } from "@/lib/agent/gathered";
import type { ReactiveSurfacePayload } from "@/lib/agent/surfaces/native/schema";
import type { BlockRows } from "@/components/agent/blocks/types";
import { NativeSurfaceRenderer } from "./NativeSurfaceRenderer";
import { CHART_FAILED, EVIDENCE_STALE, POSTING_CLOSED, POSTING_GONE } from "./liveStates";
import { TRADEOFF_ADJUST } from "./TradeoffMatrixSection";

afterEach(cleanup);

const ACME = "greenhouse:acme:1001";
const CHRONO = "lever:chrono:2002";

function fixtureGathered(): GatheredData {
  return {
    ...emptyGathered(),
    jobs: {
      [ACME]: {
        jobId: ACME,
        title: "Senior Product Engineer",
        company: "Acme Systems",
        location: "Remote (US)",
        remote: true,
        url: "https://boards.greenhouse.io/acme/jobs/1001",
        firstSeenAt: "2026-10-10T00:00:00.000Z",
        ageDays: 2,
        closed: false,
      },
      [CHRONO]: {
        jobId: CHRONO,
        title: "Staff Workflow Engineer",
        company: "ChronoCloud",
        location: "Seattle, WA",
        remote: false,
        url: "https://jobs.lever.co/chrono/2002",
        firstSeenAt: "2026-10-07T00:00:00.000Z",
        ageDays: 5,
        closed: false,
      },
    },
    reviews: {
      [ACME]: {
        jobId: ACME,
        verdict: "approve",
        fitScore: 84,
        skillsScore: 82,
        experienceScore: 85,
        compScore: 80,
        payMin: 185_000,
        payMax: 210_000,
        payCurrency: "USD",
        payPeriod: "yearly",
        workArrangement: "Remote",
        seniority: "Senior",
        redFlags: [],
        skillGaps: ["React"],
        requirements: [
          { text: "Go backend", met: true },
          { text: "React UI", met: false },
        ],
        reasoning: "Remote fit",
        stale: false,
      },
      [CHRONO]: {
        jobId: CHRONO,
        verdict: "approve",
        fitScore: 89,
        skillsScore: 95,
        experienceScore: 92,
        compScore: 98,
        payMin: 225_000,
        payMax: 255_000,
        payCurrency: "USD",
        payPeriod: "yearly",
        workArrangement: "Hybrid",
        seniority: "Staff",
        redFlags: ["Hybrid attendance"],
        skillGaps: [],
        requirements: [{ text: "Go & Kafka", met: true }],
        reasoning: "High comp",
        stale: false,
      },
    },
    applications: [
      {
        id: "app-1",
        jobId: ACME,
        stage: "applied",
        closedReason: null,
        nextStepOn: null,
        updatedAt: "2026-10-01T00:00:00.000Z",
        documents: { resume: true, cover: false, outdated: false },
        job: {
          jobId: ACME,
          title: "Senior Product Engineer",
          company: "Acme Systems",
          location: "Remote (US)",
          remote: true,
          url: "https://boards.greenhouse.io/acme/jobs/1001",
          firstSeenAt: "2026-10-10T00:00:00.000Z",
          ageDays: 2,
          closed: false,
        },
        events: [],
      },
      {
        id: "app-2",
        jobId: CHRONO,
        stage: "interviewing",
        closedReason: null,
        nextStepOn: null,
        updatedAt: "2026-10-11T00:00:00.000Z",
        documents: { resume: false, cover: false, outdated: false },
        job: {
          jobId: CHRONO,
          title: "Staff Workflow Engineer",
          company: "ChronoCloud",
          location: "Seattle, WA",
          remote: false,
          url: "https://jobs.lever.co/chrono/2002",
          firstSeenAt: "2026-10-07T00:00:00.000Z",
          ageDays: 5,
          closed: false,
        },
        events: [],
      },
    ],
  };
}

/**
 * Moves a weight slider to `value` the way a keyboard user does: Home to 0, then one ArrowRight per 5-point step
 * (the sliders' step). The thumbs are Astryx's (div role="slider"), which take no `value` from a change event.
 */
function setSlider(name: string, value: number) {
  const thumb = screen.getByRole("slider", { name });
  fireEvent.keyDown(thumb, { key: "Home" });
  for (let v = 0; v < value; v += 5) fireEvent.keyDown(thumb, { key: "ArrowRight" });
}

describe("NativeSurfaceRenderer", () => {
  test("TradeoffMatrix re-ranks locally on slider change, filters remote-only, and runs optimistic shortlist", () => {
    const onIntent = vi.fn();
    const onSteer = vi.fn();
    const payload: ReactiveSurfacePayload = {
      variant: 1,
      version: 2,
      state: { weights: { fit: 10, remote: 10, pay: 70, requirements: 10 } },
      sections: [{ type: "TradeoffMatrix", jobIds: [ACME, CHRONO], showWeightSliders: true, payFloor: 180_000 }],
    };

    const { container } = render(
      <NativeSurfaceRenderer payload={payload} gathered={fixtureGathered()} surfaceKey="s1" onIntent={onIntent} onSteer={onSteer} />,
    );

    const ordered = () => Array.from(container.querySelectorAll("[data-job-id]")).map((el) => el.getAttribute("data-job-id"));
    expect(ordered()).toEqual([CHRONO, ACME]);

    // Shift Remote slider up by 70 points -> Acme moves to #1 and memo bridge appears.
    setSlider("Remote flexibility", 80);
    setSlider("Compensation", 10);
    expect(screen.getByRole("slider", { name: "Remote flexibility" }).getAttribute("aria-valuenow")).toBe("80");
    expect(screen.getByRole("slider", { name: "Compensation" }).getAttribute("aria-valuenow")).toBe("10");
    // Steps of 5 from 0 to 100, read out as a percentage.
    const remote = screen.getByRole("slider", { name: "Remote flexibility" });
    expect([remote.getAttribute("aria-valuemin"), remote.getAttribute("aria-valuemax"), remote.getAttribute("aria-valuetext")]).toEqual(["0", "100", "80%"]);
    expect(ordered()).toEqual([ACME, CHRONO]);
    expect(screen.getByRole("button", { name: "Ask agent to save priorities" })).toBeTruthy();

    // Filter remote-only hides ChronoCloud.
    fireEvent.click(screen.getByRole("button", { name: "Remote only" }));
    expect(ordered()).toEqual([ACME]);

    // Optimistic shortlist updates label immediately and emits intent.
    fireEvent.click(screen.getByRole("button", { name: "Shortlist" }));
    expect(screen.getByRole("button", { name: "Shortlisted" })).toBeTruthy();
    expect(onIntent).toHaveBeenCalledWith({ name: "shortlist.set", jobId: ACME, state: "shortlisted" });
  });

  test("an optimistic shortlist is a bridge to the next live read: after an undo's refresh the database value shows", () => {
    const payload: ReactiveSurfacePayload = { variant: 1, version: 2, sections: [{ type: "TradeoffMatrix", jobIds: [ACME], showWeightSliders: false }] };
    // What production returns for a record that named no shortlist row: gathered.shortlist stays
    // empty (fixed membership), and the job's current state comes in rows.shortlistStates.
    const draw = (states: BlockRows["shortlistStates"]) => (
      <NativeSurfaceRenderer payload={payload} gathered={fixtureGathered()} rows={{ shortlistStates: states }} surfaceKey="s1" onIntent={vi.fn()} />
    );
    const { rerender } = render(draw({}));
    fireEvent.click(screen.getByRole("button", { name: "Shortlist" }));
    expect(screen.getByRole("button", { name: "Shortlisted" })).toBeTruthy();
    // The write's refresh: shortlisted in the database, though not a member of gathered.shortlist.
    rerender(draw({ [ACME]: "shortlisted" }));
    expect(screen.getByRole("button", { name: "Shortlisted" })).toBeTruthy();
    // Undo, and its refresh: no shortlist row any more.
    rerender(draw({}));
    expect(screen.getByRole("button", { name: "Shortlist" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Shortlisted" })).toBeNull();
  });

  test("a refused Mark applied does not show as applied once the refresh after the refusal arrives", () => {
    const payload: ReactiveSurfacePayload = { variant: 1, version: 2, sections: [{ type: "ApplicationWorkspace", jobId: CHRONO }] };
    const pkg = (status: "prepared" | "applied"): BlockRows => ({
      packages: { [CHRONO]: { status, resume: null, coverLetter: null, coverLetterEditedText: null, prefilledAnswers: null, applyUrl: null, ats: null } },
    });
    const draw = (g: GatheredData, rows: BlockRows) => <NativeSurfaceRenderer payload={payload} gathered={g} rows={rows} surfaceKey="s3" onIntent={vi.fn()} />;
    const { rerender } = render(draw(fixtureGathered(), pkg("prepared")));
    fireEvent.click(screen.getByRole("button", { name: "Mark applied" }));
    expect(screen.getByRole("button", { name: "Marked applied" })).toBeTruthy();
    // Refused: the refresh reads the package unchanged.
    rerender(draw(fixtureGathered(), pkg("prepared")));
    expect(screen.getByRole("button", { name: "Mark applied" })).toBeTruthy();
    // Applied elsewhere: the database value shows.
    rerender(draw(fixtureGathered(), pkg("applied")));
    expect(screen.getByRole("button", { name: "Marked applied" })).toBeTruthy();
  });

  test("an action that was not carried out ends its optimistic state at once, with no new live data", async () => {
    const payload: ReactiveSurfacePayload = { variant: 1, version: 2, sections: [{ type: "TradeoffMatrix", jobIds: [ACME], showWeightSliders: false }] };
    let settle!: (carriedOut: boolean) => void;
    const onIntent = vi.fn(() => new Promise<boolean>((r) => (settle = r)));
    render(<NativeSurfaceRenderer payload={payload} gathered={fixtureGathered()} surfaceKey="s1" onIntent={onIntent} />);
    fireEvent.click(screen.getByRole("button", { name: "Shortlist" }));
    expect(screen.getByRole("button", { name: "Shortlisted" })).toBeTruthy();
    await act(async () => settle(false));
    expect(screen.getByRole("button", { name: "Shortlist" })).toBeTruthy();
  });

  test("a Mark applied that was not carried out does not stay marked", async () => {
    const payload: ReactiveSurfacePayload = { variant: 1, version: 2, sections: [{ type: "ApplicationWorkspace", jobId: CHRONO }] };
    let settle!: (carriedOut: boolean) => void;
    const onIntent = vi.fn(() => new Promise<boolean>((r) => (settle = r)));
    const rows: BlockRows = {
      packages: { [CHRONO]: { status: "prepared", resume: null, coverLetter: null, coverLetterEditedText: null, prefilledAnswers: null, applyUrl: null, ats: null } },
    };
    render(<NativeSurfaceRenderer payload={payload} gathered={fixtureGathered()} rows={rows} surfaceKey="s3" onIntent={onIntent} />);
    fireEvent.click(screen.getByRole("button", { name: "Mark applied" }));
    expect(screen.getByRole("button", { name: "Marked applied" })).toBeTruthy();
    await act(async () => settle(false));
    expect(screen.getByRole("button", { name: "Mark applied" })).toBeTruthy();
  });

  test("TradeoffMatrix keeps the weight sliders in the DOM behind an Adjust priorities toggle", () => {
    const payload: ReactiveSurfacePayload = {
      variant: 1,
      version: 2,
      sections: [{ type: "TradeoffMatrix", jobIds: [ACME, CHRONO], showWeightSliders: true }],
    };
    render(<NativeSurfaceRenderer payload={payload} gathered={fixtureGathered()} surfaceKey="s1" onIntent={vi.fn()} />);

    const toggle = screen.getByRole("button", { name: TRADEOFF_ADJUST });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    // The toggle controls the group that holds the sliders, which stays in the DOM while collapsed.
    const group = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
    expect(group).toBeTruthy();
    expect(within(group!).getByLabelText("Remote flexibility")).toBeTruthy();

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(group!.closest("[data-expanded]")?.getAttribute("data-expanded")).toBe("true");
  });

  test("TradeoffMatrix renders no adjust toggle when the sliders are off", () => {
    const payload: ReactiveSurfacePayload = {
      variant: 1,
      version: 2,
      sections: [{ type: "TradeoffMatrix", jobIds: [ACME, CHRONO], showWeightSliders: false }],
    };
    render(<NativeSurfaceRenderer payload={payload} gathered={fixtureGathered()} surfaceKey="s1" onIntent={vi.fn()} />);
    expect(screen.queryByRole("button", { name: TRADEOFF_ADJUST })).toBeNull();
  });

  test("ApplicationWorkspace switches tabs and emits steering text", () => {
    const onIntent = vi.fn();
    const onSteer = vi.fn();
    const payload: ReactiveSurfacePayload = {
      variant: 1,
      version: 2,
      sections: [
        {
          type: "ApplicationWorkspace",
          jobId: ACME,
          highlights: [{ section: "Summary", rationale: "Highlight Go CI work" }],
          evidenceRows: [{ requirementIndex: 0, evidence: "Built Go pipelines", gap: false }],
        },
      ],
    };

    render(
      <NativeSurfaceRenderer
        payload={payload}
        gathered={fixtureGathered()}
        rows={{
          packages: {
            [ACME]: {
              status: "prepared",
              resume: {
                name: "Avery Example",
                headline: "Senior Backend Engineer",
                contact: "",
                summary: "Platform engineer",
                skills: ["Go", "Kafka"],
                experience: [],
                education: [],
                certifications: [],
              },
              coverLetter: null,
              coverLetterEditedText: null,
              prefilledAnswers: null,
              applyUrl: "https://boards.greenhouse.io/acme/jobs/1001",
              ats: "greenhouse",
            },
          },
        }}
        surfaceKey="s2"
        onIntent={onIntent}
        onSteer={onSteer}
      />,
    );

    expect(screen.getByText("Avery Example")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tighten summary" }));
    expect(onSteer).toHaveBeenCalledWith(expect.stringContaining("Acme Systems"));

    fireEvent.click(screen.getByRole("radio", { name: "Evidence (1/2)" }));
    expect(screen.getByText("Built Go pipelines")).toBeTruthy();
  });

  test("FunnelDiagnostic filters application rows when a stage KPI is clicked", () => {
    const payload: ReactiveSurfacePayload = {
      variant: 1,
      version: 2,
      sections: [{ type: "FunnelDiagnostic", takeaway: "Focus on interviewing." }],
    };

    render(
      <NativeSurfaceRenderer
        payload={payload}
        gathered={fixtureGathered()}
        rows={{ now: "2026-10-15T00:00:00.000Z" }}
        surfaceKey="s3"
        onIntent={vi.fn()}
      />,
    );

    expect(screen.getByText(/Acme Systems/)).toBeTruthy();
    expect(screen.getByText(/ChronoCloud/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Interviewing/ }));
    expect(screen.queryByText(/Acme Systems/)).toBeNull();
    expect(screen.getByText(/ChronoCloud/)).toBeTruthy();
  });
});

// Task 10 fix round 1 (A3): a filter or stage that is on shows a check, not colour alone. The theme gives a pressed
// secondary Button its soft fill and selected-colour boundary; the check is the non-colour sign.
describe("pressed toggles show a check while on", () => {
  const mark = (button: HTMLElement) => button.querySelector("[data-pressed-mark] svg");
  test("Remote only and Exclude red flags: pressed shows the check, unpressed none", () => {
    const payload: ReactiveSurfacePayload = { variant: 1, version: 2, sections: [{ type: "TradeoffMatrix", jobIds: [ACME, CHRONO], showWeightSliders: true }] };
    render(<NativeSurfaceRenderer payload={payload} gathered={fixtureGathered()} surfaceKey="pressed" onIntent={vi.fn()} />);
    for (const name of ["Remote only", "Exclude red flags"]) {
      const button = screen.getByRole("button", { name });
      expect([button.getAttribute("aria-pressed"), mark(button)]).toEqual(["false", null]);
      fireEvent.click(button);
      const pressed = screen.getByRole("button", { name });
      expect(pressed.getAttribute("aria-pressed")).toBe("true");
      expect(mark(pressed), `${name}: a pressed toggle shows its check`).not.toBeNull();
    }
  });

  test("a funnel stage tile: the selected one shows the check, the others none", () => {
    const payload: ReactiveSurfacePayload = { variant: 1, version: 2, sections: [{ type: "FunnelDiagnostic", takeaway: "Focus on interviewing." }] };
    render(<NativeSurfaceRenderer payload={payload} gathered={fixtureGathered()} rows={{ now: "2026-10-15T00:00:00.000Z" }} surfaceKey="pressed-funnel" onIntent={vi.fn()} />);
    const tile = screen.getByRole("button", { name: /Interviewing/ });
    expect(mark(tile)).toBeNull();
    fireEvent.click(tile);
    const on = screen.getByRole("button", { name: /Interviewing/ });
    expect(on.getAttribute("aria-pressed")).toBe("true");
    expect(mark(on), "the selected stage shows its check").not.toBeNull();
    const others = screen.getAllByRole("button", { pressed: false }).filter((b) => b.classList.contains("native-funnel__kpi"));
    expect(others.length).toBeGreaterThan(0);
    for (const b of others) expect(mark(b)).toBeNull();
  });
});

describe("live states (S8.1): gone, closed, failed and stale are shown as such", () => {
  const THIRD = "ashby:third:3003";
  const sections = (...s: ReactiveSurfacePayload["sections"]): ReactiveSurfacePayload => ({ variant: 1, version: 2, sections: s });
  const draw = (payload: ReactiveSurfacePayload, g: GatheredData, rows: BlockRows = {}, onSteer?: (t: string) => void) =>
    render(<NativeSurfaceRenderer payload={payload} gathered={g} rows={rows} surfaceKey="live" onIntent={vi.fn()} onSteer={onSteer} />);
  const without = (g: GatheredData, id: string): GatheredData => {
    const jobs = { ...g.jobs };
    delete jobs[id];
    return { ...g, jobs };
  };
  const closed = (g: GatheredData, id: string): GatheredData => ({ ...g, jobs: { ...g.jobs, [id]: { ...g.jobs[id], closed: true } } });
  const WITH_PACKAGE: BlockRows["packages"] = {
    [ACME]: {
      status: "prepared",
      resume: { name: "Avery Example", headline: "", contact: "", summary: "Platform engineer", skills: [], experience: [], education: [], certifications: [] },
      coverLetter: null,
      coverLetterEditedText: null,
      prefilledAnswers: null,
      applyUrl: "https://boards.greenhouse.io/acme/jobs/1001",
      ats: "greenhouse",
    },
  };

  test("a matrix of three jobs with one gone shows two ranked rows, then the gone job as a POSTING_GONE row with no scores or actions", () => {
    const g = fixtureGathered();
    const live = without(g, CHRONO);
    live.jobs[THIRD] = { ...g.jobs[ACME], jobId: THIRD, title: "Third Role", company: "Third Co" };
    live.reviews[THIRD] = { ...g.reviews[ACME], jobId: THIRD };
    const { container } = draw(
      sections({ type: "TradeoffMatrix", jobIds: [ACME, CHRONO, THIRD], showWeightSliders: false }),
      live,
      { missingJobs: [CHRONO] },
    );
    const rows = [...container.querySelectorAll("li[data-job-id]")];
    expect(rows).toHaveLength(3);
    // Ranked rows carry their rank ("#1", "#2"); the gone row has none.
    expect(rows.filter((r) => within(r as HTMLElement).queryByText(/^#\d+$/) !== null)).toHaveLength(2);
    const gone = rows[2];
    expect(gone.getAttribute("data-job-id")).toBe(CHRONO);
    expect(gone.textContent).toContain(POSTING_GONE);
    expect(gone.querySelector("button")).toBeNull();
    expect(gone.textContent).not.toMatch(/score|Staff Workflow Engineer/);
    expect(screen.getAllByText(POSTING_GONE)).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Prepare application" })).toHaveLength(2);
  });

  test("a closed job in the matrix shows POSTING_CLOSED beside its title and has no Prepare action; Shortlist stays", () => {
    const { container } = draw(sections({ type: "TradeoffMatrix", jobIds: [ACME, CHRONO], showWeightSliders: false }), closed(fixtureGathered(), CHRONO));
    const row = container.querySelector(`li[data-job-id="${CHRONO}"]`)!;
    // Beside its title: the smallest box holding both the title link and the closed line holds no action.
    let titleLine: HTMLElement | null = within(row as HTMLElement).getByRole("link", { name: /Staff Workflow Engineer/ });
    while (titleLine && !titleLine.textContent?.includes(POSTING_CLOSED)) titleLine = titleLine.parentElement;
    expect(titleLine).not.toBeNull();
    expect(row.contains(titleLine)).toBe(true);
    expect(titleLine!.querySelector("button")).toBeNull();
    expect(row.textContent).not.toContain("Prepare application");
    expect(row.querySelector("button")).not.toBeNull();
    expect(screen.getAllByRole("button", { name: "Prepare application" })).toHaveLength(1);
  });

  test("JobSpotlight for a gone job shows POSTING_GONE only: no title, scores or buttons", () => {
    const { container } = draw(sections({ type: "JobSpotlight", jobId: ACME, pitch: "Great role" }), without(fixtureGathered(), ACME), { missingJobs: [ACME] });
    expect(screen.getByText(POSTING_GONE)).toBeTruthy();
    expect(container.querySelector("button")).toBeNull();
    expect(screen.queryByText("Great role")).toBeNull();
  });

  test("JobSpotlight for a closed job shows POSTING_CLOSED and no Prepare application", () => {
    draw(sections({ type: "JobSpotlight", jobId: ACME }), closed(fixtureGathered(), ACME));
    expect(screen.getByText(POSTING_CLOSED)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Prepare application" })).toBeNull();
    expect(screen.getByRole("button", { name: "Shortlist" })).toBeTruthy();
  });

  test("ApplicationWorkspace for a gone job shows POSTING_GONE and nothing else, even when its evidence is also stale", () => {
    const { container } = draw(
      sections({ type: "ApplicationWorkspace", jobId: ACME, evidenceRows: [{ requirementIndex: 0, evidence: "Built Go pipelines", gap: false }] }),
      without(fixtureGathered(), ACME),
      { missingJobs: [ACME], staleEvidence: [ACME], packages: WITH_PACKAGE },
      vi.fn(),
    );
    expect(screen.getByText(POSTING_GONE)).toBeTruthy();
    expect(screen.queryByText(EVIDENCE_STALE)).toBeNull();
    expect(container.querySelector("button, a")).toBeNull();
    expect(screen.queryByText("Avery Example")).toBeNull();
  });

  test("ApplicationWorkspace for a closed job shows POSTING_CLOSED and drops the prepare, apply, mark applied and tailoring actions", () => {
    draw(sections({ type: "ApplicationWorkspace", jobId: ACME }), closed(fixtureGathered(), ACME), { packages: WITH_PACKAGE }, vi.fn());
    expect(screen.getByText(POSTING_CLOSED)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Prepare package" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Mark applied" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Apply/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Tighten summary" })).toBeNull();
    expect(screen.getByText("Avery Example")).toBeTruthy();
  });

  test("ApplicationWorkspace with stale evidence hides the evidence rows and highlights and shows EVIDENCE_STALE", () => {
    draw(
      sections({
        type: "ApplicationWorkspace",
        jobId: ACME,
        highlights: [{ section: "Summary", rationale: "Highlight Go CI work" }],
        evidenceRows: [{ requirementIndex: 0, evidence: "Built Go pipelines", gap: false }],
      }),
      fixtureGathered(),
      { staleEvidence: [ACME], packages: WITH_PACKAGE },
    );
    expect(screen.getByText(EVIDENCE_STALE)).toBeTruthy();
    expect(screen.queryByText(/Highlight Go CI work/)).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /Evidence/ }));
    expect(screen.getByText(EVIDENCE_STALE)).toBeTruthy();
    expect(screen.queryByText("Built Go pipelines")).toBeNull();
  });

  test("FunnelDiagnostic shows CHART_FAILED for a failed stage metric, with no stage tiles, bar or Pin button", () => {
    const g = fixtureGathered();
    g.metrics = [{ spec: { metric: "applications_by_stage", window: "all" }, n: 0, kind: "value", value: null }];
    draw(sections({ type: "FunnelDiagnostic", stageMetricRef: 0 }), g, { metricErrors: [0], now: "2026-10-15T00:00:00.000Z" });
    expect(screen.getByText(CHART_FAILED)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pin to Analytics" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Interviewing/ })).toBeNull();
    expect(screen.queryByRole("img", { name: /Pipeline distribution/ })).toBeNull();
  });

  test("FunnelDiagnostic ignores a persisted stage filter when the stage metric failed, since no tile is left to clear it", () => {
    const g = fixtureGathered();
    g.metrics = [{ spec: { metric: "applications_by_stage", window: "all" }, n: 0, kind: "value", value: null }];
    render(
      <NativeSurfaceRenderer
        payload={{ ...sections({ type: "FunnelDiagnostic", stageMetricRef: 0 }), state: { activeStage: "interviewing" } }}
        gathered={g}
        rows={{ metricErrors: [0], now: "2026-10-15T00:00:00.000Z" }}
        surfaceKey="live"
        onIntent={vi.fn()}
      />,
    );
    expect(screen.getByText(/Acme Systems/)).toBeTruthy();
    expect(screen.getByText(/ChronoCloud/)).toBeTruthy();
    expect(screen.queryByText(/Filtered:/)).toBeNull();
  });

  test("FunnelDiagnostic shows CHART_FAILED where a failed response rate or trend tile would be", () => {
    const g = fixtureGathered();
    const failed = { spec: { metric: "response_rate" as const, window: "all" as const }, n: 0, kind: "value" as const, value: null };
    g.metrics = [failed, { ...failed, spec: { metric: "weekly_activity", window: "all" } }];
    draw(sections({ type: "FunnelDiagnostic", responseRateMetricRef: 0, trendMetricRef: 1 }), g, { metricErrors: [0, 1], now: "2026-10-15T00:00:00.000Z" });
    expect(screen.getAllByText(CHART_FAILED)).toHaveLength(2);
    expect(screen.queryByText("Not enough data yet")).toBeNull();
  });
});

