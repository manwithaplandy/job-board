// Generated documents per job against real Postgres and RLS (plan Task 1.11). Runs
// only under `npm run test:db`.
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { openTestDb, seedJob, seedProfile, USER_A, USER_B, type TestDb } from "@/lib/testing/dbHarness";
import { serviceSql } from "@/lib/db";
import { listGeneratedDocuments, readGeneratedDocument } from "@/lib/workspaces/generatedDocuments";

const JOB_1 = "lever:fixture-co:generated-1";
const JOB_2 = "lever:fixture-co:generated-2";
const JOB_3 = "lever:fixture-co:generated-3";

let db: TestDb;
beforeAll(async () => {
  db = await openTestDb([]);
});
afterAll(async () => {
  await db?.close();
  await serviceSql.end();
});
beforeEach(async () => {
  await db.sql`DELETE FROM cover_letter_edits`;
  await db.sql`DELETE FROM application_packages`;
  await db.sql`DELETE FROM profiles WHERE user_id IN (${USER_A}, ${USER_B})`;
  await db.sql`DELETE FROM jobs WHERE id IN (${JOB_1}, ${JOB_2}, ${JOB_3})`;
  for (const id of [JOB_1, JOB_2, JOB_3]) await seedJob(db.sql, id);
  await seedProfile(db.sql, USER_A, { profile_version: "v2" });
});

test("lists packages with a résumé or cover letter, flags Outdated, and only for the caller", async () => {
  await db.sql`INSERT INTO application_packages (user_id, job_id, resume_json, profile_version, prepared_at)
               VALUES (${USER_A}, ${JOB_1}, '{"r":1}', 'v1', now() - interval '1 day')`;
  await db.sql`INSERT INTO application_packages (user_id, job_id, cover_letter_json, profile_version, prepared_at)
               VALUES (${USER_A}, ${JOB_2}, '{"c":1}', 'v2', now())`;
  await db.sql`INSERT INTO application_packages (user_id, job_id) VALUES (${USER_A}, ${JOB_3})`;
  const rows = await listGeneratedDocuments(USER_A);
  expect(rows.map((r) => [r.job.jobId, r.resume, r.cover, r.outdated])).toEqual([
    [JOB_2, false, true, false],
    [JOB_1, true, false, true],
  ]);
  expect(rows[0].job.url).toMatch(/^https?:\/\//);
  expect(await listGeneratedDocuments(USER_B)).toEqual([]);
});

const RESUME = {
  name: "Ada Lovelace",
  contact: "ada@example.com",
  headline: "Staff engineer",
  summary: "Builds engines.",
  skills: ["Analysis"],
  experience: [{ role: "Engineer", company: "Analytical Engines", dates: "1840-1843", bullets: ["Wrote the first program."] }],
  education: [],
  certifications: [],
};
const LETTER = { greeting: "Dear Hiring Manager,", paragraphs: ["I build engines."], closing: "Sincerely,", signature: "Ada Lovelace" };

test("reads one job's documents through the package codec, only for the caller", async () => {
  await db.sql`INSERT INTO application_packages (user_id, job_id, resume_json, cover_letter_json)
               VALUES (${USER_A}, ${JOB_1}, ${db.sql.json(RESUME)}, ${db.sql.json(LETTER)})`;
  const doc = await readGeneratedDocument(USER_A, JOB_1);
  expect(doc?.resume).toEqual(RESUME);
  expect(doc?.coverText).toBe("Dear Hiring Manager,\n\nI build engines.\n\nSincerely,\nAda Lovelace\n");
  expect(await readGeneratedDocument(USER_B, JOB_1)).toBeNull();
  expect(await readGeneratedDocument(USER_A, JOB_2)).toBeNull();
});

test("the user's current edit of the letter wins, a superseded one does not, and a malformed document reads as absent", async () => {
  await db.sql`INSERT INTO application_packages (user_id, job_id, resume_json, cover_letter_json)
               VALUES (${USER_A}, ${JOB_1}, '{"r":1}', ${db.sql.json(LETTER)})`;
  // One edit row per job: a regenerated letter marks it superseded, a new edit clears that.
  await db.sql`INSERT INTO cover_letter_edits (user_id, job_id, edited_text, superseded_at)
               VALUES (${USER_A}, ${JOB_1}, 'My edited letter', now())`;
  expect(await readGeneratedDocument(USER_A, JOB_1)).toEqual({
    resume: null,
    coverText: "Dear Hiring Manager,\n\nI build engines.\n\nSincerely,\nAda Lovelace\n",
  });
  await db.sql`UPDATE cover_letter_edits SET superseded_at = NULL WHERE user_id = ${USER_A} AND job_id = ${JOB_1}`;
  expect(await readGeneratedDocument(USER_A, JOB_1)).toEqual({ resume: null, coverText: "My edited letter" });
});
