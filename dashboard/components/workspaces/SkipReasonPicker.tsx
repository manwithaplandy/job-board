"use client";

import { useId, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { ArmedButton } from "@/components/rolefit/detailControls";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { USER_SKIP_REASON_LABELS, USER_SKIP_REASON_ORDER } from "@/lib/workspaces/labels";

const NOTE_MAX = 500;
// Astryx has no prop for the native maxlength; its input takes it as a plain attribute (as FormFields does for
// `required` and `minLength`), so the browser stops typing at the limit as it did before.
const NATIVE_NOTE = { maxLength: NOTE_MAX };

/**
 * Asks why a job is skipped: one tap on one of the eight user reasons sends it, with an
 * optional short note (plan Task 1.5). The reason is stored with the skip and the job
 * is never reviewed again for this user. `autoFocus` puts focus on the note when the
 * picker opens in place of the Skip button that was pressed.
 */
export function SkipReasonPicker({
  onPick,
  onCancel,
  disabled = false,
  autoFocus = false,
}: {
  onPick: (reasonCode: string, reasonText: string | undefined) => void;
  onCancel: () => void;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const id = useId();
  const [note, setNote] = useState("");
  const labelId = `${id}-label`;
  return (
    <VStack gap={3} className="workspace-skip">
      <Text as="p" id={labelId} weight="semibold">
        Why skip this job?
      </Text>
      <TextInput
        label="Note (optional)"
        value={note}
        {...NATIVE_NOTE}
        hasAutoFocus={autoFocus}
        onChange={setNote}
      />
      <HStack gap={2} align="center" wrap="wrap" role="group" aria-labelledby={labelId}>
        {USER_SKIP_REASON_ORDER.map((code) => (
          <ArmedButton
            key={code}
            variant="secondary"
            label={USER_SKIP_REASON_LABELS[code]}
            isDisabled={disabled}
            onClick={() => onPick(code, note.trim() ? note.trim() : undefined)}
          />
        ))}
        <Button variant="ghost" label="Cancel" onClick={onCancel} isDisabled={disabled} />
      </HStack>
    </VStack>
  );
}
