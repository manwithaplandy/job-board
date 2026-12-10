// The approval tools (plan Task 1.16): which exist for which context, that each stops
// at approval-requested without running, their strict inputs, and what the model reads
// back. The libraries behind the tools are fakes; the AI SDK is real (MockLanguageModelV4).
// The loop's half of the round trip (patching the stored part) is in loop.test.ts.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const m = vi.hoisted(() => ({
  startApplicationPrep: vi.fn(),
  startDocumentGeneration: vi.fn(),
  setResumeFromDocument: vi.fn(),
  withUserSql: vi.fn(),
  isAccountDeleted: vi.fn(async () => false),
  // The live posting gate (readJobFactsByIds): every job is open and visible unless listed here.
  gone: new Set<string>(),
  closed: new Set<string>(),
  readJobFactsByIds: vi.fn(),
}));
vi.mock("@/lib/workspaces/liveFacts", () => ({ readJobFactsByIds: m.readJobFactsByIds }));
vi.mock("@/lib/applicationPrep", () => ({ startApplicationPrep: m.startApplicationPrep, startDocumentGeneration: m.startDocumentGeneration }));
vi.mock("@/lib/workspaces/resumeVersions", () => {
  class ResumeInputError extends Error {}
  return { ResumeInputError, setResumeFromDocument: m.setResumeFromDocument };
});
vi.mock("@/lib/db", () => ({ withUserSql: m.withUserSql, withUserMutation: vi.fn(), withUserPayloadMutation: vi.fn() }));
vi.mock("@/lib/tombstone", () => ({ isAccountDeleted: m.isAccountDeleted }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));

import { asSchema, isToolUIPart, simulateReadableStream, streamText, toUIMessageStream, type UIMessage } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { emptyGathered } from "@/lib/agent/gathered";
import { resetApprovalSecretWarning } from "@/lib/agent/approvalSecret";
import { assertNoUserIdInput } from "@/lib/agent/tools/assertNoUserIdInput";
import { buildTools, type ToolCtx } from "@/lib/agent/tools";
import { ResumeInputError } from "@/lib/workspaces/resumeVersions";
import {
  TOOL_APPROVAL,
  approvalStreamOptions,
  approvalTools,
  proposeProfileDetailsTool,
  setResumeTool,
  startApplicationPrepTool,
  storedJsonObject,
} from "@/lib/agent/tools/approval";
import { ProfileDetailsInputSchema } from "@/lib/agent/actions/profileDetails";
import { generateDocumentsTool, refineDocumentsTool } from "@/lib/agent/tools/approval";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DOC = "55555555-5555-4555-8555-555555555555";
const JOB = "greenhouse:acme:101";
// A test-only key: long enough to count, never a real secret.
const TEST_KEY = "t".repeat(40); // low-entropy fixture, at least 32 characters

function ctx(extra: Partial<ToolCtx> = {}): ToolCtx {
  return {
    userId: USER,
    email: "me@example.test",
    threadId: "11111111-1111-4111-8111-111111111111",
    runId: "22222222-2222-4222-8222-222222222222",
    variant: 1,
    unattended: false,
    gathered: emptyGathered(),
    repairsLeft: { n: 1 }, views: { used: 0 }, edits: { reserved: 0, invalid: 0, invalidStep: null }, documentsRead: { n: 0 }, fromView: false,
    ...extra,
  };
}

let warn: { mock: { calls: unknown[][] }; mockRestore: () => void };
beforeEach(() => {
  m.gone = new Set();
  m.closed = new Set();
  m.readJobFactsByIds.mockImplementation(async (_u: string, ids: readonly string[]) =>
    Object.fromEntries(ids.filter((id) => !m.gone.has(id)).map((id) => [id, { jobId: id, closed: m.closed.has(id) }])),
  );
  vi.clearAllMocks();
  vi.stubEnv("AGENT_TOOL_APPROVAL_SECRET", TEST_KEY);
  resetApprovalSecretWarning();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  warn.mockRestore();
});

