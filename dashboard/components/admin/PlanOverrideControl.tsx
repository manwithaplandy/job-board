"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@astryxdesign/core/Button";
import { DateInput } from "@astryxdesign/core/DateInput";
import { HStack } from "@astryxdesign/core/HStack";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { setPlanOverrideAction } from "@/app/actions/adminSettings";
import type { AdminActionResult } from "@/app/actions/adminSettings";
import { Announce, StableLabel } from "@/components/rolefit/detailControls";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import type { OnNotice } from "./RowNotices";
import "./admin-layout.css";

const SET = "Set";
const SAVING = "Saving";

const PLAN_OPTIONS = [
  { value: "", label: "No override" },
  { value: "standard", label: "Standard" },
  { value: "pro", label: "Pro" },
];

type ISODateString = NonNullable<ComponentProps<typeof DateInput>["value"]>;

// Per-tenant effective-tier pin (isAdmin-gated /admin/tenants; the action re-gates).
// plan "" = no pin (natural subscription/invite resolution). Set with a plan upserts;
// Set on "No override" clears. Expiry/note only apply alongside a plan, so they are
// hidden (and submitted empty) when clearing. Compact inline editor like AllowanceEditor.
export function PlanOverrideControl({
  userId,
  plan,
  expiresAt,
  note,
  action = setPlanOverrideAction,
  onNotice,
  who,
}: {
  userId: string;
  plan: "" | "standard" | "pro";
  expiresAt: string; // YYYY-MM-DD or ""
  note: string;
  /** The save, replaceable so the harness and tests never reach a real backend. */
  action?: (input: { userId: string; plan: string; expiresAt: string; note: string }) => Promise<AdminActionResult>;
  /** Where a failed save is worded: the table's notice row under this tenant's row. Without it, in this cell. */
  onNotice?: OnNotice;
  /** The tenant (email or short id): part of each field's name, so rows can be told apart by form control. */
  who?: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState<string>(plan);
  const [expiry, setExpiry] = useState(expiresAt);
  const [memo, setMemo] = useState(note);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);
  const inFlight = useRef(false);

  const failureKey = error !== null ? failures : null;
  useEffect(() => {
    if (!onNotice) return;
    onNotice(userId, "override", error !== null && failureKey !== null ? { text: error, key: failureKey } : null);
  }, [onNotice, userId, error, failureKey]);
  useEffect(() => () => onNotice?.(userId, "override", null), [onNotice, userId]);

  const save = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await action({
        userId,
        plan: value,
        expiresAt: value === "" ? "" : expiry,
        note: value === "" ? "" : memo,
      });
      if (!res.ok) { setFailures((n) => n + 1); setError(res.error); }
      else router.refresh();
    } catch {
      setFailures((n) => n + 1);
      setError("Couldn't save the override. Please try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <HStack gap={2} align="end" wrap="wrap" className="admin-inline-editor">
      <Selector
        label={who ? `Plan override for ${who}` : "Plan override"}
        isLabelHidden
        width={150}
        options={PLAN_OPTIONS}
        value={value}
        onChange={(next) => setValue(next ?? "")}
      />
      {value !== "" && (
        <>
          <DateInput
            label={who ? `Override expiry (optional) for ${who}` : "Override expiry (optional)"}
            isLabelHidden
            format="system_date"
            width={190}
            hasClear
            value={expiry === "" ? undefined : (expiry as ISODateString)}
            onChange={(next) => setExpiry(next ?? "")}
          />
          <TextInput
            label={who ? `Override note (optional) for ${who}` : "Override note (optional)"}
            isLabelHidden
            placeholder="note"
            width={180}
            value={memo}
            onChange={(next) => setMemo(next.slice(0, 200))}
          />
        </>
      )}
      {/* The name says which of the row's two Sets this is, and whose; the visible word stays "Set". */}
      <Button variant="secondary" size="sm" label={busy ? SAVING : who ? `${SET} plan override for ${who}` : SET} onClick={save} isLoading={busy}>
        <StableLabel shown={busy ? SAVING : SET} all={[SET, SAVING]} />
      </Button>
      <Announce>{busy ? "Saving override" : ""}</Announce>
      {error && !onNotice && (
        <div className="admin-inline-editor__alert">
          <InlineAlert>{error}</InlineAlert>
        </div>
      )}
    </HStack>
  );
}
