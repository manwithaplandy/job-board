import { SecondaryHarness, type SecondaryView } from "./SecondaryHarness";

const VIEWS: readonly string[] = ["analytics", "tenants", "invites", "classification"];

// The production analytics dashboard and the admin consoles' bodies, in the app shell, with fixed sample data and
// stubbed actions, driven by tests/theme/secondary.spec.ts. ?view= picks the page; ?fail=1 makes every stubbed
// action fail, for the error paths; ?slow=1 holds each stubbed action 700ms so a test can act while one is in flight.
// Nothing here reads or writes a database, and no stub can reach a real backend.
export default async function SecondaryHarnessPage({ searchParams }: { searchParams: Promise<{ view?: string; fail?: string; slow?: string }> }) {
  const { view = "analytics", fail, slow } = await searchParams;
  return <SecondaryHarness view={(VIEWS.includes(view) ? view : "analytics") as SecondaryView} fail={fail === "1"} slow={slow === "1"} />;
}
