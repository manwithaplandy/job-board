# Agent workspace storage runbook

Spec: docs/superpowers/specs/2026-12-03-agent-workspace-pane-design.md, section 13 (G9).
Owner: the repo owner, run by hand. Everything here is read only.

Each accepted `edit_workspace` call stores the whole workspace as a new row in
`public.agent_surfaces` (variant 1, payload version 3), numbered by `payload.rev`. A row
holds the workspace (ids and definitions, a few kB) and the record of what that one turn
read (`gathered`). Nothing is carried forward from earlier turns, so a row's size does not
depend on how long the conversation is, and the table grows linearly with the number of
edits. This runbook is how to tell when that growth needs action.

## When to check

- Monthly.
- After any change to what a workspace row stores (the payload, `gathered` or
  `fallback_payload` of a workspace row, or how many rows one edit writes).

## Baseline

Measured on 2026-12-03 (production, read only), before workspace rows existed:

| Measure | Value |
|---|---|
| Rows in `agent_surfaces` | 25 |
| Conversations with a row | 13 |
| Table size | 528 kB |
| Stored per row | about 14.5 kB (1.5 kB payload, 13 kB gathered data after compression) |
| Database size | 3.6 GB |

At about 15 kB a version, 1 GB holds roughly 70,000 versions.

## Thresholds that mean act

Act when any one of these is true:

- the table is over 500 MB;
- the average row is over 100 kB;
- the average number of workspace versions per conversation is over 50.

## The size query

Run it in the Supabase SQL editor of the production project, or through the Supabase
connector's read-only query. It only reads catalog sizes and counts; it changes nothing.

```sql
-- Agent workspace storage: table size, rows, versions per conversation, average and largest row.
-- Read only.
WITH surface_rows AS (
  SELECT
    thread_id,
    (variant = 1 AND payload->>'version' = '3') AS is_workspace,
    pg_column_size(payload)
      + COALESCE(pg_column_size(fallback_payload), 0)
      + pg_column_size(gathered) AS stored_bytes
  FROM public.agent_surfaces
),
versions AS (
  SELECT thread_id, count(*) AS n
  FROM surface_rows
  WHERE is_workspace
  GROUP BY thread_id
)
SELECT
  pg_size_pretty(pg_total_relation_size('public.agent_surfaces')) AS table_size,
  (SELECT count(*) FROM surface_rows) AS rows,
  (SELECT count(DISTINCT thread_id) FROM surface_rows) AS conversations,
  (SELECT count(*) FROM surface_rows WHERE is_workspace) AS workspace_rows,
  (SELECT round(avg(n), 1) FROM versions) AS avg_versions_per_conversation,
  (SELECT max(n) FROM versions) AS most_versions_in_one_conversation,
  (SELECT pg_size_pretty(round(avg(stored_bytes))::bigint) FROM surface_rows) AS avg_row,
  (SELECT pg_size_pretty(max(stored_bytes)::bigint) FROM surface_rows) AS largest_row,
  (SELECT pg_size_pretty(round(avg(stored_bytes))::bigint) FROM surface_rows WHERE is_workspace) AS avg_workspace_row,
  pg_size_pretty(pg_database_size(current_database())) AS database_size;
```

How to read it against the thresholds:

- `table_size` is the table with its indexes and TOAST data: compare it with 500 MB.
- `avg_row` is the average stored size of a row's three jsonb columns after compression,
  the same measure as the baseline's 14.5 kB: compare it with 100 kB. `avg_workspace_row`
  is the same for workspace rows only, to see whether they are the cause.
- `avg_versions_per_conversation` counts workspace rows per conversation that has any:
  compare it with 50. `most_versions_in_one_conversation` shows whether one long
  conversation is the outlier rather than a trend.

Write the date and the numbers into the log below each time, so the next check can see the
trend.

## If a threshold is crossed

In this order:

1. **Keep only the newest N versions per conversation.** Nothing reads old versions (the
   pane and the agent read only the head, the highest `rev`), so this loses no feature.
   There is no delete path today, so it needs a new migration, in its own PR, made with
   `supabase migration new` and following [the migrations runbook](migrations-cd.md). It
   must keep each conversation's head, and must never delete a row a kept version still
   points at: the variant 3 row of a `CodeView` element and the legacy row of a
   `LegacyView` element. Pick N from the measured versions per conversation.
2. **Move old versions to blob storage**, only if their history must be kept and it is
   large. Supabase Storage is the first choice: it is already in the stack and uses the
   same auth. Cloudflare R2 is cheaper per GB but would add a vendor and credentials, and
   either one is a second store to keep consistent with the first. For scale: database
   disk beyond the plan's included 8 GB costs $0.125 per GB a month, Supabase Storage
   $0.021 and R2 $0.015, so moving 70,000 versions would save about 11 cents a month.

## Log

| Date | Table size | Rows | Conversations | Avg versions per conversation | Avg row | Largest row | Database size |
|---|---|---|---|---|---|---|---|
| 2026-12-03 | 528 kB | 25 | 13 | none yet (no workspace rows) | about 14.5 kB | not measured | 3.6 GB |
