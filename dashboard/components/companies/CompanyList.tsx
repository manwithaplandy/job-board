"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Selector } from "@astryxdesign/core/Selector";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import type { CompanyBrowseRow, DiscoveryStateRow } from "@/lib/types";
import { INDUSTRY_LABELS } from "@/lib/companyMeta";
import { CompanyCard } from "@/components/companies/CompanyCard";
import { CreditBanner } from "@/components/companies/CreditBanner";
import { EmptyState } from "@/components/ui/SystemStates";
import { useWorkspaceActions } from "@/components/workspaces/WorkspaceActions";
import { useRestoreFocus } from "@/components/workspaces/useRestoreFocus";
import "./companies-layout.css";

type Bucket = "all" | "included" | "excluded";

const INDUSTRY_OPTIONS = [
  { value: "", label: "All industries" },
  ...Object.entries(INDUSTRY_LABELS).map(([value, label]) => ({ value, label })),
];

// Build a ?bucket=…&industry=…&q=… href, dropping empty facets so a plain bucket link stays
// clean. Preserving all three across tab clicks / search / industry keeps the surface
// stateful (a tab switch doesn't drop your industry filter or search term).
function buildHref(bucket: Bucket, industry: string, q: string): string {
  const params = new URLSearchParams({ bucket });
  if (industry) params.set("industry", industry);
  if (q.trim()) params.set("q", q.trim());
  return `?${params.toString()}`;
}

// A tab strip's link tabs navigate through their href; the strip's own change event has nothing to add.
const followHref = () => {};

export function CompanyList({
  companies, counts, state, activeBucket, industry, override, refresh, canRefresh, query,
}: {
  companies: CompanyBrowseRow[];
  counts: { all: number; included: number; excluded: number };
  state: DiscoveryStateRow;
  activeBucket: Bucket;
  // Active server-side industry facet ("" = all industries).
  industry: string;
  override: (companyId: number, verdict: "include" | "exclude") => Promise<void>;
  refresh: () => Promise<void>;
  // Whether the viewer may trigger the SHARED discovery-resume (admins only — the
  // server action enforces this; this just hides the button from non-admins).
  canRefresh: boolean;
  // Server-provided seed: the current ?q= term already applied to `companies` by the query.
  query: string;
}) {
  const router = useRouter();
  const replaceFilters = useWorkspaceActions().replaceCompanyFilters ?? router.replace;
  const [pending, startTransition] = useTransition();
  const [text, setText] = useState(query);
  // An Include or Exclude in the Included or Excluded tab takes the card out of the list:
  // focus goes to the next card (or the search field), not to <body>.
  const remember = useRestoreFocus(companies);

  // Debounced SERVER search: the filter runs in the SQL query (all rows), not client-side over
  // the first 200. Navigate ~300ms after typing stops, preserving the bucket + industry facet.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (text === query) return; // already in sync with the URL
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      startTransition(() => replaceFilters(buildHref(activeBucket, industry, text), { scroll: false }));
    }, 300);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [text, query, activeBucket, industry, replaceFilters]);

  const q = query.trim();
  const truncated = companies.length >= 200; // hit the LIMIT — there may be more
  const bucketTotal = counts[activeBucket];
  const tabs: { key: Bucket; label: string; n: number }[] = [
    { key: "all", label: "All", n: counts.all },
    { key: "included", label: "Included", n: counts.included },
    { key: "excluded", label: "Excluded", n: counts.excluded },
  ];

  const onIndustry = (next: string) =>
    startTransition(() => replaceFilters(buildHref(activeBucket, next, text), { scroll: false }));

  const filtered = Boolean(q) || Boolean(industry);

  return (
    <VStack gap={4} data-workspace-board>
      <CreditBanner state={state} refresh={refresh} canRefresh={canRefresh} />
      <VStack gap={3} paddingBlockEnd={4} data-company-toolbar>
        <div data-company-tabs>
          <TabList aria-label="Company overrides" value={activeBucket} onChange={followHref}>
            {tabs.map((t) => (
              <Tab key={t.key} value={t.key} href={buildHref(t.key, industry, text)} label={`${t.label} ${t.n}`} />
            ))}
          </TabList>
        </div>
        <Selector
          label="Filter by industry"
          options={INDUSTRY_OPTIONS}
          value={industry}
          width="min(100%, 360px)"
          onChange={onIndustry}
        />
        <TextInput
          label="Search by company name"
          value={text}
          onChange={setText}
          placeholder="Search by company name…"
          width="min(100%, 360px)"
          data-company-search
        />
      </VStack>
      {companies.length === 0 ? (
        <EmptyState
          title={filtered ? "No companies match those filters." : "No companies here yet."}
          description={filtered
            ? "Try a different industry, a different name, or clear the filters."
            : "Classified companies appear here as the corpus is classified."}
        />
      ) : (
        <>
          {/* A live region only for what a search or filter returns. The standing count of the whole list is plain
              content: it changes when the list refreshes behind an action, and is not news then. */}
          <Text as="div" type="supporting" role={filtered ? "status" : undefined}>
            {filtered
              ? `${companies.length}${truncated ? "+" : ""} ${companies.length === 1 ? "match" : "matches"}${truncated ? " — refine to narrow further" : ""}${pending ? " · searching…" : ""}`
              : truncated
                ? `Showing first ${companies.length} of ${bucketTotal} — search or filter to narrow${pending ? " · searching…" : ""}`
                : `${companies.length} ${companies.length === 1 ? "company" : "companies"}${pending ? " · searching…" : ""}`}
          </Text>
          <VStack gap={3}>
            {companies.map((c) => (
              <CompanyCard
                key={c.id}
                company={c}
                override={override}
                onActed={() => remember(`company:${c.id}`, "[data-company-card]", "[data-company-search] input")}
              />
            ))}
          </VStack>
        </>
      )}
    </VStack>
  );
}
