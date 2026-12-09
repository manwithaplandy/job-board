"use client";
import { discoveryVisible } from "@/lib/jobLifecycleState";

import { parseJobDetailResponse } from "@/lib/jobPayloadNotice";
import { useState, useEffect, useMemo, useRef, useCallback, useDeferredValue, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import type { JobRow } from "@/lib/types";
import type { BoardFilterState } from "@/lib/rolefit/filter";
import { parseBoardFilters } from "@/lib/rolefit/boardFilters";
import { applyFilters, facetCounts, sortJobs } from "@/lib/rolefit/filter";
import { stepSelection } from "@/lib/rolefit/selection";
import { Header } from "./Header";
import { FilterBar } from "./FilterBar";
import { JobList } from "./JobList";
import { JobDetail } from "./JobDetail";
import { DetailErrorBoundary } from "./DetailErrorBoundary";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";

// The public board: what a signed-out visitor sees at / and /board. It lists open roles
// with client-side search, facets and sort, and opens one role's posting beside the list.
// A signed-in user's home is the agent page; nothing here reads or writes a user's data.

// The lazy /api/jobs/[id] payload: the posting's description and apply link, which the
// list payload leaves out.
type JobDetailResponse = ReturnType<typeof parseJobDetailResponse>;

type DetailState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "done"; detail: JobDetailResponse };

export interface RolefitBoardProps {
  jobs: JobRow[];
  discoveryTotal?: number;
  discoveryPage?: number;
  nowIso: string;
  // The filters the page renders with: the defaults plus the older-live choice from the
  // query string. The visitor's saved filters arrive after mount from the cookie API.
  initialFilters: BoardFilterState;
}

const NARROW_QUERY = "(max-width: 760px)";

