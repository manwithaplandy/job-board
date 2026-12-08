// dashboard/app/companies/page.tsx
import type { Metadata } from "next";
import { requireUserId, getUserClaims } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { getCompaniesBrowse, getCompanyOverrideCounts, getDiscoveryState }
  from "@/lib/queries";
import { INDUSTRY_LABELS } from "@/lib/companyMeta";
import { setCompanyOverride, refreshCompanyDiscoveryStatus } from "@/app/actions/companies";
import { CompaniesView } from "@/components/companies/CompaniesView";
import { SlimHeader } from "@/components/rolefit/SlimHeader";
import { AppShell } from "@/components/shell/AppShell";
import type { CompanyBrowseRow, DiscoveryStateRow } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Companies · Rolefit" };

const VALID_BUCKETS = ["all", "included", "excluded"] as const;
type Bucket = typeof VALID_BUCKETS[number];

export default async function CompaniesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Viewer-scoped: the browse surface shows the GLOBAL company corpus with the signed-in
  // user's own overrides (company_overrides) layered on. Anonymous visitors → /login.
  const userId = await requireUserId();
  // Only admins may trigger the shared discovery-resume (unhalt) or launch classification.
  const admin = isAdmin(await getUserClaims());

  const sp = await searchParams;
  const rawBucket = sp.bucket;
  const bucket: Bucket = VALID_BUCKETS.includes(rawBucket as Bucket)
    ? (rawBucket as Bucket)
    : "all";

  const rawQ = sp.q;
  const search = (Array.isArray(rawQ) ? rawQ[0] : rawQ ?? "").trim();

  // Industry facet: accept only a known taxonomy key (incl. "unknown"); anything else → all.
  // Object.hasOwn (not `in`) so prototype keys like "constructor"/"toString" can't slip
  // through user-controlled URL input.
  const rawIndustry = Array.isArray(sp.industry) ? sp.industry[0] : sp.industry ?? "";
  const industry = Object.hasOwn(INDUSTRY_LABELS, rawIndustry) ? rawIndustry : "";

  const [companies, counts, state]: [
    CompanyBrowseRow[],
    { all: number; included: number; excluded: number },
    DiscoveryStateRow,
  ] = await Promise.all([
    getCompaniesBrowse(userId, { bucket, industry: industry || undefined, q: search || undefined, limit: 200 }),
    getCompanyOverrideCounts(userId),
    getDiscoveryState(userId),
  ]);

  return (
    <AppShell header={<SlimHeader current="companies" />}>
      <CompaniesView
        companies={companies} counts={counts} state={state}
        activeBucket={bucket} industry={industry} query={search}
        override={setCompanyOverride} refresh={refreshCompanyDiscoveryStatus} canRefresh={admin}
      />
    </AppShell>
  );
}
