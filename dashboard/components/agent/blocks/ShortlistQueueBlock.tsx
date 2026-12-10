"use client";

import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/VStack";
import type { GatheredData } from "@/lib/agent/gathered";
import type { V1Block } from "@/lib/agent/surfaces/v1/blocks";
import { BlockActions, BlockFrame, JobActions, JobHeadline, Unavailable, own, pressedMark } from "./shared";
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
    <BlockFrame title="Jobs to triage">
      <ol className="agent-block-list">
        {block.jobIds.map((jobId) => {
          const job = own(gathered.jobs, jobId);
          if (!job) {
            return (
              <li key={jobId}>
                <Unavailable />
              </li>
            );
          }
          const on = selected.includes(jobId);
          // One label in both states (fix round 2, B1): a toggle's words do not change when it is pressed (aria-pressed
          // and the check say so), so the button keeps its width and nothing beside it moves.
          const compareText = "Select to compare";
          return (
            <li key={jobId}>
              <VStack gap={2}>
                <JobHeadline job={job} review={own(gathered.reviews, jobId)} />
                <BlockActions>
                  {/* The name starts with the words on the button, so speech control can press it by what it shows. */}
                  <Button variant="ghost" label={compareText} icon={pressedMark(on)} aria-pressed={on} aria-label={`${compareText}: ${job.title}`} onClick={() => toggle(jobId)} />
                </BlockActions>
                <JobActions jobId={jobId} title={job.title} onIntent={onIntent} />
              </VStack>
            </li>
          );
        })}
      </ol>
      <BlockActions>
        <Button variant="secondary" label="Compare selected" isDisabled={pair === null} onClick={() => pair && onIntent({ name: "compare", jobIds: pair })} />
      </BlockActions>
    </BlockFrame>
  );
}
