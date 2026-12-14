"use client";

import { useId } from "react";
import type { GatheredData } from "@/lib/agent/gathered";
import type { V1Block } from "@/lib/agent/surfaces/v1/blocks";
import { AgentText, BlockCard, BlockNote, JobActions, JobHeadline, Unavailable, own } from "./shared";
import { POSTING_GONE } from "@/components/agent/native/liveStates";
import type { BlockRows, OnIntent } from "./types";

type JobCard = Extract<V1Block, { type: "JobCard" }>;

/**
 * One job (spec 7.1 JobCard). Title, company, fit, pay and the posting link come from
 * gathered data by id; the agent's note is plain text. A job missing from gathered
 * data renders the fixed unavailable line and no buttons.
 */
export function JobCardBlock({ block, gathered, rows, onIntent }: { block: JobCard; gathered: GatheredData; rows: BlockRows; onIntent: OnIntent }) {
  const titleId = useId();
  const job = own(gathered.jobs, block.jobId);
  if (!job) {
    return (
      <article className="agent-block-wrap">
        <BlockCard>{rows.missingJobs?.includes(block.jobId) ? <BlockNote>{POSTING_GONE}</BlockNote> : <Unavailable />}</BlockCard>
      </article>
    );
  }
  const review = own(gathered.reviews, block.jobId);
  return (
    <article className="agent-block-wrap" aria-labelledby={titleId}>
      <BlockCard>
        <JobHeadline job={job} review={review} titleId={titleId} />
        {block.note && <AgentText text={block.note} />}
        <JobActions jobId={block.jobId} title={job.title} onIntent={onIntent} prepare closed={job.closed} />
      </BlockCard>
    </article>
  );
}