const NAMES = ["generate_documents", "propose_profile_details", "refine_documents", "set_resume", "start_application_prep"];

describe("which approval tools exist", () => {
  test("with the secret, an attended ctx has the five approval tools, each mapped to user-approval", () => {
    expect(Object.keys(approvalTools(ctx())).sort()).toEqual(NAMES);
    expect(TOOL_APPROVAL).toEqual(Object.fromEntries(NAMES.map((n) => [n, "user-approval"])));
    expect(Object.keys(buildTools(ctx()))).toEqual(expect.arrayContaining(NAMES));
    expect(approvalStreamOptions(ctx())).toEqual({ toolApproval: TOOL_APPROVAL, experimental_toolApprovalSecret: TEST_KEY });
  });

  test("unattended ctx has no approval tools", () => {
    expect(approvalTools(ctx({ unattended: true }))).toEqual({});
    for (const name of NAMES) expect(Object.keys(buildTools(ctx({ unattended: true })))).not.toContain(name);
    expect(approvalStreamOptions(ctx({ unattended: true }))).toEqual({});
  });

  test("without the approval secret no approval tool is offered and confirm intents write nothing", () => {
    // The confirm-intent half of this ruling is in lib/agent/actions/handlers.test.ts.
    vi.stubEnv("AGENT_TOOL_APPROVAL_SECRET", "");
    expect(approvalTools(ctx())).toEqual({});
    for (const name of NAMES) expect(Object.keys(buildTools(ctx()))).not.toContain(name);
    // Neither a toolApproval map nor the secret reaches the model call.
    expect(approvalStreamOptions(ctx())).toEqual({});
    const logged = warn.mock.calls.filter((c) => String(c[0]).includes("AGENT_TOOL_APPROVAL_SECRET"));
    expect(logged).toHaveLength(1);
    expect(JSON.stringify(logged)).not.toMatch(/\d/);
  });

  test("a secret under 32 characters counts as missing", () => {
    vi.stubEnv("AGENT_TOOL_APPROVAL_SECRET", "k".repeat(31));
    expect(approvalTools(ctx())).toEqual({});
    expect(approvalStreamOptions(ctx())).toEqual({});
    vi.stubEnv("AGENT_TOOL_APPROVAL_SECRET", "k".repeat(32));
    expect(Object.keys(approvalTools(ctx())).sort()).toEqual(NAMES);
  });

  test("no approval tool is named delete, send, fetch, export or submit, and none takes a user id", async () => {
    for (const name of NAMES) expect(name).not.toMatch(/delete|send|fetch|export|submit/i);
    await assertNoUserIdInput(approvalTools(ctx()));
  });
});

// ---------------------------------------------------------------------------
// The SDK stops each tool at approval-requested
// ---------------------------------------------------------------------------

const usage = {
  inputTokens: { total: 3, noCache: 3, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

const INPUTS: Record<string, unknown> = {
  start_application_prep: { jobId: JOB },
  generate_documents: { jobId: JOB, target: "both" },
  set_resume: { documentId: DOC },
  refine_documents: { jobId: JOB, target: "both", instructions: "Lead with the platform work." },
  propose_profile_details: { fields: { phone: "+1 555 0100" } },
};

function callModel(toolName: string) {
  const chunks: LanguageModelV4StreamPart[] = [
    { type: "stream-start", warnings: [] },
    { type: "tool-call", toolCallId: "call-1", toolName, input: JSON.stringify(INPUTS[toolName]) },
    { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage },
  ];
  return new MockLanguageModelV4({ doStream: async () => ({ stream: simulateReadableStream({ chunks }) }) });
}

test.each(NAMES)("each approval tool stops at approval-requested and execute has not run (%s)", async (name) => {
  const c = ctx();
  const user: UIMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "go" }] };
  const result = streamText({
    model: callModel(name),
    messages: [{ role: "user", content: "go" }],
    tools: approvalTools(c),
    ...approvalStreamOptions(c),
  });
  let saved: UIMessage[] = [];
  const stream = toUIMessageStream({
    stream: result.stream,
    originalMessages: [user],
    generateMessageId: () => "a1",
    onEnd: (e) => {
      saved = e.messages;
    },
  });
  const reader = stream.getReader();
  while (!(await reader.read()).done) {
    /* drain */
  }
  const part = saved.at(-1)?.parts.find((p) => p.type === `tool-${name}`);
  if (!part || !isToolUIPart(part)) throw new Error(`no ${name} part`);
  expect(part.state).toBe("approval-requested");
  expect(part.approval?.signature).toEqual(expect.any(String));
  expect(m.startApplicationPrep).not.toHaveBeenCalled();
  expect(m.startDocumentGeneration).not.toHaveBeenCalled();
  expect(m.setResumeFromDocument).not.toHaveBeenCalled();
  expect(m.withUserSql).not.toHaveBeenCalled();
});

