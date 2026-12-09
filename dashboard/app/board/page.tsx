import { cachedWithFallback } from "@/lib/cachedWithFallback";
import { serverBoardFilters } from "@/lib/filters";
import { discoveryVisible } from "@/lib/jobLifecycleState";
import { getJobsPage } from "@/lib/queries";
import { parseBoardFilters } from "@/lib/rolefit/boardFilters";
import { RolefitBoard } from "@/components/rolefit/RolefitBoard";

// The public board. The proxy rewrites a signed-out GET / here, and app/page.tsx renders
// it for a visitor whose session cookie no longer verifies. The anon-only SQL snapshot is
// cached briefly (5 min) for bounded pages to keep crawler/visitor bursts off Postgres and
// row parsing, while discovery expiry is still evaluated against a fresh per-request
// `nowIso` so rows are never retained past the exact expiry boundary. The older-live
// choice is explicit in the query string; the visitor's other saved filters hydrate from
// the cookie API after mount.
export const dynamic = "force-dynamic";

const PUBLIC_BOARD_CACHE_TTL_SECONDS = 300;
const MAX_CACHED_PUBLIC_PAGE = 50;

function readPublicBoardPage(includeOlderLive: boolean, page: number) {
  const read = () => getJobsPage({ ...serverBoardFilters("anon"), includeOlderLive }, null, page);
  if (page > MAX_CACHED_PUBLIC_PAGE) return read();
  return cachedWithFallback(
    read,
    ["public-board-page", includeOlderLive ? "older" : "recent", String(page)],
    { revalidate: PUBLIC_BOARD_CACHE_TTL_SECONDS, tags: ["public-board"] },
  )();
}

export default async function PublicBoardPage({searchParams}: {searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const params=await searchParams;
  const includeOlderLive=params.older === "1";
  const page=typeof params.page === "string" && /^\d{1,6}$/.test(params.page) ? Number(params.page) : 0;
  // Plain open jobs: no review join, no user data. The public board keeps the deliberate
  // engineer-only editorial curation. Production failures remain visible to the route
  // error boundary. The existing infra-less development visual harness can render an
  // empty shell.
  const jobsPage = await readPublicBoardPage(includeOlderLive, page).catch((error: unknown) => {
    if (process.env.NODE_ENV === "production") throw error;
    return {rows:[],total:0,page};
  });
  const nowIso = new Date().toISOString();
  const rows = jobsPage.rows.filter((j) =>
    j.lifecycle && (j.lifecycle.feedEnabled || j.lifecycle.sourceEnabled)
      ? discoveryVisible(j.lifecycle, includeOlderLive, nowIso)
      : !j.closed_at && discoveryVisible(j.lifecycle, includeOlderLive, nowIso),
  );
  const dropped = jobsPage.rows.length - rows.length;
  const discoveryTotal = dropped > 0 ? Math.max(0, jobsPage.total - dropped) : jobsPage.total;
  return (
    <RolefitBoard
      key={`${includeOlderLive}:${page}`}
      jobs={rows}
      discoveryTotal={discoveryTotal}
      discoveryPage={page}
      nowIso={nowIso}
      initialFilters={{...parseBoardFilters(undefined),includeOlderLive}}
    />
  );
}
