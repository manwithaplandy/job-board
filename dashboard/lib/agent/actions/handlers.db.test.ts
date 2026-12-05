// F10: the live posting gate on the agent intent path, against real Postgres, real RLS and the
// board's own closed test and company gate. The prep starter is a mock, so nothing paid can run;
// everything else is real. Runs only under `npm run test:db`.
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

const m = vi.hoisted(() => ({ startApplicationPrep: vi.fn() }));
vi.mock("@/lib/applicationPrep", () => ({ startApplicationPrep: m.startApplicationPrep }));
vi.mock("next/cache", async (orig) => ({ ...(await orig<typeof import("next/cache")>()), revalidatePath: vi.fn() }));

import { openTestDb, seedJob, seedProfile, seedReview, USER_A, type TestDb } from "@/lib/testing/dbHarness";
import { serviceSql } from "@/lib/db";
import { confirmIntent, executeIntent } from "@/lib/agent/actions/handlers";
import { signConfirmToken } from "@/lib/agent/actions/confirm";
import { POSTING_CLOSED, POSTING_GONE } from "@/components/agent/native/liveStates";

const THREAD = "11111111-1111-4111-8111-111111111111";
const SURFACE = "55555555-5555-4555-8555-555555555555";
const OPEN = "lever:fixture-co:gate-open";
const UNREVIEWED = "lever:fixture-co:gate-unreviewed";
const EXCLUDED = "lever:gate-ex-co:gate-excluded";
const EXCLUDED_COMPANY = 8;
const TEST_KEY = "k".repeat(40); // a test-only key, never a real secret

let db: TestDb;
beforeAll(async () => {
  db = await openTestDb([]);
});
afterAll(async () => {
  await db?.close();
  await serviceSql.end();
});

beforeEach(async () => {
  vi.stubEnv("AGENT_TOOL_APPROVAL_SECRET", TEST_KEY);
  m.startApplicationPrep.mockReset().mockResolvedValue({ status: "started", generationId: "g1", generation: {} });
  await db.sql`TRUNCATE agent_runs, agent_messages, agent_surfaces, agent_threads`;
  await db.sql`DELETE FROM company_overrides`;
  await db.sql`DELETE FROM applications`;
  await db.sql`DELETE FROM job_reviews`;
  await db.sql`DELETE FROM profiles WHERE user_id = ${USER_A}`;
  await db.sql`DELETE FROM jobs`;
  await db.sql`INSERT INTO agent_threads (id, user_id) VALUES (${THREAD}, ${USER_A})`;
  await db.sql`INSERT INTO agent_surfaces (id, user_id, thread_id, variant, payload, gathered, outcome)
               VALUES (${SURFACE}, ${USER_A}, ${THREAD}, 1, ${db.sql.json({ variant: 1, blocks: [] })}, ${db.sql.json({})}, 'valid')`;
  await seedProfile(db.sql, USER_A);
  await db.sql`INSERT INTO companies (id, name, ats, token) VALUES (${EXCLUDED_COMPANY}, 'Gate Ex Co', 'lever', 'gate-ex-co') ON CONFLICT (id) DO NOTHING`;
  await seedJob(db.sql, OPEN);
  await seedJob(db.sql, UNREVIEWED);
  await seedJob(db.sql, EXCLUDED, { company_id: EXCLUDED_COMPANY });
  for (const id of [OPEN, EXCLUDED]) await seedReview(db.sql, USER_A, id, { fit_score: 70 });
  await db.sql`INSERT INTO company_overrides (user_id, company_id, verdict) VALUES (${USER_A}, ${EXCLUDED_COMPANY}, 'exclude')`;
});

const run = (raw: unknown) => executeIntent(USER_A, { threadId: THREAD, surfaceId: SURFACE, raw, source: "host", email: null });

test("application.prepare for a company-excluded job is refused and starts no generation", async () => {
  expect(await run({ name: "application.prepare", jobId: EXCLUDED })).toEqual({ kind: "done", toast: POSTING_GONE, refused: true });
  // A token for it (a stale card) is refused at redemption too.
  const token = signConfirmToken(USER_A, { intent: { name: "application.prepare", jobId: EXCLUDED }, threadId: THREAD, surfaceId: SURFACE, source: "host" });
  expect(await confirmIntent(USER_A, null, token)).toEqual({ kind: "done", toast: POSTING_GONE, refused: true });
  expect(m.startApplicationPrep).not.toHaveBeenCalled();
});

test("a token issued while the job was open is refused once it closed; mark applied for it is refused and writes nothing", async () => {
  const token = signConfirmToken(USER_A, { intent: { name: "application.prepare", jobId: OPEN }, threadId: THREAD, surfaceId: SURFACE, source: "host" });
  await db.sql`UPDATE jobs SET closed_at = '2026-01-01T00:00:00Z' WHERE id = ${OPEN}`;
  expect(await confirmIntent(USER_A, null, token)).toEqual({ kind: "done", toast: POSTING_CLOSED, refused: true });
  expect(m.startApplicationPrep).not.toHaveBeenCalled();
  expect(await run({ name: "application.set_stage", jobId: OPEN, stage: "applied" })).toEqual({ kind: "done", toast: POSTING_CLOSED, refused: true });
  expect(await db.sql`SELECT 1 FROM applications WHERE job_id = ${OPEN}`).toHaveLength(0);
});

test("an unreviewed job is refused; the same press on an open, visible job still writes", async () => {
  expect(await run({ name: "shortlist.set", jobId: UNREVIEWED, state: "shortlisted" })).toEqual({ kind: "done", toast: POSTING_GONE, refused: true });
  expect(await db.sql`SELECT 1 FROM shortlist_items WHERE job_id = ${UNREVIEWED}`).toHaveLength(0);
  expect(await run({ name: "shortlist.set", jobId: OPEN, state: "shortlisted" })).toMatchObject({ kind: "done", toast: "Shortlist updated." });
  expect(await db.sql`SELECT state FROM shortlist_items WHERE user_id = ${USER_A} AND job_id = ${OPEN}`).toEqual([{ state: "shortlisted" }]);
  // A token for the open job still starts its prep.
  const token = signConfirmToken(USER_A, { intent: { name: "application.prepare", jobId: OPEN }, threadId: THREAD, surfaceId: SURFACE, source: "host" });
  expect(await confirmIntent(USER_A, null, token)).toMatchObject({ kind: "done", toast: "Preparing your application. It takes a minute or two." });
  expect(m.startApplicationPrep).toHaveBeenCalledWith(USER_A, null, OPEN);
});
