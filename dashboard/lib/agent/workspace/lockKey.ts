// The per-conversation workspace lock (spec S6.2): `pg_advisory_xact_lock(hashtextextended(prefix ||
// thread_id::uuid::text, 0))`, the uuid cast giving one canonical text for any casing of the id. Taken
// by every workspace edit (workspace/store.ts) and by startRun before it aborts a stale interactive
// turn and starts its replacement (runs.ts). Pure: no imports, so both can share it.
export const WORKSPACE_LOCK_PREFIX = "agent-workspace:";
