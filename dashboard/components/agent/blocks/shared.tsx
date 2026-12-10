"use client";

import { useId, useState, type ReactNode } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { Check } from "lucide-react";
import { JobLink } from "@/components/workspaces/JobLink";
import { SkipReasonPicker } from "@/components/workspaces/SkipReasonPicker";
import { ageLabel, fitLabel } from "@/components/workspaces/ShortlistRowCard";
import { fmtPay } from "@/lib/rolefit/fit";
import type { JobFacts, ReviewFacts } from "@/lib/workspaces/types";
import { badgeVariant } from "../tones";
import { UNAVAILABLE_TEXT, type OnIntent } from "./types";
import "./blocks-layout.css";

// Building blocks shared by the variant 1 blocks. Every displayed job field (title,
// company, location, age, fit, pay, posting link) is read from the turn's gathered
// data by id; agent-written text is rendered as React text nodes only.

/** An own key of a record (job ids index plain objects; never read a prototype key). */
/**
 * A toggle's pressed sign that is not colour alone (the branch's ruling, as the companies page's Include and
 * Exclude): a check before the label while the toggle is on. The theme gives a pressed secondary or ghost Button
 * its soft fill and selected-colour boundary; this adds the shape. Pass it as the Button's `icon`.
 *
 * The check's room is kept while the toggle is off (the same icon, not shown), so a press never changes the
 * toggle's width and its neighbours never move under the pointer (fix round 2, B1; as the funnel's fixed-width
 * toggles never did). Only the shown check carries `data-pressed-mark`.
 */
export function pressedMark(on: boolean): ReactNode {
  return on ? (
    <span className="agent-pressed-mark" data-pressed-mark="" aria-hidden="true">
      <Icon icon={Check} size="sm" />
    </span>
  ) : (
    <span className="agent-pressed-mark" data-pressed-mark-room="" aria-hidden="true" style={{ visibility: "hidden" }}>
      <Icon icon={Check} size="sm" />
    </span>
  );
}

export function own<T>(record: Record<string, T>, key: string): T | null {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : null;
}

/** The pay range from the review, or null when none was listed. */
export function payLabel(review: ReviewFacts | null): string | null {
  if (!review) return null;
  return fmtPay({ pay_min: review.payMin, pay_max: review.payMax, pay_currency: review.payCurrency, pay_period: review.payPeriod });
}

/** A fixed line a block shows in place of what it cannot draw (secondary text). */
export function BlockNote({ children, role }: { children: ReactNode; role?: "note" }) {
  return (
    <Text as="p" type="supporting" color="secondary" className="agent-block-wrap" role={role}>
      {children}
    </Text>
  );
}

/** The fixed line for a job that was not read this turn (or is no longer reachable). */
export function Unavailable() {
  return <BlockNote>{UNAVAILABLE_TEXT}</BlockNote>;
}

/** A block's card: flat, the theme's container radius, the content stacked 12px apart. */
export function BlockCard({ children }: { children: ReactNode }) {
  return (
    <Card padding={4}>
      <VStack gap={3}>{children}</VStack>
    </Card>
  );
}

/** One block's frame: a labelled section with a fixed heading. */
export function BlockFrame({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="agent-block-wrap">
      <BlockCard>
        <Heading level={3} id={id} className="agent-block-wrap">
          {title}
        </Heading>
        {children}
      </BlockCard>
    </section>
  );
}

/** A small label above a labelled part of a block (Recommendation, a job's title, Résumé checks). */
export function BlockLabel({ children }: { children: ReactNode }) {
  return (
    <Text as="p" type="supporting" color="secondary" weight="semibold" className="agent-block-wrap">
      {children}
    </Text>
  );
}

/** A labelled part of a block: a hairline above it, its label, then its content. */
export function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <VStack gap={2} className="agent-block-labelled">
      <BlockLabel>{label}</BlockLabel>
      {children}
    </VStack>
  );
}

/** A block's row of actions: wrapping, 8px apart. */
export function BlockActions({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <HStack gap={2} align="center" wrap="wrap" role={label ? "group" : undefined} aria-label={label}>
      {children}
    </HStack>
  );
}

/** A job's title (the posting link from the database), company line and badges. */
export function JobHeadline({ job, review, titleId }: { job: JobFacts; review: ReviewFacts | null; titleId?: string }) {
  const fit = fitLabel(review?.fitScore ?? null);
  const pay = payLabel(review);
  return (
    <HStack gap={3} align="start">
      <StackItem size="fill">
        <VStack gap={1} className="agent-block-wrap">
          <JobLink id={titleId} url={job.url}>
            {job.title}
          </JobLink>
          <Text as="p" type="supporting" color="secondary">
            <HStack as="span" gap={3} wrap="wrap">
              <span>{job.company}</span>
              {job.location && <span>{job.location}</span>}
              <span>{ageLabel(job.ageDays)}</span>
              {pay && <span>{pay}</span>}
            </HStack>
          </Text>
        </VStack>
      </StackItem>
      <HStack gap={2} wrap="wrap" justify="end">
        {fit && <Badge variant={badgeVariant("accent")} label={fit} />}
        {job.closed && <Badge variant={badgeVariant("warning")} label="Closed" />}
      </HStack>
    </HStack>
  );
}

/**
 * Triage for one job: Shortlist, Later, Skip (with the user's reason) and, when asked
 * for and the posting is still open, Prepare application. Each press emits one closed-enum intent.
 */
export function JobActions({
  jobId,
  title,
  onIntent,
  prepare = false,
  closed = false,
}: {
  jobId: string;
  title: string;
  onIntent: OnIntent;
  prepare?: boolean;
  /** The posting has closed: nothing can be applied to, so Prepare application is not offered. */
  closed?: boolean;
}) {
  const [picking, setPicking] = useState(false);
  if (picking) {
    return (
      <SkipReasonPicker
        onCancel={() => setPicking(false)}
        onPick={(reasonCode, reasonText) => {
          setPicking(false);
          onIntent({ name: "shortlist.set", jobId, state: "skipped", reasonCode, ...(reasonText ? { reasonText } : {}) });
        }}
      />
    );
  }
  return (
    <BlockActions label={`Actions for ${title}`}>
      <Button variant="secondary" label="Shortlist" onClick={() => onIntent({ name: "shortlist.set", jobId, state: "shortlisted" })} />
      <Button variant="secondary" label="Later" onClick={() => onIntent({ name: "shortlist.set", jobId, state: "later" })} />
      <Button variant="ghost" label="Skip" onClick={() => setPicking(true)} />
      {prepare && !closed && <Button variant="secondary" label="Prepare application" onClick={() => onIntent({ name: "application.prepare", jobId })} />}
    </BlockActions>
  );
}

/** Agent-written text: a plain paragraph, line breaks kept, never markup or links. */
export function AgentText({ text }: { text: string; className?: string }) {
  return (
    <Text as="p" className="agent-block-text">
      {text}
    </Text>
  );
}
