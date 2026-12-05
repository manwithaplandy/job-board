// The legacy chain reader against real Postgres (Task 1.2): heads before members, the
// workspace-row exclusion, and isolation by user and thread in every branch. Runs only
// under `npm run test:db`.
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { openTestDb, USER_A, USER_B, type TestDb } from "@/lib/testing/dbHarness";
import { serviceSql } from "@/lib/db";
import { listLegacyChainRows } from "@/lib/agent/surfaces/store";

const THREAD_A = "11111111-1111-4111-8111-111111111111";
const THREAD_A2 = "11111111-1111-4111-8111-222222222222";
const THREAD_B = "22222222-2222-4222-8222-222222222222";

let db: TestDb;
let tick = 0;
beforeAll(async () => {
  db = await openTestDb([]);
});
afterAll(async () => {
  await db?.close();
  await serviceSql.end();
});
beforeEach(async () => {
  tick = 0;
  await db.sql`TRUNCATE agent_runs, agent_messages, agent_surfaces, agent_threads`;
  await db.sql`INSERT INTO agent_threads (id, user_id) VALUES (${THREAD_A}, ${USER_A}), (${THREAD_A2}, ${USER_A}), (${THREAD_B}, ${USER_B})`;
});

/** Seeds one row with strictly increasing created_at; returns its id. */
async function seed(
  a: { user?: string; thread?: string; supersedes?: string | null; rerenderOf?: string | null; payload?: object; variant?: number } = {},
): Promise<string> {
  tick += 1;
  const rows = await db.sql`
    INSERT INTO agent_surfaces (user_id, thread_id, variant, payload, gathered, outcome, supersedes, rerender_of, created_at)
    VALUES (${a.user ?? USER_A}, ${a.thread ?? THREAD_A}, ${a.variant ?? 1}, ${db.sql.json((a.payload ?? { variant: 1, blocks: [] }) as never)},
            '{}'::jsonb, 'valid', ${a.supersedes ?? null}, ${a.rerenderOf ?? null},
            '2026-11-01T00:00:00Z'::timestamptz + (${tick} * interval '1 second'))
    RETURNING id`;
  return String(rows[0]?.id);
}

test("a chain updated 51 times and nine single-row chains return the rows of 10 chains", async () => {
  let prev = await seed();
  for (let i = 0; i < 50; i++) prev = await seed({ supersedes: prev });
  for (let i = 0; i < 9; i++) await seed();
  const rows = await listLegacyChainRows(USER_A, THREAD_A);
  expect(rows).toHaveLength(51 + 9);
  const heads = rows.filter((r) => !rows.some((o) => o.supersedes === r.id));
  expect(heads).toHaveLength(10);
  // Predecessors first: every row's predecessor appears before it.
  const seen = new Set<string>();
  for (const r of rows) {
    if (r.supersedes !== null) expect(seen.has(r.supersedes)).toBe(true);
    seen.add(r.id);
  }
});

test("twelve chains return the newest ten", async () => {
  const ids: string[] = [];
  for (let i = 0; i < 12; i++) ids.push(await seed());
  const rows = await listLegacyChainRows(USER_A, THREAD_A);
  expect(rows.map((r) => r.id)).toEqual(ids.slice(2));
  expect((await listLegacyChainRows(USER_A, THREAD_A, 3)).map((r) => r.id)).toEqual(ids.slice(9));
});

test("a re-render joins its chain and is never a head", async () => {
  const original = await seed();
  const head = await seed({ supersedes: original });
  const rerender = await seed({ rerenderOf: original, variant: 2 });
  const rows = await listLegacyChainRows(USER_A, THREAD_A);
  expect(rows.map((r) => r.id)).toEqual([original, head, rerender]);
});

test("rows of another thread or another user are never returned", async () => {
  const mine = await seed();
  await seed({ thread: THREAD_A2 });
  await seed({ user: USER_B, thread: THREAD_B });
  expect((await listLegacyChainRows(USER_A, THREAD_A)).map((r) => r.id)).toEqual([mine]);
  // B's thread read as A finds nothing, and A's thread read as B finds nothing.
  expect(await listLegacyChainRows(USER_A, THREAD_B)).toEqual([]);
  expect(await listLegacyChainRows(USER_B, THREAD_A)).toEqual([]);
});

test("a predecessor in another thread is never walked into", async () => {
  const foreign = await seed({ thread: THREAD_A2 });
  const head = await seed({ supersedes: foreign });
  expect((await listLegacyChainRows(USER_A, THREAD_A)).map((r) => r.id)).toEqual([head]);
});

test("a workspace row (variant 1, payload.version 3) is not a head", async () => {
  const legacy = await seed();
  await seed({ payload: { version: 3, tabs: [] } });
  expect((await listLegacyChainRows(USER_A, THREAD_A)).map((r) => r.id)).toEqual([legacy]);
});
