"use client";

import { useRef, useState } from "react";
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
import { useMirroredState } from "./useMirroredState";
import "./admin-layout.css";

const SET = "Set";
const SAVING = "Saving";

// Per-tenant invites-left editor (isAdmin-gated /admin/tenants; the action re-gates).
// remaining=null means "no allowance row yet" — the tenant would see the default.
// Compact inline editor: an Astryx number field (label hidden, named "Invites left") and a Set
// button, both 44px targets. The failure shows beside the control, under its row.
export function AllowanceEditor({
  userId,
  remaining,
  defaultAllowance,
  action = setInviteAllowanceAction,
}: {
  userId: string;
  remaining: number | null;
  defaultAllowance: number;
  /** The save, replaceable so the harness and tests never reach a real backend. */
  action?: (input: { userId: string; remaining: number }) => Promise<AdminActionResult>;
}) {
  const router = useRouter();
  const [value, setValue, valueRef] = useMirroredState<number | null>(remaining ?? defaultAllowance);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const inFlight = useRef(false);

  const save = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(false);
    try {
      // A field emptied (null) is refused by the action as NaN, never saved as 0.
      const res = await action({ userId, remaining: valueRef.current === null ? Number.NaN : valueRef.current });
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
    <HStack gap={2} align="end" wrap="wrap" className="admin-inline-editor">
      <NumberInput
        label="Invites left"
        isLabelHidden
        isIntegerOnly
        min={0}
        max={1000}
        width={96}
        value={value}
        onChange={setValue}
        onEnter={() => void save()}
        status={error ? { type: "error" } : undefined}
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
