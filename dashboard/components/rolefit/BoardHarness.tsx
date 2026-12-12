"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { mountBeaconStub, useGalleryAnswers } from "@/app/ui-gallery/GallerySeal";
import type { JobRow } from "@/lib/types";
import { DEFAULT_FILTERS, type BoardFilterState } from "@/lib/rolefit/filter";
import { RolefitBoard } from "./RolefitBoard";

// The production board (the public one: it is what a signed-out visitor sees) with fixed rows,
// for tests/theme/board.spec.ts (a browser spec: card selection, the filter menus, the pay
// slider, the virtualized list's measured rows and real typing in the search are browser
// behaviour jsdom does not reproduce). The rows carry review fields the public query leaves
// empty, so the fit badge, the Match filter and the review panel are drawn too. Everything the
// board asks a route handler for (the saved filters, a posting's detail, the filter save) is
// answered here, from the fixture (useBoardStandIns).

const COMPANIES = ["Acme Systems", "Globex", "Initech", "Umbrella Health", "Hooli", "Stark Industries", "Wayne Labs", "Soylent"];
const CATEGORIES = ["engineering", "design", "product", "data"];
const LOCATIONS = ["Remote", "London", "Austin, TX", "Berlin"];
const SOURCES = ["greenhouse", "lever", "ashby"];
const INDUSTRIES = ["software_internet", "fintech_finance", "health_biotech"];
const SIZES = ["11-50", "201-500", "1001-5000"];
const COUNTRIES = ["US", "GB", "DE"];
const TITLES = [
  "Senior Product Engineer",
  "Build Tools Lead",
  // Wraps to several lines in the 400px list, so a row's measured height differs from its estimate.
  "Principal Software Engineer, Developer Platform Infrastructure and Internal Tooling for Distributed Build Systems",
  "Staff Data Engineer",
  "Product Designer",
  "Engineering Manager, Payments",
];

function job(i: number): JobRow {
  const pick = <T,>(list: readonly T[]) => list[i % list.length];
  const location = pick(LOCATIONS);
  const remote = location === "Remote";
  return {
    id: `harness-${i + 1}`,
    title: `${pick(TITLES)} ${i + 1}`,
    company_name: pick(COMPANIES),
    location,
    location_canonicals: null,
    remote,
    first_seen_at: `2026-07-${String((i % 28) + 1).padStart(2, "0")}T00:00:00.000Z`,
    closed_at: null,
    ats: pick(SOURCES),
    // Every row has a posting, so the detail pane shows its Apply link.
    url: `https://jobs.example.com/harness/${i + 1}`,
    human_override: false,
    verdict: "approve",
    role_category: pick(CATEGORIES),
    seniority: "senior",
    work_arrangement: remote ? "remote" : i % 3 === 0 ? "hybrid" : "onsite",
    // Pay rises with the index, so a pay floor hides the early rows; every fifth row lists none.
    pay_min: i % 5 === 4 ? null : 60_000 + i * 5_000,
    pay_max: i % 5 === 4 ? null : 90_000 + i * 5_000,
    pay_currency: "USD",
    pay_period: "year",
    headcount: null,
    skills_score: 80,
    experience_score: 80,
    comp_score: 80,
    // 95 down to 56 in steps of 1: every Match threshold keeps some rows and hides others.
    fit_score: 95 - i,
    skill_gaps: [],
    industry: pick(INDUSTRIES),
    size: pick(SIZES),
    hq_country: pick(COUNTRIES),
  };
}

export const HARNESS_JOBS: JobRow[] = Array.from({ length: 40 }, (_, i) => job(i));

// ?mixed=1: every third card carries a long category chip that wraps onto a second line, so the
// virtualized list holds rows of two heights (the list spec scrolls it down and back).
const MIXED_JOBS: JobRow[] = HARNESS_JOBS.map((row, i) =>
  i % 3 === 1 ? { ...row, role_category: "Developer platform, build systems and internal tooling engineering" } : row);

type Posted = { name: "saveFilters" | "beacon"; args: unknown[] };
type Read = { name: "readFilters" | "readDetail"; args: unknown[] };

const FILTERS_PATH = "/api/board-filters";
const DETAIL_PREFIX = "/api/jobs/";

/** What the harness board is served with, and what its read of the visitor's saved filters is answered with. */
const FIXTURE_FILTERS: BoardFilterState = { ...DEFAULT_FILTERS, cats: [], locs: [], sources: [], industries: [], sizes: [], countries: [] };

/** How a posting's detail read is answered: the fixture's posting; a 404 for every id; or one failure, then the posting. */
export type BoardHarnessDetail = "ready" | "missing" | "fail-once";

/** Dispatched on window, it lets go of the detail read that `hold` is holding. */
export const BOARD_HARNESS_RELEASE = "board-harness:release";

