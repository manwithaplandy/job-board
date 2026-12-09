"use client";

import { useMemo, type ReactNode } from "react";
import type { TablePlugin } from "@astryxdesign/core/Table";
import "./admin-layout.css";

/** What a table row's editors report to the table, to be worded on the row's notice row: the kind, and a key that changes with each new event. */
export type NoticeKind = "refusal" | "allowance" | "override";
export type NoticeEntry = { text: string; key: number };
/** The id of one entry of a tenant's notice row (a field that is refused points at it). */
export const noticeEntryId = (userId: string, kind: NoticeKind) => `tenant-notice-${kind}-${userId}`;
export type OnNotice = (userId: string, kind: NoticeKind, entry: NoticeEntry | null) => void;

/** A notice for one row of a table: its element id (the control it is about points at it) and what it says. */
export type RowNotice = { domId: string; content: ReactNode };

/**
 * Puts a row's notice (a failed Cancel, a refused number) on a row of its own right under the row it is about, as
 * wide as the table's visible box (not squeezed into the cell of the control, where it wrapped a few letters to a
 * line). It is not an expansion: no chevron, no control, only the notice, kept at the left of a table that scrolls
 * sideways. The table sits in an `.admin-table-box` (the container the notice measures itself against).
 */
export function useRowNotices<T extends Record<string, unknown>>(idKey: keyof T & string, notices: ReadonlyMap<string, RowNotice>, columnCount: number): TablePlugin<T> {
  return useMemo<TablePlugin<T>>(
    () => ({
      rowModel: "flat",
      transformBodyRow: (props, item) => {
        const id = String(item[idKey]);
        const notice = notices.get(id);
        if (!notice) return props;
        return {
          ...props,
          afterRow: (
            <>
              {props.afterRow}
              <tr key={`row-notice-${id}`}>
                <td colSpan={columnCount} className="admin-row-notice">
                  <div className="admin-row-notice__box" id={notice.domId}>
                    {notice.content}
                  </div>
                </td>
              </tr>
            </>
          ),
        };
      },
    }),
    [idKey, notices, columnCount],
  );
}
