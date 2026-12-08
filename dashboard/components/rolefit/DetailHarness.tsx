"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ApplicationPackage, JobRow } from "@/lib/types";
import type { TailoredResume } from "@/lib/rolefit/resumeSchema";
import type { TailoredCoverLetter } from "@/lib/rolefit/coverLetterSchema";
import type { CorrectionForm } from "@/lib/rolefit/correction";
import type { GreenhouseQuestions } from "@/lib/rolefit/greenhouseQuestions";
import type { PrepareLegStatus } from "./RolefitBoard";
import { DetailActionsContext, type DetailActions } from "./DetailActions";
import { DetailErrorBoundary } from "./DetailErrorBoundary";
import { JobDetail } from "./JobDetail";

// The production job detail (JobDetail and every panel in it) with fixed data and stubbed
// actions, for tests/theme/board.spec.ts: real key presses in the generation instructions, the
// cover-letter editor and the corrections form, and each generation panel's states, which
// jsdom does not reproduce. Every action records what it received in [data-testid=posted].
//
// ?state= picks where the résumé and cover-letter panels start:
//   idle        nothing generated yet (Generate goes busy, then done, or failed with &fail=1)
//   generating  both legs in flight, with Cancel
//   done        both generated, a prepared Greenhouse package with prefilled answers
//   failed      both legs failed, each with its message and Retry
//   partial     the résumé done, the cover letter and the answers failed in the last prefill
// Options: &fail=1 every stub fails (a Generate ends failed, saves reject); &noapply=1 the job has no
// apply link; &unreviewed=1 the job has no review; &saved=1 the saved application description, the
// saved review description and the current application questions all differ from what is shown.

export type DetailHarnessState = "idle" | "generating" | "done" | "failed" | "partial";

const NOW = "2026-07-30T00:00:00.000Z";
const LONG_COMPANY = "Interplanetary Logistics and Orbital Freight Consolidated Holdings";
const JOB: JobRow = {
  id: "detail-1",
  // Long enough to wrap several times at 390px.
  title: "Principal Software Engineer, Developer Platform Infrastructure and Internal Tooling for Distributed Build Systems",
  company_name: LONG_COMPANY,
  location: "Austin, TX", location_canonicals: null, remote: false,
  first_seen_at: "2026-07-20T00:00:00.000Z", closed_at: null, ats: "greenhouse",
  url: "https://boards.greenhouse.io/interplanetary/jobs/1",
  human_override: false, verdict: "approve", role_category: "Platform", seniority: "principal",
  work_arrangement: "hybrid", pay_min: 210_000, pay_max: 260_000, pay_currency: "USD", pay_period: "year",
  headcount: "1001-5000", skills_score: 94, experience_score: 88, comp_score: 71, fit_score: 92,
  // Long chips on purpose: each must show its whole text in the pane, wrapping, at 390 and 1440.
  skill_gaps: [
    "Bazel remote execution",
    "Kubernetes operators",
    "Production experience operating multi-region remote execution clusters with strict latency budgets",
  ],
  red_flags: ["On-call rotation every third week", "Relocation expected within a year"],
  reasoning: "Strong platform background and build-systems depth; the compensation band sits slightly under your floor.",
  benefits: ["Health, dental and vision", "401(k) match", "Learning budget", "Sixteen weeks of fully paid parental leave for every parent, plus a phased return"],
  requirements: [
    { text: "8+ years building developer infrastructure", met: true },
    { text: "Experience with hermetic build systems (Bazel, Buck or Pants)", met: true },
    { text: "Operated Kubernetes clusters at scale", met: false },
  ],
  about: `${LONG_COMPANY} moves cargo between orbital stations and runs the software that schedules it.`,
  industry: "industrial_hardware", industry_subcategory: "automotive_aerospace_defense", confidence: "high", experience_match: "match",
  description: [
    "About the role",
    "You will own the build and test platform used by four hundred engineers: remote execution, caching, the CI fleet and the tools on top of it.",
    "A-very-long-unbroken-token-that-must-wrap-inside-the-pane-rather-than-overflow-it-at-any-width-0123456789-abcdefghijklmnopqrstuvwxyz",
  ].join("\n\n"),
};

