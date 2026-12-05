// The batched fact readers against real Postgres, real RLS and the board's own closed
// test and company gate (Task 2.1). Runs only under `npm run test:db`.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { openTestDb, seedJob, seedProfile, seedReview, USER_A, USER_B, type TestDb } from "@/lib/testing/dbHarness";
import { serviceSql } from "@/lib/db";
import { emptyGathered } from "@/lib/agent/gathered";
import type { ToolCtx } from "@/lib/agent/tools";
import { getJob, getReview } from "@/lib/agent/tools/read";
import { readJobFactsByIds, readReviewFactsByIds } from "@/lib/workspaces/liveFacts";

const OPEN_1 = "lever:fixture-co:live-open-1";
const OPEN_2 = "lever:fixture-co:live-open-2";
const CLOSED = "lever:fixture-co:live-closed";
const UNREVIEWED = "lever:fixture-co:live-unreviewed";
const EXCLUDED = "lever:excluded-co:live-excluded";
const OTHERS = "lever:fixture-co:live-other-users";
const UNKNOWN = "lever:fixture-co:live-unknown";
const THREAD = "11111111-1111-4111-8111-111111111111";
const RUN = "33333333-3333-4333-8333-333333333333";
const EXCLUDED_COMPANY = 2;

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
  await db.sql`DELETE FROM company_overrides`;
  await db.sql`DELETE FROM job_reviews`;
  await db.sql`DELETE FROM profiles WHERE user_id IN (${USER_A}, ${USER_B})`;
  await db.sql`DELETE FROM jobs`;
  await seedJob(db.sql, OPEN_1, { title: "Open one", location: "Remote" });
  await seedJob(db.sql, OPEN_2);
  await seedJob(db.sql, CLOSED, { closed_at: new Date("2026-01-01T00:00:00Z") });
  await seedJob(db.sql, UNREVIEWED);
  await seedJob(db.sql, OTHERS);
  await db.sql`INSERT INTO companies (id, name, ats, token) VALUES (${EXCLUDED_COMPANY}, 'Excluded Co', 'lever', 'excluded-co')
               ON CONFLICT (id) DO NOTHING`;
  await seedJob(db.sql, EXCLUDED, { company_id: EXCLUDED_COMPANY });
  await seedProfile(db.sql, USER_A);
  await seedProfile(db.sql, USER_B);
  for (const id of [OPEN_1, OPEN_2, CLOSED, EXCLUDED]) await seedReview(db.sql, USER_A, id, { fit_score: 70 });
  await seedReview(db.sql, USER_B, OTHERS, { fit_score: 91 });
  await db.sql`INSERT INTO company_overrides (user_id, company_id, verdict) VALUES (${USER_A}, ${EXCLUDED_COMPANY}, 'exclude')`;
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("two existing jobs and one unknown id return two entries", async () => {
  const facts = await readJobFactsByIds(USER_A, [OPEN_1, OPEN_2, UNKNOWN]);
  expect(Object.keys(facts).sort()).toEqual([OPEN_1, OPEN_2]);
  expect(facts[OPEN_1]).toMatchObject({ jobId: OPEN_1, title: "Open one", location: "Remote", closed: false });
  const reviews = await readReviewFactsByIds(USER_A, [OPEN_1, OPEN_2, UNKNOWN]);
  expect(Object.keys(reviews).sort()).toEqual([OPEN_1, OPEN_2]);
});

test("a closed job is returned as closed although get_job refuses it", async () => {
  expect(await getJob(ctx(), { jobId: CLOSED })).toEqual({ status: "not_available", reason: "closed" });
  const facts = await readJobFactsByIds(USER_A, [CLOSED]);
  expect(facts[CLOSED]).toMatchObject({ jobId: CLOSED, closed: true });
});

test("an unreviewed job and a company the user excluded are absent", async () => {
  expect(await getJob(ctx(), { jobId: UNREVIEWED })).toMatchObject({ reason: "not_reviewed" });
  expect(await getJob(ctx(), { jobId: EXCLUDED })).toMatchObject({ reason: "excluded" });
  const ids = [UNREVIEWED, EXCLUDED, OPEN_1];
  expect(Object.keys(await readJobFactsByIds(USER_A, ids))).toEqual([OPEN_1]);
  expect(Object.keys(await readReviewFactsByIds(USER_A, ids))).toEqual([OPEN_1]);
});

test("another user's review is not returned", async () => {
  expect(await readJobFactsByIds(USER_A, [OTHERS])).toEqual({});
  expect(await readReviewFactsByIds(USER_A, [OTHERS])).toEqual({});
  expect(Object.keys(await readReviewFactsByIds(USER_B, [OTHERS]))).toEqual([OTHERS]);
});

test("for an open job the value equals what get_job and get_review gather", async () => {
  await db.sql`UPDATE job_reviews SET red_flags = ${db.sql.json(["Travel"])}, requirements = ${db.sql.json([{ text: "SQL", met: true }])},
               reasoning = 'Good fit' WHERE user_id = ${USER_A} AND job_id = ${OPEN_1}`;
  const c = ctx();
  await getJob(c, { jobId: OPEN_1 });
  await getReview(c, { jobId: OPEN_1 });
  expect((await readJobFactsByIds(USER_A, [OPEN_1]))[OPEN_1]).toEqual(c.gathered.jobs[OPEN_1]);
  const review = (await readReviewFactsByIds(USER_A, [OPEN_1]))[OPEN_1];
  expect(review).toEqual(c.gathered.reviews[OPEN_1]);
  expect(review.requirements).toEqual([{ text: "SQL", met: true }]);
});

test("250 ids are read in three queries", async () => {
  const ids = Array.from({ length: 250 }, (_, i) => `lever:fixture-co:live-bulk-${i}`);
  await db.sql`INSERT INTO jobs (id, company_id, external_id, title, url)
               SELECT x, 1, x, 'Bulk ' || x, 'https://example.test/' || x FROM unnest(${ids}::text[]) AS x`;
  await db.sql`INSERT INTO job_reviews (user_id, job_id, profile_version, stage1_decision, verdict, fit_score)
               SELECT ${USER_A}::uuid, x, 'v1', 'pass', 'approve', 50 FROM unnest(${ids}::text[]) AS x`;

  // Count the statements the readers send, by watching the transaction they open. The
  // readers themselves run unmodified.
  let statements = 0;
  const begin = serviceSql.begin.bind(serviceSql) as (fn: (tx: unknown) => Promise<unknown>) => Promise<unknown>;
  vi.spyOn(serviceSql, "begin").mockImplementation(((fn: (tx: never) => Promise<unknown>) =>
    begin((tx) =>
      fn(
        new Proxy(tx as object, {
          get(target, prop, receiver) {
            const value = Reflect.get(target, prop, receiver);
            if (prop !== "unsafe") return value;
            return (...args: unknown[]) => {
              statements += 1;
              return (value as (...a: unknown[]) => unknown).apply(target, args);
            };
          },
        }) as never,
      ),
    )) as never);

  expect(Object.keys(await readJobFactsByIds(USER_A, ids))).toHaveLength(250);
  expect(statements).toBe(3);
  statements = 0;
  expect(Object.keys(await readReviewFactsByIds(USER_A, ids))).toHaveLength(250);
  expect(statements).toBe(3);
});
