"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { refreshSuggestedAction, setShortlistStateAction } from "@/app/actions/shortlist";
import { setStageAction } from "@/app/actions/tracker";
import { Announce, ArmedButton } from "@/components/rolefit/detailControls";
import { EmptyState } from "@/components/ui/SystemStates";
import { BrowseAll, type BrowseFilters, type BrowseRow } from "@/components/workspaces/BrowseAll";
import { HeadingDisclosure } from "@/components/workspaces/HeadingDisclosure";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { ShortlistRowCard } from "@/components/workspaces/ShortlistRowCard";
import { useWorkspaceActions } from "@/components/workspaces/WorkspaceActions";
import { EmptyLine, SectionTitle } from "@/components/workspaces/WorkspaceParts";
import { useRestoreFocus } from "@/components/workspaces/useRestoreFocus";
import { USER_SKIP_REASON_LABELS } from "@/lib/workspaces/labels";
import type { ShortlistRow, ShortlistState, Stage } from "@/lib/workspaces/types";

export type { BrowseFilters, BrowseRow };

const NO_STAGES: Record<string, Stage> = {};

const SECTIONS: Array<{ state: ShortlistState; title: string; empty: string }> = [
  { state: "suggested", title: "Suggested", empty: "No suggestions right now." },
  { state: "shortlisted", title: "Shortlisted", empty: "Nothing shortlisted yet." },
  { state: "later", title: "Later", empty: "Nothing saved for later." },
  { state: "skipped", title: "Skipped", empty: "Nothing skipped." },
];

/**
 * The shortlist workspace (plan Task 1.5): Suggested, Shortlisted, Later, Skipped
 * (collapsed) and Browse all. Triage is one tap and needs no chat. Two checked rows
 * enable Compare, which hands the pair to the agent page.
 */
