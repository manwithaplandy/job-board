import { Link } from "@astryxdesign/core/Link";
import { CompanyList } from "@/components/companies/CompanyList";
import { EmptyState } from "@/components/ui/SystemStates";
import { PageHeader } from "@/components/ui/Navigation";
import { WorkspacePage } from "@/components/workspaces/WorkspaceParts";
import type { CompanyBrowseRow, DiscoveryStateRow } from "@/lib/types";

/**
 * The companies page's body inside the app shell (which supplies `<main>`): its header, then the
 * browse list, or, while the corpus is empty, an explanation (admins get a direct link to launch a
 * classification job). The page reads the data; the browser harness renders this with fixed rows.
 */
export function CompaniesView({
  companies, counts, state, activeBucket, industry, query, override, refresh, canRefresh,
}: {
  companies: CompanyBrowseRow[];
  counts: { all: number; included: number; excluded: number };
  state: DiscoveryStateRow;
  activeBucket: "all" | "included" | "excluded";
  industry: string;
  query: string;
  override: (companyId: number, verdict: "include" | "exclude") => Promise<void>;
  refresh: () => Promise<void>;
  canRefresh: boolean;
}) {
  // Empty corpus (fresh DB, nothing classified/ingested yet): show an explanatory empty
  // state instead of empty tabs. Admins get a direct link to launch a classification job.
  const hasAnyCompanies = counts.all > 0;
  return (
    <WorkspacePage width="reading" gap={6}>
      <PageHeader
        title="Companies"
        description="Every company in the corpus, with your own include/exclude overrides. Override any company — it sticks and re-scopes your board."
        actions={<Link href="/profile" isStandalone>Edit preferences</Link>}
      />
      {hasAnyCompanies ? (
        <CompanyList
          companies={companies} counts={counts} state={state}
          activeBucket={activeBucket} industry={industry} query={query}
          override={override} refresh={refresh} canRefresh={canRefresh}
        />
      ) : (
        <EmptyState
          title="No companies yet"
          description={canRefresh ? <>
            The classification corpus is empty.{" "}
            <Link href="/admin/classification" data-reading="">Run a classification job</Link>{" "}
            to populate it.
          </> : <>
            Companies appear here as the corpus is classified. Set your{" "}
            <Link href="/profile" data-reading="">company preferences</Link>{" "}
            to steer which ones are surfaced.
          </>}
        />
      )}
    </WorkspacePage>
  );
}
