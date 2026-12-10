import type { CompanyBrowseRow } from "@/lib/types";
import type { ActivityItem } from "@/lib/workspaces/activity";
import type { GeneratedDocument, GeneratedDocuments } from "@/lib/workspaces/generatedDocuments";
import type { ResumeVersion } from "@/lib/workspaces/resumeVersions";
import { emptyMemoDoc } from "@/lib/workspaces/memoSchema";
import type {
  ApplicationEvent, ApplicationRow, DocumentMeta, JobFacts, MemoDoc, MemoProposal, MemoVersion, ShortlistRow, Stage,
} from "@/lib/workspaces/types";
import type { BrowseRow } from "@/components/workspaces/BrowseAll";
import type { MemoEditorRead } from "@/components/workspaces/MemoEditor";

// Fixed sample data for the browser harness (/ui-gallery/workspaces). One very long title, company
// name, filename and unbroken token in each list, so wrapping and overflow are checked at 390px.

const LONG_TITLE = "Principal Distributed Systems Engineer, Platform Reliability and Developer Experience (Remote, EMEA or Americas)";
const LONG_COMPANY = "International Business Machines Consulting and Integrated Systems Corporation";

const job = (n: number, over: Partial<JobFacts> = {}): JobFacts => ({
  jobId: `gh:acme:${n}`,
  title: `Engineer ${n}`,
  company: "Acme Systems",
  location: "Remote",
  remote: true,
  url: `https://jobs.example.com/${n}`,
  firstSeenAt: "2026-11-18T00:00:00.000Z",
  ageDays: n,
  closed: false,
  ...over,
});

const short = (n: number, state: ShortlistRow["state"], over: Partial<ShortlistRow> = {}, jobOver: Partial<JobFacts> = {}): ShortlistRow => ({
  jobId: `gh:acme:${n}`,
  state,
  reasonCode: null,
  reasonText: null,
  briefWhy: `Matches your backend and platform background (job ${n}).`,
  briefRisk: n % 2 ? "On-call rotation is mentioned." : null,
  setBy: "system",
  updatedAt: "2026-11-20T00:00:00.000Z",
  fitScore: 92 - n,
  job: job(n, jobOver),
  ...over,
});

const shortlist: ShortlistRow[] = [
  short(1, "suggested", {}, { title: LONG_TITLE, company: LONG_COMPANY }),
  short(2, "suggested"),
  short(3, "shortlisted", { setBy: "user" }),
  short(4, "later", { setBy: "user" }),
  short(5, "skipped", { setBy: "agent", reasonCode: "red_flag", reasonText: "The posting asks for an unpaid trial week." }, { closed: true }),
  short(6, "later", { setBy: "agent" }),
];

const refreshed: ShortlistRow[] = [short(21, "suggested"), short(22, "suggested")];

const browse: BrowseRow[] = [
  { jobId: "gh:acme:31", title: LONG_TITLE, company: LONG_COMPANY, url: "https://jobs.example.com/31", fitScore: 88, pay: "$150k–$180k", ageDays: 4 },
  { jobId: "gh:acme:32", title: "Data Engineer", company: "Initech", url: "https://jobs.example.com/32", fitScore: 77.6, pay: null, ageDays: 0 },
  { jobId: "gh:acme:33", title: "Staff Engineer", company: "Globex", url: "https://jobs.example.com/33", fitScore: null, pay: "$200k", ageDays: 12 },
];

let eventId = 1;
const stageEvent = (to: Stage, from: Stage | null = null, actor: ApplicationEvent["actor"] = "user"): ApplicationEvent => ({
  id: eventId++, kind: "stage", fromStage: from, toStage: to, note: null, actor, createdAt: "2026-11-10T12:00:00.000Z",
});
const noteEvent = (note: string): ApplicationEvent => ({
  id: eventId++, kind: "note", fromStage: null, toStage: null, note, actor: "user", createdAt: "2026-11-12T12:00:00.000Z",
});

