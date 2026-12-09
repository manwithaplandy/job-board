"use client";

import { useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { saveAgentSettingsAction } from "@/app/actions/adminSettings";
import type { AdminActionResult } from "@/app/actions/adminSettings";
import type { AgentSettingsInput } from "@/lib/appSettings";
import { Announce, StableLabel } from "@/components/rolefit/detailControls";
import { Alert } from "@/components/ui/SystemStates";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { useMirroredState } from "./useMirroredState";
import "./admin-layout.css";

const SAVE = "Save agent settings";
const SAVING = "Saving…";

// Agent kill switches and per-user spend ceilings (rendered inside the isAdmin-gated
// /admin/invites page; the action re-gates independently). Same shape as
// InviteSettings. Switches are On/Off selects. Ceilings are entered in dollars and
// stored in micro-dollars.

const MICROS_PER_DOLLAR = 1_000_000;

/** An emptied field (null) becomes NaN, which the action refuses (never a silent $0). */
function dollarsToMicros(dollars: number | null): number {
  if (dollars === null) return Number.NaN;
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
  return (
    <Selector
      label={label}
      description={description}
      options={ON_OFF}
      value={value ? "on" : "off"}
      onChange={(next) => onChange(next === "on")}
    />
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
  const [daily, setDaily, dailyRef] = useMirroredState<number | null>(microsToDollars(initial.agentDailyCeilingMicros));
  const [monthly, setMonthly, monthlyRef] = useMirroredState<number | null>(microsToDollars(initial.agentMonthlyCeilingMicros));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setSaved(false);
    setError(null);
    try {
      const res = await action({
        agentEnabled: enabledRef.current,
        agentBackgroundEnabled: backgroundRef.current,
        agentVariant3Enabled: variant3Ref.current,
        agentDailyCeilingMicros: dollarsToMicros(dailyRef.current),
        agentMonthlyCeilingMicros: dollarsToMicros(monthlyRef.current),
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
        <div className="admin-fields">
          <Switch label="Agent" value={enabled} onChange={setEnabled} />
          <Switch label="Background runs" value={background} onChange={setBackground} />
          <Switch label={CODE_VIEWS_LABEL} description={CODE_VIEWS_HELP} value={variant3} onChange={setVariant3} />
          <NumberInput label="Daily ceiling per user ($)" min={0} max={1000} step={0.01} value={daily} onChange={setDaily} />
          <NumberInput label="Monthly ceiling per user ($)" min={0} max={1000} step={0.01} value={monthly} onChange={setMonthly} />
          <div className="admin-fields__action">
            <Button type="submit" variant="primary" label={busy ? SAVING : SAVE} isLoading={busy}>
              <StableLabel shown={busy ? SAVING : SAVE} all={[SAVE, SAVING]} />
            </Button>
          </div>
        </div>
        {/* Always mounted, so "Saving agent settings" and then "Saved." are announced as they appear. */}
        <Announce>{busy ? "Saving agent settings" : saved ? "Saved." : ""}</Announce>
        {error && <InlineAlert>{error}</InlineAlert>}
        {saved && <Alert tone="success">Saved.</Alert>}
        <Text as="p" color="secondary" type="supporting">
          Turning the agent off stops new runs for everyone. Ceilings are per user, in UTC days and
          months; a ceiling of $0 stops all agent spend.
        </Text>
      </VStack>
    </form>
  );
}
