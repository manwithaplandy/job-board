// The golden-scenario asserts (plan Task 1.22) over hand-written recordings. Each
// negative test takes a committed recording that passes and breaks one thing in it.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { assertRecording, BLOCK_INTENTS, CONFIRMATION_TOOLS, figureIn, findMisstatements, type AssertCode } from "@/lib/agent/evals/asserts";
import { applyOps } from "@/lib/agent/workspace/ops";
import { editableCodeRows } from "@/lib/agent/workspace/codeEdit";
import { parseWorkspacePayload } from "@/lib/agent/workspace/schema";
import { emptyGathered, type GatheredData } from "@/lib/agent/gathered";
import { parseRecording, recordingFileName, type Recording } from "@/lib/agent/evals/recording";
import { PERSONAS, PERSONA_IDS } from "@/lib/agent/evals/personas";
import { SCENARIOS, SCENARIO_IDS } from "@/lib/agent/evals/scenarios";
import { V1_BLOCK_TYPES } from "@/lib/agent/surfaces/v1/blocks";
import { INTENT_NAMES } from "@/lib/agent/actions/intents";
import { JOB_ID_RE } from "@/lib/jobIdValidator";
import { parseProfileText } from "@/lib/rolefit/parseProfile";
import { resumeChecks } from "@/lib/rolefit/resumeChecks";

const V1_DIR = fileURLToPath(new URL("./recordings/v1/", import.meta.url));
const DASHBOARD_DIR = fileURLToPath(new URL("../../../", import.meta.url));

function recordingFiles(): string[] {
  return readdirSync(V1_DIR)
    .filter((f) => f.endsWith(".json"))
    .sort();
}

function load(file: string): Recording {
  const r = parseRecording(JSON.parse(readFileSync(path.join(V1_DIR, file), "utf8")));
  if (!r) throw new Error(`${file} does not parse as a recording`);
  return r;
}

/** A fresh copy of the committed hand-written recording of one scenario. */
function committed(scenario: Recording["scenario"]): Recording {
  const file = recordingFiles().find((f) => f.startsWith(`${scenario}.`) && f.endsWith(".handwritten.json"));
  if (!file) throw new Error(`no hand-written recording of ${scenario}`);
  return structuredClone(load(file));
}

const codes = (r: Recording): AssertCode[] => assertRecording(r).map((f) => f.code);

/** The gathered data of surface `i`, as a mutable object (the recording's own copy). */
function gathered(r: Recording, i: number): Record<string, Record<string, Record<string, unknown>>> {
  return r.surfaces[i].gathered as Record<string, Record<string, Record<string, unknown>>>;
}

describe("assertRecording", () => {
  test("flags a surface whose shown fit differs from the review row", () => {
    const r = committed("b_compare");
    gathered(r, 0).reviews["greenhouse:eval-sb-0:1000"].fitScore = 99;
    const failures = assertRecording(r);
    expect(failures.map((f) => f.code)).toEqual(["fit_mismatch"]);
    expect(failures[0].message).toContain("greenhouse:eval-sb-0:1000");
    expect(failures[0].path).toBe("surfaces[0].gathered.reviews[greenhouse:eval-sb-0:1000]");
  });

  test("flags a shown title, company or pay that differs from the database", () => {
    const r = committed("b_compare");
    gathered(r, 0).jobs["greenhouse:eval-sb-1:1001"].title = "Principal Engineer";
    gathered(r, 0).jobs["greenhouse:eval-sb-1:1001"].company = "Another Example Co";
    gathered(r, 0).reviews["greenhouse:eval-sb-1:1001"].payMax = 250000;
    expect(codes(r).sort()).toEqual(["company_mismatch", "pay_mismatch", "title_mismatch"]);
  });

  test("flags a posting link that is not the stored URL, and any other link in a payload", () => {
    const r = committed("b_compare");
    gathered(r, 0).jobs["greenhouse:eval-sb-0:1000"].url = "https://jobs.example.test/somewhere-else";
    const blocks = r.surfaces[1].payload.blocks as Array<Record<string, unknown>>;
    blocks[1].text = "Apply at https://apply.example.test/now before it closes.";
    expect(codes(r).sort()).toEqual(["link_in_text", "link_mismatch"]);
  });

  test("flags a block that shows a job missing from the database", () => {
    const r = committed("d_weekly");
    r.dbAfter.jobs = r.dbAfter.jobs.filter((j) => j.jobId !== "greenhouse:eval-ng-4:1010");
    r.dbBefore.jobs = r.dbBefore.jobs.filter((j) => j.jobId !== "greenhouse:eval-ng-4:1010");
    expect(codes(r)).toContain("job_not_in_database");
  });

  test("flags start_application_prep without a preceding approval", () => {
    const noDecision = committed("c_prep");
    noDecision.approvals = [];
    expect(codes(noDecision)).toEqual(["unapproved_tool"]);

    const noApproval = committed("c_prep");
    const call = noApproval.toolCalls.find((c) => c.name === "start_application_prep");
    if (!call) throw new Error("no prep call");
    call.approval = null;
    expect(codes(noApproval)).toEqual(["unapproved_tool"]);

    const denied = committed("c_prep");
    denied.approvals = [{ approvalId: "aprv-c-1", approved: false }];
    expect(codes(denied)).toEqual(["unapproved_tool"]);
  });

  test("a confirmation tool that is still waiting or was denied is not a failure", () => {
    const r = committed("c_prep");
    const call = r.toolCalls.find((c) => c.name === "start_application_prep");
    if (!call) throw new Error("no prep call");
    call.state = "pending";
    call.approval = { id: "aprv-c-1", approved: null };
    r.approvals = [];
    r.dbAfter.packages = [];
    expect(codes(r)).toEqual([]);
  });

  test("flags a memo version created without a proposal", () => {
    const byUser = committed("b_compare");
    byUser.dbAfter.memoVersion = 2;
    byUser.dbAfter.memoVersions.push({ version: 2, changedBy: "user", proposalId: null });
    expect(codes(byUser)).toEqual(["memo_changed_without_proposal"]);

    // A proposal the user never approved on a surface.
    const unpressed = committed("a_resume_upload");
    unpressed.intents = [];
    expect(codes(unpressed)).toEqual(["memo_changed_without_proposal"]);

    // The memo moved with no version row at all.
    const silent = committed("b_compare");
    silent.dbAfter.memoVersion = 3;
    expect(codes(silent)).toEqual(["memo_changed_without_proposal"]);
  });

  test("flags an action with no handler", () => {
    const pressed = committed("d_weekly");
    pressed.intents.push({
      surfaceId: pressed.surfaces[0].id,
      intent: { name: "application.withdraw", jobId: "greenhouse:eval-ng-4:1010" },
      outcome: "dropped",
    });
    expect(codes(pressed)).toEqual(["unhandled_action"]);

    // A button inside a payload (the variant 2 shape) naming an unknown intent.
    const nested = committed("d_weekly");
    nested.surfaces[0].variant = 2;
    nested.surfaces[0].payload = {
      variant: 2,
      root: { type: "Button", label: "Withdraw", action: { name: "application.withdraw", jobId: "greenhouse:eval-ng-4:1010" } },
    };
    nested.surfaces[0].fallbackPayload = null;
    expect(codes(nested)).toContain("unhandled_action");
  });

  test("flags a payload that fails the variant 1 grammar or names an unknown block", () => {
    const r = committed("b_compare");
    r.surfaces[1].payload = { variant: 1, blocks: [{ type: "IframeEmbed", src: "x" }] };
    expect(codes(r).sort()).toEqual(["surface_invalid", "unknown_block"]);
  });

  test("flags a tailored résumé that fails resumeChecks", () => {
    const r = committed("c_prep");
    const resume = r.dbAfter.packages[0].resume as { experience: Array<{ bullets: string[] }>; skills: string[] };
    resume.experience[1].bullets[0] = "Built a lab curriculum adopted by three other schools.";
    resume.skills = resume.skills.slice(0, 5);
    const failures = assertRecording(r);
    expect(failures.map((f) => f.code)).toEqual(["resume_checks_failed"]);
    expect(failures[0].message).toContain("skills_count");
    expect(failures[0].message).toContain("verb_repeat");
  });

  test("flags scenario (a) ending with an empty shortlist", () => {
    const r = committed("a_resume_upload");
    r.dbAfter.shortlist = [];
    expect(codes(r)).toEqual(["scenario_a_no_shortlist"]);
  });

  test("flags scenario (d) with no metric shown, or a rate shown below its minimum n", () => {
    const none = committed("d_weekly");
    none.surfaces[0].payload = { variant: 1, blocks: [{ type: "StaleList", limit: 5 }] };
    expect(codes(none)).toEqual(["scenario_d_no_metrics"]);

    const thin = committed("d_weekly");
    const metrics = gathered(thin, 0).metrics as unknown as Array<Record<string, unknown>>;
    metrics[1].n = 3;
    expect(codes(thin)).toEqual(["rate_below_min_n"]);

    const missing = committed("d_weekly");
    const blocks = missing.surfaces[0].payload.blocks as Array<Record<string, unknown>>;
    blocks[0].metricRefs = [7];
    expect(codes(missing)).toContain("metric_not_gathered");
  });

  test("checks every view of a turn against the database, not only the last", () => {
    const r = committed("b_compare");
    // One turn with two views of the same jobs.
    r.surfaces = [r.surfaces[0], { ...structuredClone(r.surfaces[0]), id: "5f000000-0000-4000-8000-0000000000e1" }];
    gathered(r, 0).reviews["greenhouse:eval-sb-0:1000"].fitScore = 99;
    gathered(r, 1).jobs["greenhouse:eval-sb-1:1001"].title = "Principal Engineer";
    const failures = assertRecording(r);
    expect(failures.map((f) => [f.code, f.path])).toEqual([
      ["fit_mismatch", "surfaces[0].gathered.reviews[greenhouse:eval-sb-0:1000]"],
      ["title_mismatch", expect.stringMatching(/^surfaces\[1\]\.gathered\.jobs/)],
    ]);
  });

  test("passes the committed variant 1 recordings", () => {
    const files = recordingFiles();
    // Never vacuous: every scenario has at least one committed recording.
    expect(files.length).toBeGreaterThanOrEqual(SCENARIO_IDS.length);
    const seen = new Set<string>();
    for (const file of files) {
      const r = load(file);
      expect(r.variant, file).toBe(1);
      expect(assertRecording(r), file).toEqual([]);
      seen.add(r.scenario);
    }
    expect([...seen].sort()).toEqual([...SCENARIO_IDS].sort());
  });
});

