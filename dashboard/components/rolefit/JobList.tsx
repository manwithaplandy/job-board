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
  // Whether the board has any roles before search/facet filtering. Lets the empty state
  // distinguish a board with no open roles from a filter that matched none.
  hasUnfilteredJobs: boolean;
  // The board's scroll container. When provided the list virtualizes against it; when
  // absent (narrow single-pane layout uses natural page scroll) it renders in full.
  scrollParentRef?: RefObject<HTMLDivElement | null>;
  // When this changes, the virtualized list scrolls that id into view — backs keyboard
  // nav's scroll-into-view (#3) and the deep-linked ?job= seed (#5). No-op in the
  // non-virtualized narrow list (page scroll is handled separately).
  scrollToId?: string | null;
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
}: {
  nowIso?: string;
  jobs: JobRow[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  scrollParentRef: RefObject<HTMLDivElement | null>;
  scrollToId?: string | null;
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
  // the cards on screen (a card whose chips wrap is taller) and the theme's type and spacing.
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
  // a search keystroke, a facet toggle — would otherwise re-run scrollToIndex on the unchanged selection and yank the pane back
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
            <JobCard nowIso={nowIso} job={job} selected={job.id === selectedId} onSelect={onSelect} />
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
  hasUnfilteredJobs,
  scrollParentRef,
  scrollToId,
}: JobListProps) {
  if (jobs.length === 0) {
    if (!hasUnfilteredJobs) {
      return (
        <EmptyState className="job-list__empty" title="No open roles right now"
          description="New roles appear here as they are discovered." />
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
          />
        </div>
      ))}
    </div>
  );
}
