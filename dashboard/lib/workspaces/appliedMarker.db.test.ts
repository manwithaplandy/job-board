// The applied marker and the agent's undo (review G2 I1), against real Postgres, RLS and
// the lifecycle gate: once the user has moved a job to applied on the tracker, no agent
// Undo may delete the tracker row or unmark the package, and an Undo that restores a row
// forward to applied re-creates the content-less marker. Runs only under
// `npm run test:db`.
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { openTestDb, seedJob, seedProfile, seedReview, USER_A, USER_B, type TestDb } from "@/lib/testing/dbHarness";

const session = vi.hoisted(() => ({ user: "" }));
vi.mock("@/lib/auth", () => ({ requireUserId: async () => session.user, getUserId: async () => session.user }));

import { serviceSql } from "@/lib/db";
import { emptyGathered } from "@/lib/agent/gathered";
import { undoAction } from "@/lib/agent/actions/audit";
import type { ToolCtx } from "@/lib/agent/tools";
import { setApplicationStage } from "@/lib/workspaces/applications";

const JOB = "lever:fixture-co:board-1";
const THREAD = "11111111-1111-4111-8111-111111111111";
const RUN = "33333333-3333-4333-8333-333333333333";

let db: TestDb;
beforeAll(async () => {
  db = await openTestDb([]);
});
afterAll(async () => {
  await db?.close();
  await serviceSql.end();
});

const ctx = (): ToolCtx => ({
  userId: USER_A, email: null, threadId: THREAD, runId: RUN, variant: 1, unattended: false,
  gathered: emptyGathered(), repairsLeft: { n: 1 }, views: { used: 0 }, edits: { reserved: 0, invalid: 0, invalidStep: null }, documentsRead: { n: 0 }, fromView: false,
});

beforeEach(async () => {
  session.user = USER_A;
  await db.sql`DELETE FROM agent_actions`;
  await db.sql`DELETE FROM agent_threads`;
  await db.sql`DELETE FROM applications`;
  await db.sql`DELETE FROM application_packages`;
  await db.sql`DELETE FROM job_payload_demands`;
  await db.sql`DELETE FROM job_reviews`;
  await db.sql`DELETE FROM profiles WHERE user_id IN (${USER_A}, ${USER_B})`;
  await db.sql`DELETE FROM jobs WHERE id = ${JOB}`;
  // A cached description lets the mark-applied path take its legacy branch.
  await seedJob(db.sql, JOB, { description: "Fixture JD" });
  await seedProfile(db.sql, USER_A);
  await seedReview(db.sql, USER_A, JOB, { fit_score: 77 });
  await db.sql`INSERT INTO agent_threads (id, user_id) VALUES (${THREAD}, ${USER_A})`;
});

const app = async (job = JOB) =>
  (await db.sql`SELECT stage, closed_reason FROM applications WHERE user_id = ${USER_A} AND job_id = ${job}`)[0];
const pkg = async (job = JOB) =>
  (await db.sql`SELECT status, applied_at IS NOT NULL AS stamped, resume_json FROM application_packages WHERE user_id = ${USER_A} AND job_id = ${job}`)[0];
const stageEvents = async (job = JOB) =>
  (await db.sql`SELECT e.from_stage, e.to_stage, e.actor FROM application_events e JOIN applications a ON a.id = e.application_id
                WHERE a.user_id = ${USER_A} AND a.job_id = ${job} AND e.kind = 'stage' ORDER BY e.id`).map((r) => ({ ...r }));
const actionCount = async () => (await db.sql`SELECT count(*)::int AS n FROM agent_actions`)[0].n;

/** The user's own move to applied on the tracker: the package marker, the row and its event. */
const userMarksApplied = () => setApplicationStage(USER_A, { jobId: JOB, stage: "applied", actor: "user" });