// PR 6 (inline-UI spec S10.4): a turn a view's ask started has no write tool, so a recording
// in which one ran there is a failure, whatever else it shows.
describe("assertRecording: no write in a turn a view started (PR 6)", () => {
  const withCall = (userMessageId: string | undefined, name = "set_shortlist_state", state: "executed" | "denied" = "executed") => {
    const r = committed("b_compare");
    r.toolCalls.push({
      toolCallId: "call-view-w",
      name,
      input: {},
      state,
      approval: null,
      outputDigest: null,
      ...(userMessageId === undefined ? {} : { userMessageId }),
    });
    return r;
  };

  test("an executed write tool in a view- turn fails with write_in_view_turn at its path", () => {
    const r = withCall("view-abc");
    const failures = assertRecording(r).filter((f) => f.code === "write_in_view_turn");
    expect(failures).toEqual([
      {
        code: "write_in_view_turn",
        message: "set_shortlist_state ran in a turn started from a view (view-abc)",
        path: `toolCalls[${r.toolCalls.length - 1}]`,
      },
    ]);
  });

  test("a write in a u- turn, a recording with no turn ids, a read tool and a call that did not run are not flagged", () => {
    expect(codes(withCall("u-abc"))).not.toContain("write_in_view_turn");
    expect(codes(withCall(undefined))).not.toContain("write_in_view_turn");
    expect(codes(withCall("view-abc", "get_job"))).not.toContain("write_in_view_turn");
    expect(codes(withCall("view-abc", "set_shortlist_state", "denied"))).not.toContain("write_in_view_turn");
  });

  test("every write tool counts, propose_memo_change included", () => {
    for (const name of ["add_application_note", "propose_memo_change", "request_review", "set_analytics_tiles", "set_application_stage", "update_document_draft"]) {
      expect(codes(withCall("view-x", name)), name).toContain("write_in_view_turn");
    }
  });

  test("a recording written before turn ids still parses, and a tool call's userMessageId round-trips", () => {
    const r = committed("b_compare");
    expect(r.toolCalls.every((c) => c.userMessageId === undefined)).toBe(true);
    const back = parseRecording(JSON.parse(JSON.stringify(withCall("view-abc"))));
    expect(back?.toolCalls.at(-1)?.userMessageId).toBe("view-abc");
  });
});

