"use client";

import { useCallback, useMemo, useState, type ComponentProps } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Table, pixel } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { VStack } from "@astryxdesign/core/VStack";
import { EmptyState } from "@/components/ui/SystemStates";
import { useTableFocusInView } from "./keepFocusInView";
import { AllowanceEditor } from "./AllowanceEditor";
import { noticeEntryId, useRowNotices, type NoticeEntry, type NoticeKind, type OnNotice, type RowNotice } from "./RowNotices";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { PlanOverrideControl } from "./PlanOverrideControl";
import "./admin-layout.css";

/** One tenant row, already formatted by the server page (dates as text), so the first paint and the hydrated one agree. */
export type TenantTableRow = {
  userId: string;
  email: string | null;
  planLabel: string;
  /** "Pinned until …" when an override is active, else null. */
  pinned: string | null;
  pinnedNote: string | null;
  comped: boolean;
  overridePlan: "" | "standard" | "pro";
  overrideExpiresOn: string;
  overrideNote: string;
  subStatus: string | null;
  renews: string;
  reviewsToday: number;
  reviews30d: number;
  resumeMonth: number;
  coverMonth: number;
  invitesRemaining: number | null;
  lastRun: string;
  lastRunErrors: number | null;
  activeRequests: number;
  failedRequests: number;
  estCost30d: string;
} & Record<string, unknown>;

const NOTICE_ORDER: NoticeKind[] = ["refusal", "allowance", "override"];

type AllowanceAction = ComponentProps<typeof AllowanceEditor>["action"];
type OverrideAction = ComponentProps<typeof PlanOverrideControl>["action"];