// ---------------------------------------------------------------------------
// Inputs and results
// ---------------------------------------------------------------------------

describe("propose_profile_details", () => {
  test("propose_profile_details rejects any eeo_ key", async () => {
    const schema = asSchema(approvalTools(ctx()).propose_profile_details!.inputSchema);
    for (const bad of [
      { fields: { eeo_gender: "x" } },
      { fields: { phone: "1" }, eeo_race: "x" },
      { fields: {}, screeningAnswers: { eeo_veteran: "no" } },
      { fields: {}, screeningAnswers: { eeoDisability: "no" } },
      { fields: { links: { linkedin: "https://x.example/in/a", eeo: "x" } } },
    ]) {
      expect((await schema.validate?.(bad))?.success, JSON.stringify(bad)).toBe(false);
      expect(ProfileDetailsInputSchema.safeParse(bad).success).toBe(false);
    }
    expect((await schema.validate?.({ fields: { phone: "1" }, screeningAnswers: { notice_period: "2 weeks" } }))?.success).toBe(true);
  });

  test("the write names only the listed columns, merges links and answers, and never touches EEO columns", async () => {
    const queries: { text: string; values: unknown[] }[] = [];
    m.withUserSql.mockImplementation(async (_u: string, fn: (tx: unknown) => unknown) =>
      fn((strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join("?");
        queries.push({ text, values });
        if (text.includes("SELECT links, screening_answers")) {
          // A legacy double-encoded links row (postgres.js returns a jsonb string scalar as a string).
          return Promise.resolve([{ links: JSON.stringify({ linkedin: "https://linkedin.example/in/pat" }), screening_answers: { relocation: "No" } }]);
        }
        return Promise.resolve([{ ok: 1 }]);
      }),
    );
    const out = await proposeProfileDetailsTool(ctx(), {
      fields: { phone: "+1 555 0100", links: { github: "https://github.example/pat" } },
      screeningAnswers: { notice_period: "2 weeks" },
    });
    expect(out).toEqual({ status: "done", fields: ["phone", "links"], screeningAnswers: 1 });
    expect(m.withUserSql).toHaveBeenCalledWith(USER, expect.any(Function));
    expect(queries).toHaveLength(2);
    expect(queries[0].text).toContain("FOR UPDATE");
    for (const q of queries) expect(q.text).not.toMatch(/eeo/i);
    // The merged objects are written whole: the stored keys are kept, never an array.
    expect(queries[1].text).not.toContain("||");
    expect(queries[1].values).toContain(
      JSON.stringify({ linkedin: "https://linkedin.example/in/pat", github: "https://github.example/pat" }),
    );
    expect(queries[1].values).toContain(JSON.stringify({ relocation: "No", notice_period: "2 weeks" }));
  });

  test("a stored links or answers value is read as an object whatever its legacy encoding", () => {
    const obj = { linkedin: "https://linkedin.example/in/pat", extra: 1 };
    expect(storedJsonObject(obj)).toEqual(obj);
    expect(storedJsonObject(JSON.stringify(obj))).toEqual(obj);
    expect(storedJsonObject(JSON.stringify(JSON.stringify(obj)))).toEqual(obj);
    for (const bad of [null, undefined, "not json", JSON.stringify(["a"]), ["a"], 3, JSON.stringify("x")]) {
      expect(storedJsonObject(bad), JSON.stringify(bad)).toEqual({});
    }
  });

  test("a tombstoned account writes nothing", async () => {
    m.isAccountDeleted.mockResolvedValueOnce(true);
    expect(await proposeProfileDetailsTool(ctx(), { fields: { phone: "1" } })).toEqual({ status: "refused", reason: "account_deleted" });
    expect(m.withUserSql).not.toHaveBeenCalled();
  });
});

