"use client";

import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { JobRow } from "@/lib/types";
import { JobCard } from "./JobCard";
import { Button } from "@/components/ui/Button";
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

  const virtualizer = useVirtualizer({
    count: jobs.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => 116,
    overscan: 6,
    getItemKey: (index) => jobs[index].id,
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
    <div className="rf-job-list" role="list" style={{ position: "relative", height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map((vi) => {
        const job = jobs[vi.index];
        return (
          <div
            role="listitem"
            key={vi.key}
            data-index={vi.index}
            ref={virtualizer.measureElement}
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
        <EmptyState className="rf-board-empty-state" title="No open roles right now"
          description="New roles appear here as they are discovered." />
      );
    }
    return (
      <EmptyState className="rf-board-empty-state" title="No roles match your filters" description="Try removing one or more filters."
        action={<Button variant="ghost" onClick={onClearFilters}>Clear filters</Button>} />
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
        <div role="listitem" key={job.id}>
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
