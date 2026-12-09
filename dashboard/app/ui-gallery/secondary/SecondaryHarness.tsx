"use client";

import { useState } from "react";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { AdminPage, AdminSection } from "@/components/admin/AdminPage";
import { AgentSettings } from "@/components/admin/AgentSettings";
import { ClassificationJobsPanel } from "@/components/admin/ClassificationJobsPanel";
import { ClassificationLauncher } from "@/components/admin/ClassificationLauncher";
import { InviteGenerator } from "@/components/admin/InviteGenerator";
import { InviteSettings } from "@/components/admin/InviteSettings";
import { InvitesTable } from "@/components/admin/InvitesTable";
import { TenantsTable } from "@/components/admin/TenantsTable";
import { BarsCard, LinesCard } from "@/components/analytics/Chart";
import { PipelineDashboard } from "@/components/analytics/PipelineDashboard";
import { AppHeader } from "@/components/shell/AppHeader";
import { AppShell } from "@/components/shell/AppShell";
import { PageHeader } from "@/components/ui/Navigation";
import { COUNTS, SIX_SERIES, SIX_DATA, INVITES, JOBS, MODELS, NOW_ISO, SERIES, SETTINGS, SNAPSHOT, TENANTS } from "./fixtures";

export type SecondaryView = "analytics" | "tenants" | "invites" | "classification";

// The production analytics dashboard and each admin console's body, inside the app shell, with fixed data and stubbed
// actions, driven by tests/theme/secondary.spec.ts. The real pages read the signed-in operator's data from the
// database and the admin actions change production, so nothing here may reach them: every action a component takes
// is handed a stub instead (the components' `action` props), and the jobs poll is handed a stub too. Each stub records
// its name and arguments into [data-testid=posted]. `fail` makes every stub refuse (or throw, for those that return
// nothing); `slow` holds each 700ms so a test can act while one is in flight.
export function SecondaryHarness({ view, fail = false, slow = false }: { view: SecondaryView; fail?: boolean; slow?: boolean }) {
  const [posted, setPosted] = useState<Array<{ name: string; args: unknown[] }>>([]);
  const [jobs, setJobs] = useState(JOBS);

  async function stub(name: string, args: unknown[]) {
    setPosted((all) => [...all, { name, args }]);
    if (slow) await new Promise((done) => setTimeout(done, 700));
  }
  const result = (name: string) => async (input: unknown) => {
    await stub(name, [input]);
    return fail ? { ok: false as const, error: `${name} was refused.` } : { ok: true as const };
  };

  const body = (() => {
    switch (view) {
      case "analytics":
        return (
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
        );
      case "tenants":
        return (
          <AdminPage active="tenants">
            <AdminSection>
              <PageHeader title="Tenants" description="Per-tenant plan, tier pin, usage, pipeline health, and an estimated 30-day review cost." />
              <TenantsTable
                rows={TENANTS}
                defaultAllowance={SETTINGS.inviteDefaultAllowance}
                allowanceAction={result("setInviteAllowance")}
                overrideAction={result("setPlanOverride")}
              />
            </AdminSection>
          </AdminPage>
        );
      case "invites":
        return (
          <AdminPage active="invites">
            <AdminSection>
              <PageHeader title="Invites" description="Generate invite codes for the invite-only beta and track how many uses each has left." />
              <InviteGenerator
                action={async (input) => {
                  await stub("createInvite", [input]);
                  return fail ? { ok: false, error: "createInvite was refused." } : { ok: true, code: "RF-HARN-0001" };
                }}
              />
            </AdminSection>
            <AdminSection>
              <Heading level={2}>Invite settings</Heading>
              <Text as="p" color="secondary">What invited users are comped, and how many invites each user gets.</Text>
              <InviteSettings
                initialCompPlan={SETTINGS.inviteCompPlan}
                initialDefaultAllowance={SETTINGS.inviteDefaultAllowance}
                action={result("saveInviteSettings")}
              />
            </AdminSection>
            <AdminSection>
              <Heading level={2}>Agent</Heading>
              <Text as="p" color="secondary">Kill switches for the agent and the per-user spend ceilings it is held to.</Text>
              <AgentSettings initial={SETTINGS.agent} action={result("saveAgentSettings")} />
            </AdminSection>
            <AdminSection>
              <InvitesTable rows={INVITES} />
            </AdminSection>
          </AdminPage>
        );
      case "classification":
        return (
          <AdminPage active="classification">
            <AdminSection>
              <PageHeader
                title="Company classification"
                description="Launch a global, cost-capped classification run. Facts are written once to the shared companies table — every tenant's board reads them, no per-user LLM spend."
              />
              <ClassificationLauncher
                models={MODELS}
                counts={COUNTS}
                launchAction={async (input) => {
                  await stub("launchClassificationJob", [input]);
                  return fail ? { ok: false, error: "launchClassificationJob was refused." } : { ok: true };
                }}
              />
            </AdminSection>
            <AdminSection>
              <Heading level={2}>Runs</Heading>
              <Text as="p" color="secondary">The most recent classification jobs. This table auto-refreshes while a run is in progress.</Text>
              <ClassificationJobsPanel
                initial={jobs}
                cancelAction={async (id) => {
                  await stub("cancelClassificationJob", [id]);
                  if (fail) throw new Error("cancelClassificationJob failed");
                  setJobs((rows) => rows.map((job) => (job.id === id ? { ...job, status: "canceled" } : job)));
                }}
                loadJobs={async () => null}
              />
            </AdminSection>
          </AdminPage>
        );
    }
  })();

  return (
    <>
      <AppShell header={<AppHeader current={view === "analytics" ? "analytics" : "admin"} email="ada@example.com" isAdmin />}>
        {body}
      </AppShell>
      <div hidden data-testid="posted">{JSON.stringify(posted)}</div>
    </>
  );
}