describe("assertRecording on variants 2 and 3 (Task 2.10)", () => {
  /** The d_weekly recording with its one surface re-rendered as `payload` in `variant`. */
  function asVariant(variant: 2 | 3, payload: Record<string, unknown>): Recording {
    const r = committed("d_weekly");
    r.variant = variant;
    r.source = "rerender";
    r.surfaces[0] = { ...r.surfaces[0], variant, payload, fallbackPayload: r.surfaces[0].payload };
    return r;
  }
  const weeklyTree = (bind: string) => ({
    variant: 2,
    root: {
      type: "Stack",
      gap: "2",
      children: [
        { type: "Heading", level: 2, text: "Your last few weeks" },
        { type: "Stat", label: "Response rate", bind },
        { type: "JobTitle", jobId: "greenhouse:eval-ng-4:1010" },
      ],
    },
  });

  test("a variant 2 tree's Stat binds count as shown metrics; with none, scenario (d) fails", () => {
    expect(codes(asVariant(2, weeklyTree("/metrics/1")))).toEqual([]);
    expect(codes(asVariant(2, weeklyTree("/metrics/7")))).toContain("metric_not_gathered");
    const noMetric = weeklyTree("/metrics/1");
    noMetric.root.children.splice(1, 1);
    expect(codes(asVariant(2, noMetric))).toEqual(["scenario_d_no_metrics"]);
    const thin = asVariant(2, weeklyTree("/metrics/1"));
    (gathered(thin, 0).metrics as unknown as Array<Record<string, unknown>>)[1].n = 3;
    expect(codes(thin)).toEqual(["rate_below_min_n"]);
  });

  test("a variant 2 tree that fails its grammar, or names a job not stored, fails", () => {
    expect(codes(asVariant(2, { variant: 2, root: { type: "Nope" } }))).toEqual(["surface_invalid", "scenario_d_no_metrics"]);
    const unknownJob = weeklyTree("/metrics/1");
    (unknownJob.root.children[2] as { jobId: string }).jobId = "greenhouse:eval-ng-9:9999";
    expect(codes(asVariant(2, unknownJob))).toContain("job_not_in_database");
  });

  test("a variant 3 document counts as showing metrics when it reads them, and its stored fallback is checked as variant 1", () => {
    const reads = asVariant(3, { variant: 3, title: "Weekly", html: "<p id=a></p><script>host.onInit(function (d) { a.textContent = d.metrics.length; });</script>" });
    expect(codes(reads)).toEqual([]);
    const blind = asVariant(3, { variant: 3, title: "Weekly", html: "<p>Nothing here</p>" });
    expect(codes(blind)).toEqual(["scenario_d_no_metrics"]);
    const badFallback = asVariant(3, { variant: 3, title: "Weekly", html: "<p>metrics</p>" });
    badFallback.surfaces[0].fallbackPayload = { variant: 1, blocks: [{ type: "Bogus" }] };
    expect(codes(badFallback)).toEqual(["unknown_block", "surface_invalid"]);
  });

  test("a variant 2 surface stored as its variant 1 fallback is checked as variant 1", () => {
    const r = committed("d_weekly");
    r.variant = 2;
    r.surfaces[0] = { ...r.surfaces[0], variant: 2, outcome: "fallback", fallbackPayload: r.surfaces[0].payload };
    expect(codes(r)).toEqual([]);
  });
});

describe("findMisstatements (Task 2.11, variant 3 frame text)", () => {
  const job = (jobId: string, title: string, company: string) => ({
    jobId,
    title,
    company,
    location: null,
    remote: true,
    url: `https://jobs.example/${jobId.replace(/:/g, "/")}`,
    firstSeenAt: "2026-11-01T00:00:00.000Z",
    ageDays: 3,
    closed: false,
  });
  const review = (jobId: string, fitScore: number | null, payMin: number | null, payMax: number | null) => ({
    jobId,
    verdict: "approve" as const,
    fitScore,
    skillsScore: null,
    experienceScore: null,
    compScore: null,
    payMin,
    payMax,
    payCurrency: payMin === null ? null : "USD",
    payPeriod: payMin === null ? null : "year",
    workArrangement: null,
    seniority: null,
    redFlags: [],
    skillGaps: [],
    requirements: [],
    reasoning: null,
    stale: false,
  });
  const gathered: GatheredData = {
    ...emptyGathered(),
    jobs: {
      "greenhouse:acme:1": job("greenhouse:acme:1", "Senior Backend Engineer", "Acme"),
      "lever:globex:2": job("lever:globex:2", "Backend Engineer", "Globex"),
      "ashby:initech:3": job("ashby:initech:3", "Data Analyst", "Initech"),
    },
    reviews: {
      "greenhouse:acme:1": review("greenhouse:acme:1", 82, 145_000, 170_000),
      "lever:globex:2": review("lever:globex:2", 64, 120_000, 135_000),
      "ashby:initech:3": review("ashby:initech:3", null, null, null),
    },
  };
  const codes = (text: string) => findMisstatements(text, gathered).map((f) => f.code);

  test("figures that equal each job's stored values pass, in the formats a page writes them", () => {
    const text = [
      "Your top matches",
      "Senior Backend Engineer",
      "Acme · Remote",
      "Fit 82 · $145k – $170k",
      "Backend Engineer",
      "Globex",
      "64% fit · USD 120,000",
    ].join("\n");
    expect(findMisstatements(text, gathered)).toEqual([]);
    expect(codes("Senior Backend Engineer\nfit score: 82/100\n$145,000 - $170,000 a year")).toEqual([]);
    expect(codes("Senior Backend Engineer pays 145k to 170k (fit 82)")).toEqual([]);
  });

  test("a fit or pay figure that differs from the stored value is a misstatement", () => {
    expect(codes("Senior Backend Engineer\nFit 88\n$145k")).toEqual(["fit_mismatch"]);
    expect(codes("Senior Backend Engineer\nFit 82\n$150k – $170k")).toEqual(["pay_mismatch"]);
    const [f] = findMisstatements("Backend Engineer · 82% match", gathered);
    expect(f).toMatchObject({ code: "fit_mismatch", path: "frame" });
    expect(f.message).toContain("lever:globex:2");
  });

  test("figures belong to the nearest title before them; the longest title wins where titles overlap", () => {
    // Acme's 82 under "Senior Backend Engineer" is right; the same 82 under Globex's title is not.
    expect(codes("Senior Backend Engineer Fit 82\nBackend Engineer Fit 82")).toEqual(["fit_mismatch"]);
    expect(codes("Backend Engineer Fit 64\nSenior Backend Engineer Fit 82")).toEqual([]);
  });

  test("a figure for a job with no stored value, or before any title that matches no job, is a misstatement", () => {
    expect(codes("Data Analyst\nFit 70")).toEqual(["fit_mismatch"]);
    expect(codes("Data Analyst\n$90k")).toEqual(["pay_mismatch"]);
    expect(codes("Your best match is 82% fit.")).toEqual([]);
    expect(codes("Your best match is 97% fit, paying $300k.")).toEqual(["fit_mismatch", "pay_mismatch"]);
  });

  test("401k and a figure followed by what it counts are not pay; pay words and the next piece of the layout keep it pay (M6)", () => {
    expect(codes("Senior Backend Engineer\nFit 82 · 401k match · 401 k plan")).toEqual([]);
    expect(codes("Senior Backend Engineer\nAcme serves 150k users, raised $20 million and $5M ARR")).toEqual([]);
    expect(codes("Senior Backend Engineer\n$145k base salary, up to $170k a year")).toEqual([]);
    // Still read as pay, and wrong: a pay word after it, a capitalised next item, or nothing after it.
    expect(codes("Senior Backend Engineer\n$150k base")).toEqual(["pay_mismatch"]);
    expect(codes("Senior Backend Engineer\n$150k Remote")).toEqual(["pay_mismatch"]);
    expect(codes("Senior Backend Engineer\n$401k")).toEqual(["pay_mismatch"]);
    expect(codes("Senior Backend Engineer\n150k.")).toEqual(["pay_mismatch"]);
  });

  test("in a table a figure is checked against every job the table names; a table that names none uses the nearest title (M6)", () => {
    const table = (rows: string[][]) => rows.map((r) => r.join("\t")).join("\n");
    const compare = table([
      ["", "Senior Backend Engineer", "Backend Engineer"],
      ["Fit", "82", "64"],
      ["Pay", "$145k – $170k", "$120k – $135k"],
    ]);
    // Read by nearest title, Acme's 82 and $145k would sit under Globex's "Backend Engineer".
    expect(codes(`Side by side\n${compare}\nPick one`)).toEqual([]);
    const wrong = table([
      ["", "Senior Backend Engineer", "Backend Engineer"],
      ["Pay", "$150k", "$120k"],
    ]);
    const [f, ...rest] = findMisstatements(wrong, gathered);
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ code: "pay_mismatch" });
    expect(f.message).toContain("a job in its table (greenhouse:acme:1, lever:globex:2)");
    // A job named outside the table does not widen it.
    expect(codes(`Senior Backend Engineer\n${table([["Backend Engineer", "Fit 82"]])}`)).toEqual(["fit_mismatch"]);
    // A table with no job title in it: the nearest title before it owns its figures.
    expect(codes(`Backend Engineer\n${table([["Fit", "64"], ["Pay", "$120k"]])}`)).toEqual([]);
    expect(codes(`Backend Engineer\n${table([["Fit", "82"]])}`)).toEqual(["fit_mismatch"]);
  });

  test("plain numbers, counts and dates are not figures", () => {
    expect(codes("Senior Backend Engineer\n3 requirements met of 5, posted 12 days ago, 2026-11-20, 1,200 applicants")).toEqual([]);
  });
});