const RESUME: TailoredResume = {
  name: "Ada Lovelace", contact: "ada@example.com", headline: "Platform engineer",
  summary: "Platform engineer who has run build and CI infrastructure for large monorepos, cut median CI time by 60% and kept remote execution reliable through three growth phases.",
  skills: ["Bazel", "Go", "Kubernetes", "Remote execution", "CI/CD", "Designing hermetic, reproducible build graphs for very large monorepos"],
  experience: [{ role: "Staff Engineer", company: "Analytical Engines", dates: "2020–Present", bullets: ["Led the move to remote execution."] }],
  education: ["B.S. Mathematics"], certifications: [],
};
const COVER: TailoredCoverLetter = {
  greeting: "Dear Hiring Manager,",
  paragraphs: [
    "I build the platforms other engineers depend on, and your build infrastructure role is exactly that work.",
    "At Analytical Engines I moved four hundred engineers onto remote execution without a day of lost builds.",
    // Long enough that the letter's box scrolls (it is a keyboard-focusable scroll region).
    "Before that I ran the CI fleet for a payments company, where I cut the median pipeline from forty minutes to eleven by caching test results across branches and sharding the slowest suites by their measured runtime.",
    "I care about the people who wait on builds: every minute saved is a minute an engineer spends on the product, and I measure the platform by how rarely anyone has to think about it.",
    "I would like to bring the same care to your build infrastructure, starting with the remote execution migration your posting describes, and I would be glad to talk through how I would approach the first ninety days.",
  ],
  closing: "Sincerely,", signature: "Ada Lovelace",
};
const QUESTIONS: GreenhouseQuestions = {
  questions: [
    { label: "Why do you want to work here?", required: true, fields: [{ name: "question_1", type: "textarea", options: [] }] },
    { label: "What is your notice period?", required: false, fields: [{ name: "question_2", type: "input_text", options: [] }] },
  ],
};

function packageFor(state: DetailHarnessState): ApplicationPackage | undefined {
  if (state !== "done" && state !== "partial") return undefined;
  return {
    jobId: JOB.id, status: "prepared", resume: RESUME, coverLetter: state === "done" ? COVER : null,
    prefilledAnswers: state === "done" ? [{ question: "Why do you want to work here?", answer: "Your build platform is the problem I most want to work on." }] : null,
    applyUrl: JOB.url ?? null, profileVersion: null, resumeInstructions: "Lead with remote execution",
    coverLetterInstructions: null, resumeInstructionsDraft: null, coverLetterInstructionsDraft: null,
    coverLetterEditedText: null, preparedAt: NOW, appliedAt: null,
  };
}

type Posted = Record<string, unknown>;

export interface DetailHarnessOptions {
  fail?: boolean;
  noApply?: boolean;
  unreviewed?: boolean;
  saved?: boolean;
}

const failure = () => Promise.reject(new Error("The harness was asked to fail"));

