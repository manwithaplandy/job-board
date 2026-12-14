import { WorkspacesHarness, type HarnessPage } from "@/components/workspaces/WorkspacesHarness";

const PAGES: readonly string[] = ["shortlist", "applications", "documents", "looking-for", "companies", "agent"];

// The production workspace and companies pages' bodies, in the app shell, with fixed sample data and
// stubbed actions, driven by tests/theme/workspaces.spec.ts. ?page= picks the page; ?fail=1 makes
// every stubbed action fail, for the rollback and error paths; ?empty=1 shows the empty states; ?slow=1 holds each stubbed action 700ms so a test can act while one is in flight.
export default async function WorkspacesHarnessPage({ searchParams }: { searchParams: Promise<{ page?: string; fail?: string; empty?: string; slow?: string }> }) {
  const { page = "shortlist", fail, empty, slow } = await searchParams;
  return <WorkspacesHarness page={(PAGES.includes(page) ? page : "shortlist") as HarnessPage} fail={fail === "1"} empty={empty === "1"} slow={slow === "1"} />;
}
