import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { AdminPage, AdminSection } from "@/components/admin/AdminPage";
import { InvitesTable } from "@/components/admin/InvitesTable";
import { BarsCard, LinesCard } from "@/components/analytics/Chart";
import { PipelineDashboard } from "@/components/analytics/PipelineDashboard";
import { AppHeader } from "@/components/shell/AppHeader";
import { AppShell } from "@/components/shell/AppShell";
import { PageHeader } from "@/components/ui/Navigation";
import { HarnessStubs } from "./HarnessStubs";
import { AgentSettingsLeaf, InviteGeneratorLeaf, InviteSettingsLeaf, JobsLeaf, LauncherLeaf, TenantsLeaf } from "./Leaves";
import { COUNTS, INVITES, JOBS, MODELS, NOW_ISO, SERIES, SETTINGS, SIX_DATA, SIX_SERIES, SNAPSHOT, TENANTS } from "./fixtures";

const VIEWS = ["analytics", "tenants", "invites", "classification"] as const;
type View = (typeof VIEWS)[number];

// The production analytics dashboard and the admin consoles' bodies, in the app shell, with fixed sample data and
// stubbed actions, driven by tests/theme/secondary.spec.ts. ?view= picks the page; ?fail=1 makes every stubbed
// action fail, for the error paths; ?slow=1 holds each stubbed action 700ms so a test can act while one is in flight.
//
// THIS IS A SERVER COMPONENT, composed exactly as the real pages are (app/admin/*/page.tsx, app/analytics/page.tsx):
// AppShell, AdminPage, AdminNav, the sections and the headings render on the server, and only the leaves that need
// state or a stubbed action are client components (./Leaves.tsx), given plain data. So a client-only prop (an event
// handler, a hook) on a component the real pages render from the server fails here too, on every view. Nothing
// here reads or writes a database, and no stub can reach a real backend.
export default async function SecondaryHarnessPage({ searchParams }: { searchParams: Promise<{ view?: string; fail?: string; slow?: string }> }) {
  const { view: asked = "analytics", fail, slow } = await searchParams;
  const view: View = (VIEWS as readonly string[]).includes(asked) ? (asked as View) : "analytics";

  return (
    <HarnessStubs fail={fail === "1"} slow={slow === "1"}>
      <AppShell header={<AppHeader current={view === "analytics" ? "analytics" : "admin"} email="ada@example.com" isAdmin />}>
        {view === "analytics" && (
          <>
            <PipelineDashboard snapshot={SNAPSHOT} series={SERIES} nowIso={NOW_ISO} />
            {/* Six series in one bar chart and one line chart: the six palette colours, each drawn once. */}
            <div className="analytics-page" data-testid="six-series">
              <div className="analytics-column">
                <BarsCard title="Six series (bars)" data={SIX_DATA} xKey="day" bars={SIX_SERIES} />
                <LinesCard title="Six series (lines)" data={SIX_DATA} xKey="day" lines={SIX_SERIES} />
              </div>
            </div>
          </>
        )}
        {view === "tenants" && (
          <AdminPage active="tenants">
            <AdminSection>
              <PageHeader title="Tenants" description="Per-tenant plan, tier pin, usage, pipeline health, and an estimated 30-day review cost." />
              <TenantsLeaf rows={TENANTS} defaultAllowance={SETTINGS.inviteDefaultAllowance} />
            </AdminSection>
          </AdminPage>
        )}
        {view === "invites" && (
          <AdminPage active="invites">
            <AdminSection>
              <PageHeader title="Invites" description="Generate invite codes for the invite-only beta and track how many uses each has left." />
              <InviteGeneratorLeaf />
            </AdminSection>
            <AdminSection>
              <Heading level={2}>Invite settings</Heading>
              <Text as="p" color="secondary">What invited users are comped, and how many invites each user gets.</Text>
              <InviteSettingsLeaf initialCompPlan={SETTINGS.inviteCompPlan} initialDefaultAllowance={SETTINGS.inviteDefaultAllowance} />
            </AdminSection>
            <AdminSection>
              <Heading level={2}>Agent</Heading>
              <Text as="p" color="secondary">Kill switches for the agent and the per-user spend ceilings it is held to.</Text>
              <AgentSettingsLeaf initial={SETTINGS.agent} />
            </AdminSection>
            <AdminSection>
              <InvitesTable rows={INVITES} />
            </AdminSection>
          </AdminPage>
        )}
        {view === "classification" && (
          <AdminPage active="classification">
            <AdminSection>
              <PageHeader
                title="Company classification"
                description="Launch a global, cost-capped classification run. Facts are written once to the shared companies table — every tenant's board reads them, no per-user LLM spend."
              />
              <LauncherLeaf models={MODELS} counts={COUNTS} />
            </AdminSection>
            <AdminSection>
              <Heading level={2}>Runs</Heading>
              <Text as="p" color="secondary">The most recent classification jobs. This table auto-refreshes while a run is in progress.</Text>
              <JobsLeaf initial={JOBS} />
            </AdminSection>
          </AdminPage>
        )}
      </AppShell>
    </HarnessStubs>
  );
}
