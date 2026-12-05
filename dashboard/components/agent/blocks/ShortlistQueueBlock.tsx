"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import type { GatheredData } from "@/lib/agent/gathered";
import type { V1Block } from "@/lib/agent/surfaces/v1/blocks";
import { BlockFrame, JobActions, JobHeadline, Unavailable, own } from "./shared";
import type { OnIntent } from "./types";

type ShortlistQueue = Extract<V1Block, { type: "ShortlistQueue" }>;

/**
 * A short queue of jobs to triage (spec 7.1 ShortlistQueue): each row with one-tap
 * Shortlist, Later and Skip, and a Compare that is enabled once exactly two rows are
 * selected. A row whose job is missing from gathered data shows the unavailable line, and a
 * selected job that went missing no longer counts as selected.
 */
export function ShortlistQueueBlock({ block, gathered, onIntent }: { block: ShortlistQueue; gathered: GatheredData; onIntent: OnIntent }) {
  const [selected, setSelected] = useState<string[]>([]);
  // Only jobs still in the queue and still in the live data count: a refresh can take a selected
  // job away (gone or excluded), and its row then has no controls. Such a job is dropped before
  // a new selection is trimmed to two, so it never takes a slot from a visible one.
  const available = (id: string) => block.jobIds.includes(id) && own(gathered.jobs, id) !== null;
  const toggle = (jobId: string) =>
    setSelected((s) => (s.includes(jobId) ? s.filter((id) => id !== jobId) : [...s.filter(available), jobId].slice(-2)));
  const live = selected.filter(available);
  const pair: [string, string] | null = live.length === 2 ? [live[0], live[1]] : null;
  return (
    <BlockFrame title="Jobs to triage" className="rf-block-queue">
      <ol className="rf-block-queue__list">
        {block.jobIds.map((jobId) => {
          const job = own(gathered.jobs, jobId);
          if (!job) {
            return (
              <li key={jobId} className="rf-block-queue__item">
                <Unavailable />
              </li>
            );
          }
          const on = selected.includes(jobId);
          const compareText = on ? "Selected to compare" : "Select to compare";
          return (
            <li key={jobId} className="rf-block-queue__item">
              <JobHeadline job={job} review={own(gathered.reviews, jobId)} />
              <div className="rf-block__actions">
                {/* The name starts with the words on the button, so speech control can press it by what it shows. */}
                <Button variant="ghost" size="sm" aria-pressed={on} aria-label={`${compareText}: ${job.title}`} onClick={() => toggle(jobId)}>
                  {compareText}
                </Button>
              </div>
              <JobActions jobId={jobId} title={job.title} onIntent={onIntent} />
            </li>
          );
        })}
      </ol>
      <div className="rf-block__actions">
        <Button variant="outline" size="sm" disabled={pair === null} onClick={() => pair && onIntent({ name: "compare", jobIds: pair })}>
          Compare selected
        </Button>
      </div>
    </BlockFrame>
  );
}
