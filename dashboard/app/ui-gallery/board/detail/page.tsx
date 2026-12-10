import { DetailHarness, type DetailHarnessState } from "@/components/rolefit/DetailHarness";

// Listed here, not imported: a value exported from a client module is a client reference on the server.
const STATES: readonly string[] = ["ready", "loading", "error"] satisfies DetailHarnessState[];

// The production job detail with fixed data, driven by tests/theme/board.spec.ts.
// ?state=ready|loading|error picks the detail read's state; &noapply=1 and &unreviewed=1 change
// the job (see components/rolefit/DetailHarness.tsx).
export default async function BoardDetailHarnessPage({ searchParams }: { searchParams: Promise<{ state?: string; noapply?: string; unreviewed?: string }> }) {
  const { state = "ready", noapply, unreviewed } = await searchParams;
  const chosen = STATES.includes(state) ? (state as DetailHarnessState) : "ready";
  return <DetailHarness key={chosen} state={chosen} noApply={noapply === "1"} unreviewed={unreviewed === "1"} />;
}
