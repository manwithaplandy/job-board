"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { measureElement as measureRow, useVirtualizer } from "@tanstack/react-virtual";
import type { JobRow } from "@/lib/types";
import { JobCard } from "./JobCard";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@/components/ui/SystemStates";

export interface JobListProps {
  nowIso?: string;
  jobs: JobRow[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onClearFilters: () => void;
  view?: "all" | "applied" | "rejected" | "history";
  onBackToAll?: () => void;
  // Whether the board's "all" pool has any jobs before search/facet filtering. Lets the
  // empty state distinguish a pipeline with zero roles from a filter that matched none.
  hasUnfilteredJobs: boolean;
  // The active view's pool size BEFORE search/facet filtering (the board's totalInView).
  // For the "all" view this is the untriaged count: 0 with jobs present means every role
  // has been rejected/applied ("all caught up"), which is distinct from filters narrowing.
  viewPoolCount: number;
  // The board's scroll container. When provided the list virtualizes against it; when
  // absent (narrow single-pane layout uses natural page scroll) it renders in full.
  scrollParentRef?: RefObject<HTMLDivElement | null>;
  // When this changes, the virtualized list scrolls that id into view — backs keyboard
  // nav's scroll-into-view (#3) and the deep-linked ?job= seed (#5). No-op in the
  // non-virtualized narrow list (page scroll is handled separately).
  scrollToId?: string | null;
  // Card Reject pill on each card (#14). Threaded to every JobCard; absent → no pill.
  onReject?: (id: string) => void;
  // Live population: ids that streamed in within the last ~2.6s — each matching card
  // renders with the arrival entrance (JobCard isNew).
  freshIds?: Set<string>;
}

// Windowed list: only the cards near the viewport are mounted, so filtering a ~100k-row
// board stays cheap. The full (filtered) array stays in memory — virtualization is purely
// a render optimization. Row heights vary slightly (chips wrap), so measureElement refines
// the estimate as rows mount.
function VirtualJobList({
  nowIso, jobs,
  selectedId,
  onSelect,
  scrollParentRef,
  scrollToId,
  onReject,
  freshIds,
}: {
  nowIso?: string;
  jobs: JobRow[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  scrollParentRef: RefObject<HTMLDivElement | null>;
  scrollToId?: string | null;
  onReject?: (id: string) => void;
  freshIds?: Set<string>;
}) {
  // The scroll element is an ancestor (the board's list pane), whose ref attaches after
  // this child's layout effect — so getScrollElement() is null on the first commit. Force
  // one re-render after mount so the virtualizer picks up the now-attached element instead
  // of rendering an empty list until the first scroll/resize.
  const [, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // The rows not yet rendered are sized by an estimate, so a wrong one makes the list's
  // scroll height (and the scrollbar's thumb) change as rows are measured. The estimate is
  // taken from the rows themselves: the mean height of the rows measured so far, which follows
  // the card kind on screen (a signed-in card has a Reject row; a card whose chips wrap is
  // taller) and the theme's type and spacing.
  //
  // Every row's measured height is also kept here, by job id (`sizes`), and the estimate for a
  // row already measured is its own height. Updating the mean needs `virtualizer.measure()`,
  // which empties TanStack's own size cache; without `sizes`, every row measured before (off
  // screen now) would drop back to the mean, shifting the rows on screen and the list's height
  // until each was measured again: cards overlapped by a few pixels after a scroll down and back
  // when rows were of two heights (Task 7 fix round 3).
  const rowEstimate = useRef(116);
  const sizes = useRef(new Map<string, number>());
  const idsRef = useRef(jobs.map((j) => j.id));
  idsRef.current = jobs.map((j) => j.id);

  const virtualizer = useVirtualizer({
    count: jobs.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: (index) => sizes.current.get(idsRef.current[index]) ?? rowEstimate.current,
    measureElement: (element, entry, instance) => {
      const size = measureRow(element, entry, instance);
      const id = idsRef.current[instance.indexFromElement(element)];
      if (id) sizes.current.set(id, size);
      return size;
    },
    overscan: 6,
    getItemKey: (index) => jobs[index].id,
  });

  // The mean of every row measured so far; when it moves by a pixel or more, the rows not yet
  // measured take it (the measured ones keep their own heights, above).
  useLayoutEffect(() => {
    if (sizes.current.size === 0) return;
    let sum = 0;
    for (const size of sizes.current.values()) sum += size;
    const mean = sum / sizes.current.size;
    if (Math.abs(mean - rowEstimate.current) < 1) return;
    rowEstimate.current = mean;
    virtualizer.measure();
  });

  // Keyboard nav / deep-link seed sets scrollToId; bring that card into view. Only scroll
  // when the TARGET actually changes (or first appears): any OTHER list-identity change —
  // rejecting a non-selected card via its card Reject pill, a search keystroke, a facet toggle —
  // would otherwise re-run scrollToIndex on the unchanged selection and yank the pane back
  // to the card the user deliberately scrolled away from. `lastScrolledRef` gates that; the
  // `jobs` dep then only serves the deep-link case where the id wasn't in the list yet
  // (scroll once its row appears).
  const lastScrolledRef = useRef<string | null>(null);
  useEffect(() => {
    if (scrollToId == null) {
      lastScrolledRef.current = null;
      return;
    }
    if (scrollToId === lastScrolledRef.current) return;
    const i = jobs.findIndex((j) => j.id === scrollToId);
    if (i >= 0) {
      virtualizer.scrollToIndex(i, { align: "auto" });
      lastScrolledRef.current = scrollToId;
    }
  }, [scrollToId, jobs, virtualizer]);

  return (
    <div role="list" data-ui-contract-geometry="virtual list height is data-driven" style={{ position: "relative", height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map((vi) => {
        const job = jobs[vi.index];
        return (
          <div
            role="listitem"
            key={vi.key}
            data-index={vi.index}
            ref={virtualizer.measureElement}
            className="job-list__row"
            data-ui-contract-geometry="virtual row offset is data-driven"
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              transform: `translateY(${vi.start}px)`,
            }}
          >
            <JobCard nowIso={nowIso} job={job} selected={job.id === selectedId} onSelect={onSelect} onReject={onReject} isNew={freshIds?.has(job.id) ?? false} />
          </div>
        );
      })}
    </div>
  );
}

export function JobList({
  nowIso, jobs,
  selectedId,
  onSelect,
  onClearFilters,
  view = "all",
  onBackToAll,
  hasUnfilteredJobs,
  viewPoolCount,
  scrollParentRef,
  scrollToId,
  onReject,
  freshIds,
}: JobListProps) {
  if (jobs.length === 0) {
    if (view !== "all") {
      // The bucket is non-empty (viewPoolCount > 0) but an active search/facet filter
      // matched none — show the same "No roles match your filters" + Clear-filters state as
      // the all-view. Telling a user with e.g. 5 applied roles that they've applied to none,
      // with only a "Back to all roles" escape, hides that their filter is the cause.
      if (viewPoolCount > 0) {
        return (
          <EmptyState className="job-list__empty" title="No roles match your filters" description="Try removing one or more filters."
            action={<Button variant="ghost" label="Clear filters" onClick={onClearFilters} />} />
        );
      }
      // Empty bucket (viewPoolCount === 0): it isn't "filtered out", it's genuinely empty.
      // Say so, and offer a route back to the full board instead of a no-op "Clear filters".
      const msg =
        view === "history"
          ? "You have no saved review or application history yet."
          : view === "applied"
          ? "You haven't marked any roles as applied yet."
          : "You haven't rejected any roles yet.";
      return (
        <EmptyState className="job-list__empty" title={msg}
          action={onBackToAll && <Button variant="ghost" label="Back to all roles" onClick={onBackToAll} />} />
      );
    }
    if (!hasUnfilteredJobs) {
      return (
        <EmptyState className="job-list__empty" title="Your board is being built"
          description="Scored roles land here as they’re reviewed. The card above shows progress or lets you start a review."
          action={<Button href="/analytics" variant="ghost" label="Check pipeline health" />} />
      );
    }
    // Jobs exist but every one has been rejected/applied — the "all" pool is empty for a
    // reason filters can't fix, so offer no (no-op) Clear-filters CTA.
    if (viewPoolCount === 0) {
      return (
        <EmptyState className="job-list__empty" title="All caught up" description="You’ve triaged every role." />
      );
    }
    return (
      <EmptyState className="job-list__empty" title="No roles match your filters" description="Try removing one or more filters."
        action={<Button variant="ghost" label="Clear filters" onClick={onClearFilters} />} />
    );
  }

  if (scrollParentRef) {
    return (
      <VirtualJobList
        nowIso={nowIso}
        jobs={jobs}
        selectedId={selectedId}
        onSelect={onSelect}
        scrollParentRef={scrollParentRef}
        scrollToId={scrollToId}
        onReject={onReject}
        freshIds={freshIds}
      />
    );
  }

  return (
    <div role="list">
      {jobs.map((job) => (
        <div role="listitem" key={job.id} className="job-list__row">
          <JobCard
            nowIso={nowIso}
            job={job}
            selected={job.id === selectedId}
            onSelect={onSelect}
            onReject={onReject}
            isNew={freshIds?.has(job.id) ?? false}
          />
        </div>
      ))}
    </div>
  );
}
