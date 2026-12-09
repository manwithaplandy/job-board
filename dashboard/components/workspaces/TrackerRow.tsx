"use client";

import { useRef, useState, useTransition, type ComponentProps } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@astryxdesign/core/Badge";
import { DateInput } from "@astryxdesign/core/DateInput";
import { HStack } from "@astryxdesign/core/HStack";
import { Selector } from "@astryxdesign/core/Selector";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { VStack } from "@astryxdesign/core/VStack";
import { addNoteAction, setNextStepAction, setStageAction } from "@/app/actions/tracker";
import { ArmedButton, Announce } from "@/components/rolefit/detailControls";
import { AgentMarker } from "@/components/workspaces/AgentMarker";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { JobLink } from "@/components/workspaces/JobLink";
import { ageLabel } from "@/components/workspaces/ShortlistRowCard";
import { useWorkspaceActions } from "@/components/workspaces/WorkspaceActions";
import { MetaLine, RowCard } from "@/components/workspaces/WorkspaceParts";
import { CLOSED_REASON_LABELS, STAGE_LABELS } from "@/lib/workspaces/labels";
import type { ApplicationEvent, ApplicationRow, ClosedReason, Stage } from "@/lib/workspaces/types";

type ISODateString = NonNullable<ComponentProps<typeof DateInput>["value"]>;

const STAGE_ORDER = Object.keys(STAGE_LABELS) as Stage[];
const CLOSED_ORDER = Object.keys(CLOSED_REASON_LABELS) as ClosedReason[];
const STAGE_OPTIONS = STAGE_ORDER.map((s) => ({ value: s, label: STAGE_LABELS[s] }));
const REASON_OPTIONS = [
  { value: "", label: "Choose a reason" },
  ...CLOSED_ORDER.map((r) => ({ value: r, label: CLOSED_REASON_LABELS[r] })),
];

/** One line of a row's history, as plain text. */
export function historyText(event: ApplicationEvent): string {
  if (event.kind === "note") return event.note ?? "";
  const to = event.toStage ? STAGE_LABELS[event.toStage] : "an unknown stage";
  return event.fromStage ? `Moved from ${STAGE_LABELS[event.fromStage]} to ${to}` : `Moved to ${to}`;
}

/** The newest stage move, which the agent marker belongs to. */
function latestStageEvent(events: ApplicationEvent[]): ApplicationEvent | null {
  for (let i = events.length - 1; i >= 0; i -= 1) if (events[i].kind === "stage") return events[i];
  return null;
}

/**
 * One tracked application (plan Task 1.6): the posting link (from the database), its
 * documents, the stage history oldest first, and the user's controls to move it, add a
 * note or set the next step. Notes and every other text field render as plain text.
 * `onActed` runs as an action on this row starts, so the board can keep focus on the row
 * when the refresh remounts it or moves it to another stage.
 */
