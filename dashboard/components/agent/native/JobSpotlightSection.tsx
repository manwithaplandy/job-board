"use client";

import { JobActions, JobHeadline, Unavailable, own } from "@/components/agent/blocks/shared";
import type { OnIntent } from "@/components/agent/blocks/types";
import type { GatheredData } from "@/lib/agent/gathered";
import type { ReactiveSection } from "@/lib/agent/surfaces/native/schema";

type JobSpotlight = Extract<ReactiveSection, { type: "JobSpotlight" }>;

export function JobSpotlightSection({
  section,
  gathered,
  onIntent,
}: {
  section: JobSpotlight;
  gathered: GatheredData;
  onIntent: OnIntent;
}) {
  const job = own(gathered.jobs, section.jobId);
  if (!job) {
    return (
      <section className="rf-native-section" aria-label="Job spotlight">
        <Unavailable />
      </section>
    );
  }
  const review = own(gathered.reviews, section.jobId);
  return (
    <section className="rf-native-section rf-native-spotlight" aria-label={`${job.title} at ${job.company}`}>
      <JobHeadline job={job} review={review} />
      {section.pitch && <p className="rf-native-spotlight__pitch">{section.pitch}</p>}
      {section.watchout && <p className="rf-native-spotlight__watchout">{section.watchout}</p>}
      <JobActions jobId={section.jobId} title={job.title} onIntent={onIntent} prepare />
    </section>
  );
}
