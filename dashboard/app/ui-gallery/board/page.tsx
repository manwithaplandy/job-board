import { BoardHarness } from "@/components/rolefit/BoardHarness";

// The production board (the public one) with fixed rows, driven by tests/theme/board.spec.ts.
// ?mixed=1 mixes one-line and wrapped-chip cards.
export default async function BoardHarnessPage({ searchParams }: { searchParams: Promise<{ mixed?: string }> }) {
  const { mixed } = await searchParams;
  return <BoardHarness mixed={mixed === "1"} />;
}
