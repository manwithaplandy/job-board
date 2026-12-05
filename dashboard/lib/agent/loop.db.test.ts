// The agent loop against the real ledger (PR C batch 3 review M7). The model is a
// MockLanguageModelV4 and after() is captured; the run ledger, the thread store, the
// stored-message codec and the read tools are real. Runs only under `npm run test:db`.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { isToolUIPart, simulateReadableStream, type UIMessage } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { openTestDb, seedProfile, USER_A, type TestDb } from "@/lib/testing/dbHarness";
import { USAGE_KIND_AGENT } from "@/lib/agent/config";
import { serviceSql } from "@/lib/db";

const h = vi.hoisted(() => ({ afterTasks: [] as Promise<unknown>[] }));
vi.mock("next/server", async (importOriginal) => {
  const real = await importOriginal<typeof import("next/server")>();
  return {
    ...real,
    after: (task: Promise<unknown> | (() => unknown)) => {
      h.afterTasks.push(typeof task === "function" ? Promise.resolve().then(task) : task);
    },
  };
});

import { streamAgentTurn, type TurnInput } from "@/lib/agent/loop";
import { getThread, loadMessages } from "@/lib/agent/threads";
import { resetApprovalSecretWarning } from "@/lib/agent/approvalSecret";
import { emptyGathered } from "@/lib/agent/gathered";
import { WORKSPACE_INDEX_TAG, workspaceIndex } from "@/lib/agent/workspace/index";
import { loadWorkspaceBase } from "@/lib/agent/workspace/store";

const usage = {
  inputTokens: { total: 20, noCache: 20, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 4, text: 4, reasoning: undefined },
};

function textModel(text: string) {
  const chunks: LanguageModelV4StreamPart[] = [
    { type: "stream-start", warnings: [] },
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: text },
    { type: "text-end", id: "t1" },
    { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage, providerMetadata: { openrouter: { usage: { cost: 0.0005 } } } },
  ];
  return new MockLanguageModelV4({ doStream: async () => ({ stream: simulateReadableStream({ chunks }) }) });
}

let db: TestDb;
let threadId: string;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

beforeAll(async () => {
  db = await openTestDb([]);
});
afterAll(async () => {
  await db?.close();
  await serviceSql.end();
});

beforeEach(async () => {
  h.afterTasks.length = 0;
  await db.sql`TRUNCATE agent_runs, agent_messages, agent_settings, agent_surfaces, agent_threads, usage_counters, app_settings`;
  await db.sql`DELETE FROM profiles WHERE user_id = ${USER_A}`;
  await seedProfile(db.sql, USER_A);
  const [row] = await db.sql`INSERT INTO agent_threads (user_id) VALUES (${USER_A}) RETURNING id`;
  threadId = String(row?.id);
});

test("a stored interrupted turn (a tool call with no result) is followed by a turn that runs and persists", async () => {
  const dangling = [
    { type: "text", text: "Let me look" },
    { type: "tool-get_profile_summary", toolCallId: "c-old", state: "input-available", input: {} },
  ];
  await db.sql`INSERT INTO agent_messages (thread_id, id, user_id, role, parts, status) VALUES
    (${threadId}, 'm-old', ${USER_A}, 'user', ${JSON.stringify([{ type: "text", text: "earlier" }])}::text::jsonb, 'complete'),
    (${threadId}, 'msg-old', ${USER_A}, 'assistant', ${JSON.stringify(dangling)}::text::jsonb, 'failed')`;

  const thread = await getThread(USER_A, threadId);
  expect(thread).not.toBeNull();
  const res = await streamAgentTurn({
    userId: USER_A,
    email: null,
    thread: thread!,
    input: { kind: "message", id: "m-new", text: "and now?", documentIds: [] },
    model: textModel("All good."),
  });
  expect(await res.text()).toContain("All good.");
  expect(h.afterTasks).toHaveLength(1);
  await Promise.all(h.afterTasks);

  const messages = await db.sql`SELECT id, role, status FROM agent_messages WHERE thread_id = ${threadId} ORDER BY seq`;
  expect(messages.map((m) => [m.id, m.role, m.status])).toEqual([
    ["m-old", "user", "complete"],
    ["msg-old", "assistant", "failed"],
    ["m-new", "user", "complete"],
    [expect.stringMatching(/^msg-/), "assistant", "complete"],
  ]);
  const runs = await db.sql`SELECT status, error, steps::int AS steps, cost_micros::int AS cost FROM agent_runs`;
  expect(runs).toEqual([{ status: "done", error: null, steps: 1, cost: 500 }]);
  const counters = await db.sql`SELECT n::int AS n FROM usage_counters WHERE user_id = ${USER_A} AND kind = ${USAGE_KIND_AGENT}`;
  expect(counters).toEqual([{ n: 500 }]);
});

