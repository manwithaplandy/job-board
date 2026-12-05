// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { emptyGathered, type GatheredData } from "@/lib/agent/gathered";
import type { ReactiveSurfacePayload } from "@/lib/agent/surfaces/native/schema";
import { NativeSurfaceRenderer } from "./NativeSurfaceRenderer";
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
    fireEvent.change(screen.getByLabelText("Remote flexibility"), { target: { value: "80" } });
    fireEvent.change(screen.getByLabelText("Compensation"), { target: { value: "10" } });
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

  test("TradeoffMatrix keeps the weight sliders in the DOM behind an Adjust priorities toggle", () => {
    const payload: ReactiveSurfacePayload = {
      variant: 1,
      version: 2,
      sections: [{ type: "TradeoffMatrix", jobIds: [ACME, CHRONO], showWeightSliders: true }],
    };
    const { container } = render(
      <NativeSurfaceRenderer payload={payload} gathered={fixtureGathered()} surfaceKey="s1" onIntent={vi.fn()} />,
    );

    const toggle = screen.getByRole("button", { name: TRADEOFF_ADJUST });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    const group = container.querySelector(".rf-native-sliders");
    expect(group).toBeTruthy();
    expect(screen.getByLabelText("Remote flexibility")).toBeTruthy();
    expect(toggle.getAttribute("aria-controls")).toBe(group?.id);

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector(".rf-native-controls")?.getAttribute("data-expanded")).toBe("true");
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