describe("set_resume and start_application_prep", () => {
  test("set_resume runs as the agent with the tool context as its audit context; a refused document reads as refused", async () => {
    m.setResumeFromDocument.mockResolvedValueOnce({ displacedVersion: 3, actionId: 9 });
    const c = ctx();
    expect(await setResumeTool(c, { documentId: DOC })).toEqual({ status: "done", actionId: 9, displacedVersion: 3 });
    expect(m.setResumeFromDocument).toHaveBeenCalledWith(USER, { documentId: DOC, actor: "agent", audit: c });
    m.setResumeFromDocument.mockRejectedValueOnce(new ResumeInputError("That file had no readable text."));
    expect(await setResumeTool(c, { documentId: DOC })).toEqual({ status: "refused", reason: "unusable_document" });
  });

  test("start_application_prep with exhausted allowance returns allowance_exhausted and reserves nothing", async () => {
    // The library reserves all-or-nothing and starts nothing on a refused gate
    // (lib/applicationPrep.test.ts); the tool passes only the status and kind back.
    m.startApplicationPrep.mockResolvedValueOnce({
      status: "allowance_exhausted",
      kind: "cover",
      gate: { ok: false, status: 429, code: "allowance_exhausted", plan: "standard", error: "Monthly cover letter allowance used (5/5 on Standard)." },
    });
    expect(await startApplicationPrepTool(ctx(), { jobId: JOB })).toEqual({ status: "allowance_exhausted", kind: "cover" });
    expect(m.startApplicationPrep).toHaveBeenCalledWith(USER, "me@example.test", JOB);
  });
});

// F11: the agent's own prep tools refuse a posting that is gone (deleted, unreviewed or excluded:
// absent from readJobFactsByIds) or closed, before anything is reserved or started.
describe("the prep tools and the live posting gate", () => {
  const tools = [
    ["start_application_prep", (jobId: string) => startApplicationPrepTool(ctx(), { jobId })],
    ["refine_documents", (jobId: string) => refineDocumentsTool(ctx(), { jobId, target: "both", instructions: "Shorter." })],
    ["generate_documents", (jobId: string) => generateDocumentsTool(ctx(), { jobId, target: "both" })],
  ] as const;
  for (const [name, call] of tools) {
    test(`${name} refuses a company-excluded or unreviewed (gone) job and a closed job; nothing is reserved or started`, async () => {
      m.gone.add(JOB);
      expect(await call(JOB)).toEqual({ status: "refused", reason: "posting_gone" });
      m.gone.clear();
      m.closed.add(JOB);
      expect(await call(JOB)).toEqual({ status: "refused", reason: "posting_closed" });
      expect(m.startApplicationPrep).not.toHaveBeenCalled();
      expect(m.startDocumentGeneration).not.toHaveBeenCalled();
      expect(m.readJobFactsByIds).toHaveBeenCalledWith(USER, [JOB]);
    });
  }

  test("an open, visible job starts a prep exactly as before", async () => {
    m.startApplicationPrep.mockResolvedValue({ status: "started", generationId: "g1", generation: {} });
    expect(await startApplicationPrepTool(ctx(), { jobId: JOB })).toEqual({ status: "started", generationId: "g1" });
    expect(await refineDocumentsTool(ctx(), { jobId: JOB, target: "cover", instructions: "Warmer." })).toEqual({ status: "started", generationId: "g1" });
    expect(m.startApplicationPrep).toHaveBeenCalledTimes(2);
  });
});

