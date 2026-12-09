"use client";

import { useCallback, useMemo, useState, type ComponentProps } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Table, pixel } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { VStack } from "@astryxdesign/core/VStack";
import { EmptyState } from "@/components/ui/SystemStates";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { AllowanceEditor, allowanceNoticeId } from "./AllowanceEditor";
import { useRowNotices, type RowNotice } from "./RowNotices";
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
  // A refused Invites left is worded on a row of its own under the tenant's row (the editor's cell is 280px wide).
  const [refused, setRefused] = useState<Record<string, { text: string; key: number }>>({});
  const onNotice = useCallback((userId: string, notice: { text: string; key: number } | null) => {
    setRefused((prev) => {
      const had = prev[userId];
      if (notice === null) {
        if (!had) return prev;
        const { [userId]: _gone, ...rest } = prev;
        return rest;
      }
      return had && had.text === notice.text && had.key === notice.key ? prev : { ...prev, [userId]: notice };
    });
  }, []);
  const notices = useMemo(
    () =>
      new Map<string, RowNotice>(
        Object.entries(refused).map(([userId, n]) => [userId, { domId: allowanceNoticeId(userId), content: <InlineAlert key={n.key}>{n.text}</InlineAlert> }]),
      ),
    [refused],
  );
  const noticeRows = useRowNotices<TenantTableRow>("userId", notices, 12);
  if (rows.length === 0) return <EmptyState compact title="No tenants yet." />;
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
        <PlanOverrideControl action={overrideAction} userId={t.userId} plan={t.overridePlan} expiresAt={t.overrideExpiresOn} note={t.overrideNote} />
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
        <AllowanceEditor action={allowanceAction} onNotice={onNotice} userId={t.userId} remaining={t.invitesRemaining} defaultAllowance={defaultAllowance} />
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
  return (
    <div className="admin-table-box">
      <Table<TenantTableRow> aria-label="Tenant metrics table, horizontally scrollable" density="compact" verticalAlign="top" idKey="userId" data={rows} columns={columns} plugins={{ refusedNumbers: noticeRows }} />
    </div>
  );
}
