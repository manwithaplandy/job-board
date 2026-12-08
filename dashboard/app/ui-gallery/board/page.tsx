import { BoardHarness } from "@/components/rolefit/BoardHarness";

// The production board with fixed rows and stubbed actions, driven by tests/theme/board.spec.ts.
// ?fail=1 makes every board action fail, for the rollback and error paths.
// ?review=1 mounts the Review-now card (unreviewed roles waiting).
export default async function BoardHarnessPage({ searchParams }: { searchParams: Promise<{ fail?: string; review?: string }> }) {
  const { fail, review } = await searchParams;
  return <BoardHarness fail={fail === "1"} review={review === "1"} />;
}
