"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Table, pixel, type TablePlugin } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { cancelClassificationJob } from "@/app/actions/classification";
import {
  parseClassificationJob,
  type ClassificationJobRow,
  type ClassificationJobStatus,
} from "@/lib/classificationJobCodec";
import { Announce } from "@/components/rolefit/detailControls";
import { EmptyState } from "@/components/ui/SystemStates";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import "./admin-layout.css";

// Server-seeded monitor for the classification_jobs queue. Polls the admin route
// (GET /api/admin/classification-jobs, cache:"no-store") every 4s ONLY while some
// row is pending/running — the same hasPending gating GenerationToastProvider uses,
// plus a visibilitychange catch-up — so a settled board goes quiet. The poll body is
// total-parsed through the SAME codec the server data layer uses (never `as`-cast).

const POLL_INTERVAL_MS = 4_000;

/** The admin route's job list as raw rows, or null for anything but a well-formed answer. */
async function fetchJobs(): Promise<unknown[] | null> {
  const res = await fetch("/api/admin/classification-jobs", { cache: "no-store" });
  if (!res.ok) return null;
  const body: unknown = await res.json().catch(() => null);
  const raw = typeof body === "object" && body !== null && "jobs" in body ? body.jobs : null;
  return Array.isArray(raw) ? raw : null;
}

const STATUS_VARIANT: Record<ClassificationJobStatus, "neutral" | "info" | "success" | "warning" | "error"> = {
  pending: "neutral",
  running: "info",
  done: "success",
  canceled: "warning",
  error: "error",
};

const MODE_LABEL: Record<ClassificationJobRow["selectionMode"], string> = {
  unclassified: "Unclassified",
  unknown_repass: "Re-pass unknown",
  all: "Everything",
};

const usd = (n: number | null): string => (n == null ? "—" : `$${n.toFixed(2)}`);

const isLive = (status: ClassificationJobStatus): boolean =>
  status === "pending" || status === "running";

// Job errors can be long — legacy rows carry raw OpenRouter reprs of 400 chars —
// and rendering them inline wrecks the Status column. Anything past this budget
// collapses to a one-line headline with the full text behind a disclosure.
const ERROR_SUMMARY_CHARS = 88;

function JobError({ error }: { error: string }) {
  const [open, setOpen] = useState(false);
  if (error.length <= ERROR_SUMMARY_CHARS) {
    return <Text color="secondary">{error}</Text>;
  }
  return (
    <Collapsible
      isOpen={open}
      onOpenChange={setOpen}
      chevronPosition="start"
      trigger={<Text color="secondary">{error.slice(0, ERROR_SUMMARY_CHARS).trimEnd()}…</Text>}
    >
      {open && <pre className="admin-job-error-text">{error}</pre>}
    </Collapsible>
  );
}

type JobTableRow = ClassificationJobRow & Record<string, unknown>;

/** The id of the failure notice of a run's Cancel (the Cancel button points at it). */
const cancelNoticeId = (id: number) => `classification-cancel-failed-${id}`;

/**
 * Puts a failed Cancel's alert on a row of its own right under the run's row, as wide as the table's visible box
 * (not squeezed into the 130px Action cell, where it wrapped a few letters to a line). It is not an expansion: no
 * chevron, no control, only the notice, kept at the left of a table that scrolls sideways.
 */
function useCancelNoticeRow(failed: { id: number; text: string } | null, columnCount: number): TablePlugin<JobTableRow> {
  return useMemo<TablePlugin<JobTableRow>>(
    () => ({
      rowModel: "flat",
      transformBodyRow: (props, item) =>
        failed !== null && item.id === failed.id
          ? {
              ...props,
              afterRow: (
                <>
                  {props.afterRow}
                  <tr key={`cancel-failed-${item.id}`}>
                    <td colSpan={columnCount} className="admin-row-notice">
                      <div className="admin-row-notice__box" id={cancelNoticeId(item.id)}>
                        <InlineAlert>{failed.text}</InlineAlert>
                      </div>
                    </td>
                  </tr>
                </>
              ),
            }
          : props,
    }),
    [failed, columnCount],
  );
}

