import type { Distributions, PipelineSnapshot, RunSeries } from "@/lib/metrics";
import type { ClassificationJobRow } from "@/lib/classificationJobCodec";
import type { InviteTableRow } from "@/components/admin/InvitesTable";
import type { TenantTableRow } from "@/components/admin/TenantsTable";
import type { ORModel } from "@/lib/openrouter";

// Fixed data for the secondary-surfaces harness (Astryx plan Task 9). Nothing here is read from, or
// written to, a database: the analytics numbers are made up and deterministic, the tenants and invites
// are invented, and every date is fixed, so the page looks the same on every run.

export const NOW_ISO = "2026-11-24T12:00:00.000Z";

const DAY_MS = 86_400_000;
const days = (n: number) =>
  Array.from({ length: n }, (_, i) => new Date(Date.parse("2026-11-23T00:00:00Z") - (n - 1 - i) * DAY_MS).toISOString().slice(0, 10));

export const SERIES: RunSeries = {
  jobDiscovery: days(45).map((day, i) => ({
    day, new_jobs: 40 + ((i * 7) % 23), closed_jobs: 12 + ((i * 5) % 11), companies_ok: 180 + (i % 9), companies_failed: i % 6,
    run_count: 3, total_duration_seconds: 1500 + i * 11,
  })),
  review: days(45).map((day, i) => ({
    day, reviewed: 60 + ((i * 3) % 29), gate_rejected: 20 + (i % 7), approved: 9 + ((i * 2) % 8), denied: 25 + (i % 11), errors: i % 5 === 0 ? 2 : 0,
    run_count: 4, total_duration_seconds: 900 + i * 7,
  })),
  companyDiscovery: days(45).map((day, i) => ({
    day, ingested: 14 + (i % 10), reviewed: 12 + (i % 9), included: 4 + (i % 4), excluded: 6 + (i % 5), unknown: i % 3, errors: i % 7 === 0 ? 1 : 0,
    run_count: 2, total_duration_seconds: 600 + i * 5, last_backlog: 1200 - i * 9, halt_count: i === 30 ? 1 : 0,
  })),
};

const bars = (...rows: Array<[string, number]>) => rows.map(([label, count]) => ({ label, count }));
const DISTRIBUTIONS: Distributions = {
  jobsByLocation: bars(["New York, NY", 412], ["San Francisco, CA", 380], ["Austin, TX", 211], ["London, United Kingdom", 190], ["Seattle, WA", 160], ["Boston, MA", 120], ["Denver, CO", 96], ["Chicago, IL", 90], ["Toronto, Canada", 70], ["Remote – North America, Europe and Asia-Pacific time zones", 55]),
  jobsByDepartment: bars(["Engineering", 640], ["Product", 220], ["Design", 130], ["Data", 120], ["Sales", 90], ["Operations", 40]),
  jobsRemote: bars(["Remote", 410], ["Hybrid", 530], ["On-site", 760]),
  jobsByCompany: bars(["Acme Robotics", 88], ["Globex", 76], ["Initech", 64], ["Umbrella Analytics", 51], ["Hooli", 47], ["Stark Industrial Systems International", 33]),
  jobsByAts: bars(["greenhouse", 900], ["lever", 520], ["ashby", 300], ["workable", 80]),
  jobLifespan: bars(["< 1 week", 300], ["1–2 weeks", 280], ["2–4 weeks", 420], ["1–2 months", 360], ["> 2 months", 190]),
  fitScore: bars(["0–19", 90], ["20–39", 210], ["40–59", 430], ["60–79", 360], ["80–100", 110]),
  approvalsByIndustry: bars(["Software", 120], ["Fintech", 70], ["Health", 55], ["Climate", 40]),
  approvalsByRole: bars(["Backend engineer", 60], ["Frontend engineer", 52], ["Data engineer", 31], ["Product manager", 28]),
  approvalsBySeniority: bars(["Senior", 90], ["Mid", 70], ["Staff", 28], ["Junior", 11]),
  experienceMatch: bars(["Strong", 140], ["Partial", 160], ["Weak", 70]),
  workArrangement: bars(["Remote", 120], ["Hybrid", 150], ["On-site", 100]),
  companiesByAts: bars(["greenhouse", 120], ["lever", 70], ["ashby", 40]),
  companiesBySource: bars(["discovery", 150], ["manual", 30], ["import", 50]),
  includedByIndustry: bars(["Software", 60], ["Fintech", 30], ["Health", 18]),
  topTechTags: bars(["TypeScript", 210], ["Python", 190], ["React", 160], ["Postgres", 120], ["Go", 90], ["Kubernetes", 70]),
  topRedFlags: bars(["Unclear compensation", 90], ["On-call heavy", 55], ["Relocation required", 40]),
  otherRedFlags: bars(["Short runway", 20], ["Layoffs reported", 15]),
};

