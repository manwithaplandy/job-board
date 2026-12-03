import { describe, expect, test } from "vitest";
import { z } from "zod";
import { emptyGathered, type GatheredData } from "@/lib/agent/gathered";
import { withoutTuples } from "@/lib/agent/tools/present";
import { ReactiveSurfacePayloadSchema, resolveDefaultDisplayMode } from "./schema";
import { validateNativeSurface } from "./validate";
import { computeWeightedRank, DEFAULT_WEIGHTS, hasSignificantWeightShift } from "./ranking";

const ACME = "greenhouse:acme:1001";
const CHRONO = "lever:chrono:2002";
const PROPOSAL = "11111111-1111-4111-8111-111111111111";

function sampleGathered(): GatheredData {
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
        skillGaps: ["React depth"],
        requirements: [
          { text: "Go backend", met: true },
          { text: "CI pipelines", met: true },
          { text: "React UI", met: false },
        ],
        reasoning: "Strong remote fit",
        stale: false,
      },
      [CHRONO]: {
        jobId: CHRONO,
        verdict: "approve",
        fitScore: 88,
        skillsScore: 95,
        experienceScore: 92,
        compScore: 96,
        payMin: 225_000,
        payMax: 255_000,
        payCurrency: "USD",
        payPeriod: "yearly",
        workArrangement: "Hybrid",
        seniority: "Staff",
        redFlags: ["Two days on-site"],
        skillGaps: [],
        requirements: [
          { text: "Go & Kafka", met: true },
          { text: "State machines", met: true },
        ],
        reasoning: "Top comp and stack",
        stale: false,
      },
    },
    metrics: [
      {
        spec: { metric: "applications_by_stage", window: "30d" },
        n: 14,
        kind: "rows",
        columns: ["stage", "count"],
        rows: [
          ["applied", 10],
          ["interviewing", 4],
        ],
      },
    ],
  };
}

describe("Reactive Native schema & validator", () => {
  test("accepts valid payloads covering all 8 section types", async () => {
    const g = sampleGathered();
    const res = await validateNativeSurface(
      {
        variant: 1,
        version: 2,
        title: "Backend & Platform Overview",
        state: { weights: { remote: 50, pay: 30, fit: 20, requirements: 0 }, remoteOnly: false },
        sections: [
          { type: "TradeoffMatrix", jobIds: [ACME, CHRONO], showWeightSliders: true, payFloor: 180_000, verdict: "Acme wins on remote." },
          {
            type: "ApplicationWorkspace",
            jobId: ACME,
            defaultTab: "resume",
            highlights: [{ section: "Summary", rationale: "Lead with Go CI orchestration" }],
            evidenceRows: [{ requirementIndex: 0, evidence: "9y Go at FinPay", gap: false }],
          },
          { type: "FunnelDiagnostic", stageMetricRef: 0, takeaway: "Healthy interview conversion." },
          { type: "JobSpotlight", jobId: CHRONO, pitch: "Top band pay", watchout: "Hybrid 2d" },
          { type: "MemoProposal", proposalId: PROPOSAL },
          { type: "Callout", tone: "info", text: "Based on 2 reviewed matches." },
        ],
      },
      { userId: "u1", gathered: g, checkProposal: async () => true },
    );
    expect(res.ok).toBe(true);
  });

  test("rejects un-gathered jobId, out-of-range requirementIndex, and unknown metricRef", async () => {
    const g = sampleGathered();
    const res = await validateNativeSurface(
      {
        variant: 1,
        version: 2,
        sections: [
          { type: "JobSpotlight", jobId: "greenhouse:missing:999" },
          {
            type: "ApplicationWorkspace",
            jobId: ACME,
            evidenceRows: [{ requirementIndex: 9, evidence: "nope", gap: false }],
          },
          { type: "FunnelDiagnostic", stageMetricRef: 4 },
        ],
      },
      { userId: "u1", gathered: g, checkProposal: async () => false },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.some((e) => e.includes("was not read this turn"))).toBe(true);
      expect(res.errors.some((e) => e.includes("no requirement 9"))).toBe(true);
      expect(res.errors.some((e) => e.includes("no metric 4"))).toBe(true);
    }
  });

  test("resolveDefaultDisplayMode picks canvas for ApplicationWorkspace and inline for JobSpotlight", () => {
    expect(
      resolveDefaultDisplayMode({
        variant: 1,
        version: 2,
        sections: [{ type: "ApplicationWorkspace", jobId: ACME }],
      }),
    ).toBe("canvas");
    expect(
      resolveDefaultDisplayMode({
        variant: 1,
        version: 2,
        sections: [{ type: "JobSpotlight", jobId: ACME }],
      }),
    ).toBe("inline");
    expect(
      resolveDefaultDisplayMode({
        variant: 1,
        version: 2,
        displayMode: "inline",
        sections: [{ type: "ApplicationWorkspace", jobId: ACME }],
      }),
    ).toBe("inline");
  });

  test("JSON Schema export has no draft-7 array-form tuple items", () => {
    const schema = withoutTuples(z.toJSONSchema(ReactiveSurfacePayloadSchema, { io: "input", target: "draft-7" }));
    const serialized = JSON.stringify(schema);
    expect(serialized).not.toContain('"items":[');
  });
});

describe("computeWeightedRank", () => {
  test("shifts winner between remote-heavy and pay-heavy weights while keeping DB pay intact", () => {
    const g = sampleGathered();
    const remoteFirst = computeWeightedRank([ACME, CHRONO], g, { remote: 80, pay: 10, fit: 5, requirements: 5 }, { payFloor: 180_000 });
    expect(remoteFirst[0]?.jobId).toBe(ACME);
    expect(remoteFirst[0]?.review?.payMin).toBe(185_000);
    expect(remoteFirst[0]?.salaryBand?.floorPct).not.toBeNull();

    const payFirst = computeWeightedRank([ACME, CHRONO], g, { remote: 5, pay: 80, fit: 10, requirements: 5 }, { payFloor: 180_000 });
    expect(payFirst[0]?.jobId).toBe(CHRONO);
    expect(payFirst[0]?.review?.payMax).toBe(255_000);
  });

  test("filters remoteOnly and hideFlagged accurately", () => {
    const g = sampleGathered();
    expect(computeWeightedRank([ACME, CHRONO], g, DEFAULT_WEIGHTS, { remoteOnly: true }).map((r) => r.jobId)).toEqual([ACME]);
    expect(computeWeightedRank([ACME, CHRONO], g, DEFAULT_WEIGHTS, { hideFlagged: true }).map((r) => r.jobId)).toEqual([ACME]);
  });

  test("detects significant weight shifts >= 25 points", () => {
    expect(hasSignificantWeightShift(DEFAULT_WEIGHTS, { ...DEFAULT_WEIGHTS, remote: 45 })).toBe(false);
    expect(hasSignificantWeightShift(DEFAULT_WEIGHTS, { ...DEFAULT_WEIGHTS, remote: 55 })).toBe(true);
  });
});
