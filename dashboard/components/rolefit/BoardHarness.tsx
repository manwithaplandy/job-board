"use client";

import { useState } from "react";
import type { JobRow } from "@/lib/types";
import { DEFAULT_FILTERS } from "@/lib/rolefit/filter";
import { RolefitBoard } from "./RolefitBoard";
import { InviteActionsContext, type InviteActions } from "./InviteModal";

// The production board with fixed rows and stubbed server actions, for tests/theme/board.spec.ts
// (a browser spec: card selection, the filter menus, the pay slider, the virtualized list's
// measured rows and real typing in the search are browser behaviour jsdom does not reproduce).
// Signed in, so the card Reject affordance, the Résumé dialog and the account menu render, and
// the account menu's Invite dialog talks to stub actions for a user with a plan (3 of 5 invites
// left). The detail fetch (/api/jobs/[id]) has no server here, so the detail pane shows its
// retry state.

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
    // Every row has a posting, so the detail pane's "Apply on …" is its one main fill.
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

const noop = async () => {};
// ?fail=1: every board action (reject, un-reject, mark applied, un-apply) fails, as a server error would.
const failing = async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  throw new Error("The harness was asked to fail");
};

/** Records what the Résumé dialog's form and the Invite dialog posted, so a spec can read it from the page. */
export function BoardHarness({ fail = false, review = false, mixed = false, anon = false }: { fail?: boolean; review?: boolean; mixed?: boolean; anon?: boolean } = {}) {
  const action = fail ? failing : noop;
  const [posted, setPosted] = useState<Array<Record<string, string>>>([]);
  const [invites] = useState<InviteActions>(() => ({
    getInviteStatusAction: async () => ({ ok: true, remaining: 3, granted: 5, emailConfigured: true }),
    sendInvitesAction: async (emails: string) => {
      setPosted((all) => [...all, { invite_emails: emails }]);
      const list = emails.split(/[\s,;]+/).filter(Boolean);
      return { ok: true, remaining: 3 - list.length, results: list.map((email) => ({ email, status: "sent" as const, detail: "invite sent" })) };
    },
    generateInviteCodeAction: async () => ({ ok: true, code: "RF-TEST-0001", link: "https://rolefit.app/signup?code=RF-TEST-0001", remaining: 2 }),
  }));
  const saveResume = async (data: FormData) => {
    const entry: Record<string, string> = {};
    for (const [key, value] of data.entries()) entry[key] = typeof value === "string" ? value : value.name;
    setPosted((all) => [...all, entry]);
  };
  return (
    <InviteActionsContext value={invites}>
      <RolefitBoard
        jobs={mixed ? MIXED_JOBS : HARNESS_JOBS}
        nowIso="2026-07-30T00:00:00.000Z"
        // ?anon=1: a signed-out visitor (Sign in / Sign up in the header, no account menu).
        isAuthed={!anon}
        initialFilters={{ ...DEFAULT_FILTERS, cats: [], locs: [], sources: [], industries: [], sizes: [], countries: [] }}
        saveResume={saveResume}
        rejectJob={action}
        unrejectJob={action}
        markApplied={action}
        unmarkApplied={action}
        hasProfile
        viewerEmail={anon ? null : "ada@example.com"}
        resumeText="Ada Lovelace"
        currentProfileVersion={null}
        // ?review=1: unreviewed roles are waiting, so the Review-now card mounts (the spec
        // answers its /api/review/request poll).
        operator={review ? { health: "ok", unreviewed: 12, reviewed: 40 } : undefined}
        initialPackages={[]}
        initialRejected={[]}
      />
      <output data-testid="posted" hidden>{JSON.stringify(posted)}</output>
    </InviteActionsContext>
  );
}