test("the user's move to applied marks the package and tracks the job, as the user, with no audit row", async () => {
  await userMarksApplied();
  expect(await pkg()).toMatchObject({ status: "applied", stamped: true, resume_json: null });
  expect(await app()).toEqual({ stage: "applied", closed_reason: null });
  expect(await stageEvents()).toEqual([{ from_stage: null, to_stage: "applied", actor: "user" }]);
  expect(await actionCount()).toBe(0);

  // Moving to applied again is a no-op: no second event.
  await userMarksApplied();
  expect(await stageEvents()).toHaveLength(1);
});

test("the user's move back to ready unmarks a prepared package and keeps its content", async () => {
  await db.sql`INSERT INTO application_packages (user_id, job_id, resume_json) VALUES (${USER_A}, ${JOB}, '{"kept":true}')`;
  await userMarksApplied();
  await setApplicationStage(USER_A, { jobId: JOB, stage: "ready", actor: "user" });
  expect(await app()).toEqual({ stage: "ready", closed_reason: null });
  expect(await pkg()).toEqual({ status: "prepared", stamped: false, resume_json: { kept: true } });
  expect((await stageEvents()).at(-1)).toEqual({ from_stage: "applied", to_stage: "ready", actor: "user" });
  expect(await actionCount()).toBe(0);
});

test("after the user's move to applied, the agent's set_stage to applied logs nothing, so no Undo can delete the row or unmark", async () => {
  await userMarksApplied();
  const out = await setApplicationStage(USER_A, { jobId: JOB, stage: "applied", actor: "agent", audit: ctx() });
  expect(out.actionId).toBeNull();
  expect(await actionCount()).toBe(0);
  expect(await app()).toEqual({ stage: "applied", closed_reason: null });
  expect(await pkg()).toMatchObject({ status: "applied" });
});

test("an agent-created row the user then moves to applied cannot be removed by the agent's Undo", async () => {
  const out = await setApplicationStage(USER_A, { jobId: JOB, stage: "preparing", actor: "agent", audit: ctx() });
  if (out.actionId === null) throw new Error("expected an action id");
  await userMarksApplied();
  expect(await undoAction(USER_A, out.actionId)).toEqual({ ok: false, reason: "changed_since" });
  expect(await app()).toEqual({ stage: "applied", closed_reason: null });
  expect(await pkg()).toMatchObject({ status: "applied", stamped: true });
});

test("undo of an agent move from applied to ready re-creates the bare marker", async () => {
  await userMarksApplied();
  const out = await setApplicationStage(USER_A, { jobId: JOB, stage: "ready", actor: "agent", audit: ctx() });
  if (out.actionId === null) throw new Error("expected an action id");
  expect(await pkg()).toBeUndefined();
  expect(await undoAction(USER_A, out.actionId)).toEqual({ ok: true });
  expect(await app()).toEqual({ stage: "applied", closed_reason: null });
  expect(await pkg()).toMatchObject({ status: "applied", stamped: true, resume_json: null });
});

test("undo of an agent move from interviewing to preparing re-marks a prepared package, keeping its content", async () => {
  await db.sql`INSERT INTO application_packages (user_id, job_id, resume_json) VALUES (${USER_A}, ${JOB}, '{"kept":true}')`;
  await setApplicationStage(USER_A, { jobId: JOB, stage: "applied", actor: "user" });
  await setApplicationStage(USER_A, { jobId: JOB, stage: "interviewing", actor: "user" });
  const out = await setApplicationStage(USER_A, { jobId: JOB, stage: "preparing", actor: "agent", audit: ctx() });
  if (out.actionId === null) throw new Error("expected an action id");
  expect(await pkg()).toEqual({ status: "prepared", stamped: false, resume_json: { kept: true } });
  expect(await undoAction(USER_A, out.actionId)).toEqual({ ok: true });
  expect(await app()).toEqual({ stage: "interviewing", closed_reason: null });
  expect(await pkg()).toEqual({ status: "applied", stamped: true, resume_json: { kept: true } });
});