test("a repeated message id is refused and its run is closed failed, with nothing stored", async () => {
  await db.sql`INSERT INTO agent_messages (thread_id, id, user_id, role, parts, status) VALUES
    (${threadId}, 'm-1', ${USER_A}, 'user', ${JSON.stringify([{ type: "text", text: "hi" }])}::text::jsonb, 'complete')`;
  const thread = await getThread(USER_A, threadId);
  await expect(
    streamAgentTurn({
      userId: USER_A,
      email: null,
      thread: thread!,
      input: { kind: "message", id: "m-1", text: "hi again", documentIds: [] },
      model: textModel("never"),
    }),
  ).rejects.toMatchObject({ code: "duplicate_message_id" });
  const runs = await db.sql`SELECT status, error FROM agent_runs`;
  expect(runs).toEqual([{ status: "failed", error: "bad_input" }]);
  const count = await db.sql`SELECT count(*)::int AS n FROM agent_messages`;
  expect(count[0]?.n).toBe(1);
});

test("Retry answers a failed question again in the failed row, with the question stored once (PR K2)", async () => {
  await db.sql`INSERT INTO agent_messages (thread_id, id, user_id, role, parts, status) VALUES
    (${threadId}, 'm-1', ${USER_A}, 'user', ${JSON.stringify([{ type: "text", text: "any remote roles?" }])}::text::jsonb, 'complete'),
    (${threadId}, 'msg-failed', ${USER_A}, 'assistant', '[]'::jsonb, 'failed')`;
  const thread = await getThread(USER_A, threadId);
  const res = await streamAgentTurn({
    userId: USER_A,
    email: null,
    thread: thread!,
    input: { kind: "retry", id: "m-1" },
    model: textModel("Two remote roles."),
  });
  expect(await res.text()).toContain("Two remote roles.");
  await Promise.all(h.afterTasks);

  const messages = await db.sql`SELECT id, role, status, parts FROM agent_messages WHERE thread_id = ${threadId} ORDER BY seq`;
  expect(messages.map((m) => [m.id, m.role, m.status])).toEqual([
    ["m-1", "user", "complete"],
    ["msg-failed", "assistant", "complete"],
  ]);
  expect(JSON.stringify(messages[1]?.parts)).toContain("Two remote roles.");
  const runs = await db.sql`SELECT status, error FROM agent_runs`;
  expect(runs).toEqual([{ status: "done", error: null }]);
});

// Plan Task 3.6 (spec S7.4, S14): the turn lifecycle around workspace edits, against the real
// store, ledger and codec. The model is scripted; no paid call.
type Step = LanguageModelV4StreamPart[] | Error;
const finish = (unified: "tool-calls" | "stop"): LanguageModelV4StreamPart => ({
  type: "finish",
  finishReason: { unified, raw: unified },
  usage,
  providerMetadata: { openrouter: { usage: { cost: 0.0005 } } },
});
const callStep = (toolCallId: string, toolName: string, input: unknown): LanguageModelV4StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "tool-call", toolCallId, toolName, input: JSON.stringify(input) },
  finish("tool-calls"),
];
const sayStep = (text: string): LanguageModelV4StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "t1" },
  { type: "text-delta", id: "t1", delta: text },
  { type: "text-end", id: "t1" },
  finish("stop"),
];

/** A model that plays `steps` in order, one per call. */
function scripted(steps: Step[]) {
  let i = 0;
  return new MockLanguageModelV4({
    doStream: async () => {
      const step = steps[Math.min(i, steps.length - 1)];
      i += 1;
      if (step instanceof Error) throw step;
      return { stream: simulateReadableStream({ chunks: step }) };
    },
  });
}