const app = (n: number, stage: Stage, over: Partial<ApplicationRow> = {}, jobOver: Partial<JobFacts> = {}): ApplicationRow => ({
  id: `app-${n}`,
  jobId: `gh:acme:${n}`,
  stage,
  closedReason: stage === "closed" ? "rejected" : null,
  nextStepOn: null,
  updatedAt: "2026-11-10T12:00:00.000Z",
  events: [stageEvent(stage)],
  documents: { resume: n % 2 === 1, cover: n % 3 === 1, outdated: n === 1 },
  job: job(n, jobOver),
  ...over,
});

const applications: ApplicationRow[] = [
  app(41, "preparing", {}, { title: LONG_TITLE, company: LONG_COMPANY }),
  app(42, "applied", { nextStepOn: "2026-12-01", events: [stageEvent("ready"), stageEvent("applied", "ready"), noteEvent("Recruiter screen booked for Tuesday.")] }),
  app(43, "interviewing", { events: [stageEvent("applied"), stageEvent("interviewing", "applied", "agent")] }),
  app(44, "closed", { closedReason: "no_response" }),
];

const proposalDoc: MemoDoc = { ...emptyMemoDoc(), role: "Senior backend or platform engineer.", compensation: "At least $180k base salary.", dealBreakers: "No relocation. No on-call rotations." };
const baseDoc: MemoDoc = { ...emptyMemoDoc(), role: "Senior backend or platform engineer.", compensation: "Market rate.", dealBreakers: "No relocation." };
const proposal: MemoProposal = {
  id: "00000000-0000-4000-8000-0000000000a1",
  baseVersion: 3,
  proposedDoc: proposalDoc,
  rationale: "You skipped four jobs for pay and two for on-call duty this week.",
  status: "pending",
  source: "interactive",
  createdAt: "2026-11-20T10:00:00.000Z",
};
const memo: MemoEditorRead = { version: 3, doc: baseDoc, pending: [proposal] };
const memoVersions: MemoVersion[] = [
  { version: 3, doc: baseDoc, changedBy: "user", createdAt: "2026-11-21T00:00:00.000Z" },
  { version: 2, doc: { ...baseDoc, role: "Backend engineer." }, changedBy: "proposal", createdAt: "2026-11-20T00:00:00.000Z" },
  { version: 1, doc: { ...baseDoc, role: "Software engineer." }, changedBy: "user", createdAt: "2026-11-19T00:00:00.000Z" },
];

const doc = (id: string, filename: string, extraction: DocumentMeta["extraction"], bytes = 20480): DocumentMeta => ({
  id, kind: "other", filename, mime: "application/pdf", bytes, extraction, createdAt: "2026-11-24T00:00:00.000Z",
});
const documents: DocumentMeta[] = [
  doc("44444444-4444-4444-8444-444444444444", "cv-2026.pdf", "ok"),
  doc("55555555-5555-4555-8555-555555555555", "scanned-letter-from-the-previous-employer-with-an-extremely-long-name-and-no-spaces-at-all.pdf", "empty", 3_400_000),
  doc("66666666-6666-4666-8666-666666666666", "notes.md", "failed", 900),
];
const resumeVersions: ResumeVersion[] = [
  { version: 2, source: "upload", documentId: documents[0].id, text: "Earlier résumé two\nSecond line", createdAt: "2026-11-22T00:00:00.000Z" },
  { version: 1, source: "restore", documentId: null, text: "Earlier résumé one", createdAt: "2026-11-20T00:00:00.000Z" },
];
const generated: GeneratedDocuments[] = [
  { job: job(51, { title: LONG_TITLE, company: LONG_COMPANY }), status: "prepared", resume: true, cover: true, outdated: false, preparedAt: "2026-11-23T00:00:00.000Z" },
  { job: job(52), status: "applied", resume: true, cover: false, outdated: true, preparedAt: "2026-11-21T00:00:00.000Z" },
];
// What View opens for either generated row: the tailored résumé and the letter's text.
const generatedDocument: GeneratedDocument = {
  resume: {
    name: "Ada Lovelace", contact: "ada@example.com", headline: "Platform engineer",
    summary: "Engineer who ships reliable platform software and leads small teams.",
    skills: ["TypeScript", "Postgres", "Kubernetes"],
    experience: [{ role: "Staff Engineer", company: "Analytical Engines", dates: "2022–Present", bullets: ["Led a platform team of six.", `Cut deploy time for ${LONG_COMPANY}.`] }],
    education: ["B.S. Mathematics"], certifications: [],
  },
  coverText: "Dear Hiring Manager,\n\nI would like to bring my platform experience to your team.\n\nSincerely,\nAda Lovelace",
};

