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
import { useNumberField, type NumberRule } from "./useNumberField";
import "./admin-layout.css";

const SET = "Set";
const SAVING = "Saving";
const RULE: NumberRule = { min: 0, max: 1000, integer: true };

// Per-tenant invites-left editor (isAdmin-gated /admin/tenants; the action re-gates).
// remaining=null means "no allowance row yet" — the tenant would see the default.
// Compact inline editor: an Astryx number field (label hidden, named "Invites left") and a Set
// button, both 44px targets. The failure shows beside the control, under its row.
/** The id of a tenant's refusal notice (the field points at it). */
export const allowanceNoticeId = (userId: string) => `allowance-refused-${userId}`;

export function AllowanceEditor({
  userId,
  remaining,
  defaultAllowance,
  action = setInviteAllowanceAction,
  onNotice,
}: {
  userId: string;
  remaining: number | null;
  defaultAllowance: number;
  /** The save, replaceable so the harness and tests never reach a real backend. */
  action?: (input: { userId: string; remaining: number }) => Promise<AdminActionResult>;
  /**
   * Where the refusal is worded, when the table puts it on a row of its own under this tenant's row (the cell is too
   * narrow for it: it wrapped to five lines and the row jumped). Null: the refusal is cleared. Without it the field
   * shows its message under itself.
   */
  onNotice?: (userId: string, notice: { text: string; key: number } | null) => void;
}) {
  const router = useRouter();
  const field = useNumberField(remaining ?? defaultAllowance, RULE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const inFlight = useRef(false);

  const message = field.message;
  const refusals = field.refusals;
  useEffect(() => {
    if (!onNotice) return;
    onNotice(userId, message ? { text: message.replace(/\u200b/g, ""), key: refusals } : null);
  }, [onNotice, userId, message, refusals]);
  useEffect(() => () => onNotice?.(userId, null), [onNotice, userId]);

  const save = async () => {
    if (inFlight.current) return;
    // Empty, not a number, a fraction or out of range: nothing is sent, the field says what is allowed.
    const next = field.read();
    if (next === null) return;
    inFlight.current = true;
    setBusy(true);
    setError(false);
    try {
      const res = await action({ userId, remaining: next });
      if (!res.ok) setError(true);
      else router.refresh();
    } catch {
      setError(true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <HStack gap={2} align="start" wrap="wrap" className="admin-inline-editor">
      <NumberInput
        label="Invites left"
        isLabelHidden
        width={136}
        {...field.inputProps}
        onEnter={() => void save()}
        aria-describedby={onNotice && field.message ? allowanceNoticeId(userId) : undefined}
        status={field.message ? (onNotice ? { type: "error" } : field.inputProps.status) : error ? { type: "error" } : undefined}
      />
      {remaining === null && (
        <Tooltip content="No allowance row yet — this tenant sees the default">
          <Badge variant="neutral" label="default" />
        </Tooltip>
      )}
      <Button variant="secondary" size="sm" label={busy ? SAVING : SET} onClick={save} isLoading={busy}>
        <StableLabel shown={busy ? SAVING : SET} all={[SET, SAVING]} />
      </Button>
      <Announce>{busy ? "Saving invites left" : ""}</Announce>
      {error && (
        <div className="admin-inline-editor__alert">
          <InlineAlert>Couldn&apos;t save invites left. Please try again.</InlineAlert>
        </div>
      )}
    </HStack>
  );
}