async function play(model: MockLanguageModelV4, input: TurnInput) {
  const thread = await getThread(USER_A, threadId);
  const res = await streamAgentTurn({ userId: USER_A, email: null, thread: thread!, input, model, variant3Enabled: false });
  await res.text();
  await Promise.all(h.afterTasks.splice(0));
}

/** A call's prompt as plain JSON, without providerOptions (the cache breakpoint moves every call). */
function content(model: MockLanguageModelV4, call: number): unknown[] {
  const strip = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(strip)
      : v !== null && typeof v === "object"
        ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== "providerOptions").map(([k, x]) => [k, strip(x)]))
        : v;
  return strip(JSON.parse(JSON.stringify(model.doStreamCalls[call].prompt))) as unknown[];
}

const addTab = { ops: [{ op: "add_tab", tabId: "notes", label: "Notes", elements: [{ id: "tip", type: "Callout", tone: "info", text: "Apply early." }] }] };

test("an accepted edit stands when a later step fails, and the retry starts from it with the index on its user message", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const failing = scripted([callStep("e1", "edit_workspace", addTab), new Error("provider down")]);
  await play(failing, { kind: "message", id: "m-1", text: "Keep a note for me.", documentIds: [] });

  const head = await loadWorkspaceBase(USER_A, threadId);
  expect(head?.rev).toBe(1);
  const runs = await db.sql`SELECT status FROM agent_runs ORDER BY created_at`;
  expect(runs.map((r) => r.status)).toEqual(["failed"]);
  const stored = await loadMessages(USER_A, threadId);
  expect(stored.map((m) => [m.id, (m.metadata as { status: string }).status])).toEqual([
    ["m-1", "complete"],
    [expect.stringMatching(/^msg-/), "failed"],
  ]);
  expect(stored[1].parts.some((p) => p.type === "tool-edit_workspace")).toBe(true);

  const retry = scripted([sayStep("Noted.")]);
  await play(retry, { kind: "retry", id: "m-1" });
  const prompt = content(retry, 0);
  // The failed reply, and its result at rev 1, are gone from what is sent; the user message carries the index of rev 1.
  expect(prompt.map((m) => (m as { role: string }).role)).toEqual(["system", "user"]);
  expect(JSON.stringify(prompt[1])).toContain(JSON.stringify(workspaceIndex(head!)).slice(1, -1));
  expect((await loadWorkspaceBase(USER_A, threadId))?.rev).toBe(1);
  expect((await db.sql`SELECT status FROM agent_runs ORDER BY created_at`).map((r) => r.status)).toEqual(["failed", "done"]);
});

test("a turn that pauses for an approval and continues sends, in its second half, every message of its first half unchanged", async () => {
  vi.stubEnv("AGENT_TOOL_APPROVAL_SECRET", "t".repeat(40)); // low-entropy test fixture, never a real secret
  resetApprovalSecretWarning();
  // An earlier view of the old kind: the workspace is its projection (rev 0), so the first half carries the index.
  await db.sql`INSERT INTO agent_surfaces (user_id, thread_id, variant, payload, gathered, outcome)
    VALUES (${USER_A}, ${threadId}, 1, ${db.sql.json({ variant: 1, blocks: [{ type: "Callout", tone: "info", text: "Old view." }] } as never)},
            ${db.sql.json(emptyGathered() as never)}, 'valid')`;

  const first = scripted([callStep("p1", "propose_profile_details", { fields: { phone: "555 0100" } })]);
  await play(first, { kind: "message", id: "m-1", text: "Save my phone number.", documentIds: [] });
  const firstPrompt = content(first, 0);
  expect(JSON.stringify(firstPrompt.at(-1))).toContain(JSON.stringify(`<${WORKSPACE_INDEX_TAG} rev="0">`).slice(1, -1));
  const waiting = (await loadMessages(USER_A, threadId)).at(-1) as UIMessage;
  const part = waiting.parts.find((p) => isToolUIPart(p) && p.state === "approval-requested");
  if (!part || !isToolUIPart(part) || part.state !== "approval-requested") throw new Error("no pending approval");

  const second = scripted([sayStep("Understood.")]);
  await play(second, { kind: "approval", approvalId: part.approval.id, approved: false });
  const secondPrompt = content(second, 0);
  expect(secondPrompt.slice(0, firstPrompt.length)).toEqual(firstPrompt);
  expect(secondPrompt.length).toBeGreaterThan(firstPrompt.length);
});