export const SNAPSHOT: PipelineSnapshot = {
  funnel: {
    companies: { tracked: 1520, active: 1410, discovery_sourced: 1200, reviewed: 980, include: 310, exclude: 540, unknown: 130, backlog: 420 },
    jobs: { ever_seen: 9800, open: 4200, closed: 5600, reviewed: 3100, gate_rejected: 900, approved: 410, applied: 22, denied: 1700, manual_rejected: 40, unreviewed: 1100, errors: 8 },
  },
  health: {
    jobDiscovery: {
      latest: { id: 9, started_at: "2026-11-24T08:00:00.000Z", finished_at: "2026-11-24T08:25:00.000Z", companies_ok: 180, companies_failed: 3, new_jobs: 44, closed_jobs: 12, notes: null },
      lastSuccess: { id: 9, started_at: "2026-11-24T08:00:00.000Z", finished_at: "2026-11-24T08:25:00.000Z", companies_ok: 180, companies_failed: 3, new_jobs: 44, closed_jobs: 12, notes: null },
      totals: { runs: 310, new_jobs: 9800, closed_jobs: 5600, companies_ok: 52000, companies_failed: 410 },
    },
    reviewer: {
      latest: { id: 7, started_at: "2026-11-24T09:00:00.000Z", finished_at: "2026-11-24T09:12:00.000Z", reviewed: 70, gate_rejected: 21, approved: 10, denied: 36, errors: 3, notes: null },
      lastSuccess: { id: 7, started_at: "2026-11-24T09:00:00.000Z", finished_at: "2026-11-24T09:12:00.000Z", reviewed: 70, gate_rejected: 21, approved: 10, denied: 36, errors: 3, notes: null },
      totals: { runs: 280, reviewed: 3100, gate_rejected: 900, approved: 410, denied: 1700, errors: 40 },
    },
    companyDiscovery: {
      latest: { id: 5, started_at: "2026-11-24T10:00:00.000Z", finished_at: "2026-11-24T10:08:00.000Z", status: "ok", ingested: 16, reviewed: 14, included: 5, excluded: 7, unknown: 2, errors: 0, backlog: 420, notes: null },
      lastSuccess: { id: 5, started_at: "2026-11-24T10:00:00.000Z", finished_at: "2026-11-24T10:08:00.000Z", status: "ok", ingested: 16, reviewed: 14, included: 5, excluded: 7, unknown: 2, errors: 0, backlog: 420, notes: null },
      totals: { runs: 150, ingested: 1200, reviewed: 980, included: 310, excluded: 540, errors: 12 },
      state: { halted_no_credits: false, resume_requested_at: null, backlog: 420 },
    },
  },
  distributions: DISTRIBUTIONS,
};

/** Six series, one per palette colour, for the colour check. */
export const SIX_SERIES = [
  { key: "a", name: "Alpha", color: "var(--color-data-categorical-purple)" },
  { key: "b", name: "Bravo", color: "var(--color-data-categorical-teal)" },
  { key: "c", name: "Charlie", color: "var(--color-data-categorical-orange)" },
  { key: "d", name: "Delta", color: "var(--color-data-categorical-blue)" },
  { key: "e", name: "Echo", color: "var(--color-data-categorical-pink)" },
  { key: "f", name: "Foxtrot", color: "var(--color-data-categorical-green)" },
];
export const SIX_DATA = days(6).map((day, i) => ({ day, a: 3 + i, b: 5 + ((i * 2) % 4), c: 2 + ((i * 3) % 5), d: 6 + (i % 3), e: 4 + ((i * 5) % 6), f: 1 + ((i * 4) % 7) }));

const UID = (n: number) => `0000000${n}-aaaa-4bbb-8ccc-dddddddddddd`;

