"use client";

import { useId, useRef, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { saveAgentSettingsAction } from "@/app/actions/adminSettings";
import type { AdminActionResult } from "@/app/actions/adminSettings";
import type { AgentSettingsInput } from "@/lib/appSettings";
import { Announce, StableLabel } from "@/components/rolefit/detailControls";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { useMirroredState } from "./useMirroredState";
import { useNumberField, type NumberRule } from "./useNumberField";
import { NumberSlot } from "./NumberSlot";
import "./admin-layout.css";

const SAVE = "Save agent settings";
const SAVING = "Saving…";

// Agent kill switches and per-user spend ceilings (rendered inside the isAdmin-gated
// /admin/invites page; the action re-gates independently). Same shape as
// InviteSettings. Switches are On/Off selects. Ceilings are entered in dollars and
// stored in micro-dollars.

const MICROS_PER_DOLLAR = 1_000_000;

/** Dollars from 0 to 1000, to the cent. An empty, unreadable or out-of-range field is refused in the form and never reaches here. */
const CEILING_RULE: NumberRule = { min: 0, max: 1000, integer: false, step: 0.01 };

function dollarsToMicros(dollars: number): number {
  return Math.round(dollars * MICROS_PER_DOLLAR);
}

function microsToDollars(micros: number): number {
  return micros / MICROS_PER_DOLLAR;
}

/** The code view switch (agent_variant3_enabled, spec 12, G8): fixed strings, imported by the tests. */
export const CODE_VIEWS_LABEL = "Code views";
export const CODE_VIEWS_HELP =
  "Lets the assistant build custom interactive views that run in a locked-down frame. Off: none are made, edited or shown.";

const ON_OFF = [
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
];

function Switch({
  label,
  description,
  value,
  onChange,
}: {
  label: string;
  description?: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  // The help line is drawn under the control, not between the label and the control (where Selector draws its own
  // `description`), so the three switches' labels share a line and their controls the next. It is still the
  // control's description.
  const helpId = useId();
  return (
    <VStack gap={1}>
      <Selector
        label={label}
        aria-describedby={description ? helpId : undefined}
        options={ON_OFF}
        value={value ? "on" : "off"}
        onChange={(next) => onChange(next === "on")}
      />
      {description && (
        <Text as="p" id={helpId} type="supporting" color="secondary">
          {description}
        </Text>
      )}
    </VStack>
  );
}

export function AgentSettings({
  initial,
  action = saveAgentSettingsAction,
}: {
  initial: AgentSettingsInput;
  /** The save, replaceable so the harness and tests never reach a real backend. */
  action?: (input: AgentSettingsInput) => Promise<AdminActionResult>;
}) {
  const [enabled, setEnabled, enabledRef] = useMirroredState(initial.agentEnabled);
  const [background, setBackground, backgroundRef] = useMirroredState(initial.agentBackgroundEnabled);
  const [variant3, setVariant3, variant3Ref] = useMirroredState(initial.agentVariant3Enabled);
  const daily = useNumberField(microsToDollars(initial.agentDailyCeilingMicros), CEILING_RULE);
  const monthly = useNumberField(microsToDollars(initial.agentMonthlyCeilingMicros), CEILING_RULE);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (inFlight.current) return;
    setSaved(false);
    // Both fields are checked, so each says what is wrong; nothing is sent unless both are good.
    const dailyDollars = daily.read(false);
    const monthlyDollars = monthly.read(false);
    if (dailyDollars === null || monthlyDollars === null) {
      (dailyDollars === null ? daily : monthly).focus();
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await action({
        agentEnabled: enabledRef.current,
        agentBackgroundEnabled: backgroundRef.current,
        agentVariant3Enabled: variant3Ref.current,
        agentDailyCeilingMicros: dollarsToMicros(dailyDollars),
        agentMonthlyCeilingMicros: dollarsToMicros(monthlyDollars),
      });
      if (res.ok) setSaved(true);
      else setError(res.error);
    } catch {
      setError("Couldn't save agent settings. Please try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <VStack gap={3}>
        <div className="admin-fields admin-fields--agent">
          <Switch label="Agent" value={enabled} onChange={setEnabled} />
          <Switch label="Background runs" value={background} onChange={setBackground} />
          <Switch label={CODE_VIEWS_LABEL} description={CODE_VIEWS_HELP} value={variant3} onChange={setVariant3} />
          <NumberSlot rule={CEILING_RULE}><NumberInput label="Daily ceiling per user ($)" {...daily.inputProps} /></NumberSlot>
          <NumberSlot rule={CEILING_RULE}><NumberInput label="Monthly ceiling per user ($)" {...monthly.inputProps} /></NumberSlot>
          <div className="admin-fields__action">
            <Text type="label" aria-hidden="true" className="admin-fields__spacer">&nbsp;</Text>
            <Button type="submit" variant="primary" label={busy ? SAVING : SAVE} isLoading={busy}>
              <StableLabel shown={busy ? SAVING : SAVE} all={[SAVE, SAVING]} />
            </Button>
          </div>
        </div>
        {/* Always mounted, so "Saving agent settings" and then "Saved." are announced as they appear. */}
        <Announce>{busy ? "Saving agent settings" : saved ? "Saved." : ""}</Announce>
        {error && <InlineAlert>{error}</InlineAlert>}
        {/* No live role of its own: the always-mounted Announce above says "Saved." once. */}
        {saved && <Banner status="success" title="Saved." />}
        <Text as="p" color="secondary" type="supporting" className="admin-note">
          Turning the agent off stops new runs for everyone. Ceilings are per user, in UTC days and
          months; a ceiling of $0 stops all agent spend.
        </Text>
      </VStack>
    </form>
  );
}
