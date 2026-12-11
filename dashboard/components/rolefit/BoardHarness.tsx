"use client";

import { useCallback, useLayoutEffect, useState } from "react";
import { mountBeaconStub, useGalleryAnswers } from "@/app/ui-gallery/GallerySeal";
import type { JobRow } from "@/lib/types";
import { DEFAULT_FILTERS } from "@/lib/rolefit/filter";
import { RolefitBoard } from "./RolefitBoard";

// The production board (the public one: it is what a signed-out visitor sees) with fixed rows,
// for tests/theme/board.spec.ts (a browser spec: card selection, the filter menus, the pay
// slider, the virtualized list's measured rows and real typing in the search are browser
// behaviour jsdom does not reproduce). The rows carry review fields the public query leaves
// empty, so the fit badge, the Match filter and the review panel are drawn too. The detail fetch
// (/api/jobs/[id]) has no server here, so the detail pane shows its retry state. The filter save
// is answered here (useFilterSaveStub).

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

const FILTERS_PATH = "/api/board-filters";

/**
 * The board saves the visitor's filters: a debounced POST to /api/board-filters when they change, and a beacon to
 * the same path for a change not yet saved when the page goes (RolefitBoard.tsx). In the gallery a signed-in
 * visitor's own saved filters would be overwritten by whatever they tried here, so while the harness is mounted
 * both are answered in the browser, as the route answers a save, and recorded into [data-testid=posted] for the
 * spec (main #89: nothing is saved on load or on leaving an untouched board; one change is saved once). The read
 * of the saved filters is a GET and is left alone. Anything else that is not a GET meets the gallery's seal.
 */
function useFilterSaveStub(record: (posted: Posted) => void) {
  useGalleryAnswers(({ url, method, body }) => {
    if (method !== "POST" || url.pathname !== FILTERS_PATH) return null;
    record({ name: "saveFilters", args: [typeof body === "string" ? body : null] });
    return Response.json({});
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

export function BoardHarness({ mixed = false }: { mixed?: boolean } = {}) {
  const [posted, setPosted] = useState<Posted[]>([]);
  const record = useCallback((p: Posted) => setPosted((all) => [...all, p]), []);
  useFilterSaveStub(record);
  return (
    <>
      <RolefitBoard
        jobs={mixed ? MIXED_JOBS : HARNESS_JOBS}
        nowIso="2026-07-30T00:00:00.000Z"
        initialFilters={{ ...DEFAULT_FILTERS, cats: [], locs: [], sources: [], industries: [], sizes: [], countries: [] }}
      />
      <div hidden data-testid="posted">{JSON.stringify(posted)}</div>
    </>
  );
}