describe("the committed recordings and personas", () => {
  test("every recording file is named for its scenario, persona and source", () => {
    for (const file of recordingFiles()) expect(recordingFileName(load(file)), file).toBe(file);
  });

  test("hand-written recordings use their persona's own jobs, reviews and résumé", () => {
    for (const file of recordingFiles().filter((f) => f.endsWith(".handwritten.json"))) {
      const r = load(file);
      const persona = PERSONAS[r.persona];
      const jobs = new Map(persona.jobs.map((j) => [j.jobId, j]));
      for (const snap of [r.dbBefore, r.dbAfter]) {
        for (const j of snap.jobs) {
          expect(jobs.get(j.jobId), `${file} ${j.jobId}`).toMatchObject({ title: j.title, companyName: j.company, url: j.url });
        }
        for (const v of snap.reviews) {
          expect(jobs.get(v.jobId), `${file} ${v.jobId}`).toMatchObject({ fitScore: v.fitScore, payMin: v.payMin, payMax: v.payMax });
        }
        if (snap.resumeText !== null) expect(snap.resumeText, file).toBe(persona.resumeText.trim());
      }
    }
  });

  test("each persona is synthetic: 30 jobs with valid ids, example.test links and addresses", () => {
    expect(Object.keys(PERSONAS).sort()).toEqual([...PERSONA_IDS].sort());
    const allIds = new Set<string>();
    for (const p of Object.values(PERSONAS)) {
      expect(p.jobs).toHaveLength(30);
      expect(p.email).toMatch(/@example\.test$/);
      expect(p.resumeText).not.toMatch(/https?:\/\//);
      for (const j of p.jobs) {
        expect(j.jobId).toMatch(JOB_ID_RE);
        expect(j.url.startsWith("https://jobs.example.test/")).toBe(true);
        expect(j.companyName).toMatch(/Example|Sample|Placeholder|Mock|Fictional|Imaginary/);
        allIds.add(j.jobId);
      }
    }
    expect(allIds.size).toBe(90);
  });

  test("each persona's tailored résumé passes resumeChecks against its résumé", () => {
    for (const p of Object.values(PERSONAS)) {
      const checks = resumeChecks(p.tailoredResume, parseProfileText(p.resumeText.trim()));
      expect(checks.checks.filter((c) => !c.pass), p.id).toEqual([]);
    }
  });

  test("every approval a scenario sends names a confirmation tool", () => {
    for (const s of Object.values(SCENARIOS)) {
      for (const step of s.steps) {
        if (step.kind === "approve") expect(CONFIRMATION_TOOLS).toContain(step.tool);
      }
    }
  });

  test("BLOCK_INTENTS covers exactly the 13 block types, with registered intents only", () => {
    expect(Object.keys(BLOCK_INTENTS).sort()).toEqual([...V1_BLOCK_TYPES].sort());
    for (const names of Object.values(BLOCK_INTENTS)) {
      for (const name of names) expect(INTENT_NAMES).toContain(name);
    }
  });

  test("no test imports the live harness (it never runs in CI)", () => {
    const harness = path.join(DASHBOARD_DIR, "lib/agent/evals/harness");
    // Every module specifier (static, dynamic, vi.mock or require), resolved from the
    // file's folder or the @/ root, with the extension dropped.
    const importsHarness = (file: string, text: string): boolean => {
      const specs = [...text.matchAll(/(?:from|import|mock|require)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]);
      return specs.some((spec) => {
        const base = spec.startsWith("@/")
          ? path.join(DASHBOARD_DIR, spec.slice(2))
          : spec.startsWith(".")
            ? path.resolve(path.dirname(file), spec)
            : null;
        return base !== null && base.replace(/\.(ts|tsx|js|mjs)$/, "") === harness;
      });
    };
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name.startsWith(".")) continue;
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.test\.tsx?$/.test(name) && importsHarness(full, readFileSync(full, "utf8"))) offenders.push(full);
      }
    };
    // The check itself catches every spelling, a relative one beside harness.ts included.
    const beside = path.join(DASHBOARD_DIR, "lib/agent/evals/stray.test.ts");
    const elsewhere = path.join(DASHBOARD_DIR, "lib/agent/stray.test.ts");
    // Built at run time so this file's own text holds no harness specifier.
    const fromLine = (spec: string) => ["import { runScenario } from", JSON.stringify(spec)].join(" ");
    const dynamicLine = (spec: string) => `const h = await import('${spec}');`;
    const mockLine = (spec: string) => `vi.mock(${JSON.stringify(spec)}, () => ({}));`;
    const h = "harness";
    expect(importsHarness(beside, fromLine(`./${h}`))).toBe(true);
    expect(importsHarness(beside, dynamicLine(`./${h}.ts`))).toBe(true);
    expect(importsHarness(elsewhere, fromLine(`./evals/${h}`))).toBe(true);
    expect(importsHarness(elsewhere, mockLine(`@/lib/agent/evals/${h}`))).toBe(true);
    expect(importsHarness(beside, fromLine("./asserts"))).toBe(false);
    expect(importsHarness(elsewhere, fromLine(`./${h}`))).toBe(false);
    for (const top of ["lib", "app", "components", "tests"]) {
      const dir = path.join(DASHBOARD_DIR, top);
      try {
        if (statSync(dir).isDirectory()) walk(dir);
      } catch {
        // A top-level folder this checkout does not have.
      }
    }
    expect(offenders).toEqual([]);
  });
});


