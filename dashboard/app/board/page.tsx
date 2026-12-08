import { serverBoardFilters } from "@/lib/filters";
import { getJobsPage } from "@/lib/queries";
import { parseBoardFilters } from "@/lib/rolefit/boardFilters";
import { RolefitBoard } from "@/components/rolefit/RolefitBoard";

// The public board. The proxy rewrites a signed-out GET / here, and app/page.tsx renders
// it for a visitor whose session cookie no longer verifies. Discovery expiry/count/page
// are evaluated per request; caching the complete page would retain rows across the exact
// expiry boundary. The older-live choice is explicit in the query string; the visitor's
// other saved filters hydrate from the cookie API after mount.
export const dynamic = "force-dynamic";

export default async function PublicBoardPage({searchParams}: {searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const params=await searchParams;
  const includeOlderLive=params.older === "1";
  const page=typeof params.page === "string" && /^\d{1,6}$/.test(params.page) ? Number(params.page) : 0;
  // Plain open jobs: no review join, no user data. The public board keeps the deliberate
  // engineer-only editorial curation. Production failures remain visible to the route
  // error boundary. The existing infra-less development visual harness can render an
  // empty shell.
  const jobsPage = await getJobsPage({...serverBoardFilters("anon"),includeOlderLive}, null,page).catch((error: unknown) => {
    if (process.env.NODE_ENV === "production") throw error;
    return {rows:[],total:0,page};
  });
  return (
    <RolefitBoard
      key={`${includeOlderLive}:${page}`}
      jobs={jobsPage.rows}
      discoveryTotal={jobsPage.total}
      discoveryPage={page}
      nowIso={new Date().toISOString()}
      initialFilters={{...parseBoardFilters(undefined),includeOlderLive}}
    />
  );
}