export const TENANTS: TenantTableRow[] = [
  {
    userId: UID(1), email: "ada@example.com", planLabel: "Pro", pinned: "Pinned until 12/31/2026", pinnedNote: "Beta comp", comped: false,
    overridePlan: "pro", overrideExpiresOn: "2026-12-31", overrideNote: "Beta comp", subStatus: "active", renews: "12/01/2026",
    reviewsToday: 12, reviews30d: 340, resumeMonth: 4, coverMonth: 7, invitesRemaining: 3, lastRun: "11/24/2026", lastRunErrors: 0,
    activeRequests: 1, failedRequests: 0, estCost30d: "$3.40",
  },
  {
    userId: UID(2), email: "grace.hopper.with.a.very.long.address@example-company-name.org", planLabel: "Standard", pinned: null, pinnedNote: null, comped: true,
    overridePlan: "", overrideExpiresOn: "", overrideNote: "", subStatus: null, renews: "—",
    reviewsToday: 0, reviews30d: 18, resumeMonth: 1, coverMonth: 0, invitesRemaining: null, lastRun: "11/20/2026", lastRunErrors: 4,
    activeRequests: 0, failedRequests: 2, estCost30d: "$0.18",
  },
  {
    userId: UID(3), email: null, planLabel: "None", pinned: null, pinnedNote: null, comped: false,
    overridePlan: "standard", overrideExpiresOn: "", overrideNote: "", subStatus: "past_due", renews: "11/30/2026",
    reviewsToday: 3, reviews30d: 41, resumeMonth: 0, coverMonth: 2, invitesRemaining: 0, lastRun: "—", lastRunErrors: null,
    activeRequests: 0, failedRequests: 0, estCost30d: "$0.41",
  },
];

export const INVITES: InviteTableRow[] = [
  { code: "RF-ABCD-1234", note: "Founding cohort", createdBy: "Operator", sentTo: null, uses: 2, maxUses: 5, exhausted: false, expires: "2026-12-31", expired: false, created: "2026-11-01" },
  { code: "TEAM-2026", note: "A note long enough that the column has to wrap it onto more than one line to fit", createdBy: "ada@example.com", sentTo: "friend@example.com", uses: 5, maxUses: 5, exhausted: true, expires: "—", expired: false, created: "2026-11-10" },
  { code: "RF-OLD-0001", note: null, createdBy: "00000000", sentTo: null, uses: 0, maxUses: 1, exhausted: false, expires: "2026-10-01", expired: true, created: "2026-09-01" },
];

export const JOBS: ClassificationJobRow[] = [
  {
    id: 3, status: "running", model: "stealth/ox-alpha", companyCap: 500, selectionMode: "unclassified", useSerp: true, estCost: 1.25, processed: 120, errored: 3,
    serpQueries: 120, actualPromptTokens: 1000, actualCompletionTokens: 200, actualCost: null, error: null,
    createdAt: "2026-11-24T10:00:00.000Z", startedAt: "2026-11-24T10:01:00.000Z", finishedAt: null,
  },
  {
    id: 2, status: "error", model: "google/gemini-3.5-flash-lite", companyCap: 100, selectionMode: "unknown_repass", useSerp: false, estCost: 0.4, processed: 10, errored: 10,
    serpQueries: 0, actualPromptTokens: 10, actualCompletionTokens: 1, actualCost: 0.01,
    error: "OpenRouter 402: {'error': {'message': 'Insufficient credits. This account never purchased credits. Please purchase some credits to continue.', 'code': 402}} while classifying company 4411",
    createdAt: "2026-11-23T10:00:00.000Z", startedAt: "2026-11-23T10:01:00.000Z", finishedAt: "2026-11-23T10:02:00.000Z",
  },
  {
    id: 1, status: "done", model: "stealth/ox-alpha", companyCap: 50, selectionMode: "all", useSerp: false, estCost: 0, processed: 50, errored: 0,
    serpQueries: 0, actualPromptTokens: 500, actualCompletionTokens: 100, actualCost: 0,
    error: null, createdAt: "2026-11-22T10:00:00.000Z", startedAt: "2026-11-22T10:01:00.000Z", finishedAt: "2026-11-22T10:05:00.000Z",
  },
];

export const MODELS: ORModel[] = [];
export const COUNTS = { unclassified: 10_000, unknownRepass: 500, all: 29_412 };
export const SETTINGS = {
  inviteCompPlan: "standard" as const,
  inviteDefaultAllowance: 3,
  agent: {
    agentEnabled: true,
    agentBackgroundEnabled: true,
    agentVariant3Enabled: false,
    agentDailyCeilingMicros: 2_000_000,
    agentMonthlyCeilingMicros: 20_000_000,
  },
};