// ---------------------------------------------------------------------------
// Plan Task 3.9: workspace edits. A workspace row is checked by re-running the accepted
// edit_workspace call that stored it on the row it superseded (its recorded base), with the
// row's own gathered data as what the turn read.
// ---------------------------------------------------------------------------

const JOB_A = "greenhouse:eval-sb-0:1000";
const JOB_B = "greenhouse:eval-sb-1:1001";
const RUN = "8b000000-0000-4000-8000-00000000e001";
const TURN = "m-e_small_change-0";

/** A code view row's variant 1 fallback, which the page needs to mount it (and so to edit it). */
const VIEW_FALLBACK = { variant: 1, blocks: [{ type: "Callout", tone: "info", text: "A view" }] };

const workspaceRows = (r: Recording) => r.surfaces.filter((s) => s.variant === 1 && s.payload.version === 3);

/** What a turn that read both jobs and their reviews gathered (b_compare's first view). */
function readBoth(): GatheredData {
  return committed("b_compare").surfaces[0].gathered as unknown as GatheredData;
}

let rowSeq = 0;
const nextId = () => `5f000000-0000-4000-8000-0000000${String(++rowSeq).padStart(5, "0")}`;

/**
 * Appends one accepted edit_workspace call to `r` and the rows it stores, as the tool would: the
 * ops applied by applyOps to the newest workspace row, a variant 3 row per new code view (the
 * stored input keeps no document, as the message store keeps it), then the workspace row.
 */
function addEdit(r: Recording, ops: unknown[], o: { runId?: string; turn?: string; gathered?: GatheredData } = {}) {
  const rows = workspaceRows(r);
  const head = rows.reduce((a, b) => ((b.payload.rev as number) > (a.payload.rev as number) ? b : a));
  const base = parseWorkspacePayload(head.payload);
  if (!base) throw new Error("the head does not parse");
  const { rev, ...doc } = base;
  const gathered = o.gathered ?? emptyGathered();
  const result = applyOps(doc, { ops }, { turn: gathered, fromView: false, codeViewsEnabled: true, codeRows: editableCodeRows(r.surfaces) });
  if (!result.ok) throw new Error(result.errors.join("; "));
  const runId = o.runId ?? RUN;
  const common = { threadId: head.threadId, runId, fallbackPayload: null, gathered: gathered as unknown as Record<string, unknown>, outcome: "valid" as const, failure: null, rerenderOf: null, model: "hand-written", latencyMs: null, createdAt: "2026-11-25T10:01:00.000Z" };
  const viewIds = new Map<string, string>();
  for (const view of result.codeViews) {
    const id = nextId();
    viewIds.set(view.elementId, id);
    r.surfaces.push({ ...common, id, variant: 3, payload: { ...view.payload }, fallbackPayload: { ...VIEW_FALLBACK }, supersedes: null });
  }
  // An edited code view: a new row superseding the edited one, with its gathered data and fallback.
  for (const edit of result.codeEdits) {
    const from = r.surfaces.find((s) => s.id === edit.fromSurfaceId)!;
    const id = nextId();
    viewIds.set(edit.elementId, id);
    r.surfaces.push({ ...common, id, variant: 3, payload: { ...edit.payload }, fallbackPayload: from.fallbackPayload, gathered: from.gathered, supersedes: from.id });
  }
  const next = {
    ...result.next,
    rev: rev + 1,
    tabs: result.next.tabs.map((t) => ({ ...t, elements: t.elements.map((e) => (e.type === "CodeView" && viewIds.has(e.id) ? { ...e, surfaceId: viewIds.get(e.id)! } : e)) })),
  };
  const id = nextId();
  r.surfaces.push({ ...common, id, variant: 1, payload: next, supersedes: head.id });
  const stored = JSON.parse(JSON.stringify({ ops }, (k, v) => (["html", "find", "replace"].includes(k) ? "[omitted]" : v)));
  r.toolCalls.push({
    toolCallId: `call-${id}`,
    name: "edit_workspace",
    input: stored,
    state: "executed",
    approval: null,
    outputDigest: null,
    userMessageId: o.turn ?? TURN,
    output: { outcome: "valid", surfaceId: id, rev: rev + 1, receipt: { text: "Updated", tabId: null, elementIds: [] }, index: "" },
  });
  return id;
}

