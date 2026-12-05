// Batched readers for the live loader (spec section 8.1): the facts of many jobs, and the
// user's reviews of them, read by id under the caller's RLS. They apply the gates and use
// the SQL and row mappers of the agent's get_job / get_review (lib/agent/tools/read.ts),
// so the two cannot drift. One difference: get_job refuses a closed posting, while a
// view shows it as closed, so a closed job is returned here with `closed: true`. A job
// the user's reviewer has not reviewed, one their company filter excludes, and an unknown
// id are absent from the result. Ids are read in chunks of FACT_CHUNK_SIZE, one query each.
import { z } from "zod";
import type { TransactionSql } from "postgres";
import { withUserSql } from "@/lib/db";
import { catalogNow } from "@/lib/catalogClock";
import { JOB_ID_RE } from "@/lib/jobIdValidator";
import {
  gateAnswer,
  getJobRowSchema,
  jobsSql,
  reviewDbRowSchema,
  REVIEW_COLUMNS,
  toJobFacts,
  toReviewFacts,
} from "@/lib/agent/tools/read";
import type { JobFacts, ReviewFacts } from "@/lib/workspaces/types";

export const FACT_CHUNK_SIZE = 100;

const idColumnSchema = z.object({ id: z.string() });

/** Valid, distinct ids in chunks. An id that could not name a job is not queried. */
function chunksOf(jobIds: readonly string[]): string[][] {
  const ids = [...new Set(jobIds)].filter((id) => JOB_ID_RE.test(id));
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += FACT_CHUNK_SIZE) out.push(ids.slice(i, i + FACT_CHUNK_SIZE));
  return out;
}

/** The rows for each chunk, one query per chunk, in one transaction under the user's RLS. */
async function readRows(userId: string, jobIds: readonly string[], extraColumns: string): Promise<unknown[]> {
  const chunks = chunksOf(jobIds);
  if (chunks.length === 0) return [];
  const text = jobsSql(extraColumns, "j.id = ANY($2::text[])");
  return withUserSql(userId, async (tx: TransactionSql) => {
    const rows: unknown[] = [];
    for (const ids of chunks) rows.push(...(await tx.unsafe(text, [userId, ids])));
    return rows;
  });
}

export async function readJobFactsByIds(userId: string, jobIds: readonly string[]): Promise<Record<string, JobFacts>> {
  const rows = await readRows(userId, jobIds, "");
  const out: Record<string, JobFacts> = {};
  if (rows.length === 0) return out;
  const clock = await catalogNow();
  for (const raw of rows) {
    const parsed = getJobRowSchema.safeParse(raw);
    if (!parsed.success) {
      console.warn("workspace live facts: job row failed the parse");
      continue;
    }
    const row = parsed.data;
    // get_job's gates, except that a closed posting is shown as closed.
    if (gateAnswer({ ...row, closed: false })) continue;
    out[row.id] = toJobFacts(row, clock.now, row.closed);
  }
  return out;
}

export async function readReviewFactsByIds(
  userId: string,
  jobIds: readonly string[],
): Promise<Record<string, ReviewFacts>> {
  const rows = await readRows(userId, jobIds, REVIEW_COLUMNS);
  const out: Record<string, ReviewFacts> = {};
  for (const raw of rows) {
    const id = idColumnSchema.safeParse(raw);
    const parsed = reviewDbRowSchema.safeParse(raw);
    if (!id.success || !parsed.success) {
      console.warn("workspace live facts: review row failed the parse");
      continue;
    }
    if (gateAnswer({ ...parsed.data, closed: false })) continue;
    out[id.data.id] = toReviewFacts(id.data.id, parsed.data);
  }
  return out;
}
