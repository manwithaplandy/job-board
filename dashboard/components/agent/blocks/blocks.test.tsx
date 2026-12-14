// @vitest-environment jsdom
// The variant 1 blocks (plan Tasks 1.18 and 1.19). Every bound field comes from the
// turn's gathered data (or a database row the block is given), agent text renders as
// plain text, and every press emits one intent that passes the closed enum.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { GenerationTracker } from "@/components/generation/GenerationToastProvider";
import { ActionIntentSchema, ANSWER_MAX, type ActionIntent } from "@/lib/agent/actions/intents";
import type { GatheredData } from "@/lib/agent/gathered";
import { SurfacePayloadV1Schema, type SurfacePayloadV1, type V1Block } from "@/lib/agent/surfaces/v1/blocks";
import { JOB_A, JOB_B, SERIES_METRIC, VALUE_METRIC, gatheredFixture, jobFacts, reviewFacts } from "@/lib/agent/surfaces/v1/testFixtures";
import type { GenerationJobView } from "@/lib/generationJobCodec";
import { composeCoverLetterText } from "@/lib/rolefit/coverLetterText";
import type { TailoredResume } from "@/lib/rolefit/resumeSchema";
import { TileSpecSchema } from "@/lib/workspaces/analyticsTiles";
import { emptyMemoDoc } from "@/lib/workspaces/memoSchema";
import type { MemoProposal } from "@/lib/workspaces/types";

// The generation tracker the blocks read. Null (no provider) unless a test sets one.
const trackerHolder = vi.hoisted(() => ({ current: null as GenerationTracker | null }));
vi.mock("@/components/generation/GenerationToastProvider", () => ({ useGenerationTracker: () => trackerHolder.current }));

import {
  AgentBlocksJobsFixture,
  AgentBlocksPrepFixture,
  FIXTURE_GATHERED,
  JOBS_FIXTURE_PAYLOAD,
  PREP_FIXTURE_GATHERED,
  PREP_FIXTURE_PAYLOAD,
} from "./AgentBlocksFixture";
import { BlockList } from "./BlockList";
import { COPIED_RESET_MS } from "./DocumentPreviewBlock";
import { COMPARISON_ROW_LABELS } from "./JobComparisonBlock";
import { INTAKE_ANSWER_MAX } from "./IntakeQuestionsBlock";
import { MEMO_GONE_TEXT, MEMO_OUTDATED_TEXT } from "./MemoDiffBlock";
import { METRIC_GONE_TEXT, NO_SINGLE_FIGURE } from "./metricLabels";
import { pinTile } from "./MetricChartBlock";
import { CHART_FAILED, EVIDENCE_STALE, POSTING_CLOSED, POSTING_GONE } from "@/components/agent/native/liveStates";
import { PREP_STATUS_UNAVAILABLE_TEXT } from "./PrepChecklistBlock";
import { NO_PROFILE_TEXT } from "./ProfileReadbackBlock";
import { NO_APPLICATIONS_TEXT, STALE_NO_CLOCK_TEXT } from "./StaleListBlock";
import { UNAVAILABLE_TEXT, type BlockRows, type PackageView } from "./types";