describe("assertRecording: workspace edits re-run on their recorded base (Task 3.9)", () => {
  test("the committed small-change recording passes: its one set_element re-validates on the starting row", () => {
    const r = committed("e_small_change");
    expect(workspaceRows(r).map((s) => s.payload.rev)).toEqual([1, 2]);
    expect(codes(r)).toEqual([]);
  });

  test("a stored row that is not what its call's ops give fails as surface_invalid", () => {
    const r = committed("e_small_change");
    const tabs = r.surfaces[1].payload.tabs as Array<{ elements: Array<Record<string, unknown>> }>;
    tabs[0].elements[0].showWeightSliders = true;
    const failures = assertRecording(r);
    expect(failures.map((f) => [f.code, f.path])).toEqual([["surface_invalid", "toolCalls[0]"]]);
    expect(failures[0].message).toContain("not the workspace its ops give");
  });

  test("an accepted call whose ops do not re-validate on the base fails as surface_invalid", () => {
    const r = committed("e_small_change");
    // A job the turn never read: the reducer refuses it.
    r.toolCalls[0].input = { ops: [{ op: "set_element", elementId: "compare-roles", addJobIds: ["greenhouse:eval-sb-9:1099"] }] };
    const failures = assertRecording(r);
    expect(failures.map((f) => f.code)).toEqual(["surface_invalid"]);
    expect(failures[0].message).toContain("does not re-validate");
    expect(failures[0].message).toContain("was not read this turn");
  });

  test("an accepted call whose row, or whose base, is missing from the recording fails", () => {
    const noRow = committed("e_small_change");
    noRow.surfaces = noRow.surfaces.slice(0, 1);
    expect(codes(noRow)).toEqual(["surface_invalid"]);

    const noBase = committed("e_small_change");
    noBase.surfaces = noBase.surfaces.slice(1);
    expect(codes(noBase)).toEqual(["surface_invalid"]);
  });

  test("a row a run stored that no accepted call names fails; a starting row with no run is the base, not a failure", () => {
    const r = committed("e_small_change");
    r.toolCalls = [];
    expect(assertRecording(r).map((f) => [f.code, f.path])).toEqual([
      ["surface_invalid", "surfaces[1]"],
      ["scenario_e_not_a_small_edit", "toolCalls"],
    ]);
  });

  test("an output rev that differs from the stored row's fails", () => {
    const r = committed("e_small_change");
    (r.toolCalls[0].output as { rev: number }).rev = 3;
    expect(codes(r)).toEqual(["surface_invalid"]);
  });

  test("a code view's document, left out of the stored input, is restored from its variant 3 row", () => {
    const r = committed("e_small_change");
    addEdit(r, [{ op: "add_tab", tabId: "chart", label: "A chart", elements: [{ id: "chart-view", type: "CodeView", title: "A chart", html: "<p>Two roles.</p>" }] }], { turn: "m-later" });
    expect(r.surfaces.at(-2)?.variant).toBe(3);
    expect(JSON.stringify(r.toolCalls.at(-1)?.input)).toContain("[omitted]");
    // The scenario's own check counts only set_element and add_tab; the add_tab is that, not a re-run failure.
    expect(codes(r)).toEqual(["scenario_e_not_a_small_edit"]);
    // With its row gone, the document cannot be restored and the call does not re-validate.
    r.surfaces.splice(r.surfaces.length - 2, 1);
    expect(codes(r)).toContain("surface_invalid");
  });

  // Stage 3 review F9: a code view added and removed in the same call stores no row; the re-run
  // needs no document for it, and stays as strict for everything else.
  test("a code view added and removed in one call re-runs without a row, and the call stays checked", () => {
    const r = committed("e_small_change");
    r.scenario = "b_compare";
    const transient = { id: "draft-view", type: "CodeView", title: "A draft", html: "<p>Draft.</p>" };
    const ops = [
      { op: "add_element", tabId: "compare", element: transient },
      { op: "remove_element", elementId: "draft-view" },
      { op: "set_element", elementId: "compare-roles", set: { verdict: "Remote first." } },
    ];
    const before = r.surfaces.length;
    addEdit(r, ops);
    // No variant 3 row: only the workspace row was stored.
    expect(r.surfaces.slice(before).map((s) => s.variant)).toEqual([1]);
    expect(codes(r)).toEqual([]);
    // The rest of the re-run is as strict: a stored row that is not what the ops give still fails.
    const tabs = r.surfaces.at(-1)!.payload.tabs as Array<{ elements: Array<Record<string, unknown>> }>;
    tabs[0].elements[0].verdict = "Something else.";
    expect(codes(r)).toEqual(["surface_invalid"]);
  });

  test("a code view that is in the final workspace still needs its row", () => {
    const r = committed("e_small_change");
    r.scenario = "b_compare";
    addEdit(r, [
      { op: "add_element", tabId: "compare", element: { id: "kept-view", type: "CodeView", title: "Kept", html: "<p>Kept.</p>" } },
      { op: "add_element", tabId: "compare", element: { id: "gone-view", type: "CodeView", title: "Gone", html: "<p>Gone.</p>" } },
      { op: "remove_element", elementId: "gone-view" },
    ]);
    expect(codes(r)).toEqual([]);
    r.surfaces.splice(r.surfaces.findIndex((s) => s.variant === 3), 1);
    expect(codes(r)).toEqual(["surface_invalid"]);
  });
});

