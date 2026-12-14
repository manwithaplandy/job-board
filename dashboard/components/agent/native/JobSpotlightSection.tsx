"use client";

import { Text } from "@astryxdesign/core/Text";
import { JobActions, JobHeadline, Unavailable, own } from "@/components/agent/blocks/shared";
import type { BlockRows, OnIntent } from "@/components/agent/blocks/types";
import type { GatheredData } from "@/lib/agent/gathered";
import type { ReactiveSection } from "@/lib/agent/surfaces/native/schema";
import { POSTING_CLOSED, POSTING_GONE } from "./liveStates";
import { NativeEmpty, NativeSection } from "./NativeParts";

type JobSpotlight = Extract<ReactiveSection, { type: "JobSpotlight" }>;

export function JobSpotlightSection({
  section,
  gathered,
  rows,
  onIntent,
}: {
  section: JobSpotlight;
  gathered: GatheredData;
  rows: BlockRows;
  onIntent: OnIntent;
}) {
  const job = own(gathered.jobs, section.jobId);
  if (rows.missingJobs?.includes(section.jobId)) {
    return (
      <NativeSection label="Job spotlight">
        <NativeEmpty>{POSTING_GONE}</NativeEmpty>
      </NativeSection>
    );
  }
  if (!job) {
    return (
      <NativeSection label="Job spotlight">
        <Unavailable />
      </NativeSection>
    );
  }
  const review = own(gathered.reviews, section.jobId);
  return (
    <NativeSection label={`${job.title} at ${job.company}`}>
      <JobHeadline job={job} review={review} />
      {job.closed && <NativeEmpty>{POSTING_CLOSED}</NativeEmpty>}
      {section.pitch && (
        <Text as="p" className="native-plain-text">
          {section.pitch}
        </Text>
      )}
      {/* The watch-out reads in the warning tone, as before. */}
      {section.watchout && (
        <Text as="p" type="supporting" className="native-plain-text native-watchout">
          {section.watchout}
        </Text>
      )}
      <JobActions jobId={section.jobId} title={job.title} onIntent={onIntent} prepare closed={job.closed} />
    </NativeSection>
  );
}
