"use client";

import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { JobLink } from "@/components/workspaces/JobLink";
import type { GatheredData } from "@/lib/agent/gathered";
import type { V1Block } from "@/lib/agent/surfaces/v1/blocks";
import { STALE_AFTER_DAYS } from "@/lib/workspaces/metrics/catalog";
import type { ApplicationRow } from "@/lib/workspaces/types";
import { BlockActions, BlockFrame, BlockNote } from "./shared";
import type { BlockRows, OnIntent } from "./types";

type StaleList = Extract<V1Block, { type: "StaleList" }>;

const DAY_MS = 86_400_000;
export const NO_APPLICATIONS_TEXT = "No applications were read in this conversation.";
export const NOTHING_STALE_TEXT = "Nothing is waiting on a reply for long.";
/** Without the catalog clock no age can be claimed, so nothing is listed or offered for closing. */
export const STALE_NO_CLOCK_TEXT = "Stale applications can't be checked right now.";

/** The newest moment anything happened to an application: its last event or update. */
function lastActivity(app: ApplicationRow): number {
  const times = [app.updatedAt, ...app.events.map((e) => e.createdAt)].map((t) => Date.parse(t)).filter(Number.isFinite);
  return times.length === 0 ? Number.NaN : Math.max(...times);
}

/**
 * Applications still at Applied with no news (spec 5(d)), from the applications the
 * turn read. With the catalog clock's now (rows.now) it lists those quiet for at least
 * STALE_AFTER_DAYS, longest first, with their age; each row's one control closes it as
 * no response. Without the clock it shows a fixed line and no rows or buttons, because
 * it cannot tell a stale application from one sent yesterday.
 */
export function StaleListBlock({ block, gathered, rows, onIntent }: { block: StaleList; gathered: GatheredData; rows: BlockRows; onIntent: OnIntent }) {
  const now = rows.now ? Date.parse(rows.now) : Number.NaN;
  if (!Number.isFinite(now)) {
    return (
      <BlockFrame title="Waiting on a reply">
        <BlockNote>{STALE_NO_CLOCK_TEXT}</BlockNote>
      </BlockFrame>
    );
  }
  const listed = gathered.applications
    .filter((a) => a.stage === "applied")
    .map((a) => ({ app: a, last: lastActivity(a) }))
    .filter((a) => Number.isFinite(a.last))
    .map((a) => ({ ...a, days: Math.floor((now - a.last) / DAY_MS) }))
    .filter((a) => a.days >= STALE_AFTER_DAYS)
    .sort((x, y) => x.last - y.last)
    .slice(0, block.limit);
  return (
    <BlockFrame title="Waiting on a reply">
      {gathered.applications.length === 0 ? (
        <BlockNote>{NO_APPLICATIONS_TEXT}</BlockNote>
      ) : listed.length === 0 ? (
        <BlockNote>{NOTHING_STALE_TEXT}</BlockNote>
      ) : (
        <ul className="agent-block-list">
          {listed.map(({ app, days }) => (
            <li key={app.id}>
              <HStack gap={2} align="center" justify="between" wrap="wrap">
                <StackItem size="fill">
                  <VStack gap={1} className="agent-block-wrap">
                    <JobLink url={app.job.url}>{app.job.title}</JobLink>
                    <Text as="p" type="supporting" color="secondary">
                      <HStack as="span" gap={3} wrap="wrap">
                        <span>{app.job.company}</span>
                        <span>{days === 1 ? "1 day with no news" : `${days} days with no news`}</span>
                      </HStack>
                    </Text>
                  </VStack>
                </StackItem>
                <Button
                  variant="ghost"
                  label="Close as no response"
                  onClick={() => onIntent({ name: "application.set_stage", jobId: app.jobId, stage: "closed", closedReason: "no_response" })}
                />
              </HStack>
            </li>
          ))}
        </ul>
      )}
      <BlockActions>
        <Button variant="secondary" label="Open the tracker" onClick={() => onIntent({ name: "open", target: "applications" })} />
      </BlockActions>
    </BlockFrame>
  );
}