/** What GET /api/jobs/<id> answers for a fixture row: the fields the board's list payload does not carry. */
function posting(row: JobRow) {
  return {
    description: `About the role\n\n${row.title} at ${row.company_name}. You will own the build platform.`,
    url: row.url ?? null,
  };
}

export interface BoardHarnessOptions {
  /** The answer to the board's read of the saved filters: JSON text, or "error" for a route that failed. Default: the fixture's. */
  saved?: string;
  detail?: BoardHarnessDetail;
  /** Holds the first detail read until BOARD_HARNESS_RELEASE, so a spec can look at the loading state. */
  hold?: boolean;
}

/**
 * Everything the board asks its route handlers for is answered here, in the browser, while the harness is mounted
 * (RolefitBoard.tsx makes each call with its own fetch, so there is no prop to replace):
 *
 * - the read of the visitor's saved filters (GET /api/board-filters, sent with their credentials). Left to the
 *   server, a signed-in reviewer's own saved filters decided what the gallery showed. It is answered with the
 *   fixture's filters, or with `saved`.
 * - a posting's detail (GET /api/jobs/<id>), read when a row is selected. For a real job that handler loads the
 *   payload and records its use. It is answered with the fixture's posting for the row, as `detail` says.
 * - the filter save: a debounced POST to /api/board-filters when the filters change, and a beacon to the same path
 *   for a change not yet saved when the page goes. A signed-in visitor's saved filters would be overwritten by
 *   whatever they tried here. Both are answered as the route answers a save (main #89: nothing is saved on load or
 *   on leaving an untouched board; one change is saved once).
 *
 * The saves are recorded in [data-testid=posted] and the reads in [data-testid=read], for the spec. Any other
 * request to a route handler, of any method, meets the gallery's seal (Task M fix round 2, A1).
 */
function useBoardStandIns(jobs: readonly JobRow[], { saved, detail = "ready", hold = false }: BoardHarnessOptions, record: (posted: Posted) => void, read: (r: Read) => void) {
  const detailReads = useRef(0);
  useGalleryAnswers(({ url, method, body }) => {
    if (url.pathname === FILTERS_PATH && method === "POST") {
      record({ name: "saveFilters", args: [typeof body === "string" ? body : null] });
      return Response.json({});
    }
    if (url.pathname === FILTERS_PATH && method === "GET") {
      read({ name: "readFilters", args: [] });
      if (saved === "error") return Response.json({ error: "boom" }, { status: 500 });
      return Response.json(savedAnswer(saved));
    }
    if (method === "GET" && url.pathname.startsWith(DETAIL_PREFIX) && !url.pathname.slice(DETAIL_PREFIX.length).includes("/")) {
      const id = safeDecode(url.pathname.slice(DETAIL_PREFIX.length));
      if (id === "") return null;
      const nth = (detailReads.current += 1);
      read({ name: "readDetail", args: [id] });
      return (async () => {
        if (hold && nth === 1) await new Promise<void>((release) => window.addEventListener(BOARD_HARNESS_RELEASE, () => release(), { once: true }));
        if (detail === "fail-once" && nth === 1) return Response.json({ error: "internal" }, { status: 500 });
        const row = detail === "missing" ? undefined : jobs.find((job) => job.id === id);
        return row ? Response.json(posting(row)) : Response.json({ error: "not found" }, { status: 404 });
      })();
    }
    return null;
  });
  useLayoutEffect(
    () =>
      mountBeaconStub((url, data) => {
        if (url.origin !== window.location.origin || url.pathname !== FILTERS_PATH) return false;
        record({ name: "beacon", args: [typeof data === "string" ? data : null] });
        return true;
      }),
    [record],
  );
}

/** `saved` as the JSON it holds; the fixture's filters when none was given or the text is not JSON. */
function savedAnswer(saved: string | undefined): unknown {
  if (saved === undefined) return FIXTURE_FILTERS;
  try {
    const parsed: unknown = JSON.parse(saved);
    return parsed;
  } catch {
    return FIXTURE_FILTERS;
  }
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return "";
  }
}

export function BoardHarness({ mixed = false, saved, detail, hold }: { mixed?: boolean } & BoardHarnessOptions = {}) {
  const [posted, setPosted] = useState<Posted[]>([]);
  const [reads, setReads] = useState<Read[]>([]);
  const record = useCallback((p: Posted) => setPosted((all) => [...all, p]), []);
  const read = useCallback((r: Read) => setReads((all) => [...all, r]), []);
  const jobs = mixed ? MIXED_JOBS : HARNESS_JOBS;
  useBoardStandIns(jobs, { saved, detail, hold }, record, read);
  return (
    <>
      <RolefitBoard jobs={jobs} nowIso="2026-07-30T00:00:00.000Z" initialFilters={FIXTURE_FILTERS} />
      <div hidden data-testid="posted">{JSON.stringify(posted)}</div>
      <div hidden data-testid="read">{JSON.stringify(reads)}</div>
    </>
  );
}
