// The per-conversation workspace lock (spec S6.2): `pg_advisory_xact_lock(hashtextextended(prefix ||
// thread_id::uuid::text, 0))`, the uuid cast giving one canonical text for any casing of the id. Taken
// by every workspace edit (workspace/store.ts), by startRun before it aborts a stale interactive
// turn and starts its replacement (runs.ts), and by markSurfaceFailed before it records a frame
// failure (surfaces/store.ts). Each takes it as its transaction's first lock. Pure: no imports, so
// all of them can share it.
export const WORKSPACE_LOCK_PREFIX = "agent-workspace:";
