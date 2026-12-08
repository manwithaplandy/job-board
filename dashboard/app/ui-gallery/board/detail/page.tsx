import { DetailHarness, type DetailHarnessState } from "@/components/rolefit/DetailHarness";

// Listed here, not imported: a value exported from a client module is a client reference on the server.
const STATES: readonly string[] = ["idle", "generating", "done", "failed", "partial"] satisfies DetailHarnessState[];

// The production job detail with fixed data and stubbed actions, driven by tests/theme/board.spec.ts.
// ?state=idle|generating|done|failed|partial picks where the generation panels start; &fail=1 makes
// every stub fail (a Generate ends in its failed state); &noapply=1, &unreviewed=1 and &saved=1 change
// the job (see components/rolefit/DetailHarness.tsx).
export default async function BoardDetailHarnessPage({ searchParams }: { searchParams: Promise<{ state?: string; fail?: string; noapply?: string; unreviewed?: string; saved?: string }> }) {
  const { state = "idle", fail, noapply, unreviewed, saved } = await searchParams;
  const chosen = STATES.includes(state) ? (state as DetailHarnessState) : "idle";
  return <DetailHarness key={chosen} state={chosen} fail={fail === "1"} noApply={noapply === "1"} unreviewed={unreviewed === "1"} saved={saved === "1"} />;
}