export function TrackerRow({
  row,
  actionId,
  onActed,
}: {
  row: ApplicationRow;
  actionId: number | null;
  onActed?: () => void;
}) {
  const router = useRouter();
  const actions = useWorkspaceActions();
  const setStageFn = actions.setStage ?? setStageAction;
  const addNoteFn = actions.addNote ?? addNoteAction;
  const setNextStepFn = actions.setNextStep ?? setNextStepAction;
  const [pending, startTransition] = useTransition();
  // A failure shows beside the control that failed: under Move, Add note or Save date.
  const [failed, setFailed] = useState<{ from: "move" | "note" | "date"; text: string } | null>(null);
  const [stage, setStage] = useState<Stage>(row.stage);
  const [reason, setReason] = useState<ClosedReason | "">("");
  const [note, setNote] = useState("");
  const [nextStep, setNextStep] = useState(row.nextStepOn ?? "");
  const inFlight = useRef(false);

  const run = (from: "move" | "note" | "date", work: () => Promise<unknown>, failure: string, after?: () => void, onFail?: () => void) => {
    // One action at a time: a second press while one is in flight does nothing.
    if (inFlight.current) return;
    inFlight.current = true;
    onActed?.();
    // Cleared where the press happens, not inside the transition (which commits its updates together with its end):
    // the old alert goes at once and a failure inserts a new one, which is announced again.
    setFailed(null);
    startTransition(async () => {
      try {
        await work();
        after?.();
        router.refresh();
      } catch {
        setFailed({ from, text: failure });
        onFail?.();
      } finally {
        inFlight.current = false;
      }
    });
  };

  const slug = row.jobId.replace(/[^\w-]/g, "-");
  const titleId = `ws-app-${slug}`;
  const latest = latestStageEvent(row.events);
  const showMarker = actionId !== null && latest?.actor === "agent";
  const moveDisabled = pending || stage === row.stage || (stage === "closed" && reason === "");
  const move = () =>
    run(
      "move",
      () => (stage === "closed" && reason !== "" ? setStageFn(row.jobId, stage, reason) : setStageFn(row.jobId, stage)),
      "That move could not be saved. Try again.",
      undefined,
      // What the control shows is what is saved: back to the application's real stage.
      () => {
        setStage(row.stage);
        setReason("");
      },
    );
  const saveNote = () =>
    run("note", () => addNoteFn(row.jobId, note), "That note could not be saved. Try again.", () => setNote(""));
  const saveNextStep = () =>
    run("date", () => setNextStepFn(row.jobId, nextStep === "" ? null : nextStep), "That date could not be saved. Try again.");

  const docs = row.documents;
  return (
    <RowCard titleId={titleId} rowId={row.jobId}>
      <HStack gap={3} align="start">
        <StackItem size="fill">
          <VStack gap={1} className="workspace-plain-text">
            <JobLink id={titleId} url={row.job.url}>
              {row.job.title}
            </JobLink>
            <MetaLine>
              {row.job.company}
              {row.job.location ? ` · ${row.job.location}` : ""}
              {` · ${ageLabel(row.job.ageDays)}`}
              {row.nextStepOn ? ` · Next step ${row.nextStepOn}` : ""}
            </MetaLine>
          </VStack>
        </StackItem>
        <HStack gap={2} wrap="wrap" justify="end">
          {row.stage === "closed" && row.closedReason && <Badge label={CLOSED_REASON_LABELS[row.closedReason]} />}
          {row.job.closed && <Badge variant="warning" label="Posting closed" className="workspace-chip" />}
        </HStack>
      </HStack>
      <HStack gap={2} align="center" wrap="wrap">
        {docs.resume && <Badge variant="success" label="Résumé" className="workspace-chip" />}
        {docs.cover && <Badge variant="success" label="Cover letter" className="workspace-chip" />}
        {(docs.resume || docs.cover) && docs.outdated && <Badge variant="warning" label="Outdated" className="workspace-chip" />}
        {!docs.resume && !docs.cover && <Text type="supporting">No documents yet</Text>}
        {showMarker && actionId !== null && <AgentMarker actionId={actionId} onUndone={onActed} />}
      </HStack>
      {row.events.length > 0 && (
        <VStack as="ol" gap={2} className="workspace-history" aria-label="History">
          {row.events.map((event) => (
            <VStack as="li" key={event.id} gap={1}>
              <Text className="workspace-plain-text">{historyText(event)}</Text>
              <Text type="supporting">
                {event.actor === "agent" ? "by agent" : "by you"} · <time dateTime={event.createdAt}>{event.createdAt.slice(0, 10)}</time>
              </Text>
            </VStack>
          ))}
        </VStack>
      )}
      <div className="workspace-tracker-controls">
        <div className="workspace-tracker-group">
          <VStack gap={2}>
            <Selector
              label="Stage"
              options={STAGE_OPTIONS}
              value={stage}
              isDisabled={pending}
              onChange={(value) => setStage(value as Stage)}
            />
            {stage === "closed" && (
              <Selector
                label="Why it closed"
                options={REASON_OPTIONS}
                value={reason}
                isDisabled={pending}
                onChange={(value) => setReason(value as ClosedReason | "")}
              />
            )}
            <HStack gap={2} align="center">
              <ArmedButton variant="secondary" label="Move" isDisabled={moveDisabled} onClick={move} />
              <Announce>{pending ? "Saving" : ""}</Announce>
            </HStack>
          </VStack>
          {failed?.from === "move" && <InlineAlert>{failed.text}</InlineAlert>}
        </div>
        <div className="workspace-tracker-group">
          <VStack gap={2}>
            <TextArea label="Add a note" rows={2} value={note} isDisabled={pending} onChange={setNote} />
            <HStack gap={2}>
              <ArmedButton variant="secondary" label="Add note" isDisabled={pending || note.trim() === ""} onClick={saveNote} />
            </HStack>
          </VStack>
          {failed?.from === "note" && <InlineAlert>{failed.text}</InlineAlert>}
        </div>
        <div className="workspace-tracker-group">
          <VStack gap={2}>
            <DateInput
              label="Next step on"
              format="system_date"
              value={nextStep === "" ? undefined : (nextStep as ISODateString)}
              isDisabled={pending}
              hasClear
              onChange={(value) => setNextStep(value ?? "")}
            />
            <HStack gap={2}>
              <ArmedButton
                variant="secondary"
                label="Save date"
                isDisabled={pending || nextStep === (row.nextStepOn ?? "")}
                onClick={saveNextStep}
              />
            </HStack>
          </VStack>
          {failed?.from === "date" && <InlineAlert>{failed.text}</InlineAlert>}
        </div>
      </div>
    </RowCard>
  );
}