/** A button that takes no press: the native disabled attribute or aria-disabled (Astryx keeps a disabled button focusable). */
/** What the page's live status regions hold (a component library may keep empty ones of its own, one per button). */
const announced = () => screen.getAllByRole("status").map((el) => el.textContent ?? "").filter((t) => t !== "");
const isDisabled = (el: Element) => (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true";

afterEach(() => {
  cleanup();
  trackerHolder.current = null;
});

const MISSING = "greenhouse:nowhere:999";
const PROPOSAL_ID = "00000000-0000-4000-8000-0000000000b1";
const SURFACE = "00000000-0000-4000-8000-0000000000a1";

function gathered(): GatheredData {
  const g = gatheredFixture();
  g.jobs[JOB_A] = { ...jobFacts(JOB_A), title: "Staff Platform Engineer", company: "Acme Systems", url: "https://jobs.example.com/acme/101" };
  g.jobs[JOB_B] = { ...jobFacts(JOB_B), title: "Backend Engineer", company: "Globex", url: "https://jobs.example.com/globex/202", remote: false, location: "Austin, TX" };
  g.reviews[JOB_A] = { ...reviewFacts(JOB_A, 3), fitScore: 87, payMin: 180000, payMax: 210000, payCurrency: "USD", payPeriod: "year", redFlags: ["On-call every other week"] };
  g.reviews[JOB_B] = { ...reviewFacts(JOB_B, 2), fitScore: 64, workArrangement: "onsite" };
  return g;
}

function payload(...blocks: V1Block[]): SurfacePayloadV1 {
  // Every payload a test renders is one the grammar accepts.
  return SurfacePayloadV1Schema.parse({ variant: 1, blocks });
}

function renderBlocks(blocks: V1Block[], g: GatheredData = gathered(), rows?: BlockRows) {
  const onIntent = vi.fn<(intent: ActionIntent) => void>();
  const view = render(<BlockList surfaceKey={SURFACE} payload={payload(...blocks)} gathered={g} onIntent={onIntent} rows={rows} />);
  return { ...view, onIntent };
}

/** Every intent the block emitted, each checked against the closed enum. */
function emitted(onIntent: ReturnType<typeof vi.fn>): ActionIntent[] {
  return onIntent.mock.calls.map(([intent]) => {
    expect(ActionIntentSchema.safeParse(intent).success).toBe(true);
    return intent as ActionIntent;
  });
}

const selectButtons = () => screen.getAllByRole("button", { name: /^Select(ed)? to compare: / });
// The button's name starts with the words it shows, which change once it is pressed.
const selectButton = (title: string) => screen.getByRole("button", { name: new RegExp(`^Select(ed)? to compare: ${title}$`) });

describe("job blocks", () => {
  test("JobCard shows title, company, fit and pay from gathered data, not from the payload", () => {
    renderBlocks([{ type: "JobCard", jobId: JOB_A, note: "Principal Wizard at Initech pays $900k with 99 fit." }]);
    expect(screen.getByRole("link", { name: "Staff Platform Engineer" })).toBeTruthy();
    expect(screen.getByText("Acme Systems")).toBeTruthy();
    expect(screen.getByText("87 fit")).toBeTruthy();
    expect(screen.getByText("$180k–210k")).toBeTruthy();
    // The note is shown only as the agent's own sentence, never as a bound field.
    expect(screen.queryByRole("link", { name: /Principal Wizard/ })).toBeNull();
    expect(screen.queryByText("99 fit")).toBeNull();
    expect(screen.getByText("Principal Wizard at Initech pays $900k with 99 fit.").tagName).toBe("P");
  });

  test("a job missing from gathered data renders the unavailable line and no buttons", () => {
    const { container } = renderBlocks([
      { type: "JobCard", jobId: MISSING },
      { type: "JobComparison", jobIds: [JOB_A, MISSING], rowOrder: ["pay"], verdict: "Pick A." },
      { type: "ShortlistQueue", jobIds: [MISSING] },
    ]);
    expect(screen.getAllByText(UNAVAILABLE_TEXT)).toHaveLength(3);
    // The queue keeps its fixed Compare control (disabled); no job has a button.
    const buttons = screen.queryAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Compare selected"]);
    expect(isDisabled(buttons[0])).toBe(true);
    expect(container.querySelectorAll("a")).toHaveLength(0);
  });

  test("JobComparison renders rows in the agent's rowOrder with fixed column headers", () => {
    const rowOrder = ["red_flags", "pay", "age", "requirements"] as const;
    renderBlocks([{ type: "JobComparison", jobIds: [JOB_A, JOB_B], rowOrder: [...rowOrder], verdict: "Acme pays more." }]);
    const table = screen.getByRole("table");
    const headers = within(table).getAllByRole("columnheader").map((th) => th.textContent);
    expect(headers).toEqual(["What matters", "Staff Platform EngineerAcme Systems", "Backend EngineerGlobex"]);
    const rowHeaders = within(table).getAllByRole("rowheader").map((th) => th.textContent);
    expect(rowHeaders).toEqual(rowOrder.map((r) => COMPARISON_ROW_LABELS[r]));
    const payRow = within(table).getByRole("rowheader", { name: "Pay" }).closest("tr")!;
    expect(within(payRow).getAllByRole("cell").map((td) => td.textContent)).toEqual(["$180k–210k", "Not listed"]);
    expect(screen.getByText("Acme pays more.")).toBeTruthy();
  });

  test("comparison actions emit shortlist.set, application.prepare and compare intents only", () => {
    const { onIntent } = renderBlocks([
      { type: "JobComparison", jobIds: [JOB_A, JOB_B], rowOrder: ["pay"], verdict: "Either." },
      { type: "ShortlistQueue", jobIds: [JOB_A, JOB_B] },
    ]);
    const press = (name: string) => screen.getAllByRole("button", { name }).forEach((b) => fireEvent.click(b));
    press("Shortlist");
    press("Later");
    press("Prepare application");
    selectButtons().forEach((b) => fireEvent.click(b));
    fireEvent.click(screen.getByRole("button", { name: "Compare selected" }));
    // Skip asks for the user's reason first, then sends it with the skip.
    fireEvent.click(screen.getAllByRole("button", { name: "Skip" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Pay" }));

    const intents = emitted(onIntent);
    expect(new Set(intents.map((i) => i.name))).toEqual(new Set(["shortlist.set", "application.prepare", "compare"]));
    expect(intents).toContainEqual({ name: "compare", jobIds: [JOB_A, JOB_B] });
    expect(intents).toContainEqual({ name: "application.prepare", jobId: JOB_B });
    expect(intents).toContainEqual({ name: "shortlist.set", jobId: JOB_A, state: "skipped", reasonCode: "pay" });
    expect(intents.filter((i) => i.name === "shortlist.set" && i.state === "shortlisted")).toHaveLength(4);
  });

  test("each Select to compare names its job", () => {
    renderBlocks([{ type: "ShortlistQueue", jobIds: [JOB_A, JOB_B] }]);
    expect(selectButtons().map((b) => b.getAttribute("aria-label"))).toEqual([
      "Select to compare: Staff Platform Engineer",
      "Select to compare: Backend Engineer",
    ]);
    fireEvent.click(selectButton("Backend Engineer"));
    expect(selectButton("Backend Engineer").getAttribute("aria-pressed")).toBe("true");
    // The words stay (fix round 2, B1): the pressed state is aria-pressed and the check, so the width never changes.
    expect(selectButton("Backend Engineer").getAttribute("aria-label")).toBe("Select to compare: Backend Engineer");
    expect(selectButton("Backend Engineer").textContent).toBe("Select to compare");
  });

  test("a selected job that becomes unavailable no longer counts toward Compare selected", () => {
    const blocks: V1Block[] = [{ type: "ShortlistQueue", jobIds: [JOB_A, JOB_B] }];
    const { rerender, onIntent } = renderBlocks(blocks);
    fireEvent.click(selectButton("Staff Platform Engineer"));
    fireEvent.click(selectButton("Backend Engineer"));
    const compare = () => screen.getByRole("button", { name: "Compare selected" });
    expect(isDisabled(compare())).toBe(false);
    // A refresh: JOB_B is now excluded, so the live data no longer holds it.
    const live = gathered();
    delete live.jobs[JOB_B];
    delete live.reviews[JOB_B];
    rerender(<BlockList surfaceKey={SURFACE} payload={payload(...blocks)} gathered={live} onIntent={onIntent} rows={{ missingJobs: [JOB_B] }} />);
    expect(isDisabled(compare())).toBe(true);
    fireEvent.click(compare());
    expect(onIntent).not.toHaveBeenCalled();
  });

  test("an unavailable selection does not take a compare slot from a visible one", () => {
    const C = "greenhouse:initech:303";
    const blocks: V1Block[] = [{ type: "ShortlistQueue", jobIds: [JOB_A, JOB_B, C] }];
    const g = gathered();
    g.jobs[C] = { ...jobFacts(C), title: "Data Engineer", company: "Initech" };
    const { rerender, onIntent } = renderBlocks(blocks, g);
    fireEvent.click(selectButton("Staff Platform Engineer"));
    fireEvent.click(selectButton("Backend Engineer"));
    const live = { ...g, jobs: { ...g.jobs } };
    delete live.jobs[JOB_B];
    rerender(<BlockList surfaceKey={SURFACE} payload={payload(...blocks)} gathered={live} onIntent={onIntent} rows={{ missingJobs: [JOB_B] }} />);
    fireEvent.click(selectButton("Data Engineer"));
    expect(selectButton("Staff Platform Engineer").getAttribute("aria-pressed")).toBe("true");
    const compare = screen.getByRole("button", { name: "Compare selected" });
    expect(isDisabled(compare)).toBe(false);
    fireEvent.click(compare);
    expect(emitted(onIntent)).toEqual([{ name: "compare", jobIds: [JOB_A, C] }]);
  });

  test("the posting link href is gathered.jobs[id].url", () => {
    renderBlocks([{ type: "JobCard", jobId: JOB_A }, { type: "ShortlistQueue", jobIds: [JOB_B] }]);
    expect(screen.getByRole("link", { name: "Staff Platform Engineer" }).getAttribute("href")).toBe("https://jobs.example.com/acme/101");
    expect(screen.getByRole("link", { name: "Backend Engineer" }).getAttribute("href")).toBe("https://jobs.example.com/globex/202");
  });

  test("a non-http posting url renders the title as text, not a link", () => {
    const g = gathered();
    g.jobs[JOB_A] = { ...g.jobs[JOB_A], url: "javascript:alert(1)" };
    renderBlocks([{ type: "JobCard", jobId: JOB_A }], g);
    expect(screen.getByText("Staff Platform Engineer").tagName).toBe("SPAN");
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });
});

describe("agent text", () => {
  test("agent text containing HTML or a URL renders as literal text with no anchor", () => {
    const hostile = '<a href="https://evil.example">claim</a> <img src=x onerror=alert(1)> see https://evil.example/x';
    const { container } = renderBlocks([
      { type: "Callout", tone: "warning", text: hostile },
      { type: "JobCard", jobId: JOB_A, note: hostile },
      { type: "JobComparison", jobIds: [JOB_A, JOB_B], rowOrder: ["pay"], verdict: hostile },
      { type: "ProfileReadback", note: hostile },
    ]);
    expect(screen.getAllByText(hostile)).toHaveLength(4);
    expect(container.querySelector("img")).toBeNull();
    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs.some((h) => h?.includes("evil"))).toBe(false);
    expect(container.innerHTML).toContain("&lt;a href=");
  });

  test("the surface title, intake labels and options, evidence and chart titles render as literal text with no anchor", () => {
    // Short enough for the tightest caps (an option and a chart title, 60 characters).
    const hostile = '<a href="https://evil.example">x</a> https://e.example';
    const g = gathered();
    g.metrics = [VALUE_METRIC];
    const onIntent = vi.fn();
    const { container } = render(
      <BlockList
        surfaceKey={SURFACE}
        payload={SurfacePayloadV1Schema.parse({
          variant: 1,
          title: hostile,
          blocks: [
            {
              type: "IntakeQuestions",
              questions: [
                { id: "a", label: hostile, kind: "text" },
                { id: "b", label: "Pick one", kind: "choice", options: [hostile, "Other"] },
              ],
            },
            { type: "EvidenceMap", jobId: JOB_A, rows: [{ requirementIndex: 0, evidence: hostile, gap: false }] },
            { type: "MetricChart", metricRef: 0, viz: "stat", title: hostile },
          ],
        })}
        gathered={g}
        onIntent={onIntent}
      />,
    );
    // Title, label, option, evidence and chart title: each a text node.
    expect(screen.getAllByText(hostile)).toHaveLength(5);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(hostile);
    // The chart title is also the section's accessible name, as a plain attribute.
    expect(screen.getByRole("region", { name: hostile }).getAttribute("aria-label")).toBe(hostile);
    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs.some((h) => h?.includes("evil") || h?.includes("e.example"))).toBe(false);
    expect(container.innerHTML).toContain("&lt;a href=");
  });
});

describe("intake", () => {
  test("IntakeQuestions submit emits one answer intent per question", () => {
    const { onIntent } = renderBlocks([
      {
        type: "IntakeQuestions",
        questions: [
          { id: "floor", label: "What is your pay floor?", kind: "text" },
          { id: "where", label: "Where can you work?", kind: "locations" },
          { id: "level", label: "Which level?", kind: "choice", options: ["Senior", "Staff"] },
          { id: "breakers", label: "Any deal-breakers?", kind: "multi", options: ["On-call", "Relocation", "Travel"] },
        ],
      },
    ]);
    const send = screen.getByRole("button", { name: "Send answers" }) as HTMLButtonElement;
    expect(isDisabled(send)).toBe(true);
    fireEvent.change(screen.getByLabelText("What is your pay floor?"), { target: { value: " $180k base " } });
    fireEvent.change(screen.getByLabelText("Where can you work?"), { target: { value: "Remote US\n\nAustin, TX\n" } });
    fireEvent.click(screen.getByRole("button", { name: "Staff" }));
    fireEvent.click(screen.getByRole("button", { name: "On-call" }));
    fireEvent.click(screen.getByRole("button", { name: "Travel" }));
    expect(isDisabled(send)).toBe(false);
    fireEvent.click(send);

    expect(emitted(onIntent)).toEqual([
      { name: "answer", questionId: "floor", value: "$180k base" },
      { name: "answer", questionId: "where", value: ["Remote US", "Austin, TX"] },
      { name: "answer", questionId: "level", value: "Staff" },
      { name: "answer", questionId: "breakers", value: ["On-call", "Travel"] },
    ]);
    // Sent once: the button is spent and a second press sends nothing.
    fireEvent.click(screen.getByRole("button", { name: "Answers sent" }));
    expect(onIntent).toHaveBeenCalledTimes(4);
  });

  test("the intake answer cap is the answer intent's", () => {
    expect(INTAKE_ANSWER_MAX).toBe(ANSWER_MAX);
  });
});

// Task 10 fix round 1 (A3): a chosen option or a job selected to compare shows a check, not colour alone.
describe("pressed toggles show a check while on", () => {
  const mark = (button: HTMLElement) => button.querySelector("[data-pressed-mark] svg");
  test("an intake option: chosen shows the check, not chosen none", () => {
    renderBlocks([{ type: "IntakeQuestions", questions: [{ id: "level", label: "Which level?", kind: "choice", options: ["Senior", "Staff"] }] }]);
    expect(mark(screen.getByRole("button", { name: "Staff" }))).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Staff" }));
    const staff = screen.getByRole("button", { name: "Staff" });
    expect(staff.getAttribute("aria-pressed")).toBe("true");
    expect(mark(staff), "a chosen option shows its check").not.toBeNull();
    expect(mark(screen.getByRole("button", { name: "Senior" }))).toBeNull();
  });

  test("Select to compare: selected shows the check, the other none", () => {
    renderBlocks([{ type: "ShortlistQueue", jobIds: [JOB_A, JOB_B] }]);
    expect(mark(selectButton("Backend Engineer"))).toBeNull();
    fireEvent.click(selectButton("Backend Engineer"));
    expect(mark(selectButton("Backend Engineer")), "a selected job shows its check").not.toBeNull();
    expect(mark(selectButton("Staff Platform Engineer"))).toBeNull();
  });

  // Fix round 2 (B1): the check's room is there in both states, so a press never changes a toggle's width.
  test("an unpressed toggle holds the check's room, not shown, so pressing it changes no width", () => {
    renderBlocks([
      { type: "IntakeQuestions", questions: [{ id: "level", label: "Which level?", kind: "choice", options: ["Senior", "Staff"] }] },
      { type: "ShortlistQueue", jobIds: [JOB_A, JOB_B] },
    ]);
    for (const button of [screen.getByRole("button", { name: "Senior" }), selectButton("Backend Engineer")]) {
      const room = button.querySelector<HTMLElement>("[data-pressed-mark-room]");
      expect(room, "the room is kept while off").not.toBeNull();
      expect(room!.style.visibility).toBe("hidden");
      expect(room!.querySelector("svg"), "the same icon, so the same size").not.toBeNull();
      expect(room!.getAttribute("aria-hidden")).toBe("true");
    }
  });
});

describe("surface updates", () => {
  test("a new surfaceKey remounts the blocks: Intake's Answers sent and the compare selection reset", () => {
    const p = payload(
      { type: "IntakeQuestions", questions: [{ id: "level", label: "Which level?", kind: "choice", options: ["Senior", "Staff"] }] },
      { type: "ShortlistQueue", jobIds: [JOB_A, JOB_B] },
    );
    const onIntent = vi.fn();
    const ui = (surfaceKey: string) => <BlockList surfaceKey={surfaceKey} payload={p} gathered={gathered()} onIntent={onIntent} />;
    const { rerender } = render(ui("surface-1"));
    fireEvent.click(screen.getByRole("button", { name: "Staff" }));
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));
    selectButtons().forEach((b) => fireEvent.click(b));
    expect(isDisabled(screen.getByRole("button", { name: "Compare selected" }))).toBe(false);

    // The same surface re-rendered keeps its state.
    rerender(ui("surface-1"));
    expect(screen.getByRole("button", { name: "Answers sent" })).toBeTruthy();

    // A new surface row starts fresh.
    rerender(ui("surface-2"));
    expect(screen.queryByRole("button", { name: "Answers sent" })).toBeNull();
    expect(isDisabled(screen.getByRole("button", { name: "Send answers" }))).toBe(true);
    expect(screen.getByRole("button", { name: "Staff" }).getAttribute("aria-pressed")).toBe("false");
    expect(selectButtons().map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "false"]);
    expect(isDisabled(screen.getByRole("button", { name: "Compare selected" }))).toBe(true);
  });
});