function subscribeNarrow(onChange: () => void) {
  const mq = window.matchMedia(NARROW_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

function useIsNarrow() {
  // Read matchMedia through useSyncExternalStore. getServerSnapshot returns a stable
  // `false`, so the first client render matches the SSR HTML (the board is server-rendered);
  // reading the real value in the initializer would make mobile's hydration pass diverge
  // from the server render — a structural mismatch (the detail-pane branch differs) that
  // forces a full client re-render, reintroducing the very flash it aimed to avoid. The
  // real viewport value resolves right after hydration, and `change` events re-render —
  // all without a setState-in-effect that would cascade renders.
  return useSyncExternalStore(
    subscribeNarrow,
    () => window.matchMedia(NARROW_QUERY).matches, // client snapshot
    () => false, // server snapshot — SSR has no viewport
  );
}

export function RolefitBoard({
  jobs,
  discoveryTotal,
  discoveryPage = 0,
  nowIso,
  initialFilters,
}: RolefitBoardProps) {
  const isNarrow = useIsNarrow();
  const router = useRouter();
  // Filter state, seeded from the server's defaults.
  const [includeOlderLive, setIncludeOlderLive] = useState(initialFilters.includeOlderLive === true);
  const [search, setSearch] = useState(initialFilters.search);
  const deferredSearch = useDeferredValue(search);
  const [cats, setCats] = useState<string[]>(initialFilters.cats);
  const [locs, setLocs] = useState<string[]>(initialFilters.locs);
  const [sources, setSources] = useState<string[]>(initialFilters.sources);
  const [industries, setIndustries] = useState<string[]>(initialFilters.industries);
  const [sizes, setSizes] = useState<string[]>(initialFilters.sizes);
  const [countries, setCountries] = useState<string[]>(initialFilters.countries);
  const [remote, setRemote] = useState<BoardFilterState["remote"]>(initialFilters.remote);
  const [minFit, setMinFit] = useState(initialFilters.minFit);
  const [payMin, setPayMin] = useState(initialFilters.payMin);
  const [payMax, setPayMax] = useState<BoardFilterState["payMax"]>(initialFilters.payMax);
  const [payIncludeUndisclosed, setPayIncludeUndisclosed] = useState(initialFilters.payIncludeUndisclosed);
  const deferredPayMin = useDeferredValue(payMin);
  const deferredPayMax = useDeferredValue(payMax);
  const [sort, setSort] = useState<BoardFilterState["sort"]>(initialFilters.sort);

  // UI state
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Refs
  const detailRef = useRef<HTMLDivElement>(null);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // Outside-click closes open dropdown — port of reference componentDidMount doc listener
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (!(e.target as Element).closest("[data-menuroot]")) {
        setOpenMenu((prev) => (prev !== null ? null : prev));
      }
    };
    document.addEventListener("click", handler);
    return () => document.removeEventListener("click", handler);
  }, []);

  const filterState: BoardFilterState = useMemo(
    () => ({ includeOlderLive, search: deferredSearch, cats, locs, sources, industries, sizes, countries, remote, minFit, payMin: deferredPayMin, payMax: deferredPayMax, payIncludeUndisclosed, sort }),
    [includeOlderLive, deferredSearch, cats, locs, sources, industries, sizes, countries, remote, minFit, deferredPayMin, deferredPayMax, payIncludeUndisclosed, sort],
  );
  // Canonical key order shared by initial seed, debounced POST, pagehide beacon, and GET
  // hydration so untouched visits never look dirty and fire a spurious sendBeacon.
  const serializeFilters = (f: BoardFilterState) => JSON.stringify({
    includeOlderLive: f.includeOlderLive, search: f.search, cats: f.cats, locs: f.locs,
    sources: f.sources, industries: f.industries, sizes: f.sizes, countries: f.countries,
    remote: f.remote, minFit: f.minFit, payMin: f.payMin, payMax: f.payMax,
    payIncludeUndisclosed: f.payIncludeUndisclosed, sort: f.sort,
  });

  // Persist filter changes (debounced) so they survive navigation/visits.
  // Skips the initial mount so the just-loaded initialFilters aren't re-saved.
  // Best-effort: failures are swallowed and never block filtering.
  const firstFilterSave = useRef(true);
  const lastSavedRef = useRef<string | null>(serializeFilters(initialFilters));
  const includeOlderLiveRef = useRef(includeOlderLive);
  useEffect(() => {
    includeOlderLiveRef.current = includeOlderLive;
  }, [includeOlderLive]);
  useEffect(() => {
    if (firstFilterSave.current) {
      firstFilterSave.current = false;
      return;
    }
    const serialized = serializeFilters(filterState);
    if (serialized === lastSavedRef.current) return;
    const t = setTimeout(() => {
      lastSavedRef.current = serialized;
      void fetch("/api/board-filters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: serialized,
        keepalive: true,
      }).catch(() => {});
    }, 400);
    return () => clearTimeout(t);
  }, [filterState]);

  // Flush filter state on page unload via sendBeacon (no timer needed)
  useEffect(() => {
    const handlePageHide = () => {
      const serialized = serializeFilters(filterState);
      if (serialized === lastSavedRef.current) return;
      navigator.sendBeacon("/api/board-filters", serialized);
    };
    window.addEventListener("pagehide", handlePageHide);
    return () => window.removeEventListener("pagehide", handlePageHide);
  }, [filterState]);

  // Pull the visitor's saved client filters without allowing a cookie to activate
  // older-live discovery. The server resolves that explicit URL choice.
  useEffect(() => {
    let cancelled = false;
    void fetch("/api/board-filters", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((raw: unknown) => {
        if (cancelled || raw == null) return;
        const f = parseBoardFilters(raw);
        lastSavedRef.current = serializeFilters({ ...f, includeOlderLive: includeOlderLiveRef.current });
        setSearch(f.search); setCats(f.cats); setLocs(f.locs); setSources(f.sources);
        setIndustries(f.industries); setSizes(f.sizes); setCountries(f.countries);
        setRemote(f.remote); setMinFit(f.minFit); setPayMin(f.payMin); setPayMax(f.payMax);
        setPayIncludeUndisclosed(f.payIncludeUndisclosed); setSort(f.sort);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // Deep-linkable selection. Seed from the query string once on mount (read from window
  // rather than a useState initializer so SSR and the client agree), then mirror
  // selectedId back into the URL via replaceState (no navigation, no history spam).
  useEffect(() => {
    const job = new URLSearchParams(window.location.search).get("job");
    // The URL is only readable after mount; seeding in an initializer would diverge from SSR.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (job) setSelectedId(job);
  }, []);
  const firstUrlMirror = useRef(true);
  useEffect(() => {
    // Skip the mount pass so it can't erase a deep-linked ?job= before the seed applies;
    // the seed's state change re-runs this with the resolved selection.
    if (firstUrlMirror.current) {
      firstUrlMirror.current = false;
      return;
    }
    const params = new URLSearchParams(window.location.search);
    if (selectedId) params.set("job", selectedId);
    else params.delete("job");
    const qs = params.toString();
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + (qs ? `?${qs}` : "") + window.location.hash,
    );
  }, [selectedId]);

  const discoveryJobs = useMemo(() => jobs.filter(j =>
    (j.lifecycle && (j.lifecycle.feedEnabled || j.lifecycle.sourceEnabled)
      ? discoveryVisible(j.lifecycle,includeOlderLive,nowIso)
      : !j.closed_at && discoveryVisible(j.lifecycle,includeOlderLive,nowIso))), [jobs,includeOlderLive,nowIso]);

  // Facet counts scan every job; memoize so they aren't recomputed on every keystroke/render.
  const facets = useMemo(() => facetCounts(discoveryJobs), [discoveryJobs]);

  const visible = useMemo(
    () => sortJobs(applyFilters(discoveryJobs, filterState), filterState.sort),
    [discoveryJobs, filterState],
  );

  // Visible ids in render order, for keyboard nav.
  const visibleIds = useMemo(() => visible.map((j) => j.id), [visible]);

  // Board keyboard nav — navigation + search only. `/` focuses the search input; j/↓ and
  // k/↑ step the selection (which JobList scrolls into view via scrollToId); Esc clears
  // it. Inert while typing or when a filter menu is open. Declared after `visibleIds` so
  // the deps read the current list.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement | null;
      const typing =
        el != null &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "SELECT" ||
          el.isContentEditable);
      // `/` focuses search — but stay inert while typing OR while a filter menu is open.
      // Ignore modified presses (Cmd+/ / Ctrl+/ / Alt+/) so browser/OS shortcuts aren't
      // hijacked.
      if (e.key === "/" && !typing && !openMenu
          && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      // A FilterMenu owns its own Arrow/Home/End/Escape keys (open, roving focus, dismiss).
      // When the keystroke starts inside one, stay out of its way — otherwise Arrow-to-open
      // on a trigger ALSO fires board j/k nav on the same press, because this handler's
      // `openMenu` closure is still the stale pre-open `null` (the menu opens on the state
      // update this same event schedules). Read the DOM target, not the async state.
      if (el?.closest("[data-menuroot]")) return;
      // Suppress while a filter menu is open so its own keys and focus win.
      if (openMenu) return;
      if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedId((id) => stepSelection(visibleIds, id, 1));
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedId((id) => stepSelection(visibleIds, id, -1));
      } else if (e.key === "Escape") {
        setSelectedId(null);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [visibleIds, openMenu]);

  const selectedJob = useMemo(
    () => jobs.find((j) => j.id === selectedId) ?? null,
    [jobs, selectedId],
  );

  // The description and apply link are not in the list payload — fetch them on job-open
  // and cache by id. JobDetail renders them as they arrive, so the lightweight detail view
  // shows instantly.
  const [details, setDetails] = useState<Record<string, DetailState>>({});
  // Ids with an in-flight /api/jobs/[id] request. This — not the effect's cleanup — is
  // how we dedup: the previous version put `details` in the effect deps AND set the
  // loading state inside it, so writing "loading" re-ran the effect, whose cleanup set
  // `cancelled=true` and dropped the still-in-flight result (detail stuck on the skeleton
  // forever). The ref lets the effect depend on `selectedId` alone.
  const detailInFlightRef = useRef<Set<string>>(new Set());
  const loadDetail = useCallback((id: string) => {
    if (detailInFlightRef.current.has(id)) return;
    detailInFlightRef.current.add(id);
    setDetails((prev) => ({ ...prev, [id]: { status: "loading" } }));
    fetch(`/api/jobs/${id}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((raw: unknown) => {
        const detail=parseJobDetailResponse(raw);
        setDetails((prev) => ({ ...prev, [id]: { status: "done", detail } }));
      })
      .catch((e) => {
        console.error("job detail fetch failed", e);
        setDetails((prev) => ({ ...prev, [id]: { status: "error" } }));
      })
      .finally(() => {
        detailInFlightRef.current.delete(id);
      });
  }, []);
  useEffect(() => {
    // Fetch on open. `details` is read for the cache check but deliberately NOT a dep —
    // see detailInFlightRef above. Retry refetches by clearing the cache entry + ref and
    // calling loadDetail directly (removing `details` from deps means a cache-clear alone
    // no longer re-runs this effect).
    if (!selectedId || details[selectedId] != null || detailInFlightRef.current.has(selectedId)) return;
    loadDetail(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, loadDetail]);

  const selectedJobWithDetail = useMemo(() => {
    if (!selectedJob) return null;
    const ds = details[selectedJob.id];
    // `industry` is a two-provider field (see JobRowBase): the board list payload carries
    // the COMPANY industry (companies.industry), while a review's own per-job industry
    // only lands with the detail merge below. Until detail resolves, mask the company
    // industry to null so the review summary never shows it as the reviewer's judgment.
    const d = ds?.status === "done" ? ds.detail : { industry: null };
    return { ...selectedJob, ...d };
  }, [selectedJob, details]);

  // Handlers
  const toggleCat = (cat: string) =>
    setCats((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat],
    );
  const toggleLoc = (loc: string) =>
    setLocs((prev) =>
      prev.includes(loc) ? prev.filter((l) => l !== loc) : [...prev, loc],
    );
  const toggleSource = (ats: string) =>
    setSources((prev) =>
      prev.includes(ats) ? prev.filter((s) => s !== ats) : [...prev, ats],
    );
  const toggleIndustry = (industry: string) =>
    setIndustries((prev) =>
      prev.includes(industry) ? prev.filter((s) => s !== industry) : [...prev, industry],
    );
  const toggleSize = (size: string) =>
    setSizes((prev) =>
      prev.includes(size) ? prev.filter((s) => s !== size) : [...prev, size],
    );
  const toggleCountry = (country: string) =>
    setCountries((prev) =>
      prev.includes(country) ? prev.filter((s) => s !== country) : [...prev, country],
    );
  const toggleMenu = (name: string) =>
    setOpenMenu((prev) => (prev === name ? null : name));

  const clearFilters = () => {
    setSearch("");
    setCats([]);
    setLocs([]);
    setSources([]);
    setIndustries([]);
    setSizes([]);
    setCountries([]);
    setRemote("all");
    setMinFit(0);
    setPayMin(0);
    setPayMax(null);
    setPayIncludeUndisclosed(false);
  };

  // The pay dialog stays open while the user adjusts it (unlike the radio menus).
  const handleSetPayRange = (nextMin: number, nextMax: number | null) => {
    setPayMin(nextMin);
    setPayMax(nextMax);
  };
  const handleTogglePayUndisclosed = (next: boolean) => {
    setPayIncludeUndisclosed(next);
  };
  // Radio-style dropdown handlers close the menu on selection
  const handleSetMinFit = (v: number) => {
    setMinFit(v);
    setOpenMenu(null);
  };
  const handleSetSort = (s: BoardFilterState["sort"]) => {
    setSort(s);
    setOpenMenu(null);
  };

  const handleSelect = useCallback((id: string) => {
    setSelectedId(id);
  }, []);

  // Reset the detail pane (and, on the narrow single-pane layout, the window) to the top
  // whenever the selection changes. Keyed on the selection — not folded into handleSelect —
  // so keyboard nav (j/k/arrows) also opens the next role at the top, not at the previous
  // role's scroll offset. `isNarrow` is read but intentionally NOT a dep: a viewport resize
  // shouldn't scroll the pane — only a selection change should.
  useEffect(() => {
    if (detailRef.current) detailRef.current.scrollTop = 0;
    if (isNarrow && selectedId) window.scrollTo(0, 0);
    // A selection change remounts JobDetail (its DetailErrorBoundary key changes), and on
    // the narrow layout it unmounts the Back button, so focus can silently drop to <body>
    // and the next Tab restarts at the top of the page. Return it to the detail container,
    // but only when focus actually fell to <body>, so it is never taken from a control the
    // visitor is still using.
    if (document.activeElement === document.body) detailRef.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // Retry a failed detail fetch: clear the cache entry + in-flight guard, then refetch
  // directly (the effect no longer depends on `details`, so clearing it won't re-run it).
  const handleRetryDetail = useCallback(() => {
    if (!selectedId) return;
    const id = selectedId;
    detailInFlightRef.current.delete(id);
    setDetails((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    loadDetail(id);
  }, [selectedId, loadDetail]);

  const pageHref = (next: number) => {
    const params = new URLSearchParams();
    if (includeOlderLive) params.set("older", "1");
    params.set("page", String(next));
    return `?${params}`;
  };

  // BOARD_SHELL_COMPOSITE_EXCEPTION: the board must own a viewport-height flex and
  // overflow boundary around its virtualized list/detail panes. It adopts the shared
  // shell root/header contracts directly rather than nesting AppShell's content wrapper;
  // the shell contract test keeps this intentional exception explicit.
  return (
    <div
      className="app-shell app-shell--board"
      data-ui-contract-geometry="board viewport shell geometry"
      style={{
        height: isNarrow ? undefined : "100vh",
        display: "flex",
        flexDirection: "column",
        background: "var(--bg-page)",
        color: "var(--text-primary)",
        overflow: isNarrow ? undefined : "hidden",
      }}
    >
      <Header
        search={search}
        onSearch={setSearch}
        searchRef={searchRef}
        isNarrow={isNarrow}
      />
      <div className="rf-lifecycle-controls">
        <label className="rf-lifecycle-older" data-ui-contract-composite="Native labelled checkbox controls explicit older-live navigation"><input type="checkbox" checked={includeOlderLive} onChange={event => {
          const enabled=event.target.checked; setIncludeOlderLive(enabled);
          const url=new URL(window.location.href);
          if (enabled) url.searchParams.set("older","1"); else url.searchParams.delete("older");
          url.searchParams.delete("page"); router.push(url.pathname+url.search);
        }} /> Include older live jobs</label>
        {discoveryTotal !== undefined && (
          <span>{discoveryTotal} discovery jobs · Page {discoveryPage+1} {discoveryPage>0 && <ButtonLink variant="text-link" rel="nofollow" href={pageHref(discoveryPage-1)}>Previous page</ButtonLink>} {(discoveryPage+1)*500<discoveryTotal && <ButtonLink variant="text-link" rel="nofollow" href={pageHref(discoveryPage+1)}>Next page</ButtonLink>}</span>
        )}
      </div>
      <FilterBar
        totalInView={discoveryJobs.length}
        facets={facets}
        cats={cats}
        locs={locs}
        sources={sources}
        industries={industries}
        sizes={sizes}
        countries={countries}
        remote={remote}
        minFit={minFit}
        payMin={payMin}
        payMax={payMax}
        payIncludeUndisclosed={payIncludeUndisclosed}
        sort={sort}
        openMenu={openMenu}
        visibleCount={visible.length}
        onToggleMenu={toggleMenu}
        onToggleCat={toggleCat}
        onToggleLoc={toggleLoc}
        onToggleSource={toggleSource}
        onToggleIndustry={toggleIndustry}
        onToggleSize={toggleSize}
        onToggleCountry={toggleCountry}
        onSetRemote={setRemote}
        onSetMinFit={handleSetMinFit}
        onSetPayRange={handleSetPayRange}
        onTogglePayUndisclosed={handleTogglePayUndisclosed}
        onSetSort={handleSetSort}
      />

      {/* Split pane — left: job list; right: detail */}
      <div className="rf-board-workspace" data-mode={isNarrow ? (selectedId ? "detail" : "list") : "split"}>
        {/* List pane */}
        {(!isNarrow || !selectedId) && (
          <div
            ref={listScrollRef}
            className="rf-board-list-pane rf-scroll"
          >
            <JobList
              nowIso={nowIso}
              jobs={visible}
              selectedId={selectedId}
              onSelect={handleSelect}
              onClearFilters={clearFilters}
              hasUnfilteredJobs={discoveryJobs.length > 0}
              scrollParentRef={isNarrow ? undefined : listScrollRef}
              scrollToId={selectedId}
            />
          </div>
        )}

        {/* Detail pane */}
        {(!isNarrow || selectedId) && (
          <div
            ref={detailRef}
            // Programmatically focusable (not in the Tab order) so the selection-change
            // effect can return focus here after a remount (see above).
            tabIndex={-1}
            className="rf-board-detail-pane rf-scroll"
          >
            {selectedJobWithDetail ? (
              <>
                {isNarrow && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="rf-board-mobile-back"
                    onClick={() => setSelectedId(null)}
                  >
                    <Icon name="arrow-left" size={16} /> Back
                  </Button>
                )}
                <DetailErrorBoundary key={selectedJobWithDetail.id}>
                  <JobDetail
                    job={selectedJobWithDetail}
                    nowIso={nowIso}
                    detailState={details[selectedJobWithDetail.id]}
                    onRetryDetail={handleRetryDetail}
                  />
                </DetailErrorBoundary>
              </>
            ) : (
              <div
                data-ui-contract-geometry="empty detail centering geometry"
                style={{
                  height: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "var(--text-secondary)",
                  fontSize: "14px",
                  fontWeight: 600,
                }}
              >
                Select a role
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