const activity: ActivityItem[] = [
  { id: 9, label: "Moved a job on your shortlist", subject: "Engineer 5 at Acme Systems", unattended: true, undone: false, createdAt: "2026-11-25T10:00:00.000Z" },
  { id: 8, label: "Changed your pinned analytics", subject: null, unattended: false, undone: true, createdAt: "2026-11-25T09:00:00.000Z" },
];

export const SAMPLE = {
  shortlist,
  // The agent's skip (job 5) and its later move (job 6) each have an Undo.
  shortlistMarkers: { "gh:acme:5": 5, "gh:acme:6": 6 } as Record<string, number>,
  stages: { "gh:acme:3": "preparing" } as Record<string, Stage>,
  // Job 3 already has a tailored résumé, so its row offers Regenerate résumé (which asks first).
  rowDocuments: { "gh:acme:3": { resume: true, cover: false } } as Record<string, { resume: boolean; cover: boolean }>,
  refreshed,
  browse,
  applications,
  applicationMarkers: { "gh:acme:43": 43 } as Record<string, number>,
  memo,
  memoVersions,
  documents,
  resume: { text: "Experienced engineer.\nLed a platform team of six." as string | null, updatedAt: "2026-11-24T00:00:00.000Z" as string | null },
  resumeVersions,
  generated,
  generatedDocument,
  activity,
};

export const EMPTY_STATE_ROWS: typeof SAMPLE = {
  shortlist: [],
  shortlistMarkers: {},
  stages: {},
  rowDocuments: {},
  refreshed,
  browse: [],
  applications: [],
  applicationMarkers: {},
  memo: { version: 0, doc: emptyMemoDoc(), pending: [] },
  memoVersions: [],
  documents: [],
  resume: { text: null, updatedAt: null },
  resumeVersions: [],
  generated: [],
  generatedDocument,
  activity: [],
};

const company = (id: number, over: Partial<CompanyBrowseRow> = {}): CompanyBrowseRow => ({
  id,
  name: `Company ${id}`,
  ats: "greenhouse",
  token: `token${id}`,
  industry: "software_internet",
  industry_subcategory: null,
  size: "51-200",
  hq_country: "US",
  red_flags: null,
  tech_tags: ["Go", "Postgres", "Kubernetes"],
  about: "Builds developer tools for platform teams.",
  classified_at: "2026-11-01T00:00:00.000Z",
  override_verdict: null,
  ...over,
});

export const COMPANIES: CompanyBrowseRow[] = [
  company(1, { name: LONG_COMPANY, token: "internationalbusinessmachinesconsultingandintegratedsystemscorporation", override_verdict: "include", red_flags: [{ category: "other", note: "Mandatory unpaid overtime during launch weeks" }] as CompanyBrowseRow["red_flags"], tech_tags: ["TypeScript", "Rust", "PostgreSQL", "Kubernetes", "Terraform", "GraphQL", "Kafka", "Redis", "Elasticsearch", "Spark"] }),
  company(2, { override_verdict: "exclude", industry: "fintech_finance", size: "1001-5000", hq_country: "GB" }),
  company(3, { classified_at: null, industry: null, size: "unknown", hq_country: "unknown", tech_tags: null, about: null }),
  company(4, { industry: "healthcare_life_sciences", size: "5000+", hq_country: "DE", tech_tags: ["Python"] }),
  company(5),
  company(6, { override_verdict: "include", about: "A very long description. ".repeat(20) }),
];

export const EMPTY_COMPANIES: CompanyBrowseRow[] = [];

/** Twenty-five agent changes, for the agent page's activity panel in its sidebar (its height is capped there). */
export const MANY_ACTIVITY: ActivityItem[] = Array.from({ length: 25 }, (_, i) => ({
  id: 100 + i,
  label: "Moved a job on your shortlist",
  subject: `Engineer ${i + 1} at Acme Systems`,
  unattended: i % 3 === 0,
  undone: false,
  createdAt: `2026-11-25T${String(10 + (i % 12)).padStart(2, "0")}:00:00.000Z`,
}));
