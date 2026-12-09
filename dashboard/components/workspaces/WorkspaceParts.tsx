import type { ReactNode } from "react";
import { Card } from "@astryxdesign/core/Card";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { PageHeader } from "@/components/ui/Navigation";
import { ActivityPanel } from "@/components/workspaces/ActivityPanel";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import type { ActivityItem } from "@/lib/workspaces/activity";
import "./workspace-layout.css";

// The small pieces the workspace pages share, on Astryx parts: the page frame, a section's
// title with its count, a row's card, and the lines under a row's title. Server-safe (no state).

/**
 * A workspace page's content, inside the app shell (which supplies `<main>`): a centred column
 * 1040px wide (the companies page is a reading-width column), with the page's padding.
 */
export function WorkspacePage({ children, width = "wide", gap = 4 }: { children: ReactNode; width?: "wide" | "reading"; gap?: 4 | 6 }) {
  return (
    <VStack hAlign="center" className="workspace-page">
      <VStack gap={gap} width={width === "wide" ? "min(100%, 1040px)" : "min(100%, var(--content-reading))"}>
        {children}
      </VStack>
    </VStack>
  );
}

/** What each workspace page is called and says it is for (the page and the browser harness share it). */
export const WORKSPACE_COPY = {
  shortlist: { title: "Shortlist", description: "Triage your reviewed jobs: shortlist, save for later, or skip with a reason." },
  applications: { title: "Applications", description: "Track where each application stands, with its history, notes and next step." },
  documents: { title: "Documents", description: "Your résumé and its earlier versions, the files you have uploaded, and what was generated for each job." },
  "looking-for": {
    title: "What I'm looking for",
    description: "Your search memo guides every review. The agent can propose changes; nothing changes until you approve.",
  },
} as const;

/**
 * One workspace page's body: its header, its live content (the part the visual routes hide,
 * since it reads the production database) and the agent activity panel at its foot.
 */
export function WorkspaceScreen({
  page,
  activity,
  children,
}: {
  page: keyof typeof WORKSPACE_COPY;
  activity: ActivityItem[] | null;
  children: ReactNode;
}) {
  return (
    <WorkspacePage>
      <PageHeader title={WORKSPACE_COPY[page].title} description={WORKSPACE_COPY[page].description} />
      <VStack gap={6} data-workspace-live>
        {children}
      </VStack>
      <ActivityPanel items={activity} />
    </WorkspacePage>
  );
}

/** A section's title: an h2 in the body size, with its count after it in the supporting tone. */
export function SectionTitle({ id, children, count }: { id?: string; children: ReactNode; count?: ReactNode }) {
  return (
    <Text as="h2" id={id} type="large" weight="bold">
      {children}
      {count !== undefined && <> <Text type="supporting" weight="semibold">{count}</Text></>}
    </Text>
  );
}

/** A section's "nothing here" line. */
export function EmptyLine({ children }: { children: ReactNode }) {
  return <Text as="p" color="secondary">{children}</Text>;
}

/**
 * One row of a list: an article named by its title (`titleId`), on a card. `rowId` marks it for
 * the focus a board puts back on a row an action has moved (the row takes focus itself, which is
 * why it has a tab index of -1). `failure` is a failed action's message, shown after the row's actions.
 */
export function RowCard({ titleId, rowId, failure, children }: { titleId?: string; rowId?: string; failure?: string | null; children: ReactNode }) {
  return (
    <article aria-labelledby={titleId} data-workspace-row={rowId} tabIndex={rowId ? -1 : undefined} className="workspace-row">
      <Card padding={4}>
        <VStack gap={3}>
          {children}
          {failure && <InlineAlert>{failure}</InlineAlert>}
        </VStack>
      </Card>
    </article>
  );
}

/** A row's actions: wrapping, a gap of 8px. */
export function RowActions({ children }: { children: ReactNode }) {
  return <HStack gap={2} align="center" wrap="wrap">{children}</HStack>;
}

/** The meta line under a row's title (company, place, age): supporting text that wraps. */
export function MetaLine({ children }: { children: ReactNode }) {
  return <Text as="p" type="supporting">{children}</Text>;
}

/** Labelled facts (Why, Risk; Locations, Company filters): a description list, text as written. */
export function FactList({ facts }: { facts: Array<{ label: string; value: ReactNode }> }) {
  return (
    <VStack as="dl" gap={2}>
      {facts.map(({ label, value }) => (
        <VStack key={label} gap={1}>
          <dt><Text type="supporting" weight="semibold">{label}</Text></dt>
          <dd className="workspace-plain-text"><Text>{value}</Text></dd>
        </VStack>
      ))}
    </VStack>
  );
}
