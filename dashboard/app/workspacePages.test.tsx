// @vitest-environment jsdom
// The four workspace pages and the companies page, rendered with their reads mocked: each gives
// the app shell's main landmark nothing to nest in (no <main> of its own), has one h1, and keeps
// its live region, which the visual routes hide by attribute.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { emptyMemoDoc } from "@/lib/workspaces/memoSchema";

vi.mock("@/lib/auth", () => ({
  requireUserId: async () => "11111111-1111-4111-8111-111111111111",
  getUserClaims: async () => ({ email: "user@example.com" }),
}));
vi.mock("@/lib/admin", () => ({ isAdmin: () => false }));
vi.mock("@/lib/queries", () => ({
  getProfile: async () => ({ resume_text: "My résumé", updated_at: "2026-11-24T00:00:00.000Z", preferred_locations: ["Remote"], company_exclusions: { industries: [], sizes: [], redFlagCategories: [], countries: [] } }),
  getCompaniesBrowse: async () => [],
  getCompanyOverrideCounts: async () => ({ all: 3, included: 0, excluded: 0 }),
  getDiscoveryState: async () => ({ halted_no_credits: false, resume_requested_at: null, backlog: 0 }),
}));
vi.mock("@/lib/agent/tools/read", () => ({ searchJobs: async () => ({ rows: [] }) }));
vi.mock("@/lib/workspaces/agentMarkers", () => ({ listAgentMarkers: async () => ({}) }));
vi.mock("@/lib/workspaces/applications", () => ({ listTrackedStages: async () => ({}), listApplications: async () => [] }));
vi.mock("@/lib/workspaces/shortlist", () => ({ listShortlist: async () => [] }));
vi.mock("@/lib/workspaces/documents", () => ({ listDocuments: async () => [] }));
vi.mock("@/lib/workspaces/generatedDocuments", () => ({ listGeneratedDocuments: async () => [] }));
vi.mock("@/lib/workspaces/resumeVersions", () => ({ listResumeVersions: async () => [] }));
vi.mock("@/lib/workspaces/memo", () => ({ getMemo: async () => ({ version: 1, doc: emptyMemoDoc(), pending: [] }), listMemoVersions: async () => [] }));
vi.mock("@/lib/workspaces/activity", () => ({ readActivity: async () => [] }));
vi.mock("@/app/actions/agent", () => ({ undoAgentAction: vi.fn() }));
vi.mock("@/app/actions/shortlist", () => ({ setShortlistStateAction: vi.fn(), refreshSuggestedAction: vi.fn() }));
vi.mock("@/app/actions/tracker", () => ({ setStageAction: vi.fn(), addNoteAction: vi.fn(), setNextStepAction: vi.fn() }));
vi.mock("@/app/actions/memo", () => ({ saveMemoAction: vi.fn(), resolveProposalAction: vi.fn(), restoreMemoAction: vi.fn() }));
vi.mock("@/app/actions/documents", () => ({ deleteDocumentAction: vi.fn(), useAsResumeAction: vi.fn(), restoreResumeVersionAction: vi.fn() }));
vi.mock("@/app/actions/companies", () => ({ setCompanyOverride: vi.fn(), refreshCompanyDiscoveryStatus: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }), redirect: vi.fn() }));
vi.mock("@/components/shell/AppHeader", () => ({ AppHeader: () => <div /> }));
vi.mock("@/components/rolefit/SlimHeader", () => ({ SlimHeader: () => <div /> }));
vi.mock("@/components/shell/AppShell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

afterEach(cleanup);

const PAGES: Array<[string, () => Promise<{ default: (props: never) => Promise<React.ReactElement> }>, object, string]> = [
  ["shortlist", () => import("./shortlist/page") as never, { searchParams: Promise.resolve({}) }, "Shortlist"],
  ["applications", () => import("./applications/page") as never, {}, "Applications"],
  ["documents", () => import("./documents/page") as never, {}, "Documents"],
  ["looking-for", () => import("./looking-for/page") as never, {}, "What I'm looking for"],
  ["companies", () => import("./companies/page") as never, { searchParams: Promise.resolve({}) }, "Companies"],
];

for (const [name, load, props, title] of PAGES) {
  test(`/${name} renders its content with no <main> of its own, one h1, and no old class names`, async () => {
    const { default: Page } = await load();
    const { container } = render(await Page(props as never));
    expect(container.querySelector("main")).toBeNull();
    expect(screen.queryByRole("main")).toBeNull();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(title);
    expect(container.innerHTML).not.toMatch(/class="[^"]*\b(?:rf-|app-shell|settings-)/);
    if (name !== "companies") expect(container.querySelector("[data-workspace-live]")).not.toBeNull();
  });
}