export function ClassificationJobsPanel({
  initial,
  cancelAction = cancelClassificationJob,
  loadJobs = fetchJobs,
}: {
  initial: ClassificationJobRow[];
  /** The cancel, replaceable so the harness and tests never reach a real backend. */
  cancelAction?: (id: number) => Promise<unknown>;
  /** The poll's read of the queue, replaceable for the same reason. Null: no usable answer this tick. */
  loadJobs?: () => Promise<unknown[] | null>;
}) {
  const router = useRouter();
  const [jobs, setJobs] = useState<ClassificationJobRow[]>(initial);
  const [cancelingId, setCancelingId] = useState<number | null>(null);
  const [cancelFailed, setCancelFailed] = useState<{ id: number; text: string } | null>(null);
  const cancelInFlight = useRef(false);
  const tableBox = useRef<HTMLDivElement>(null);
  // A canceled run's Cancel button goes when the row stops being live; if focus was on it, it falls to <body>.
  // It goes to the table's scroll region (or, where the table fits and has none, the table's own box) instead,
  // so the person stays where they were.
  const refocusTable = useRef(false);
  const inFlight = useRef(false);
  const hadLive = useRef(initial.some((job) => isLive(job.status)));

  // A router.refresh() after a launch hands down a fresh `initial` array — adopt it
  // so a newly enqueued pending row appears (and restarts the poll below). Adopted
  // during render (React's prop-change state-adjustment pattern) rather than in an
  // effect, which would cascade a second commit.
  const [adopted, setAdopted] = useState(initial);
  if (adopted !== initial) {
    setAdopted(initial);
    setJobs(initial);
  }

  const poll = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const raw = await loadJobs();
      if (!raw) return; // transient hiccup / 404 for a de-admined session — retry next tick
      const parsed = raw
        .map(parseClassificationJob)
        .filter((j): j is ClassificationJobRow => j !== null);
      setJobs(parsed);
      const hasLiveNow = parsed.some((job) => isLive(job.status));
      if (hadLive.current && !hasLiveNow) {
        // The launcher count is server-rendered. Refresh it when the monitored run
        // settles; otherwise it keeps showing the pre-run backlog indefinitely and a
        // follow-up job can be launched from a wildly stale target count.
        router.refresh();
      }
      hadLive.current = hasLiveNow;
    } catch {
      // network hiccup — the next tick retries while anything is live
    } finally {
      inFlight.current = false;
    }
  }, [router, loadJobs]);

  const hasLive = useMemo(() => jobs.some((j) => isLive(j.status)), [jobs]);

  // Poll every 4s while a run is live; go quiet otherwise.
  useEffect(() => {
    if (!hasLive) return;
    const t = setInterval(() => void poll(), POLL_INTERVAL_MS);
    return () => clearInterval(t);
  }, [hasLive, poll]);

  // Returning to a backgrounded tab: catch up immediately instead of on the tick.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && hasLive) void poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [hasLive, poll]);

  useLayoutEffect(() => {
    if (!refocusTable.current || cancelingId !== null) return;
    refocusTable.current = false;
    const active = document.activeElement;
    if (!active || active === document.body) {
      const box = tableBox.current;
      (box?.querySelector<HTMLElement>('[tabindex="0"]') ?? box)?.focus();
    }
  }, [jobs, cancelingId]);

  const cancel = async (id: number) => {
    if (cancelInFlight.current) return;
    cancelInFlight.current = true;
    refocusTable.current = true;
    setCancelingId(id);
    setCancelFailed(null);
    try {
      await cancelAction(id);
      await poll(); // reflect the flip immediately rather than waiting for the tick
    } catch {
      setCancelFailed({ id, text: "Couldn't cancel the run. Please try again." });
    } finally {
      cancelInFlight.current = false;
      setCancelingId(null);
    }
  };

  const noticeRow = useCancelNoticeRow(cancelFailed, 8);

  if (jobs.length === 0) {
    return <EmptyState compact title="No classification runs yet." />;
  }

  const columns = [
    { key: "selectionMode", header: "Mode", width: pixel(140), renderCell: (job: JobTableRow) => MODE_LABEL[job.selectionMode] },
    { key: "model", header: "Model", width: pixel(200) },
    { key: "useSerp", header: "SERP", width: pixel(70), renderCell: (job: JobTableRow) => (job.useSerp ? "Yes" : "—") },
    {
      key: "processed",
      header: "Progress",
      width: pixel(140),
      align: "end" as const,
      renderCell: (job: JobTableRow) => (
        <>
          {job.processed.toLocaleString()} / {job.companyCap.toLocaleString()}
          {job.errored > 0 && <Text as="span" color="inherit" className="admin-error-text"> · {job.errored.toLocaleString()} err</Text>}
        </>
      ),
    },
    { key: "estCost", header: "Est $", width: pixel(90), align: "end" as const, renderCell: (job: JobTableRow) => usd(job.estCost) },
    { key: "actualCost", header: "Actual $", width: pixel(100), align: "end" as const, renderCell: (job: JobTableRow) => usd(job.actualCost) },
    {
      key: "status",
      header: "Status",
      width: pixel(220),
      renderCell: (job: JobTableRow) => (
        <VStack gap={1} align="start">
          <Badge variant={STATUS_VARIANT[job.status]} label={job.status} />
          {job.error && <JobError error={job.error} />}
        </VStack>
      ),
    },
    {
      key: "action",
      header: "Action",
      width: pixel(130),
      align: "end" as const,
      renderCell: (job: JobTableRow) =>
        isLive(job.status) ? (
          <Button
            variant="destructive"
            size="sm"
            label={`Cancel`}
            aria-label={`Cancel ${MODE_LABEL[job.selectionMode]} run`}
            aria-describedby={cancelFailed?.id === job.id ? cancelNoticeId(job.id) : undefined}
            isLoading={cancelingId === job.id}
            onClick={() => void cancel(job.id)}
          />
        ) : (
          "—"
        ),
    },
  ];

  return (
    <>
      <Announce>{cancelingId !== null ? "Canceling" : ""}</Announce>
      <div ref={tableBox} tabIndex={-1} className="admin-table-box">
        <Table<JobTableRow>
          aria-label="Classification jobs table, horizontally scrollable"
          density="compact"
          verticalAlign="top"
          idKey="id"
          data={jobs as JobTableRow[]}
          columns={columns}
          plugins={{ cancelNotice: noticeRow }}
        />
      </div>
    </>
  );
}