// generate_documents: a résumé, a cover letter or both for a job on any ATS, each its own
// generation (lib/applicationPrep.test.ts covers the library; this is what the model reads back).
describe("generate_documents", () => {
  const LEVER = "lever:acme:7";
  const EXHAUSTED = {
    status: "allowance_exhausted" as const,
    kind: "cover" as const,
    gate: { ok: false, status: 429, code: "allowance_exhausted", plan: "standard", error: "Monthly cover letter allowance used (5/5 on Standard)." },
  };

  test("its input is a job and a target, and nothing else: no instructions, no user id", async () => {
    const schema = asSchema(approvalTools(ctx()).generate_documents!.inputSchema);
    for (const target of ["resume", "cover", "both"]) expect((await schema.validate?.({ jobId: LEVER, target }))?.success).toBe(true);
    for (const bad of [
      { jobId: LEVER },
      { jobId: LEVER, target: "prefill" },
      { jobId: "not a job", target: "resume" },
      { jobId: LEVER, target: "resume", instructions: "Lead with platform work." },
      { jobId: LEVER, target: "resume", userId: USER },
    ]) {
      expect((await schema.validate?.(bad))?.success, JSON.stringify(bad)).toBe(false);
    }
  });

  test("both documents: the library is asked once as the session user, and the model reads each document's status", async () => {
    m.startDocumentGeneration.mockResolvedValue({
      resume: { status: "started", generationId: "g-r", generation: { company: "Acme" } },
      cover: { status: "started", generationId: "g-c", generation: { company: "Acme" } },
    });
    expect(await generateDocumentsTool(ctx(), { jobId: LEVER, target: "both" })).toEqual({
      status: "started",
      resume: { status: "started", generationId: "g-r" },
      cover: { status: "started", generationId: "g-c" },
    });
    expect(m.startDocumentGeneration).toHaveBeenCalledWith(USER, "me@example.test", LEVER, "both");
    // The other prep path is not touched: no Greenhouse check stands in the way.
    expect(m.startApplicationPrep).not.toHaveBeenCalled();
  });

  test("one started and one out of allowance is still 'started' overall, with the reason beside the one that was not", async () => {
    m.startDocumentGeneration.mockResolvedValue({ resume: { status: "started", generationId: "g-r", generation: {} }, cover: EXHAUSTED });
    expect(await generateDocumentsTool(ctx(), { jobId: LEVER, target: "both" })).toEqual({
      status: "started",
      resume: { status: "started", generationId: "g-r" },
      cover: { status: "allowance_exhausted", kind: "cover" },
    });
  });

  test("nothing started: the overall status is the reason, and the gate's wording never reaches the model", async () => {
    m.startDocumentGeneration.mockResolvedValue({ cover: EXHAUSTED });
    const out = await generateDocumentsTool(ctx(), { jobId: LEVER, target: "cover" });
    expect(out).toEqual({ status: "allowance_exhausted", cover: { status: "allowance_exhausted", kind: "cover" } });
    expect(JSON.stringify(out)).not.toMatch(/5\/5|Standard|plan/);
    const noPlan = { status: "no_plan" as const, gate: { ok: false, status: 402, code: "subscription_required", error: "Subscribe." } };
    m.startDocumentGeneration.mockResolvedValue({ resume: noPlan, cover: noPlan });
    expect(await generateDocumentsTool(ctx(), { jobId: LEVER, target: "both" })).toEqual({
      status: "no_plan",
      resume: { status: "no_plan" },
      cover: { status: "no_plan" },
    });
  });
});
