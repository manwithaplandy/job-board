"use client";

import { useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Selector } from "@astryxdesign/core/Selector";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { ArmedButton } from "@/components/rolefit/detailControls";
import { Alert } from "@/components/ui/SystemStates";
import { JobLink } from "@/components/workspaces/JobLink";
import { ageLabel, fitLabel } from "@/components/workspaces/ShortlistRowCard";
import { EmptyLine, RowActions, RowCard } from "@/components/workspaces/WorkspaceParts";

/** One reviewed, open job in the reduced Browse all list. */
export interface BrowseRow {
  jobId: string;
  title: string;
  company: string;
  url: string;
  fitScore: number | null;
  pay: string | null;
  ageDays: number;
}

export interface BrowseFilters {
  verdict: "approve" | "deny" | null;
  minFit: number | null;
  remote: boolean;
}

const VERDICTS = [
  { value: "", label: "Any" },
  { value: "approve", label: "Approved" },
  { value: "deny", label: "Denied" },
];
const ARRANGEMENTS = [
  { value: "", label: "Any" },
  { value: "1", label: "Remote only" },
];

/**
 * Every reviewed, open job (the board's open test and company gate), as a reduced list:
 * title, company, fit, pay and age. The filters are a plain GET form, so the page
 * re-reads with them and writes nothing.
 */
export function BrowseAll({
  rows,
  filters,
  error,
  onShortlist,
  pending,
}: {
  rows: BrowseRow[];
  filters: BrowseFilters;
  error: boolean;
  onShortlist: (jobId: string) => void;
  pending: boolean;
}) {
  const [verdict, setVerdict] = useState<string>(filters.verdict ?? "");
  const [minFit, setMinFit] = useState<number | null>(filters.minFit);
  const [arrangement, setArrangement] = useState<string>(filters.remote ? "1" : "");
  // Text the number field refused (not a number, a fraction): shown with its own announced message, and the
  // form does not submit while it stands, so a value that was never accepted is never sent.
  const [refused, setRefused] = useState(false);
  return (
    <VStack gap={4}>
      <form
        method="get"
        action="/shortlist"
        onSubmit={(event) => {
          if (!refused) return;
          event.preventDefault();
          event.currentTarget.querySelector<HTMLElement>("input[aria-invalid='true']")?.focus();
        }}
      >
        <div className="workspace-browse-filters">
          <Selector
            label="Verdict"
            htmlName="verdict"
            options={VERDICTS}
            value={verdict}
            onChange={setVerdict}
          />
          {/* As the old number input: whole numbers from 0 to 100, arrow keys step by 1 and stop at the bounds.
              What is posted is the accepted number (or nothing), from a hidden field, never the raw text. */}
          <NumberInput
            label="Minimum fit"
            isIntegerOnly
            min={0}
            max={100}
            step={1}
            hasClear
            value={minFit}
            onChange={(value) => setMinFit(value)}
            onEntryErrorChange={(error) => setRefused(error !== null)}
          />
          <input type="hidden" name="minFit" value={minFit === null ? "" : String(minFit)} />
          <Selector
            label="Arrangement"
            htmlName="remote"
            options={ARRANGEMENTS}
            value={arrangement}
            onChange={setArrangement}
          />
          <Button type="submit" variant="secondary" label="Apply filters" />
        </div>
      </form>
      {error ? (
        <Alert tone="warning">Browse all could not load. Reload the page to try again.</Alert>
      ) : rows.length === 0 ? (
        <EmptyLine>No reviewed jobs match. Loosen the filters to see more.</EmptyLine>
      ) : (
        <VStack gap={3}>
          {rows.map((row) => {
            const fit = fitLabel(row.fitScore);
            const titleId = `ws-browse-${row.jobId.replace(/[^\w-]/g, "-")}`;
            return (
              <RowCard key={row.jobId} titleId={titleId}>
                <HStack gap={3} align="start">
                  <StackItem size="fill">
                    <VStack gap={1} className="workspace-plain-text">
                      <JobLink id={titleId} url={row.url}>
                        {row.title}
                      </JobLink>
                      <HStack as="p" gap={3} wrap="wrap">
                        <Text type="supporting">{row.company}</Text>
                        {row.pay && <Text type="supporting">{row.pay}</Text>}
                        <Text type="supporting">{ageLabel(row.ageDays)}</Text>
                      </HStack>
                    </VStack>
                  </StackItem>
                  <HStack gap={2} wrap="wrap" justify="end">{fit && <Badge variant="highlight" label={fit} className="workspace-chip" />}</HStack>
                </HStack>
                <RowActions>
                  <ArmedButton variant="secondary" label="Add to shortlist" isDisabled={pending} onClick={() => onShortlist(row.jobId)} />
                </RowActions>
              </RowCard>
            );
          })}
        </VStack>
      )}
    </VStack>
  );
}