describe("memo and profile", () => {
  const proposal: MemoProposal = {
    id: PROPOSAL_ID,
    baseVersion: 2,
    proposedDoc: { ...emptyMemoDoc(), compensation: "At least $180k base." },
    rationale: "You skipped three jobs for pay.",
    status: "pending",
    source: "interactive",
    createdAt: "2026-11-20T10:00:00.000Z",
  };
  const rows: BlockRows = { memo: { current: { ...emptyMemoDoc(), compensation: "Market rate." }, version: 2, proposals: { [PROPOSAL_ID]: proposal } } };

  test("MemoDiff shows the proposal row's before and after; Approve and Decline emit memo.resolve, Edit emits memo.review", () => {
    const { onIntent } = renderBlocks([{ type: "MemoDiff", proposalId: PROPOSAL_ID }], gathered(), rows);
    expect(screen.getByText("Market rate.")).toBeTruthy();
    expect(screen.getByText("At least $180k base.")).toBeTruthy();
    expect(screen.queryByText(MEMO_OUTDATED_TEXT)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(emitted(onIntent)).toEqual([
      { name: "memo.resolve", proposalId: PROPOSAL_ID, decision: "approve" },
      { name: "memo.review", proposalId: PROPOSAL_ID },
      { name: "memo.resolve", proposalId: PROPOSAL_ID, decision: "decline" },
    ]);
  });

  test("a proposal made against an older memo version says it is out of date and offers only Review", () => {
    const { onIntent } = renderBlocks([{ type: "MemoDiff", proposalId: PROPOSAL_ID }], gathered(), {
      memo: { ...rows.memo!, version: 3 },
    });
    expect(screen.getByText(MEMO_OUTDATED_TEXT)).toBeTruthy();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Review this change"]);
    fireEvent.click(screen.getByRole("button", { name: "Review this change" }));
    expect(emitted(onIntent)).toEqual([{ name: "memo.review", proposalId: PROPOSAL_ID }]);
  });

  test("a MemoDiff whose proposal is not pending shows a fixed line and no buttons", () => {
    renderBlocks([{ type: "MemoDiff", proposalId: PROPOSAL_ID }], gathered(), {
      memo: { current: emptyMemoDoc(), version: 2, proposals: { [PROPOSAL_ID]: { ...proposal, status: "approved" } } },
    });
    expect(screen.getByText(MEMO_GONE_TEXT)).toBeTruthy();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  test("the same proposal shown twice gets two distinct heading ids", () => {
    const { container } = renderBlocks([{ type: "MemoDiff", proposalId: PROPOSAL_ID }, { type: "MemoDiff", proposalId: PROPOSAL_ID }], gathered(), rows);
    const ids = [...container.querySelectorAll("article[aria-labelledby]")].map((a) => a.getAttribute("aria-labelledby")!);
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
    for (const id of ids) expect(container.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
    expect(ids.some((id) => id.includes(PROPOSAL_ID))).toBe(false);
  });

  test("ProfileReadback shows the gathered profile summary", () => {
    const g = gathered();
    g.profile = {
      name: "Sam Rivera", titles: ["Backend Engineer"], yearsOfExperience: 8, education: ["BS Computer Science"],
      preferredLocations: ["Remote"], workAuthorized: true, needsSponsorship: null,
    };
    renderBlocks([{ type: "ProfileReadback" }], g);
    expect(screen.getByText("Sam Rivera")).toBeTruthy();
    expect(screen.getByText("8 years")).toBeTruthy();
    expect(screen.getByText("Not stated")).toBeTruthy();
    renderBlocks([{ type: "ProfileReadback" }], { ...g, profile: null });
    expect(screen.getByText(NO_PROFILE_TEXT)).toBeTruthy();
  });
});

const RESUME: TailoredResume = {
  name: "Sam Rivera",
  contact: "sam@example.com",
  headline: "Senior Backend Engineer",
  summary: "Builds reliable data platforms.",
  // Three skills: the 12 to 16 skills check fails.
  skills: ["Go", "Postgres", "Kubernetes"],
  experience: [{ role: "Backend Engineer", company: "Initrode", dates: "2019 to 2026", bullets: ["Built the billing pipeline."] }],
  education: ["BS Computer Science"],
  certifications: [],
};

const COVER = { greeting: "Dear Hiring Manager,", paragraphs: ["I build data platforms."], closing: "Sincerely,", signature: "Sam Rivera" };

// Stored Greenhouse question schemas: what a full prep writes for each posting.
const field = (name: string, type: string) => ({ name, type, options: [] });
const COVER_AND_TEXT_Q = {
  questions: [
    { label: "Cover Letter", required: false, fields: [field("cover_letter", "input_file")] },
    { label: "Why us?", required: true, fields: [field("q0", "textarea")] },
  ],
};
const TEXT_ONLY_Q = { questions: [{ label: "Why us?", required: true, fields: [field("q0", "textarea")] }] };
const COVER_ONLY_Q = { questions: [{ label: "Cover Letter", required: false, fields: [field("cover_letter", "input_file")] }] };

function pkg(over: Partial<PackageView> = {}): PackageView {
  return {
    status: "prepared", resume: RESUME, coverLetter: COVER, coverLetterEditedText: null,
    prefilledAnswers: [{ question: "Why us?", answer: "Your data work." }],
    applyUrl: "https://boards.greenhouse.io/acme/jobs/101", ats: "greenhouse", ...over,
  };
}

function generation(status: GenerationJobView["status"], over: Partial<GenerationJobView> = {}): GenerationJobView {
  return {
    id: "00000000-0000-4000-8000-0000000000d1", jobId: JOB_A, kind: "prepare", status, error: null,
    jobTitle: "Staff Platform Engineer", company: "Acme Systems",
    createdAt: "2026-11-25T10:00:00.000Z", updatedAt: status === "pending" ? "2026-11-25T10:00:00.000Z" : "2026-11-25T10:02:00.000Z",
    ...over,
  };
}

function tracker(over: Partial<GenerationTracker> = {}): GenerationTracker {
  return { pending: [], settledFeed: null, notifyStarted: vi.fn(), refresh: vi.fn(), ...over };
}

function respond(body: unknown) {
  return { ok: true, status: 200, type: "basic", redirected: false, json: async () => body };
}

const checklist = (list: HTMLElement) => within(list).getAllByRole("listitem").map((li) => li.textContent);

describe("prep checklist with the generation tracker", () => {
  afterEach(() => vi.unstubAllGlobals());

  test("a pending generation for the job shows Generating and no Prepare button; nothing is fetched", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    trackerHolder.current = tracker({ pending: [generation("pending")] });
    renderBlocks([{ type: "PrepChecklist", jobId: JOB_A }, { type: "PrepChecklist", jobId: JOB_B }]);
    const [a, b] = screen.getAllByRole("list", { name: "Prep checklist" });
    expect(checklist(a)).toEqual(["Tailored résuméGenerating", "Cover letterGenerating", "Application answersGenerating"]);
    expect(checklist(b)).toEqual(["Tailored résuméNot started", "Cover letterNot started", "Application answersNot started"]);
    expect(within(a.closest("section")!).queryByRole("button", { name: "Prepare application" })).toBeNull();
    expect(within(b.closest("section")!).getByRole("button", { name: "Prepare application" })).toBeTruthy();
    // Status changes are announced.
    expect(a.getAttribute("aria-live")).toBe("polite");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("a settle in the feed updates the items from the reloaded package row and calls onSettled once per settle", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const onSettled = vi.fn();
    const p = payload({ type: "PrepChecklist", jobId: JOB_A });
    const ui = (rows: BlockRows) => (
      <BlockList surfaceKey={SURFACE} payload={p} gathered={gathered()} onIntent={vi.fn()} rows={rows} onPrepSettled={onSettled} />
    );
    const before: BlockRows = { packages: {}, questions: { [JOB_A]: COVER_AND_TEXT_Q } };
    trackerHolder.current = tracker({ pending: [generation("pending")] });
    const { rerender } = render(ui(before));
    const list = () => screen.getByRole("list", { name: "Prep checklist" });
    expect(checklist(list())).toEqual(["Tailored résuméGenerating", "Cover letterGenerating", "Application answersGenerating"]);

    // The prep settles: the résumé and answers were written, the cover letter leg failed.
    const settled = generation("ready", { error: "Couldn't generate the cover letter. You can retry it from the job pane." });
    trackerHolder.current = tracker({ settledFeed: { seq: 1, jobs: [settled] } });
    rerender(ui(before));
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith(JOB_A);
    // Until the host reloads the package row, nothing is claimed either way.
    expect(checklist(list())).toEqual(["Tailored résuméUpdating", "Cover letterUpdating", "Application answersUpdating"]);

    // The host reloads the row: only what it holds is Ready; the missing letter failed.
    const after: BlockRows = { packages: { [JOB_A]: pkg({ coverLetter: null }) }, questions: before.questions };
    rerender(ui(after));
    expect(checklist(list())).toEqual(["Tailored résuméReady", "Cover letterFailed", "Application answers1 prefilledReady"]);
    expect(screen.getByText(settled.error!)).toBeTruthy();

    // The same feed batch again, or a settle of another job, is not reported again.
    rerender(ui(after));
    trackerHolder.current = tracker({ settledFeed: { seq: 2, jobs: [generation("ready", { id: "x", jobId: JOB_B })] } });
    rerender(ui(after));
    expect(onSettled).toHaveBeenCalledTimes(1);
    // A later settle of this job is.
    trackerHolder.current = tracker({ settledFeed: { seq: 3, jobs: [generation("ready", { id: "y", kind: "cover", updatedAt: "2026-11-25T10:09:00.000Z" })] } });
    rerender(ui(after));
    expect(onSettled).toHaveBeenCalledTimes(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("a settle from before the block mounted is not reported; the package row already holds it", () => {
    const onSettled = vi.fn();
    trackerHolder.current = tracker({ settledFeed: { seq: 4, jobs: [generation("failed")] } });
    render(
      <BlockList surfaceKey={SURFACE} payload={payload({ type: "PrepChecklist", jobId: JOB_A })} gathered={gathered()} onIntent={vi.fn()} onPrepSettled={onSettled} />,
    );
    expect(onSettled).not.toHaveBeenCalled();
    expect(checklist(screen.getByRole("list", { name: "Prep checklist" }))).toEqual([
      "Tailored résuméNot started", "Cover letterNot started", "Application answersNot started",
    ]);
  });
});

describe("prep blocks", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("without a tracker, PrepChecklist fetches once on mount, never re-polls, and aborts on unmount", async () => {
    const fetchMock = vi.fn().mockResolvedValue(respond({ generations: [generation("pending"), generation("pending", { jobId: JOB_B, id: "x" })] }));
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = renderBlocks([{ type: "PrepChecklist", jobId: JOB_A }]);
    const list = screen.getByRole("list", { name: "Prep checklist" });
    expect(checklist(list)).toEqual(["Tailored résuméNot started", "Cover letterNot started", "Application answersNot started"]);
    await waitFor(() => expect(checklist(list)).toEqual(["Tailored résuméGenerating", "Cover letterGenerating", "Application answersGenerating"]));
    expect(screen.queryByRole("button", { name: "Prepare application" })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/generations", expect.objectContaining({ redirect: "manual", signal: expect.any(AbortSignal) }));
    // No focus re-poll and no interval.
    document.dispatchEvent(new Event("visibilitychange"));
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const signal = (fetchMock.mock.calls[0][1] as RequestInit).signal!;
    expect(signal.aborted).toBe(false);
    unmount();
    expect(signal.aborted).toBe(true);
  });

  test("without a tracker, a 401 shows the fixed unavailable line and nothing retries", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 401, type: "basic", redirected: false, json: async () => null });
    vi.stubGlobal("fetch", fetchMock);
    renderBlocks([{ type: "PrepChecklist", jobId: JOB_A }], gathered(), { packages: { [JOB_A]: pkg() } });
    await waitFor(() => expect(screen.getByText(PREP_STATUS_UNAVAILABLE_TEXT)).toBeTruthy());
    // What the package row holds is still shown.
    expect(checklist(screen.getByRole("list", { name: "Prep checklist" }))).toEqual([
      "Tailored résuméReady", "Cover letterReady", "Application answers1 prefilledReady",
    ]);
    document.dispatchEvent(new Event("visibilitychange"));
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("each item is Ready only when its document is in the package row; Not needed when the posting does not ask; Failed when the generation failed", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond({ generations: [generation("failed", { jobId: JOB_B, error: "Generation failed — try again." })] })));
    renderBlocks([{ type: "PrepChecklist", jobId: JOB_A }, { type: "PrepChecklist", jobId: JOB_B }], gathered(), {
      packages: { [JOB_A]: pkg({ coverLetter: null, prefilledAnswers: [] }) },
      questions: { [JOB_A]: TEXT_ONLY_Q, [JOB_B]: COVER_ONLY_Q },
    });
    const [a, b] = screen.getAllByRole("list", { name: "Prep checklist" });
    // A: no cover-letter question, so no letter is written or charged.
    expect(checklist(a)).toEqual(["Tailored résuméReady", "Cover letterNot needed", "Application answersNot started"]);
    // B: the prep failed; it asks for a letter but has no answerable questions.
    await waitFor(() => expect(checklist(b)).toEqual(["Tailored résuméFailed", "Cover letterFailed", "Application answersNot needed"]));
    expect(screen.getByText("Generation failed — try again.")).toBeTruthy();
    // A double-encoded stored schema reads the same way.
    cleanup();
    renderBlocks([{ type: "PrepChecklist", jobId: JOB_A }], gathered(), {
      packages: { [JOB_A]: pkg({ coverLetter: null, prefilledAnswers: [] }) },
      questions: { [JOB_A]: JSON.stringify(TEXT_ONLY_Q) },
    });
    expect(checklist(screen.getByRole("list", { name: "Prep checklist" }))[1]).toBe("Cover letterNot needed");
  });

  test("PrepChecklist reads what is ready from the package row and offers prep only when nothing is", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond({ generations: [] })));
    const { onIntent } = renderBlocks([{ type: "PrepChecklist", jobId: JOB_A }, { type: "PrepChecklist", jobId: JOB_B }], gathered(), {
      packages: { [JOB_A]: pkg({ coverLetter: "not a letter" }) },
    });
    const [ready, empty] = screen.getAllByRole("list", { name: "Prep checklist" });
    expect(checklist(ready)).toEqual(["Tailored résuméReady", "Cover letterNot started", "Application answers1 prefilledReady"]);
    expect(checklist(empty)).toEqual(["Tailored résuméNot started", "Cover letterNot started", "Application answersNot started"]);
    fireEvent.click(screen.getByRole("button", { name: "Open documents" }));
    fireEvent.click(screen.getByRole("button", { name: "Prepare application" }));
    expect(emitted(onIntent)).toEqual([{ name: "open", target: "documents" }, { name: "application.prepare", jobId: JOB_B }]);
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2));
  });

  test("no block but PrepChecklist ever calls fetch", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const g = gathered();
    g.metrics = [VALUE_METRIC, SERIES_METRIC];
    renderBlocks(
      [
        { type: "Callout", tone: "info", text: "Hello." },
        { type: "JobCard", jobId: JOB_A },
        { type: "JobComparison", jobIds: [JOB_A, JOB_B], rowOrder: ["pay"], verdict: "A." },
        { type: "ShortlistQueue", jobIds: [JOB_A, JOB_B] },
        { type: "MemoDiff", proposalId: PROPOSAL_ID },
        { type: "IntakeQuestions", questions: [{ id: "a", label: "A?", kind: "text" }] },
        { type: "ProfileReadback" },
        { type: "EvidenceMap", jobId: JOB_A, rows: [{ requirementIndex: 0, evidence: "x", gap: false }] },
      ],
      g,
      { packages: { [JOB_A]: pkg() }, now: "2026-11-25T00:00:00.000Z" },
    );
    cleanup();
    renderBlocks(
      [
        { type: "DocumentPreview", jobId: JOB_A, doc: "resume" },
        { type: "StatRow", metricRefs: [0] },
        { type: "MetricChart", metricRef: 1, viz: "line", title: "Applications" },
        { type: "StaleList", limit: 3 },
      ],
      g,
      { packages: { [JOB_A]: pkg() }, now: "2026-11-25T00:00:00.000Z" },
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("EvidenceMap marks gaps and lists failed resumeChecks under the map", () => {
    const g = gathered();
    // The review marks requirement 1 (the agent's gap) and requirement 2 as not met.
    g.reviews[JOB_A] = { ...g.reviews[JOB_A], requirements: [{ text: "Requirement 0", met: true }, { text: "Requirement 1", met: false }, { text: "Requirement 2", met: false }] };
    renderBlocks(
      [
        {
          type: "EvidenceMap",
          jobId: JOB_A,
          rows: [
            { requirementIndex: 0, evidence: "Led the billing pipeline at Initrode.", gap: false },
            { requirementIndex: 1, evidence: "No Rust in the résumé.", gap: true },
            { requirementIndex: 2, evidence: "Some Kubernetes work.", gap: false },
          ],
        },
      ],
      g,
      { packages: { [JOB_A]: pkg() } },
    );
    // Requirement text comes from the review, by index.
    // The evidence rows are the block's one unnamed list (the failed checks list is named).
    const evidenceList = screen.getAllByRole("list").find((l) => !l.hasAttribute("aria-label"))!;
    const items = within(evidenceList).getAllByRole("listitem");
    expect(items.map((li) => within(li).getByText(/^Requirement \d$/).textContent)).toEqual(["Requirement 0", "Requirement 1", "Requirement 2"]);
    expect(within(items[1]).getByText("Gap")).toBeTruthy();
    expect(within(items[0]).getByText("Evidence")).toBeTruthy();
    expect(screen.getByText("1 gap noted.")).toBeTruthy();
    // Where the review says unmet but the agent saw no gap, the block says so.
    expect(within(items[1]).queryByText("The review marked this requirement as not met.")).toBeNull();
    expect(within(items[2]).getByText("The review marked this requirement as not met.")).toBeTruthy();
    const failed = screen.getByRole("list", { name: "Failed résumé checks" });
    expect(within(failed).getByText("12–16 skills (3 skills)")).toBeTruthy();
  });

  test("EvidenceMap for a job, or a review, missing from gathered data renders the unavailable line", () => {
    const g = gathered();
    delete g.reviews[JOB_B];
    const { container } = renderBlocks(
      [
        { type: "EvidenceMap", jobId: MISSING, rows: [{ requirementIndex: 0, evidence: "x", gap: false }] },
        { type: "EvidenceMap", jobId: JOB_B, rows: [{ requirementIndex: 0, evidence: "y", gap: true }] },
      ],
      g,
      { packages: { [JOB_B]: pkg() } },
    );
    expect(screen.getAllByText(UNAVAILABLE_TEXT)).toHaveLength(2);
    expect(screen.queryByText("x")).toBeNull();
    expect(screen.queryByText("y")).toBeNull();
    expect(container.querySelectorAll("li")).toHaveLength(0);
  });

  test("the apply link uses apply_url from the package row", () => {
    const { onIntent } = renderBlocks([{ type: "DocumentPreview", jobId: JOB_A, doc: "resume" }], gathered(), { packages: { [JOB_A]: pkg() } });
    const apply = screen.getByRole("link", { name: "Apply on Greenhouse" });
    expect(apply.getAttribute("href")).toBe("https://boards.greenhouse.io/acme/jobs/101");
    expect(apply.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByText("Built the billing pipeline.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mark applied" }));
    expect(emitted(onIntent)).toEqual([{ name: "application.set_stage", jobId: JOB_A, stage: "applied" }]);
  });

  test("DocumentPreview for a closed posting drops the apply controls and says the posting closed", () => {
    const g = gathered();
    g.jobs[JOB_A] = { ...g.jobs[JOB_A], closed: true };
    renderBlocks([{ type: "DocumentPreview", jobId: JOB_A, doc: "resume" }], g, { packages: { [JOB_A]: pkg() } });
    expect(screen.queryByRole("link", { name: "Apply on Greenhouse" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Mark applied" })).toBeNull();
    expect(screen.getByText(POSTING_CLOSED)).toBeTruthy();
  });

  test("DocumentPreview shows no apply link for a non-http apply_url and no Mark applied once applied", () => {
    renderBlocks([{ type: "DocumentPreview", jobId: JOB_A, doc: "cover" }], gathered(), {
      packages: { [JOB_A]: pkg({ applyUrl: "javascript:alert(1)", status: "applied", coverLetterEditedText: "My own letter." }) },
    });
    expect(screen.queryAllByRole("link").filter((a) => a.textContent?.startsWith("Apply"))).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Mark applied" })).toBeNull();
    expect(screen.getByText("Applied")).toBeTruthy();
    // The user's own edit is what they will send, so it is what is shown.
    expect(screen.getByText("My own letter.")).toBeTruthy();
  });

  test("Copy puts the document text on the clipboard, announces it, and resets after two seconds", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    renderBlocks([{ type: "DocumentPreview", jobId: JOB_A, doc: "cover" }], gathered(), { packages: { [JOB_A]: pkg() } });
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await act(async () => {});
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
    expect(announced()).toEqual(["Copied to the clipboard."]);
    expect(writeText).toHaveBeenCalledWith(composeCoverLetterText(COVER));
    await act(async () => {
      vi.advanceTimersByTime(COPIED_RESET_MS - 1);
    });
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
    expect(announced()).toEqual([]);
  });

  test("only a rate in StatRow shows n; other counts say what they count; a null rate shows 'not enough data yet'", () => {
    const g = gathered();
    g.metrics = [
      { spec: { metric: "response_rate", window: "30d" }, n: 12, kind: "value", value: 0.25 },
      { spec: { metric: "response_rate", window: "7d" }, n: 3, kind: "value", value: null },
      { spec: { metric: "stale_applications", window: "all" }, n: 9, kind: "value", value: 2 },
      { spec: { metric: "memo_changes", window: "90d" }, n: 4, kind: "value", value: 4 },
    ];
    renderBlocks([{ type: "StatRow", metricRefs: [0, 1, 2, 3] }], g);
    const items = screen.getAllByRole("term").map((dt) => dt.parentElement!);
    expect(items).toHaveLength(4);
    expect(within(items[0]).getByText("25%")).toBeTruthy();
    expect(within(items[0]).getByText("n = 12 · Last 30 days")).toBeTruthy();
    expect(within(items[1]).getByText(/not enough data yet/i)).toBeTruthy();
    expect(within(items[1]).getByText("n = 3 · Last 7 days")).toBeTruthy();
    // Not a rate: the count is named for what it counts, never "n =".
    expect(within(items[2]).getByText("2")).toBeTruthy();
    expect(within(items[2]).getByText("of 9 applications at Applied · All time")).toBeTruthy();
    expect(within(items[3]).getByText("Last 90 days")).toBeTruthy();
    expect(items.slice(2).some((i) => i.textContent?.includes("n ="))).toBe(false);
  });

  test("a rows metric in StatRow never shows its count as the figure; the count line names what it counts", () => {
    const g = gathered();
    g.metrics = [
      { spec: { metric: "time_in_stage", window: "all" }, n: 14, kind: "rows", columns: ["stage", "median_days", "moves"], rows: [["applied", 6.5, 10], ["interviewing", 3, 4]] },
      { spec: { metric: "fit_shortlisted_vs_applied", window: "30d" }, n: 42, kind: "rows", columns: ["group", "avg_fit", "jobs"], rows: [["shortlisted", 81, 30], ["applied", 77, 12]] },
      { spec: { metric: "applications_by_stage", groupBy: "stage", window: "90d" }, n: 9, kind: "rows", columns: ["stage", "count"], rows: [["applied", 9]] },
    ];
    renderBlocks([{ type: "StatRow", metricRefs: [0, 1, 2] }, { type: "MetricChart", metricRef: 0, viz: "stat", title: "Days in stage" }], g);
    const items = screen.getAllByRole("term").map((dt) => dt.parentElement!);
    expect(within(items[0]).getByText(NO_SINGLE_FIGURE)).toBeTruthy();
    expect(within(items[0]).getByText("from 14 stage moves · All time")).toBeTruthy();
    expect(within(items[0]).queryByText("14")).toBeNull();
    expect(within(items[1]).getByText(NO_SINGLE_FIGURE)).toBeTruthy();
    expect(within(items[1]).getByText("from 42 fit scores · Last 30 days")).toBeTruthy();
    expect(within(items[2]).getByText("9")).toBeTruthy();
    expect(within(items[2]).getByText("9 applications in all · Last 90 days")).toBeTruthy();
    // The chart's subtitle uses the same wording.
    const chart = screen.getByRole("region", { name: "Days in stage" });
    expect(within(chart).getByText(NO_SINGLE_FIGURE)).toBeTruthy();
    expect(within(chart).getByText("Median days in each stage · All time · from 14 stage moves")).toBeTruthy();
    expect(document.body.textContent).not.toContain("n =");
  });

  test("a metric ref past the gathered metrics renders the gone line, in StatRow as a term and its description", () => {
    const g = gathered();
    g.metrics = [VALUE_METRIC];
    renderBlocks([{ type: "StatRow", metricRefs: [0, 7] }, { type: "MetricChart", metricRef: 7, viz: "bar", title: "Gone" }], g);
    const gone = screen.getAllByText(METRIC_GONE_TEXT);
    expect(gone).toHaveLength(2);
    expect(gone[0].tagName).toBe("DD");
    expect(gone[0].parentElement!.querySelector("dt")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Pin to Analytics" })).toBeNull();
  });

  test("a metric ref in rows.metricErrors shows CHART_FAILED in MetricChart and StatRow, never the placeholder value, with no Pin button", () => {
    const g = gathered();
    g.metrics = [VALUE_METRIC, { spec: { metric: "response_rate", window: "all" }, n: 0, kind: "value", value: null }];
    renderBlocks(
      [{ type: "StatRow", metricRefs: [0, 1] }, { type: "MetricChart", metricRef: 1, viz: "stat", title: "Failed one" }, { type: "MetricChart", metricRef: 0, viz: "stat", title: "Fine one" }],
      g,
      { metricErrors: [1] },
    );
    const failed = screen.getAllByText(CHART_FAILED);
    expect(failed).toHaveLength(2);
    expect(failed[0].tagName).toBe("DD");
    expect(screen.queryByText("Not enough data yet")).toBeNull();
    // Only the healthy chart offers Pin.
    expect(screen.getAllByRole("button", { name: "Pin to Analytics" })).toHaveLength(1);
    expect(screen.queryByRole("region", { name: "Failed one" })).toBeNull();
  });

  test("a closed job's JobCard shows Closed and offers no Prepare application", () => {
    const g = gathered();
    g.jobs[JOB_A] = { ...g.jobs[JOB_A], closed: true };
    renderBlocks([{ type: "JobCard", jobId: JOB_A }], g);
    expect(screen.getByText("Closed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Prepare application" })).toBeNull();
    expect(screen.getByRole("button", { name: "Shortlist" })).toBeTruthy();
  });

  test("a JobCard for a job in rows.missingJobs shows POSTING_GONE and no buttons; one merely absent keeps the older line", () => {
    const { container } = renderBlocks([{ type: "JobCard", jobId: JOB_A }, { type: "JobCard", jobId: MISSING }], (() => { const g = gathered(); delete g.jobs[JOB_A]; return g; })(), { missingJobs: [JOB_A] });
    expect(screen.getByText(POSTING_GONE)).toBeTruthy();
    expect(screen.getByText(UNAVAILABLE_TEXT)).toBeTruthy();
    expect(container.querySelector("button")).toBeNull();
  });

  test("a closed job's DocumentPreview and PrepChecklist offer no Apply link, Mark applied or Prepare application", () => {
    const g = gathered();
    g.jobs[JOB_A] = { ...g.jobs[JOB_A], closed: true };
    const rows = { packages: { [JOB_A]: pkg() } };
    renderBlocks([{ type: "DocumentPreview", jobId: JOB_A, doc: "resume" }], g, rows);
    expect(screen.queryByRole("link", { name: /Apply on/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Mark applied" })).toBeNull();
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
    cleanup();
    renderBlocks([{ type: "PrepChecklist", jobId: JOB_A }], g, { packages: {} });
    expect(screen.queryByRole("button", { name: "Prepare application" })).toBeNull();
    cleanup();
    renderBlocks([{ type: "DocumentPreview", jobId: JOB_A, doc: "resume" }], gathered(), rows);
    expect(screen.getByRole("link", { name: /Apply on/ })).toBeTruthy();
  });

  test("EvidenceMap for a job in rows.staleEvidence hides its rows and shows EVIDENCE_STALE", () => {
    const { container } = renderBlocks(
      [{ type: "EvidenceMap", jobId: JOB_A, rows: [{ requirementIndex: 0, evidence: "Led the billing pipeline.", gap: false }] }],
      gathered(),
      { staleEvidence: [JOB_A], packages: { [JOB_A]: pkg() } },
    );
    expect(screen.getByText(EVIDENCE_STALE)).toBeTruthy();
    expect(screen.queryByText("Led the billing pipeline.")).toBeNull();
    expect(container.querySelectorAll("li")).toHaveLength(0);
    expect(screen.queryByText(/gaps? noted/)).toBeNull();
  });

  test("Pin to Analytics emits analytics.pin with a tile that passes TileSpecSchema", () => {
    const g = gathered();
    g.metrics = [
      { spec: { metric: "applications_by_stage", groupBy: "stage", filter: { stage: ["applied", "interviewing"] }, window: "90d" }, n: 7, kind: "rows", columns: ["stage", "count"], rows: [["applied", 5], ["interviewing", 2]] },
      VALUE_METRIC,
    ];
    const { onIntent } = renderBlocks([
      { type: "MetricChart", metricRef: 0, viz: "bar", title: "Where your applications are" },
      { type: "MetricChart", metricRef: 1, viz: "stat", title: "Response rate" },
    ], g);
    screen.getAllByRole("button", { name: "Pin to Analytics" }).forEach((b) => fireEvent.click(b));
    const intents = emitted(onIntent);
    expect(intents.map((i) => i.name)).toEqual(["analytics.pin", "analytics.pin"]);
    for (const intent of intents) {
      if (intent.name !== "analytics.pin") throw new Error("unexpected intent");
      expect(TileSpecSchema.safeParse(intent.tile).success).toBe(true);
    }
    const [bar, stat] = intents.map((i) => (i.name === "analytics.pin" ? i.tile : null));
    expect(bar).toMatchObject({ metric: "applications_by_stage", groupBy: "stage", filter: { stage: ["applied", "interviewing"] }, window: "90d", viz: "bar", title: "Where your applications are" });
    expect(stat).toMatchObject({ metric: "response_rate", viz: "stat", size: "small" });
    // The same chart gets the same tile id, so pinning it twice is caught.
    expect(pinTile(g.metrics[0].spec, "bar", "Another title").id).toBe(bar!.id);
    expect(pinTile(g.metrics[0].spec, "table", "Where").id).not.toBe(bar!.id);
  });

  test("charts sit inside data-ui-visual=\"data-viz\"", () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const g = gathered();
    g.metrics = [
      SERIES_METRIC,
      { spec: { metric: "skip_reasons", groupBy: "reason", window: "30d" }, n: 4, kind: "rows", columns: ["reason", "count"], rows: [["pay", 3], ["location", 1]] },
      VALUE_METRIC,
    ];
    renderBlocks([
      { type: "MetricChart", metricRef: 0, viz: "line", title: "Applications" },
      { type: "MetricChart", metricRef: 1, viz: "table", title: "Skips" },
      { type: "MetricChart", metricRef: 1, viz: "funnel", title: "Skips as bars" },
      { type: "MetricChart", metricRef: 2, viz: "stat", title: "Responses" },
    ], g);
    const charts = ["Applications", "Skips", "Skips as bars", "Responses"].map((name) => screen.getByRole("region", { name }));
    expect(charts).toHaveLength(4);
    for (const chart of charts) {
      const visual = chart.querySelector('[data-ui-visual="data-viz"]');
      expect(visual).not.toBeNull();
      expect(visual!.textContent).toContain(chart.getAttribute("aria-label")!);
    }
    expect(within(charts[1] as HTMLElement).getByText("pay")).toBeTruthy();
  });

  test("StaleList lists quiet applied applications by the catalog clock, oldest first", () => {
    const g = gathered();
    const app = (id: string, jobId: string, stage: "applied" | "interviewing", updatedAt: string) => ({
      id, jobId, stage, closedReason: null, nextStepOn: null, updatedAt, job: g.jobs[jobId], events: [],
      documents: { resume: true, cover: false, outdated: false },
    });
    g.applications = [
      app("a1", JOB_A, "applied", "2026-11-01T00:00:00.000Z"),
      app("a2", JOB_B, "applied", "2026-11-20T00:00:00.000Z"),
      app("a3", JOB_B, "interviewing", "2026-10-01T00:00:00.000Z"),
    ];
    const { onIntent } = renderBlocks([{ type: "StaleList", limit: 5 }], g, { now: "2026-11-25T00:00:00.000Z" });
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(1);
    expect(within(items[0]).getByText("24 days with no news")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close as no response" }));
    expect(emitted(onIntent)).toEqual([{ name: "application.set_stage", jobId: JOB_A, stage: "closed", closedReason: "no_response" }]);
    cleanup();
    renderBlocks([{ type: "StaleList", limit: 5 }], { ...g, applications: [] }, { now: "2026-11-25T00:00:00.000Z" });
    expect(screen.getByText(NO_APPLICATIONS_TEXT)).toBeTruthy();
  });

  test("StaleList without the catalog clock shows the fixed line and no rows or buttons", () => {
    const g = gathered();
    g.applications = [
      {
        id: "a1", jobId: JOB_A, stage: "applied", closedReason: null, nextStepOn: null, updatedAt: "2026-11-24T00:00:00.000Z",
        job: g.jobs[JOB_A], events: [], documents: { resume: true, cover: false, outdated: false },
      },
    ];
    renderBlocks([{ type: "StaleList", limit: 5 }], g);
    expect(screen.getByText(STALE_NO_CLOCK_TEXT)).toBeTruthy();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    cleanup();
    // An unparseable clock is the same as none.
    renderBlocks([{ type: "StaleList", limit: 5 }], g, { now: "not a time" });
    expect(screen.getByText(STALE_NO_CLOCK_TEXT)).toBeTruthy();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  test("prep blocks for a job missing from gathered data render the unavailable line and no buttons", () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond({ generations: [] })));
    renderBlocks([
      { type: "PrepChecklist", jobId: MISSING },
      { type: "DocumentPreview", jobId: MISSING, doc: "resume" },
    ], gathered(), { packages: { [MISSING]: pkg() } });
    expect(screen.getAllByText(UNAVAILABLE_TEXT)).toHaveLength(2);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });
});

describe("visual fixtures", () => {
  test("the agent-blocks-jobs fixture is a valid payload whose job ids were all gathered", () => {
    const parsed = SurfacePayloadV1Schema.parse(JOBS_FIXTURE_PAYLOAD);
    const ids = parsed.blocks.flatMap((b) => ("jobId" in b ? [b.jobId] : "jobIds" in b ? b.jobIds : []));
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) expect(Object.keys(FIXTURE_GATHERED.jobs)).toContain(id);
    render(<AgentBlocksJobsFixture />);
    expect(screen.queryByText(UNAVAILABLE_TEXT)).toBeNull();
    expect(screen.queryByText(MEMO_GONE_TEXT)).toBeNull();
    expect(screen.queryByText(MEMO_OUTDATED_TEXT)).toBeNull();
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
  });

  test("the agent-blocks-prep fixture is a valid payload whose ids and metric refs all resolve", () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond({ generations: [] })));
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    try {
      const parsed = SurfacePayloadV1Schema.parse(PREP_FIXTURE_PAYLOAD);
      const ids = parsed.blocks.flatMap((b) => ("jobId" in b ? [b.jobId] : []));
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) expect(Object.keys(PREP_FIXTURE_GATHERED.jobs)).toContain(id);
      render(<AgentBlocksPrepFixture />);
      expect(screen.queryByText(UNAVAILABLE_TEXT)).toBeNull();
      expect(screen.queryByText(METRIC_GONE_TEXT)).toBeNull();
      expect(screen.queryByText(NO_APPLICATIONS_TEXT)).toBeNull();
      expect(screen.queryByText(STALE_NO_CLOCK_TEXT)).toBeNull();
      expect(screen.getByRole("link", { name: "Apply on Greenhouse" })).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