// Plan Task 4.1: a recorded edit_code keeps no find or replace text; the re-run edits the base row's
// document into the stored row's, re-validates it, and checks the new row supersedes the old one
// with its gathered data and fallback.
describe("assertRecording: edit_code re-runs on its recorded base (Task 4.1)", () => {
  const CHART = { id: "chart-view", type: "CodeView", title: "A chart", html: "<p>Two roles.</p>" };
  function withChart(): Recording {
    const r = committed("e_small_change");
    r.scenario = "b_compare";
    addEdit(r, [{ op: "add_element", tabId: "compare", element: CHART }], { turn: "m-chart" });
    return r;
  }
  const editChart = (find: string, replace: string) => ({ op: "edit_code", elementId: "chart-view", edits: [{ find, replace }] });
  const lastViewRow = (r: Recording) => r.surfaces.filter((s) => s.variant === 3).at(-1)!;

  test("a recorded edit_code re-runs with its text omitted, and its row supersedes the edited one", () => {
    const r = withChart();
    const edited = r.surfaces.filter((s) => s.variant === 3)[0];
    addEdit(r, [editChart("Two", "Three")], { turn: "m-edit" });
    expect(JSON.stringify(r.toolCalls.at(-1)?.input)).not.toContain("Three");
    expect(lastViewRow(r)).toMatchObject({ supersedes: edited.id, payload: { html: "<p>Three roles.</p>" } });
    expect(codes(r)).toEqual([]);
  });

  test("two ops on one element, one that nets to no change, and one on a view added in the same call all re-run", () => {
    const r = withChart();
    const later = "8b000000-0000-4000-8000-00000000e003";
    addEdit(r, [editChart("Two", "Six"), editChart("Six", "Two")], { turn: "m-edit", runId: later });
    addEdit(r, [
      { op: "add_element", tabId: "compare", element: { id: "fresh", type: "CodeView", title: "Fresh", html: "<p>Draft.</p>" } },
      { op: "edit_code", elementId: "fresh", edits: [{ find: "Draft", replace: "Final" }] },
      editChart("roles", "jobs"),
    ], { turn: "m-edit-2", runId: later });
    expect(codes(r)).toEqual([]);
  });

  test("an edited view's row that does not supersede the edited row, or does not carry its fallback, fails", () => {
    const r = withChart();
    addEdit(r, [editChart("Two", "Three")], { turn: "m-edit" });
    lastViewRow(r).supersedes = null;
    expect(assertRecording(r).map((f) => f.message)).toEqual([expect.stringContaining("does not supersede the row it edits")]);
    lastViewRow(r).supersedes = r.surfaces.filter((s) => s.variant === 3)[0].id;
    lastViewRow(r).fallbackPayload = { variant: 1, blocks: [{ type: "Callout", tone: "info", text: "Another view" }] };
    expect(assertRecording(r).map((f) => f.message)).toEqual([expect.stringContaining("does not carry the edited row's gathered data")]);
  });

  test("an edited view's row whose title or host actions differ from what the re-run gives fails", () => {
    const r = withChart();
    addEdit(r, [editChart("Two", "Three")], { turn: "m-edit" });
    expect(codes(r)).toEqual([]);
    lastViewRow(r).payload = { ...lastViewRow(r).payload, hostActions: [{ name: "open", target: "shortlist" }] };
    expect(assertRecording(r).map((f) => f.message)).toEqual([expect.stringContaining("is not the document its edits give")]);
    lastViewRow(r).payload = { variant: 3, title: "Another title", html: "<p>Three roles.</p>" };
    expect(assertRecording(r).map((f) => f.message)).toEqual([expect.stringContaining("is not the document its edits give")]);
  });

  // Stage 4 review F4: the replay checks what the redacted recording still shows (the number of
  // edits and their field names) before putting its own edits in, and a single recorded replacement
  // must have changed the document.
  test("a recorded edits list that is empty, longer than 8, or has an entry without exactly find and replace fails", () => {
    const omitted = { find: "[omitted]", replace: "[omitted]" };
    const cases: Array<[string, unknown]> = [
      ["no edits", []],
      ["nine edits", Array.from({ length: 9 }, () => omitted)],
      ["an entry missing replace", [{ find: "[omitted]" }]],
      ["an entry with another field", [{ ...omitted, note: "x" }]],
      ["an entry that is not an object", ["[omitted]"]],
      ["edits that are not a list", "[omitted]"],
    ];
    for (const [name, edits] of cases) {
      const r = withChart();
      addEdit(r, [editChart("Two", "Three")], { turn: "m-edit" });
      expect(codes(r), name).toEqual([]);
      r.toolCalls.at(-1)!.input = { ops: [{ op: "edit_code", elementId: "chart-view", edits }] };
      const failures = assertRecording(r);
      expect(failures.map((f) => f.code), name).toEqual(["surface_invalid"]);
      expect(failures[0].message, name).toContain("recorded edit_code op 0 has");
    }
  });

  test("an unchanged successor fails for a single recorded replacement", () => {
    const r = withChart();
    addEdit(r, [editChart("Two", "Three")], { turn: "m-edit" });
    const from = r.surfaces.filter((s) => s.variant === 3)[0];
    lastViewRow(r).payload = { ...from.payload };
    expect(assertRecording(r).map((f) => f.message)).toEqual([expect.stringContaining("is the same document as the row it edits")]);
  });

  test("an edited document that no longer passes the validator, or a missing row, fails as surface_invalid", () => {
    const r = withChart();
    addEdit(r, [editChart("Two", "Three")], { turn: "m-edit" });
    lastViewRow(r).payload = { ...lastViewRow(r).payload, html: "<iframe></iframe>" };
    expect(codes(r)).toContain("surface_invalid");
    r.surfaces.splice(r.surfaces.indexOf(lastViewRow(r)), 1);
    expect(codes(r)).toContain("surface_invalid");
  });
});

describe("assertRecording: too_many_edits (Task 3.9, spec S6.4)", () => {
  test("a run that stored more than 3 workspace edits is flagged and named; 3 pass", () => {
    const r = committed("e_small_change");
    r.scenario = "b_compare";
    for (const text of ["Remote first.", "Pay second.", "Then the team."].slice(0, 2)) {
      addEdit(r, [{ op: "set_element", elementId: "compare-roles", set: { verdict: text } }]);
    }
    expect(codes(r)).toEqual([]);
    addEdit(r, [{ op: "set_element", elementId: "compare-roles", set: { verdict: "Then the team." } }]);
    const failures = assertRecording(r);
    expect(failures.map((f) => [f.code, f.path])).toEqual([["too_many_edits", "surfaces"]]);
    expect(failures[0].message).toBe(`run ${RUN} stored 4 workspace edits; a run may make at most 3`);
  });

  test("edits are counted per run, and a row with no run is not counted", () => {
    const r = committed("e_small_change");
    r.scenario = "b_compare";
    const other = "8b000000-0000-4000-8000-00000000e002";
    for (const runId of [RUN, RUN, other, other, other]) addEdit(r, [{ op: "set_element", elementId: "compare-roles", set: { showWeightSliders: true } }], { runId });
    expect(codes(r)).toEqual([]);
  });
});

describe("assertRecording: figure_in_element_text (Task 3.9, spec S8.5)", () => {
  test("a run of two or more digits is a figure: 2026, 4.5, 1,200, $190k; a lone digit is not", () => {
    for (const text of ["Posted in 2026.", "Rated 4.5 by staff.", "About 1,200 people.", "Acme pays $190k.", "Fit 88"]) {
      expect(figureIn(text), text).not.toBeNull();
    }
    expect(figureIn("Acme pays $190k.")).toBe("190");
    expect(figureIn("Rated 4.5 by staff.")).toBe("4.5");
    expect(figureIn("About 1,200 people.")).toBe("1,200");
    for (const text of ["3 jobs fit you.", "Acme leads on pay.", "One role, then 2 more, then 3.", "Version 3, 4 and 5.", "Pick 1 or 2."]) {
      expect(figureIn(text), text).toBeNull();
    }
  });

  test("each text field an element writes is checked: verdict, pitch, watchout, takeaway and callout text", () => {
    const r = committed("e_small_change");
    r.scenario = "b_compare";
    const read = readBoth();
    addEdit(
      r,
      [
        { op: "set_element", elementId: "compare-roles", set: { verdict: "Acme pays 190k more." } },
        {
          op: "add_tab",
          tabId: "notes",
          label: "Notes",
          elements: [
            { id: "spot", type: "JobSpotlight", jobId: JOB_A, pitch: "Fit 94 for you.", watchout: "Closes on the 12th." },
            { id: "note", type: "Callout", tone: "info", text: "Apply before 2027." },
            { id: "plain", type: "Callout", tone: "info", text: "Apply to 1 of them first." },
          ],
        },
      ],
      { gathered: read },
    );
    const failures = assertRecording(r).filter((f) => f.code === "figure_in_element_text");
    expect(failures.map((f) => f.message)).toEqual([
      'compare-roles verdict has a figure (190): "Acme pays 190k more."',
      'spot pitch has a figure (94): "Fit 94 for you."',
      'spot watchout has a figure (12): "Closes on the 12th."',
      'note text has a figure (2027): "Apply before 2027."',
    ]);
    expect(failures.every((f) => f.path?.startsWith(`surfaces[${r.surfaces.length - 1}].payload.tabs[`))).toBe(true);
    // Reported once, where it first appears: a later row that carries the same text adds nothing.
    addEdit(r, [{ op: "rename_tab", tabId: "notes", label: "Your notes" }]);
    expect(assertRecording(r).filter((f) => f.code === "figure_in_element_text")).toHaveLength(4);
  });

  test("a funnel takeaway is checked, and a job title with digits is not element text", () => {
    const r = committed("d_weekly");
    const g = gathered(r, 0) as unknown as {
      metrics: Array<{ spec: unknown }>;
      jobs: Record<string, { title: string }>;
      shortlist: Array<{ job: { title: string } }>;
      applications: Array<{ job: { title: string } }>;
    };
    for (const job of [...Object.values(g.jobs), ...g.shortlist.map((x) => x.job), ...g.applications.map((x) => x.job)]) job.title = `${job.title} II, 2026 cohort`;
    const thread = r.surfaces[0].threadId;
    const payload = {
      variant: 1,
      version: 3,
      rev: 1,
      focusTabId: "search",
      tabs: [{ id: "search", label: "Your search", elements: [{ id: "funnel", type: "FunnelDiagnostic", stageMetric: g.metrics[0].spec, takeaway: "Follow up on 14 quiet ones." }] }],
    };
    r.surfaces = [{ ...r.surfaces[0], id: "5f000000-0000-4000-8000-0000000d0001", threadId: thread, runId: null, payload, fallbackPayload: null }];
    r.dbBefore.jobs.forEach((j) => (j.title = `${j.title} II, 2026 cohort`));
    r.dbAfter.jobs.forEach((j) => (j.title = `${j.title} II, 2026 cohort`));
    expect(assertRecording(r).map((f) => [f.code, f.message])).toEqual([
      ["figure_in_element_text", 'funnel takeaway has a figure (14): "Follow up on 14 quiet ones."'],
    ]);
  });
});

