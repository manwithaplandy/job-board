"use client";

import { useRef, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { saveInviteSettingsAction } from "@/app/actions/adminSettings";
import type { AdminActionResult } from "@/app/actions/adminSettings";
import { Announce, StableLabel } from "@/components/rolefit/detailControls";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { useMirroredState } from "./useMirroredState";
import { useNumberField, type NumberRule } from "./useNumberField";
import { NumberSlot } from "./NumberSlot";
import "./admin-layout.css";

const SAVE = "Save settings";
const SAVING = "Saving…";

const ALLOWANCE_RULE: NumberRule = { min: 0, max: 1000, integer: true };

const COMP_PLANS = [
  { value: "standard", label: "Standard" },
  { value: "pro", label: "Pro" },
  { value: "none", label: "None (no comp)" },
];

// Operator knobs for user-sent invites (rendered inside the isAdmin-gated
// /admin/invites page; the action re-gates independently). NOTE: the comp plan
// applies to ALL invited users — Phase-0/FOUNDER invitees included (one shared
// notion of "invited"; spec 2026-07-13).

export function InviteSettings({
  initialCompPlan,
  initialDefaultAllowance,
  action = saveInviteSettingsAction,
}: {
  initialCompPlan: "standard" | "pro" | "none";
  initialDefaultAllowance: number;
  /** The save, replaceable so the harness and tests never reach a real backend. */
  action?: (input: { compPlan: string; defaultAllowance: number }) => Promise<AdminActionResult>;
}) {
  const [compPlan, setCompPlan, compPlanRef] = useMirroredState<string>(initialCompPlan);
  const allowance = useNumberField(initialDefaultAllowance, ALLOWANCE_RULE);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (inFlight.current) return;
    setSaved(false);
    // Empty, not a number, a fraction or out of range: nothing is sent, the field says what is allowed.
    const defaultAllowance = allowance.read();
    if (defaultAllowance === null) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await action({ compPlan: compPlanRef.current, defaultAllowance });
      if (res.ok) setSaved(true);
      else setError(res.error);
    } catch {
      setError("Couldn't save settings. Please try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <VStack gap={3}>
        <div className="admin-fields admin-fields--settings">
          <Selector label="Comped plan for invitees" options={COMP_PLANS} value={compPlan} onChange={(next) => setCompPlan(next ?? "none")} />
          <NumberSlot rule={ALLOWANCE_RULE}><NumberInput label="Default invites/user" {...allowance.inputProps} /></NumberSlot>
          <div className="admin-fields__action">
            <Text type="label" aria-hidden="true" className="admin-fields__spacer">&nbsp;</Text>
            <Button type="submit" variant="primary" label={busy ? SAVING : SAVE} isLoading={busy}>
              <StableLabel shown={busy ? SAVING : SAVE} all={[SAVE, SAVING]} />
            </Button>
          </div>
        </div>
        {/* Always mounted, so "Saving settings" and then "Saved." are announced as they appear. */}
        <Announce>{busy ? "Saving settings" : saved ? "Saved." : ""}</Announce>
        {error && <InlineAlert>{error}</InlineAlert>}
        {/* No live role of its own: the always-mounted Announce above says "Saved." once. */}
        {saved && <Banner status="success" title="Saved." />}
        <Text as="p" color="secondary" type="supporting" className="admin-note">
          The comped plan applies to every invited user (Phase-0 invitees included). Changing the
          default only affects users who haven&apos;t spent an invite yet; per-user overrides live on
          the Tenants page.
        </Text>
      </VStack>
    </form>
  );
}
