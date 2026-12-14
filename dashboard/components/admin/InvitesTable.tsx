"use client";

import { Table, pixel } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { HStack } from "@astryxdesign/core/HStack";
import { EmptyState } from "@/components/ui/SystemStates";
import { useTableFocusInView } from "./keepFocusInView";
import { CopyButton } from "./CopyButton";
import "./admin-layout.css";

/** One invite row, already formatted by the server page (UTC dates as text, expiry decided there). */
export type InviteTableRow = {
  code: string;
  note: string | null;
  createdBy: string;
  sentTo: string | null;
  uses: number;
  maxUses: number;
  exhausted: boolean;
  expires: string;
  expired: boolean;
  created: string;
} & Record<string, unknown>;

export function InvitesTable({ rows }: { rows: InviteTableRow[] }) {
  const focusInViewProps = useTableFocusInView();
  if (rows.length === 0) return <EmptyState compact title="No invite codes yet." />;
  const columns = [
    {
      key: "code",
      header: "Code",
      width: pixel(260),
      renderCell: (inv: InviteTableRow) => (
        <HStack gap={2} align="center" wrap="wrap">
          <Text weight="semibold" className="admin-code">{inv.code}</Text>
          <CopyButton text={inv.code} />
        </HStack>
      ),
    },
    { key: "note", header: "Note", width: pixel(220), renderCell: (inv: InviteTableRow) => inv.note ?? "—" },
    { key: "createdBy", header: "Created by", width: pixel(200) },
    { key: "sentTo", header: "Sent to", width: pixel(200), renderCell: (inv: InviteTableRow) => inv.sentTo ?? "—" },
    {
      key: "uses",
      header: "Uses",
      width: pixel(90),
      align: "end" as const,
      renderCell: (inv: InviteTableRow) => (
        <span className={inv.exhausted ? "admin-error-text" : undefined}>{inv.uses}/{inv.maxUses}</span>
      ),
    },
    {
      key: "expires",
      header: "Expires",
      width: pixel(120),
      renderCell: (inv: InviteTableRow) => <span className={inv.expired ? "admin-error-text" : undefined}>{inv.expires}</span>,
    },
    { key: "created", header: "Created", width: pixel(120) },
  ];
  return (
    <div {...focusInViewProps}>
      <Table<InviteTableRow> aria-label="Invite codes table, horizontally scrollable" density="compact" idKey="code" data={rows} columns={columns} />
    </div>
  );
}
