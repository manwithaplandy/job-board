import { BoardHarness } from "@/components/rolefit/BoardHarness";

// The production board with fixed rows and stubbed actions, driven by tests/theme/board.spec.ts.
// ?fail=1 makes every board action fail, for the rollback and error paths.
// ?review=1 mounts the Review-now card (unreviewed roles waiting); ?mixed=1 mixes one-line and
// wrapped-chip cards; ?anon=1 is a signed-out visitor.
export default async function BoardHarnessPage({ searchParams }: { searchParams: Promise<{ fail?: string; review?: string; mixed?: string; anon?: string }> }) {
  const { fail, review, mixed, anon } = await searchParams;
  return <BoardHarness fail={fail === "1"} review={review === "1"} mixed={mixed === "1"} anon={anon === "1"} />;
}
