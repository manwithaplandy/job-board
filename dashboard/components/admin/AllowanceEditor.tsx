"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { setInviteAllowanceAction } from "@/app/actions/adminSettings";
import type { AdminActionResult } from "@/app/actions/adminSettings";
import { Announce, StableLabel } from "@/components/rolefit/detailControls";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { noticeEntryId, type OnNotice } from "./RowNotices";
import { useNumberField, type NumberRule } from "./useNumberField";
import "./admin-layout.css";

const SET = "Set";
const SAVING = "Saving";
const FAILED = "Couldn't save invites left. Please try again.";
const RULE: NumberRule = { min: 0, max: 1000, integer: true };

// Per-tenant invites-left editor (isAdmin-gated /admin/tenants; the action re-gates).
// remaining=null means "no allowance row yet" — the tenant would see the default.
// Compact inline editor: an Astryx number field (label hidden, named "Invites left") and a Set
// button, both 44px targets. The failure shows beside the control, under its row.
export function AllowanceEditor({
  userId,
  remaining,
  defaultAllowance,
  action = setInviteAllowanceAction,
  onNotice,
  who,
}: {
  userId: string;
  remaining: number | null;
  defaultAllowance: number;
  /** The save, replaceable so the harness and tests never reach a real backend. */
  action?: (input: { userId: string; remaining: number }) => Promise<AdminActionResult>;
  /**
   * Where a refusal and a failed save are worded, when the table puts every notice of a row on a row of its own under it
   * (the cell is too narrow: they wrapped to five lines, or ran off the scrolling region). Null clears one. Without it
   * the editor shows them in its own cell.
   */
  onNotice?: OnNotice;
  /** The tenant (email or short id): part of the field's name, so rows can be told apart by form control. */
  who?: string;
}) {
  const router = useRouter();
  const field = useNumberField(remaining ?? defaultAllowance, RULE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [failures, setFailures] = useState(0);
  const inFlight = useRef(false);

  const message = field.message;
  const refusals = field.refusals;
  useEffect(() => {
    if (!onNotice) return;
    onNotice(userId, "refusal", message ? { text: message.replace(/\u200b/g, ""), key: refusals } : null);
  }, [onNotice, userId, message, refusals]);
  const failureKey = error ? failures : null;
  useEffect(() => {
    if (!onNotice) return;
    onNotice(userId, "allowance", failureKey !== null ? { text: FAILED, key: failureKey } : null);
  }, [onNotice, userId, failureKey]);
  useEffect(() => () => { onNotice?.(userId, "refusal", null); onNotice?.(userId, "allowance", null); }, [onNotice, userId]);

  const save = async () => {
    if (inFlight.current) return;
    // A press is a new event: the last failed save is no longer news, whether or not this press is then refused.
    setError(false);
    // Empty, not a number, a fraction or out of range: nothing is sent, the field says what is allowed.
    const next = field.read();
    if (next === null) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const res = await action({ userId, remaining: next });
      if (!res.ok) { setFailures((n) => n + 1); setError(true); }
      else router.refresh();
    } catch {
      setFailures((n) => n + 1);
      setError(true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <HStack gap={2} align="start" wrap="wrap" className="admin-inline-editor">
      <NumberInput
        label={who ? `Invites left for ${who}` : "Invites left"}
        isLabelHidden
        width={136}
        {...field.inputProps}
        onEnter={() => void save()}
        // In the table the refusal is the alert on the tenant's notice row (one announcement, in the table's reading order):
        // the field is invalid and described by that alert, and its own status carries no words (Astryx speaks a status
        // message through a live region of its own, a second announcement, and shows its "Invalid number" when the status has
        // no message at all), so the status holds a zero-width space.
        status={field.message ? (onNotice ? { type: "error" as const, message: "\u200b" } : field.inputProps.status) : error ? { type: "error" } : undefined}
        aria-describedby={onNotice && field.message ? noticeEntryId(userId, "refusal") : undefined}
      />
      {remaining === null && (
        <Tooltip content="No allowance row yet — this tenant sees the default">
          <Badge variant="neutral" label="default" />
        </Tooltip>
      )}
      {/* The name says which of the row's two Sets this is, and whose; the visible word stays "Set". */}
      <Button variant="secondary" size="sm" label={busy ? SAVING : who ? `${SET} invites left for ${who}` : SET} onClick={save} isLoading={busy}>
        <StableLabel shown={busy ? SAVING : SET} all={[SET, SAVING]} />
      </Button>
      <Announce>{busy ? "Saving invites left" : ""}</Announce>
      {error && !onNotice && (
        <div className="admin-inline-editor__alert">
          <InlineAlert>{FAILED}</InlineAlert>
        </div>
      )}
    </HStack>
  );
}
