// Task M fix round 2, C1: every kind of code that checks a job id with JOB_ID_RE takes the id a Workday posting has.
// A Workday token is tenant:datacenter:site, so its ids have five colon-separated parts; the pattern allowed three,
// and each schema below refused every Workday posting (a tool call the model could not make, a button that did
// nothing, a view that failed validation). One id of each real shape, with made-up names, goes through each kind.
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";

vi.mock("@/lib/db", () => ({ withUserSql: vi.fn(), withUserMutation: vi.fn(), sql: vi.fn() }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn, revalidateTag: vi.fn(), revalidatePath: vi.fn() }));

import { ActionIntentSchema } from "@/lib/agent/actions/intents";
import { JobSpotlightSection, TradeoffMatrixSection } from "@/lib/agent/surfaces/native/schema";
import { V1BlockSchema } from "@/lib/agent/surfaces/v1/blocks";
import { fallbackSurface } from "@/lib/agent/surfaces/v1/fallback";
import { gatheredFixture, jobFacts, reviewFacts } from "@/lib/agent/surfaces/v1/testFixtures";
import { resolveBind, validateSurfaceV2 } from "@/lib/agent/surfaces/v2/tree";
import { generateDocumentsInput, startPrepInput } from "@/lib/agent/tools/approval";
import { CreateLiveDocumentInputSchema } from "@/lib/agent/tools/liveDocument";
import { addNoteInput, setStageInput, shortlistInputAttended, updateDraftInput } from "@/lib/agent/tools/write";
import { NewNativeElementSchema } from "@/lib/agent/workspace/ops";
import { draftTargetSchema } from "@/lib/coverLetterEditCore";
import { JOB_ID_RE } from "@/lib/jobIdValidator";

const WORKDAY = "workday:northwind:wd12:Careers:/job/Austin-TX/Senior-Platform-Engineer_JR002767";
const WORKDAY_2 = "workday:northwind:wd103:External_Career_Site:/job/Remote---United-States/Staff-Engineer--Build-Systems_R-0045812-1";
// Not ids: a token of two parts, and a space in the path.
const NOT_IDS = ["workday:northwind:wd12:/job/Austin/Engineer_JR1", "workday:northwind:wd12:Careers:/job/Austin/Senior Engineer_JR1"];

function gathered() {
  const g = gatheredFixture();
  g.jobs[WORKDAY] = jobFacts(WORKDAY);
  g.jobs[WORKDAY_2] = jobFacts(WORKDAY_2);
  g.reviews[WORKDAY] = reviewFacts(WORKDAY);
  return g;
}