export function ShortlistBoard({
  rows,
  markers,
  stages = NO_STAGES,
  browse,
  filters,
  browseError,
  skippedOpen = false,
}: {
  rows: ShortlistRow[];
  /** Job id to the id of the agent write that set the row, for its Undo. */
  markers: Record<string, number>;
  /** Job id to its tracker stage, for jobs already on /applications. */
  stages?: Record<string, Stage>;
  browse: BrowseRow[];
  filters: BrowseFilters;
  browseError: boolean;
  /** Opens the Skipped section, which starts collapsed (the gallery fixture shows it open). */
  skippedOpen?: boolean;
}) {
  const router = useRouter();
  const actions = useWorkspaceActions();
  const setShortlistState = actions.setShortlistState ?? setShortlistStateAction;
  const refreshSuggested = actions.refreshSuggested ?? refreshSuggestedAction;
  const setStage = actions.setStage ?? setStageAction;
  const [pending, startTransition] = useTransition();
  const [checked, setChecked] = useState<string[]>([]);
  // A failure belongs to the row (or the Refresh button) whose action failed, and shows beside it.
  const [failed, setFailed] = useState<{ key: string; text: string } | null>(null);
  const inFlight = useRef(false);
  // The row's controls also change when the tracker stage arrives (Start preparing), not only the rows.
  const shown = useMemo(() => ({ rows, stages }), [rows, stages]);
  const remember = useRestoreFocus(shown);
  // What happened, said from a live region outside every button: busy while saving, then the result.
  const [announcement, setAnnouncement] = useState("");

  const titleOf = (jobId: string) => rows.find((r) => r.jobId === jobId)?.job.title ?? browse.find((b) => b.jobId === jobId)?.title ?? "the job";
  const run = (key: string, work: () => Promise<unknown>, failure: string, done: string) => {
    // One action at a time: a second press while one is in flight does nothing.
    if (inFlight.current) return;
    inFlight.current = true;
    // Cleared where the press happens, not inside the transition (which commits its updates together with its end):
    // the old alert goes at once and a failure inserts a new one, which is announced again.
    setFailed(null);
    startTransition(async () => {
      setAnnouncement("");
      try {
        await work();
        router.refresh();
        setAnnouncement(done);
      } catch {
        setFailed({ key, text: failure });
        setAnnouncement("");
      } finally {
        inFlight.current = false;
      }
    });
  };
  const setState = (jobId: string, state: ShortlistState, reasonCode?: string, reasonText?: string, key: string = jobId) => {
    // A row that goes to the collapsed Skipped section is not on screen: focus goes to its heading.
    remember(jobId, state === "skipped" ? '[data-workspace-disclosure="Skipped"]' : undefined);
    run(
      key,
      () =>
        reasonCode === undefined
          ? setShortlistState(jobId, state)
          : setShortlistState(jobId, state, reasonCode, reasonText),
      "That change could not be saved. Try again.",
      state === "skipped" ? `Skipped ${titleOf(jobId)} (${USER_SKIP_REASON_LABELS[reasonCode as keyof typeof USER_SKIP_REASON_LABELS] ?? "Other"}).` : state === "later" ? `Saved ${titleOf(jobId)} for later.` : `Shortlisted ${titleOf(jobId)}.`,
    );
  };
  const refresh = () => {
    // The button goes once suggestions arrive: focus goes to the first of them.
    remember(null, '[data-workspace-section="suggested"] [data-workspace-row]');
    run("refresh", () => refreshSuggested(), "Suggestions could not be refreshed. Try again.", "Suggestions refreshed.");
  };
  const startPreparing = (jobId: string) =>
    run(jobId, () => setStage(jobId, "preparing"), "That job could not be added to your applications. Try again.", `${titleOf(jobId)} is now on your applications at Preparing.`);
  const toggle = (jobId: string, on: boolean) =>
    setChecked((current) => (on ? [...current.filter((id) => id !== jobId), jobId] : current.filter((id) => id !== jobId)));

  const byState = (state: ShortlistState) => rows.filter((r) => r.state === state);
  const compareHref =
    checked.length === 2 ? `/agent?compare=${checked.map((id) => encodeURIComponent(id)).join(",")}` : null;

  const renderRows = (list: ShortlistRow[]) => (
    <VStack gap={3}>
      {list.map((row) => (
        <ShortlistRowCard
          key={row.jobId}
          row={row}
          actionId={markers[row.jobId] ?? null}
          checked={checked.includes(row.jobId)}
          onCheck={(on) => toggle(row.jobId, on)}
          onSet={(state, code, text) => setState(row.jobId, state, code, text)}
          stage={stages[row.jobId] ?? null}
          onStartPreparing={() => startPreparing(row.jobId)}
          onActed={() => remember(row.jobId)}
          failure={failed?.key === row.jobId ? failed.text : null}
          pending={pending}
        />
      ))}
    </VStack>
  );

  return (
    <VStack gap={6} data-workspace-board>
      {/* Busy comes from the transition (an async transition holds its own state updates until it ends), then the result. */}
      <Announce>{pending ? "Saving" : announcement}</Announce>
      <HStack gap={3} align="center" wrap="wrap">
        {compareHref ? (
          <Button variant="primary" href={compareHref} label="Compare" />
        ) : (
          <Button variant="secondary" isDisabled label="Compare" />
        )}
        <Text type="supporting">Check two rows to compare them with the agent.</Text>
      </HStack>
      {rows.length === 0 && (
        <EmptyState
          title="Nothing on your shortlist yet"
          description="Ask the agent to find roles that fit, or refresh suggestions from your finished reviews."
          action={<Button variant="primary" href="/agent" label="Ask the agent" />}
        />
      )}
      {SECTIONS.map((section) => {
        const list = byState(section.state);
        if (section.state === "skipped") {
          return (
            <VStack as="section" key={section.state} gap={3}>
              <HeadingDisclosure title={section.title} count={list.length} defaultOpen={skippedOpen}>
                {list.length === 0 ? <EmptyLine>{section.empty}</EmptyLine> : renderRows(list)}
              </HeadingDisclosure>
            </VStack>
          );
        }
        return (
          <VStack as="section" key={section.state} gap={3} data-workspace-section={section.state}>
            <SectionTitle count={list.length}>{section.title}</SectionTitle>
            {section.state === "suggested" && list.length === 0 && (
              <HStack gap={2} wrap="wrap">
                <ArmedButton variant="secondary" label="Refresh suggestions" onClick={refresh} isLoading={pending} />
                <Announce>{pending ? "Refreshing suggestions" : ""}</Announce>
                {failed?.key === "refresh" && <InlineAlert>{failed.text}</InlineAlert>}
              </HStack>
            )}
            {list.length === 0 ? <EmptyLine>{section.empty}</EmptyLine> : renderRows(list)}
          </VStack>
        );
      })}
      <VStack as="section" gap={3}>
        <SectionTitle>Browse all</SectionTitle>
        <BrowseAll
          rows={browse}
          filters={filters}
          error={browseError}
          pending={pending}
          failure={failed?.key.startsWith("browse:") ? { jobId: failed.key.slice(7), text: failed.text } : null}
          onShortlist={(jobId) => setState(jobId, "shortlisted", undefined, undefined, `browse:${jobId}`)}
        />
      </VStack>
    </VStack>
  );
}