export function TenantsTable({
  rows,
  defaultAllowance,
  allowanceAction,
  overrideAction,
}: {
  rows: TenantTableRow[];
  defaultAllowance: number;
  /** The two saves, replaceable so the harness and tests never reach a real backend. */
  allowanceAction?: AllowanceAction;
  overrideAction?: OverrideAction;
}) {
  const focusInViewProps = useTableFocusInView();
  // Every notice of a tenant's row (a refused Invites left, a failed save of it, a failed plan override) is worded on one row of
  // its own under the tenant's row (the cells are narrow, and the table scrolls sideways), each beginning with the tenant
  // the row already names in its first column: the email, or the short id when there is none.
  const [raised, setRaised] = useState<Record<string, Partial<Record<NoticeKind, NoticeEntry>>>>({});
  const onNotice = useCallback<OnNotice>((userId, kind, entry) => {
    setRaised((prev) => {
      const mine = prev[userId] ?? {};
      const had = mine[kind];
      if (entry === null) {
        if (!had) return prev;
        const { [kind]: _gone, ...rest } = mine;
        if (Object.keys(rest).length === 0) {
          const { [userId]: _row, ...others } = prev;
          return others;
        }
        return { ...prev, [userId]: rest };
      }
      return had && had.text === entry.text && had.key === entry.key ? prev : { ...prev, [userId]: { ...mine, [kind]: entry } };
    });
  }, []);
  const notices = useMemo(
    () =>
      new Map<string, RowNotice>(
        Object.entries(raised).map(([userId, kinds]) => {
          const row = rows.find((r) => r.userId === userId);
          const who = row?.email ?? userId.slice(0, 8);
          return [
            userId,
            {
              domId: `tenant-notices-${userId}`,
              content: (
                <VStack gap={2} align="stretch">
                  {NOTICE_ORDER.flatMap((kind) => {
                    const entry = kinds[kind];
                    if (!entry) return [];
                    // Every entry is the alert itself (a refusal as well as a failed save): announced once when it mounts, and again
                    // when it is a new event (its key changes), in the table's reading order, beginning with the tenant.
                    return [
                      <div key={`${kind}-${entry.key}`} id={noticeEntryId(userId, kind)}>
                        <InlineAlert><span className="admin-notice-who">{who}:</span> {entry.text}</InlineAlert>
                      </div>,
                    ];
                  })}
                </VStack>
              ),
            },
          ] as const;
        }),
      ),
    [raised, rows],
  );
  const columns = [
    {
      key: "email",
      header: "Tenant",
      width: pixel(210),
      renderCell: (t: TenantTableRow) => (
        <VStack gap={0} align="start">
          <Text weight="semibold">{t.email ?? "—"}</Text>
          <Text color="secondary">{t.userId.slice(0, 8)}</Text>
        </VStack>
      ),
    },
    {
      key: "planLabel",
      header: "Plan",
      width: pixel(190),
      renderCell: (t: TenantTableRow) => (
        <VStack gap={1} align="start">
          <Text>{t.planLabel}</Text>
          {t.pinned && (t.pinnedNote ? (
            <Tooltip content={t.pinnedNote}>
              <Badge variant="info" label={t.pinned} />
            </Tooltip>
          ) : (
            <Badge variant="info" label={t.pinned} />
          ))}
          {t.comped && <Badge variant="info" label="Comped" />}
        </VStack>
      ),
    },
    {
      key: "override",
      header: "Override",
      width: pixel(520),
      renderCell: (t: TenantTableRow) => (
        <PlanOverrideControl action={overrideAction} onNotice={onNotice} who={t.email ?? t.userId.slice(0, 8)} userId={t.userId} plan={t.overridePlan} expiresAt={t.overrideExpiresOn} note={t.overrideNote} />
      ),
    },
    {
      key: "subStatus",
      header: "Status",
      width: pixel(110),
      renderCell: (t: TenantTableRow) =>
        t.subStatus ? <Badge variant={t.subStatus === "active" ? "success" : "warning"} label={t.subStatus} /> : "—",
    },
    { key: "renews", header: "Renews", width: pixel(110) },
    { key: "reviewsToday", header: "Rev today", width: pixel(100), align: "end" as const, renderCell: (t: TenantTableRow) => t.reviewsToday.toLocaleString() },
    { key: "reviews30d", header: "Rev 30d", width: pixel(90), align: "end" as const, renderCell: (t: TenantTableRow) => t.reviews30d.toLocaleString() },
    { key: "resumeMonth", header: "Résumé/Cover mo", width: pixel(140), align: "end" as const, renderCell: (t: TenantTableRow) => `${t.resumeMonth} / ${t.coverMonth}` },
    {
      key: "invitesRemaining",
      header: "Invites left",
      width: pixel(280),
      align: "end" as const,
      renderCell: (t: TenantTableRow) => (
        <AllowanceEditor action={allowanceAction} onNotice={onNotice} who={t.email ?? t.userId.slice(0, 8)} userId={t.userId} remaining={t.invitesRemaining} defaultAllowance={defaultAllowance} />
      ),
    },
    { key: "lastRun", header: "Last run", width: pixel(110) },
    {
      key: "lastRunErrors",
      header: "Errors",
      width: pixel(80),
      align: "end" as const,
      renderCell: (t: TenantTableRow) =>
        (t.lastRunErrors ?? 0) > 0 ? <span className="admin-error-text">{t.lastRunErrors}</span> : (t.lastRunErrors ?? "—"),
    },
    {
      key: "activeRequests",
      header: "Req act/fail",
      width: pixel(150),
      align: "end" as const,
      renderCell: (t: TenantTableRow) => (
        <>
          {t.activeRequests}
          {t.failedRequests > 0 && <span className="admin-error-text"> / {t.failedRequests} failed</span>}
        </>
      ),
    },
    {
      key: "estCost30d",
      header: "Est 30d $",
      width: pixel(100),
      align: "end" as const,
      renderCell: (t: TenantTableRow) => <Text weight="semibold">{t.estCost30d}</Text>,
    },
  ];
  // The notice row spans every column, so it is as wide as the table (it must, to stay put as the table scrolls).
  const noticeRows = useRowNotices<TenantTableRow>("userId", notices, columns.length);

  if (rows.length === 0) return <EmptyState compact title="No tenants yet." />;
  return (
    <div className="admin-table-box" {...focusInViewProps}>
      <Table<TenantTableRow> aria-label="Tenant metrics table, horizontally scrollable" density="compact" verticalAlign="top" idKey="userId" data={rows} columns={columns} plugins={{ refusedNumbers: noticeRows }} />
    </div>
  );
}