describe("a Workday job id passes every kind of user of JOB_ID_RE", () => {
  test("a tool's input: the write tools, the approval tools and the live document tool", () => {
    for (const id of [WORKDAY, WORKDAY_2]) {
      expect(shortlistInputAttended.safeParse({ jobId: id, state: "shortlisted" }).success, id).toBe(true);
      expect(setStageInput.safeParse({ jobId: id, stage: "applied" }).success, id).toBe(true);
      expect(addNoteInput.safeParse({ jobId: id, note: "Recruiter call on Friday." }).success, id).toBe(true);
      expect(updateDraftInput.safeParse({ jobId: id, text: "Dear team," }).success, id).toBe(true);
      expect(startPrepInput.safeParse({ jobId: id }).success, id).toBe(true);
      expect(generateDocumentsInput.safeParse({ jobId: id, target: "both" }).success, id).toBe(true);
      expect(CreateLiveDocumentInputSchema.safeParse({ title: "Résumé", content: "# Name", jobId: id }).success, id).toBe(true);
      expect(draftTargetSchema.safeParse({ jobId: id }).success, id).toBe(true);
    }
    for (const id of NOT_IDS) {
      expect(startPrepInput.safeParse({ jobId: id }).success, id).toBe(false);
      expect(addNoteInput.safeParse({ jobId: id, note: "x" }).success, id).toBe(false);
      expect(draftTargetSchema.safeParse({ jobId: id }).success, id).toBe(false);
    }
  });

  test("the pattern a tool's schema gives the model is the validator's own, and it takes the id", () => {
    const schema = z.toJSONSchema(startPrepInput);
    const pattern = JSON.stringify(schema).includes(JSON.stringify(JOB_ID_RE.source).slice(1, -1));
    expect(pattern, "the tool schema carries JOB_ID_RE.source").toBe(true);
    // As a JSON-schema reader compiles it: no flags, and again with the unicode flag some validators add.
    for (const flags of ["", "u"]) {
      const re = new RegExp(JOB_ID_RE.source, flags);
      expect(re.test(WORKDAY), `flags "${flags}"`).toBe(true);
      expect(re.test(WORKDAY_2), `flags "${flags}"`).toBe(true);
      for (const id of NOT_IDS) expect(re.test(id), `flags "${flags}": ${id}`).toBe(false);
    }
  });

  test("an intent: a button's action on a Workday posting, and a comparison of two", () => {
    expect(ActionIntentSchema.safeParse({ name: "shortlist.set", jobId: WORKDAY, state: "shortlisted" }).success).toBe(true);
    expect(ActionIntentSchema.safeParse({ name: "application.set_stage", jobId: WORKDAY_2, stage: "applied" }).success).toBe(true);
    expect(ActionIntentSchema.safeParse({ name: "application.prepare", jobId: WORKDAY }).success).toBe(true);
    expect(ActionIntentSchema.safeParse({ name: "compare", jobIds: [WORKDAY, WORKDAY_2] }).success).toBe(true);
    for (const id of NOT_IDS) expect(ActionIntentSchema.safeParse({ name: "application.prepare", jobId: id }).success, id).toBe(false);
  });

  test("a surface schema: variant 1 blocks, the variant 2 tree, the native sections and a workspace element", () => {
    expect(V1BlockSchema.safeParse({ type: "JobCard", jobId: WORKDAY }).success).toBe(true);
    expect(V1BlockSchema.safeParse({ type: "ShortlistQueue", jobIds: [WORKDAY, WORKDAY_2] }).success).toBe(true);
    expect(JobSpotlightSection.safeParse({ type: "JobSpotlight", jobId: WORKDAY }).success).toBe(true);
    expect(TradeoffMatrixSection.safeParse({ type: "TradeoffMatrix", jobIds: [WORKDAY, WORKDAY_2] }).success).toBe(true);
    expect(NewNativeElementSchema.safeParse({ type: "JobSpotlight", id: "spot", jobId: WORKDAY }).success).toBe(true);

    const g = gathered();
    const tree = {
      variant: 2,
      root: {
        type: "Stack",
        gap: "2",
        children: [
          { type: "JobTitle", jobId: WORKDAY },
          { type: "FitScore", jobId: WORKDAY },
          { type: "Button", label: "Compare", variant: "secondary", action: { name: "compare", jobIds: [WORKDAY, WORKDAY_2] } },
        ],
      },
    };
    expect(validateSurfaceV2(tree, g)).toMatchObject({ ok: true });
    // A bind names the job with its id percent-encoded (one path segment), and resolves to that job's fact.
    expect(resolveBind(g, `/jobs/${encodeURIComponent(WORKDAY)}/title`)).toBe("Engineer");
    expect(validateSurfaceV2({ variant: 2, root: { type: "Stat", label: "Fit", bind: `/reviews/${encodeURIComponent(WORKDAY)}/fitScore` } }, g)).toMatchObject({ ok: true });

    for (const id of NOT_IDS) {
      expect(V1BlockSchema.safeParse({ type: "JobCard", jobId: id }).success, id).toBe(false);
      expect(JobSpotlightSection.safeParse({ type: "JobSpotlight", jobId: id }).success, id).toBe(false);
      expect(validateSurfaceV2({ variant: 2, root: { type: "JobTitle", jobId: id } }, g)).toMatchObject({ ok: false });
    }
  });

  test("the fallback view lists a Workday posting that was read this turn", () => {
    const g = gathered();
    const cards = fallbackSurface(g).blocks.flatMap((b) => (b.type === "JobCard" ? [b.jobId] : b.type === "ShortlistQueue" ? b.jobIds : []));
    expect(cards).toContain(WORKDAY);
    expect(cards).toContain(WORKDAY_2);
  });
});