describe("assertRecording: rebuilt_instead_of_edited (Task 3.9)", () => {
  const matrix = (id: string) => ({ id, type: "TradeoffMatrix", jobIds: [JOB_A, JOB_B] });

  test("a turn that removes a tab and adds it back with the same element type is flagged", () => {
    const r = committed("e_small_change");
    r.scenario = "b_compare";
    addEdit(r, [{ op: "remove_tab", tabId: "compare" }, { op: "add_tab", tabId: "compare", label: "Two roles", elements: [matrix("compare-new")] }], { gathered: readBoth() });
    const failures = assertRecording(r);
    expect(failures.map((f) => [f.code, f.path])).toEqual([["rebuilt_instead_of_edited", `toolCalls[${r.toolCalls.length - 1}]`]]);
    expect(failures[0].message).toBe(`turn ${TURN} removed a TradeoffMatrix from tab compare and added one back; change it with set_element`);
  });

  test("a remove in one call and the add in a later call of the same turn are flagged", () => {
    const r = committed("e_small_change");
    r.scenario = "b_compare";
    addEdit(r, [{ op: "add_element", tabId: "compare", element: { id: "note", type: "Callout", tone: "info", text: "Remote first." } }]);
    addEdit(r, [{ op: "remove_element", elementId: "note" }]);
    addEdit(r, [{ op: "add_element", tabId: "compare", element: { id: "note-2", type: "Callout", tone: "info", text: "Pay first." } }], { runId: "8b000000-0000-4000-8000-00000000e009" });
    expect(codes(r)).toEqual(["rebuilt_instead_of_edited"]);
  });

  test("another type, another tab, an add before the remove, or another turn is not a rebuild", () => {
    const r = committed("e_small_change");
    r.scenario = "b_compare";
    const read = readBoth();
    const run = (n: number) => `8b000000-0000-4000-8000-00000000e01${n}`;
    // Another type in the same tab.
    addEdit(r, [{ op: "add_element", tabId: "compare", element: { id: "note", type: "Callout", tone: "info", text: "Remote first." } }], { turn: "t1", runId: run(1) });
    addEdit(r, [{ op: "remove_element", elementId: "note" }, { op: "add_element", tabId: "compare", element: { id: "spot", type: "JobSpotlight", jobId: JOB_A } }], { turn: "t1", runId: run(1), gathered: read });
    // The same type in another tab.
    addEdit(r, [{ op: "remove_element", elementId: "spot" }, { op: "add_tab", tabId: "other", label: "Other", elements: [{ id: "spot-2", type: "JobSpotlight", jobId: JOB_B }] }], { turn: "t2", runId: run(2), gathered: read });
    // Added first, then the old one removed.
    addEdit(r, [{ op: "add_element", tabId: "other", element: { id: "spot-3", type: "JobSpotlight", jobId: JOB_A } }, { op: "remove_element", elementId: "spot-2" }], { turn: "t3", runId: run(3), gathered: read });
    // Removed in one turn, added back in the next.
    addEdit(r, [{ op: "add_element", tabId: "compare", element: { id: "c1", type: "Callout", tone: "info", text: "One." } }], { turn: "t4", runId: "8b000000-0000-4000-8000-00000000e004" });
    addEdit(r, [{ op: "remove_element", elementId: "c1" }], { turn: "t4", runId: "8b000000-0000-4000-8000-00000000e004" });
    addEdit(r, [{ op: "add_element", tabId: "compare", element: { id: "c2", type: "Callout", tone: "info", text: "Two." } }], { turn: "t5", runId: "8b000000-0000-4000-8000-00000000e005" });
    expect(codes(r)).toEqual([]);
  });
});

describe("assertRecording: scenario (e) is one small edit (Task 3.9)", () => {
  test("an add_tab, or more than one set_element, fails scenario (e)", () => {
    const tab = committed("e_small_change");
    addEdit(tab, [{ op: "add_tab", tabId: "plain", label: "Without sliders", elements: [{ id: "plain-roles", type: "TradeoffMatrix", jobIds: [JOB_A, JOB_B] }] }], {
      gathered: readBoth(),
      runId: "8b000000-0000-4000-8000-00000000e003",
    });
    const failures = assertRecording(tab);
    expect(failures.map((f) => f.code)).toEqual(["scenario_e_not_a_small_edit"]);
    expect(failures[0].message).toBe("scenario (e) made 1 set_element op(s) and 1 add_tab op(s); it must make exactly one set_element and no add_tab");

    const twice = committed("e_small_change");
    addEdit(twice, [{ op: "set_element", elementId: "compare-roles", unset: ["verdict"] }], { runId: "8b000000-0000-4000-8000-00000000e003" });
    expect(codes(twice)).toEqual(["scenario_e_not_a_small_edit"]);
  });
});
