"use client";
import { discoveryVisible } from "@/lib/jobLifecycleState";

import { parseJobDetailResponse } from "@/lib/jobPayloadNotice";
import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback, useDeferredValue, useSyncExternalStore } from "react";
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
import { ArrowLeft } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";

// The public board: what a signed-out visitor sees at / and /board. It lists open roles
// with client-side search, facets and sort, and opens one role's posting beside the list.
// A signed-in user's home is the agent page; nothing here reads or writes a user's data.

/**
 * Where a job's detail is read. The id is one path segment and must be escaped as one: a Workday id is
 * `workday:{token}:{path}` (lib/jobIdValidator.ts) and its path holds slashes, so the bare id named another route
 * and every Workday posting answered 404.
 */
export function jobDetailPath(id: string): string {
  return `/api/jobs/${encodeURIComponent(id)}`;
}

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
  // Undefined until the deep link has been read. An expired or off-page id
  // must not hide the list on a phone or request details for a missing row.
  const [requestedId, setSelectedId] = useState<string | null>();
  const selectedJob = useMemo(
    () => requestedId ? jobs.find((j) => j.id === requestedId) ?? null : null,
    [jobs, requestedId],
  );
  const selectedId = selectedJob?.id ?? null;
  // The selection as the board's own keys last left it. `latestSelection` is the committed selection, moved ahead
  // by each key press so two presses inside one render step twice; `keySelection` holds the selection a key press
  // asked for until the selection effect has seen it, which is how that effect knows a change came from a key.
  const latestSelection = useRef<string | null>(null);
  const keySelection = useRef<{ id: string | null } | null>(null);
  useLayoutEffect(() => {
    latestSelection.current = selectedId;
  }, [selectedId]);

  // Refs
  const detailRef = useRef<HTMLDivElement>(null);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // Where stranded focus goes: the detail pane when it is on screen (above 760px, or with a
  // role open on a phone); otherwise, on a phone's list-only view, the list itself.
  const focusFallback = useCallback(() => {
    (detailRef.current ?? listScrollRef.current)?.focus({ preventScroll: true });
  }, []);

  // Shared focus-return: some actions unmount the control the visitor just activated (Clear
  // filters, Back, a filter chip's remove) and React then drops focus to <body>, so the next
  // Tab restarts at the top of the page. Return it to the (programmatically focusable) detail
  // container, but ONLY when focus actually fell to <body>, so we never steal it from an
  // input or menu the visitor is still using.
  // "Stranded" means the element that held focus has just been removed or hidden. Focus that
  // simply is not anywhere (a fresh load, or after a click on empty page) is left alone, so the
  // first Tab press reaches "Skip to content" instead of leaving the document.
  const lastFocusedRef = useRef<Element | null>(null);
  useEffect(() => {
    const note = (event: FocusEvent) => {
      lastFocusedRef.current = event.target instanceof Element ? event.target : null;
    };
    // Focus the user let go of is forgotten (Task 8 review follow-up): a blur to nowhere (a click on empty page) from an
    // element that is still on the page and still shown. Otherwise, when that element went later for a reason of its
    // own (the list scrolled it out, a refresh), focus the user never had would be "returned".
    // The check waits a frame: Chromium fires focusout synchronously while it removes the focused element, when the
    // element is still connected and still has a box, so judged at once a removal would look like a blur to nowhere.
    // A frame later a removed control is disconnected and a hidden one has no box: both stay remembered, and the
    // stranded case still returns focus. A blur to nowhere leaves the element on the page with `<body>` active.
    // A pointer press on something that takes no focus is the one blur that can be known at once: the browser blurs the
    // focused element as that press's own default action, before any timer runs. The element is forgotten there and
    // then, so its removal within the same frame (a refresh that lands right after the click, or a slow frame) is not
    // mistaken for stranded focus, which the one-frame check below would do (Astra's re-review; it also made the
    // spec fail under load). The mark lasts for that press only.
    let frame = 0;
    // Only the blur that is the press's own default action counts: a primary-button press that no handler cancelled, once
    // its dispatch is over (`eventPhase` is NONE again). A focusout that arrives while the press is still being
    // dispatched comes from a handler that removed the focused control, which is stranded focus, not a release.
    let releasing: Element | null = null;
    let releasePress: MouseEvent | null = null;
    let releaseTimer = 0;
    const press = (event: MouseEvent) => {
      const target = event.target;
      const takesFocus = target instanceof Element && target.closest("a[href], button, input, select, textarea, label, summary, [tabindex], [contenteditable]");
      releasing = takesFocus || event.button !== 0 ? null : lastFocusedRef.current;
      releasePress = releasing ? event : null;
      window.clearTimeout(releaseTimer);
      releaseTimer = window.setTimeout(() => { releasing = null; releasePress = null; }, 0);
    };
    const forget = (event: FocusEvent) => {
      if (event.relatedTarget !== null) return;
      const left = event.target;
      if (!(left instanceof Element)) return;
      if (releasing === left && releasePress && releasePress.eventPhase === Event.NONE && !releasePress.defaultPrevented) {
        releasing = null;
        releasePress = null;
        if (lastFocusedRef.current === left) lastFocusedRef.current = null;
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (lastFocusedRef.current !== left || document.activeElement !== document.body) return;
        if (left.isConnected && left.getClientRects().length > 0) lastFocusedRef.current = null;
      });
    };
    document.addEventListener("focusin", note);
    document.addEventListener("focusout", forget);
    document.addEventListener("mousedown", press, true);
    return () => {
      document.removeEventListener("focusin", note);
      document.removeEventListener("focusout", forget);
      document.removeEventListener("mousedown", press, true);
      cancelAnimationFrame(frame);
      window.clearTimeout(releaseTimer);
    };
  }, []);
  const returnFocusIfStranded = useCallback(() => {
    if (document.activeElement !== document.body) return;
    const lost = lastFocusedRef.current;
    if (!lost || (lost.isConnected && lost.getClientRects().length > 0)) return;
    lastFocusedRef.current = null;
    focusFallback();
  }, [focusFallback]);
  // Any control that removes or hides itself on press (Clear filters, Back, a filter chip's remove)
  // strands focus, whether or not a state the effects below watch changed. Watch the page for the
  // removal itself (Task 8 fix round 4: a no-match Clear filters left focus on <body> once the
  // fallback no longer acted on every `<body>`).
  useEffect(() => {
    let frame = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(returnFocusIfStranded);
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "disabled", "aria-hidden", "inert"] });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [returnFocusIfStranded]);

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
    setSelectedId(job);
  }, []);
  useEffect(() => {
    if (requestedId === undefined) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("job") === selectedId) return;
    if (selectedId) params.set("job", selectedId);
    else params.delete("job");
    const qs = params.toString();
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + (qs ? `?${qs}` : "") + window.location.hash,
    );
  }, [requestedId, selectedId]);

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
      // A job card is a SelectableCard: focus sits on its visually hidden checkbox. That is a
      // card, not a field, so the board's keys work from it as they did from the old card button.
      const onCard = el?.closest("[data-job-card]") != null && el.tagName === "INPUT";
      const typing =
        el != null && !onCard &&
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
      // A menu, its trigger, a popover or dialog, a slider and a segmented control own their
      // own Arrow/Home/End/Escape keys. When the keystroke starts inside one, stay out of its
      // way — otherwise Arrow-to-open on a trigger ALSO fires board j/k nav on the same press,
      // because this handler's `openMenu` closure is still the stale pre-open `null` (the menu
      // opens on the state update this same event schedules). Read the DOM target, not state.
      if (el?.closest('[role="menu"], [aria-haspopup], [role="dialog"], dialog, [role="slider"], [role="radiogroup"]')) return;
      // Suppress while a filter menu is open so its own keys and focus win.
      if (openMenu) return;
      // A key that leaves the selection where it is (j on the last role) asks for nothing, so it cannot mark a
      // later change, made some other way, as its own.
      const selectByKey = (next: string | null) => {
        if (next === latestSelection.current) return;
        latestSelection.current = next;
        keySelection.current = { id: next };
        setSelectedId(next);
      };
      if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        selectByKey(stepSelection(visibleIds, latestSelection.current, 1));
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        selectByKey(stepSelection(visibleIds, latestSelection.current, -1));
      } else if (e.key === "Escape") {
        selectByKey(null);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [visibleIds, openMenu]);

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
    fetch(jobDetailPath(id))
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
  // Astryx reports each menu opening and closing; closing one that is no longer open is a no-op.
  const handleMenuOpenChange = (name: string, isOpen: boolean) =>
    setOpenMenu((prev) => (isOpen ? name : prev === name ? null : prev));

  const clearFilters = () => {
    // The button that was pressed goes with the no-match state: focus moves to the search field, which stays.
    searchRef.current?.focus({ preventScroll: true });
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
    // A selection the board's own keys made while nothing held focus (a fresh board, `j`) takes focus to the detail
    // pane, as main does, so the next Tab starts in the role just opened and not at the page header. Only a key's
    // selection does this: a deep link read on load, a press on a card and a passive update fall to the rule below.
    const byKey = keySelection.current !== null && keySelection.current.id === selectedId;
    keySelection.current = null;
    if (byKey && document.activeElement === document.body) detailRef.current?.focus({ preventScroll: true });
    // A selection change remounts JobDetail (its DetailErrorBoundary key changes), and on
    // the narrow layout it unmounts the Back button, so focus can silently drop to <body>
    // and the next Tab restarts at the top of the page. Return it to the detail container,
    // but only when the control that held focus is the one that went, so it is never taken
    // from a control the visitor is still using.
    returnFocusIfStranded();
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
  // shell header directly rather than nesting AppShell's content wrapper; the shell
  // contract test keeps this intentional exception explicit. The frame's geometry (the
  // full-height column above 760px, the two panes, which one scrolls, the list's 400px)
  // lives in board-layout.css.
  return (
    <div className="board-frame" data-board-shell="" data-board-mode={isNarrow ? (selectedId ? "detail" : "list") : "split"}>
      {/* Landmarks as on every other page (Astryx's AppShell gives them there): the skip link,
          the header as the banner and everything after it as the one main landmark. */}
      <Link href="#board-main" className="board-skip-link" onClick={(event) => {
        event.preventDefault();
        document.getElementById("board-main")?.focus();
      }}>Skip to content</Link>
      <header className="board-banner">
      <Header
        search={search}
        onSearch={setSearch}
        searchRef={searchRef}
        isNarrow={isNarrow}
      />
      </header>
      <main id="board-main" tabIndex={-1} className="board-main">
      {!selectedJob && <VisuallyHidden as="h1">Job board</VisuallyHidden>}
      <HStack gap={4} vAlign="center" wrap="wrap" className="board-lifecycle">
        <CheckboxInput
          label="Include older live jobs"
          value={includeOlderLive}
          onChange={(enabled) => {
            setIncludeOlderLive(enabled);
            setSelectedId(null);
            const url = new URL(window.location.href);
            if (enabled) url.searchParams.set("older", "1"); else url.searchParams.delete("older");
            url.searchParams.delete("job");
            url.searchParams.delete("page");
            router.push(url.pathname + url.search);
          }}
        />
        {discoveryTotal !== undefined && (
          <HStack gap={2} vAlign="center" wrap="wrap">
            <Text type="supporting" color="secondary">
              {discoveryTotal} discovery jobs · Page {discoveryPage + 1}
            </Text>
            {discoveryPage > 0 && <Link href={pageHref(discoveryPage - 1)} rel="nofollow" isStandalone type="supporting">Previous page</Link>}
            {(discoveryPage + 1) * 500 < discoveryTotal && <Link href={pageHref(discoveryPage + 1)} rel="nofollow" isStandalone type="supporting">Next page</Link>}
          </HStack>
        )}
      </HStack>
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
        onMenuOpenChange={handleMenuOpenChange}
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
      <div className="board-workspace">
        {/* List pane */}
        {(!isNarrow || !selectedId) && (
          <div
            ref={listScrollRef}
            // Programmatically focusable (not in the Tab order): stranded focus lands here on a
            // phone's list-only view.
            tabIndex={-1}
            className="board-list-pane"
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
            className="board-detail-pane"
          >
            {selectedJobWithDetail ? (
              <>
                {isNarrow && (
                  <div className="board-detail-pane__back">
                    <Button
                      variant="secondary"
                      label="Back"
                      icon={<Icon icon={ArrowLeft} />}
                      onClick={() => setSelectedId(null)}
                    />
                  </div>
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
              <div className="board-detail-pane__placeholder">
                <Text weight="semibold" color="secondary">Select a role</Text>
              </div>
            )}
          </div>
        )}
      </div>
      </main>
    </div>
  );
}
