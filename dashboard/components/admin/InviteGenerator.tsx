"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@astryxdesign/core/Button";
import { DateInput } from "@astryxdesign/core/DateInput";
import { HStack } from "@astryxdesign/core/HStack";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { createInviteAction } from "@/app/actions/invites";
import { Announce, StableLabel, useFocusReplacement } from "@/components/rolefit/detailControls";
import { useOptionalDate } from "@/components/ui/useOptionalDate";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { CopyButton } from "./CopyButton";
import { useMirroredState } from "./useMirroredState";
import { useNumberField, type NumberRule } from "./useNumberField";
import { NumberSlot } from "./NumberSlot";
import "./admin-layout.css";

const MAX_USES_RULE: NumberRule = { min: 1, max: 1000, integer: true };

const GENERATE = "Generate invite";
const GENERATING = "Generating…";

type CreateInput = { note?: string; maxUses: number; expiresAt: string | null; code?: string };
type CreateResult = { ok: true; code: string } | { ok: false; error: string };

// Admin invite-minting form (rendered inside the isAdmin-gated /admin/invites page;
// the server action re-gates independently). On success it shows the minted code
// with a copy affordance and router.refresh()es so the server-rendered list below
// picks up the new row.

export function InviteGenerator({ action = createInviteAction }: {
  /** The mint, replaceable so the harness and tests never reach a real backend. */
  action?: (input: CreateInput) => Promise<CreateResult>;
}) {
  const router = useRouter();
  const [note, setNote, noteRef] = useMirroredState("");
  const maxUses = useNumberField(1, MAX_USES_RULE);
  const expires = useOptionalDate();
  const [customCode, setCustomCode, customCodeRef] = useMirroredState("");
  const [showCustom, setShowCustom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [minted, setMinted] = useState<string | null>(null);
  const inFlight = useRef(false);
  const { arm, takeFocus } = useFocusReplacement();

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (inFlight.current) return;
    setMinted(null);
    setError(null);
    // Empty, not a number, a fraction or out of range: nothing is minted, the field says what is allowed.
    const uses = maxUses.read();
    if (uses === null) return;
    const expiryDate = expires.read();
    if (expiryDate === null) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const res = await action({
        note: noteRef.current.trim() || undefined,
        maxUses: uses,
        expiresAt: expiryDate || null,
        code: customCodeRef.current.trim() || undefined,
      });
      if (!res.ok) {
        setError(res.error);
      } else {
        setMinted(res.code);
        // Reset the whole form so the next mint starts from defaults rather than
        // silently inheriting the previous expiry / max-uses.
        setNote("");
        setCustomCode("");
        expires.reset();
        maxUses.reset(1);
        router.refresh(); // re-render the server list below with the new code
      }
    } catch {
      // The gate throws (redacted in prod) and network failures land here too.
      setError("Couldn't create the invite. Please try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  // WebKit can still block form submission after clearing a native date,
  // even when validity.valid is true. Let submit validate both fields so
  // an empty expiry is accepted and a partial one gets an inline error.
  return (
    <form noValidate onSubmit={submit}>
      <VStack gap={3} align="start">
        <div className="admin-fields admin-fields--generator">
          <TextInput label="Note" placeholder="Who is this for?" value={note} onChange={(next) => setNote(next.slice(0, 200))} />
          <NumberSlot rule={MAX_USES_RULE}><NumberInput label="Max uses" {...maxUses.inputProps} /></NumberSlot>
          <DateInput
            label="Expires"
            format="system_date"
            hasClear
            {...expires.inputProps}
          />
          <div className="admin-fields__action">
            <Text type="label" aria-hidden="true" className="admin-fields__spacer">&nbsp;</Text>
            <Button type="submit" variant="primary" label={busy ? GENERATING : GENERATE} isLoading={busy}>
              <StableLabel shown={busy ? GENERATING : GENERATE} all={[GENERATE, GENERATING]} />
            </Button>
          </div>
          {/* Under the fields, in the grid's first column: the button's box (an outlined one, as a field's is) and the
              field that takes its place start at the fields' own edge. */}
          <div className="admin-fields__under">
            {showCustom ? (
              <TextInput ref={takeFocus} label="Custom code" placeholder="e.g. TEAM-2026" value={customCode} onChange={setCustomCode} />
            ) : (
              <Button variant="secondary" label="Use a custom code" onClick={() => {
                arm(); // the field replaces this button, so it takes focus
                setShowCustom(true);
              }} />
            )}
          </div>
        </div>

        <Announce>{busy ? "Generating invite" : minted ? "Invite created" : ""}</Announce>
        {error && <InlineAlert>{error}</InlineAlert>}

        {minted && (
          <HStack gap={3} align="center" wrap="wrap">
            <Text weight="semibold" className="admin-code" data-testid="minted-code">{minted}</Text>
            <CopyButton text={minted} />
          </HStack>
        )}
      </VStack>
    </form>
  );
}
