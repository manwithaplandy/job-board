import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { getUserClaims } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { listInvites, type InviteCode } from "@/lib/invites";
import { loadAppSettings } from "@/lib/appSettings";
import { AdminPage, AdminSection } from "@/components/admin/AdminPage";
import { InviteGenerator } from "@/components/admin/InviteGenerator";
import { InviteSettings } from "@/components/admin/InviteSettings";
import { AgentSettings } from "@/components/admin/AgentSettings";
import { InvitesTable, type InviteTableRow } from "@/components/admin/InvitesTable";
import { SlimHeader } from "@/components/rolefit/SlimHeader";
import { AppShell } from "@/components/shell/AppShell";
import { PageHeader } from "@/components/ui/Navigation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Invites · Admin" };

// UTC calendar date (YYYY-MM-DD). Deterministic on purpose: toLocaleDateString() in a
// server component would render in the server's timezone (UTC on Vercel), and ISO is
// unambiguous — it also matches how expiry is defined (UTC end-of-day) so the columns agree.
function fmtDate(d: Date | null): string {
  return d ? new Date(d).toISOString().slice(0, 10) : "—";
}

// Plain (non-component) helper so the Date.now() read doesn't happen directly inside a
// component's render body — see components/analytics/PipelineDashboard's nowIso prop for
// the same house convention around impure reads during render.
function isExpired(expiresAt: Date | null): boolean {
  return expiresAt != null && new Date(expiresAt).getTime() <= Date.now();
}

// The table is a client component, so each row reaches it as plain, already formatted data.
function toRow(inv: InviteCode): InviteTableRow {
  return {
    code: inv.code,
    note: inv.note,
    createdBy: inv.createdBy ? (inv.creatorEmail ?? inv.createdBy.slice(0, 8)) : "Operator",
    sentTo: inv.recipientEmail,
    uses: inv.uses,
    maxUses: inv.maxUses,
    exhausted: inv.uses >= inv.maxUses,
    expires: fmtDate(inv.expiresAt),
    expired: isExpired(inv.expiresAt),
    created: fmtDate(inv.createdAt),
  };
}

export default async function AdminInvitesPage() {
  const claims = await getUserClaims();
  // Non-admins (and anon that slipped past middleware) get a 404 — the route's very
  // existence is not advertised. The createInviteAction re-gates independently.
  if (!isAdmin(claims)) notFound();

  const [invites, settings] = await Promise.all([listInvites(), loadAppSettings()]);

  // The app shell supplies the page's one main landmark; the compact density is set once for the page.
  return (
    <AppShell header={<SlimHeader current="admin" />}>
      <AdminPage active="invites">
        <AdminSection>
          <PageHeader title="Invites" description="Generate invite codes for the invite-only beta and track how many uses each has left." />
          <InviteGenerator />
        </AdminSection>

        <AdminSection>
          <Heading level={2}>Invite settings</Heading>
          <Text as="p" color="secondary">What invited users are comped, and how many invites each user gets.</Text>
          <InviteSettings
            initialCompPlan={settings.inviteCompPlan}
            initialDefaultAllowance={settings.inviteDefaultAllowance}
          />
        </AdminSection>

        <AdminSection>
          <Heading level={2}>Agent</Heading>
          <Text as="p" color="secondary">Kill switches for the agent and the per-user spend ceilings it is held to.</Text>
          <AgentSettings
            initial={{
              agentEnabled: settings.agentEnabled,
              agentBackgroundEnabled: settings.agentBackgroundEnabled,
              agentVariant3Enabled: settings.agentVariant3Enabled,
              agentDailyCeilingMicros: settings.agentDailyCeilingMicros,
              agentMonthlyCeilingMicros: settings.agentMonthlyCeilingMicros,
            }}
          />
        </AdminSection>

        <AdminSection>
          <InvitesTable rows={invites.map(toRow)} />
        </AdminSection>
      </AdminPage>
    </AppShell>
  );
}