export function DetailHarness({ state, fail = false, noApply = false, unreviewed = false, saved = false }: { state: DetailHarnessState } & DetailHarnessOptions) {
  const id = JOB.id;
  const initialJob: JobRow = {
    ...JOB,
    ...(noApply ? { url: null } : {}),
    ...(unreviewed ? { fit_score: null, skills_score: null, experience_score: null, comp_score: null, verdict: null, reasoning: null } : {}),
  };
  const [posted, setPosted] = useState<Posted[]>([]);
  const record = useCallback((entry: Posted) => setPosted((all) => [...all, entry]), []);
  const [job, setJob] = useState(initialJob);
  const [pkg, setPkg] = useState(() => {
    const base = packageFor(state);
    return base && saved ? { ...base, descriptionSnapshot: "The description as it was when you prepared this application." } : base;
  });
  const [gen, setGen] = useState<Record<string, string>>(() =>
    state === "idle" ? {} : { [id]: state === "generating" ? "busy" : state === "failed" ? "error" : "done" });
  const [genData, setGenData] = useState<Record<string, TailoredResume>>(() => (state === "done" || state === "partial" ? { [id]: RESUME } : {}));
  const [genError, setGenError] = useState<Record<string, string>>(() => (state === "failed" ? { [id]: "The model timed out. Nothing was charged." } : {}));
  const [coverGen, setCoverGen] = useState<Record<string, string>>(() =>
    state === "idle" ? {} : { [id]: state === "generating" ? "busy" : state === "done" ? "done" : "error" });
  const [coverData, setCoverData] = useState<Record<string, TailoredCoverLetter>>(() => (state === "done" ? { [id]: COVER } : {}));
  const [coverError, setCoverError] = useState<Record<string, string>>(() =>
    state === "failed" || state === "partial" ? { [id]: "The model returned an empty letter." } : {});
  const prepareStatus: PrepareLegStatus | null = state === "partial" ? { resume: "ok", coverLetter: "failed", answers: "failed" } : null;
  const [resumeInstructions, setResumeInstructions] = useState<Record<string, string>>({ [id]: pkg?.resumeInstructions ?? "" });
  const [coverInstructions, setCoverInstructions] = useState<Record<string, string>>({});
  const [savedResume, setSavedResume] = useState<Record<string, string>>({ [id]: pkg?.resumeInstructions ?? "" });
  const [savedCover, setSavedCover] = useState<Record<string, string>>({});
  const [coverEdited, setCoverEdited] = useState<Record<string, string>>({});
  const [isRejected, setIsRejected] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const later = (fn: () => void) => timers.current.push(setTimeout(fn, 600));

  const [actions] = useState<DetailActions>(() => ({
    saveReviewCorrection: async (jobId: string, form: CorrectionForm) => {
      record({ action: "saveReviewCorrection", jobId, form });
      if (fail) return failure();
      return { ok: true, langfuseSynced: true };
    },
    saveCoverLetterEdit: async (jobId: string, editedText: string, comment: string | null) => {
      record({ action: "saveCoverLetterEdit", jobId, editedText, comment });
      if (fail) return failure();
      return { ok: true, langfuseSynced: true };
    },
    deleteCoverLetterEdit: async (jobId: string) => {
      record({ action: "deleteCoverLetterEdit", jobId });
      if (fail) return failure();
      return { ok: true };
    },
    saveResumeScore: async (jobId: string, form: { grounding: number; jdRelevance: number; comment: string | null }) => {
      record({ action: "saveResumeScore", jobId, ...form });
      if (fail) return failure();
      return { ok: true, langfuseSynced: true };
    },
  }) as unknown as DetailActions);

  const generating = gen[id] === "busy" || coverGen[id] === "busy";
  const generateResume = () => {
    record({ action: "generateResume", instructions: resumeInstructions[id] ?? "" });
    setGen((g) => ({ ...g, [id]: "busy" }));
    later(() => {
      if (fail) {
        setGen((g) => ({ ...g, [id]: "error" }));
        setGenError((m) => ({ ...m, [id]: "The model timed out. Nothing was charged." }));
      } else {
        setGenData((d) => ({ ...d, [id]: RESUME }));
        setGen((g) => ({ ...g, [id]: "done" }));
      }
    });
  };
  const generateCover = () => {
    record({ action: "generateCover", instructions: coverInstructions[id] ?? "" });
    setCoverGen((g) => ({ ...g, [id]: "busy" }));
    later(() => {
      if (fail) {
        setCoverGen((g) => ({ ...g, [id]: "error" }));
        setCoverError((m) => ({ ...m, [id]: "The model returned an empty letter." }));
      } else {
        setCoverData((d) => ({ ...d, [id]: COVER }));
        setCoverGen((g) => ({ ...g, [id]: "done" }));
      }
    });
  };

  return (
    <DetailActionsContext value={actions}>
      <div className="board-detail-pane" data-testid="detail-harness">
        <DetailErrorBoundary key={job.id}>
          <JobDetail
            job={job}
            nowIso={NOW}
            isAuthed
            gen={gen}
            genData={genData}
            genError={genError}
            onGenerate={generateResume}
            onCopy={() => { record({ action: "copyResume" }); setCopiedId(id); }}
            copiedId={copiedId}
            coverGen={coverGen}
            coverData={coverData}
            coverError={coverError}
            onGenerateCover={generateCover}
            resumeInstructions={resumeInstructions}
            coverInstructions={coverInstructions}
            onResumeInstructionsChange={(jobId, v) => setResumeInstructions((m) => ({ ...m, [jobId]: v }))}
            onCoverInstructionsChange={(jobId, v) => setCoverInstructions((m) => ({ ...m, [jobId]: v }))}
            savedResumeInstructions={savedResume}
            savedCoverInstructions={savedCover}
            onSaveResumeInstructions={async (jobId) => {
              const value = (resumeInstructions[jobId] ?? "").trim();
              record({ action: "saveResumeInstructions", value });
              if (fail) throw new Error("The harness was asked to fail");
              setSavedResume((m) => ({ ...m, [jobId]: value }));
            }}
            onSaveCoverInstructions={async (jobId) => {
              const value = (coverInstructions[jobId] ?? "").trim();
              record({ action: "saveCoverInstructions", value });
              if (fail) throw new Error("The harness was asked to fail");
              setSavedCover((m) => ({ ...m, [jobId]: value }));
            }}
            coverEdited={coverEdited}
            onCoverEditSaved={(jobId, text) => setCoverEdited((m) => ({ ...m, [jobId]: text }))}
            onCoverEditReset={(jobId) => setCoverEdited(({ [jobId]: _gone, ...rest }) => rest)}
            onPrepare={() => record({ action: "prepare" })}
            generating={generating}
            onCancelGeneration={() => {
              record({ action: "cancel" });
              setGen((g) => ({ ...g, [id]: genData[id] ? "done" : "idle" }));
              setCoverGen((g) => ({ ...g, [id]: coverData[id] ? "done" : "idle" }));
            }}
            prepareStatus={prepareStatus}
            greenhouseQuestions={QUESTIONS}
            currentDescription={saved ? "The current description, as the employer's page shows it today." : null}
            currentQuestions={saved ? { questions: [{ label: "Current question: are you authorised to work here?", required: true, fields: [{ name: "q9", type: "input_text", options: [] }] }] } : null}
            descriptionIsSaved={saved}
            pkg={pkg}
            resumeStale={false}
            onMarkApplied={() => {
              record({ action: "markApplied" });
              setPkg((p) => ({ ...(p ?? packageFor("done")!), status: "applied", appliedAt: NOW }));
            }}
            onOpenProfile={() => record({ action: "openProfile" })}
            onReject={() => { record({ action: "reject" }); setIsRejected(true); }}
            onUnapply={() => {
              record({ action: "unapply" });
              setPkg((p) => (p ? { ...p, status: "prepared", appliedAt: null } : p));
            }}
            isRejected={isRejected}
            onUnreject={() => { record({ action: "unreject" }); setIsRejected(false); }}
            onCorrected={(_jobId, form) => setJob((j) => ({ ...j, verdict: form.verdict, skills_score: form.skillsScore, corrected: true }))}
            detailState={undefined}
          />
        </DetailErrorBoundary>
      </div>
      <output data-testid="posted" hidden>{JSON.stringify(posted)}</output>
    </DetailActionsContext>
  );
}
