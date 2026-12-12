import { BoardHarness, type BoardHarnessDetail } from "@/components/rolefit/BoardHarness";

// Listed here, not imported: a value exported from a client module is a client reference on the server.
const DETAILS: readonly string[] = ["ready", "missing", "fail-once"] satisfies BoardHarnessDetail[];

// The production board (the public one) with fixed rows, driven by tests/theme/board.spec.ts.
// ?mixed=1 mixes one-line and wrapped-chip cards. What the board reads is answered by the harness, from the
// fixture: ?saved= is the answer to its read of the saved filters (JSON, or "error"); ?detail=missing|fail-once
// is how a posting's detail read is answered; &hold=1 holds the first detail read until the page is sent
// BOARD_HARNESS_RELEASE (see components/rolefit/BoardHarness.tsx).
export default async function BoardHarnessPage({ searchParams }: { searchParams: Promise<{ mixed?: string; saved?: string; detail?: string; hold?: string }> }) {
  const { mixed, saved, detail, hold } = await searchParams;
  const chosen = detail !== undefined && DETAILS.includes(detail) ? (detail as BoardHarnessDetail) : "ready";
  return <BoardHarness mixed={mixed === "1"} saved={typeof saved === "string" ? saved : undefined} detail={chosen} hold={hold === "1"} />;
}
