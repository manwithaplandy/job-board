import { BoardHarness } from "@/components/rolefit/BoardHarness";

// The production board with fixed rows and stubbed actions, driven by tests/theme/board.spec.ts.
// ?fail=1 makes every board action fail, for the rollback and error paths.
export default async function BoardHarnessPage({ searchParams }: { searchParams: Promise<{ fail?: string }> }) {
  const { fail } = await searchParams;
  return <BoardHarness fail={fail === "1"} />;
}
