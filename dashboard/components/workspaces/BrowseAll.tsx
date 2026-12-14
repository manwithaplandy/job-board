"use client";

import { useState, type KeyboardEvent } from "react";
import { Badge } from "@astryxdesign/core/Badge";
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

/**
 * ArrowUp and ArrowDown in the minimum fit field, which Astryx's number input steps from its last committed value
 * (so a typed 150 jumped to 0). From the text on show: out of range, the value goes to the nearest bound and
 * never wraps; empty, up gives 1 and down 0 (what a native number input with min 0, max 100, step 1 does);
 * in range it steps by 1 and stops at 0 and 100. The text is rewritten through the input's own setter so the
 * field's state follows, and what the form posts (the hidden field) is the number on show.
 */
function stepWithinRange(event: KeyboardEvent<HTMLInputElement>, commit: (value: number) => void) {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  event.preventDefault();
  const input = event.currentTarget;
  const text = input.value.trim();
  const typed = text === "" ? null : Number(text);
  const up = event.key === "ArrowUp";
  let next: number;
  if (typed === null || !Number.isFinite(typed)) next = up ? 1 : 0;
  else if (typed < 0) next = 0;
  else if (typed > 100) next = 100;
  else next = Math.min(100, Math.max(0, Math.round(typed) + (up ? 1 : -1)));
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, String(next));
  input.dispatchEvent(new Event("input", { bubbles: true }));
  commit(next);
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
  failure = null,
  pending,
}: {
  rows: BrowseRow[];
  filters: BrowseFilters;
  error: boolean;
  onShortlist: (jobId: string) => void;
  /** The failed "Add to shortlist" press: the row it was on and what to say beside it. */
  failure?: { jobId: string; text: string } | null;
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
            onKeyDown={(event) => stepWithinRange(event, setMinFit)}
          />
          <input type="hidden" name="minFit" value={minFit === null ? "" : String(minFit)} />
          <Selector
            label="Arrangement"
            htmlName="remote"
            options={ARRANGEMENTS}
            value={arrangement}
            onChange={setArrangement}
          />
          <ArmedButton type="submit" variant="secondary" label="Apply filters" />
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
              <RowCard key={row.jobId} titleId={titleId} failure={failure?.jobId === row.jobId ? failure.text : null}>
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
