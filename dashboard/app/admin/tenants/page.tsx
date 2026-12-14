import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getUserClaims } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { getTenantMetrics, type TenantMetric } from "@/lib/tenantMetrics";
import { loadAppSettings } from "@/lib/appSettings";
import { PLAN_LABEL } from "@/lib/entitlements";
import { AdminPage, AdminSection } from "@/components/admin/AdminPage";
import { TenantsTable, type TenantTableRow } from "@/components/admin/TenantsTable";
import { SlimHeader } from "@/components/rolefit/SlimHeader";
import { AppShell } from "@/components/shell/AppShell";
import { PageHeader } from "@/components/ui/Navigation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tenants · Admin" };

function fmtDate(d: Date | null): string {
  return d ? new Date(d).toLocaleDateString() : "—";
}

// An override entitles only while unexpired; a lapsed row is still handed to the
// editor (so the admin can clear/renew) but must not read as active here.
function overrideActive(t: TenantMetric): boolean {
  return t.overridePlan != null && (t.overrideExpiresAt == null || new Date(t.overrideExpiresAt).getTime() > Date.now());
}

// The table is a client component, so each row reaches it as plain, already formatted data (dates as text).
function toRow(t: TenantMetric): TenantTableRow {
  const pinned = overrideActive(t);
  return {
    userId: t.userId,
    email: t.email,
    planLabel: t.plan ? PLAN_LABEL[t.plan] : "None",
    pinned: pinned ? `Pinned${t.overrideExpiresAt ? ` until ${fmtDate(t.overrideExpiresAt)}` : ""}` : null,
    pinnedNote: pinned ? t.overrideNote : null,
    comped: Boolean(t.plan && t.invited && !t.subStatus && !pinned),
    overridePlan: t.overridePlan ?? "",
    overrideExpiresOn: t.overrideExpiresAt ? new Date(t.overrideExpiresAt).toISOString().slice(0, 10) : "",
    overrideNote: t.overrideNote ?? "",
    subStatus: t.subStatus,
    renews: fmtDate(t.currentPeriodEnd),
    reviewsToday: t.reviewsToday,
    reviews30d: t.reviews30d,
    resumeMonth: t.resumeMonth,
    coverMonth: t.coverMonth,
    invitesRemaining: t.invitesRemaining,
    lastRun: fmtDate(t.lastRunAt),
    lastRunErrors: t.lastRunErrors,
    activeRequests: t.activeRequests,
    failedRequests: t.failedRequests,
    estCost30d: `$${t.estCost30dUsd.toFixed(2)}`,
  };
}

export default async function AdminTenantsPage() {
  const claims = await getUserClaims();
  // Non-admins (and anon that slipped past middleware) get a 404 — the route's very
  // existence is not advertised.
  if (!isAdmin(claims)) notFound();

  const [tenants, settings] = await Promise.all([getTenantMetrics(), loadAppSettings()]);

  // The app shell supplies the page's one main landmark; the compact density of the table is set once for the page.
  return (
    <AppShell header={<SlimHeader current="admin" />}>
      <AdminPage active="tenants">
        <AdminSection>
          <PageHeader title="Tenants" description="Per-tenant plan, tier pin, usage, pipeline health, and an estimated 30-day review cost." />
          <TenantsTable rows={tenants.map(toRow)} defaultAllowance={settings.inviteDefaultAllowance} />
        </AdminSection>
      </AdminPage>
    </AppShell>
  );
}
