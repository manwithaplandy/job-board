"use client";

import { useState } from "react";
import { Check, TriangleAlert } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { VStack } from "@astryxdesign/core/VStack";
import { INSTRUCTIONS_MAX_LENGTH } from "@/lib/rolefit/generationInstructions";
import { Announce, StableLabel } from "./detailControls";

export interface GenerationInstructionsProps {
  /** Current instructions text ("" = none). */
  value: string;
  onChange: (v: string) => void;
  /** Labels the placeholder + badge, e.g. "résumé" or "cover letter". */
  kind: string;
  /** Persist the box independently of generating. Absent ⇒ no Save button. */
  onSave?: () => Promise<void>;
  /** Box differs from the persisted saved value ⇒ Save enabled. */
  dirty?: boolean;
  /** Whether the shown artifact reflects the box. "none" ⇒ no badge (idle / no artifact). */
  appliedState?: "none" | "applied" | "pending";
}

const SAVING = "Saving…";

// Per-job "Generation instructions" disclosure (an Astryx Collapsible: its whole header row is
// the 44px trigger). The text rides the NEXT generate/regenerate; Save persists it
// independently (survives reload). The applied note compares the box against the instructions
// the current artifact was generated with. Closed, the box is not rendered at all (a collapsed
// region must be truly hidden, and the typed text lives in the board's state, not the field).
export function GenerationInstructions({
  value,
  onChange,
  kind,
  onSave,
  dirty = false,
  appliedState = "none",
}: GenerationInstructionsProps) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  const handleSave = async () => {
    if (!onSave || saving) return;
    setSaving(true);
    try {
      await onSave();
      setJustSaved(true);
    } catch {
      // The parent surfaces its own error toast; just don't show the "Saved"
      // confirmation and don't let the rejection escape as an unhandled promise.
    } finally {
      setSaving(false);
    }
  };

  const handleChange = (v: string) => {
    if (justSaved) setJustSaved(false); // a fresh edit invalidates the "Saved" confirmation
    onChange(v);
  };

  return (
    <Collapsible
      className="generation-instructions"
      isOpen={open}
      onOpenChange={setOpen}
      chevronPosition="start"
      trigger={
        <HStack as="span" gap={1} vAlign="center">
          <Text weight="semibold" type="supporting">Generation instructions</Text>
          {/* Closed with text in it: a dot after the title, as before. */}
          {!open && value.trim() && <Text weight="bold" color="accent" type="supporting">·</Text>}
        </HStack>
      }
    >
      {open && (
        <VStack gap={2}>
          <TextArea
            label={`Generation instructions for the ${kind}`}
            isLabelHidden
            value={value}
            onChange={(v) => handleChange(v)}
            htmlMaxLength={INSTRUCTIONS_MAX_LENGTH}
            rows={3}
            placeholder={`Optional — what the ${kind} should focus on or avoid. Applies on the next generate.`}
          />
          <HStack gap={3} vAlign="center" wrap="wrap">
            {onSave && (
              <Button
                variant="secondary"
                size="sm"
                label={saving ? SAVING : "Save"}
                onClick={handleSave}
                isLoading={saving}
                isDisabled={!dirty && !saving}
              >
                <StableLabel shown={saving ? SAVING : "Save"} all={[SAVING, "Save"]} />
              </Button>
            )}
            {onSave && <Announce>{saving ? SAVING : ""}</Announce>}
            {/* Always mounted, so "Saved" is announced when it appears. */}
            {onSave && (
              <span role="status" aria-live="polite">
                {justSaved && !dirty && (
                  <HStack as="span" gap={1} vAlign="center" className="job-detail__tone" data-tone="success">
                    <Icon icon={Check} size="sm" />
                    <Text weight="bold" type="supporting" color="inherit">Saved</Text>
                  </HStack>
                )}
              </span>
            )}
            {appliedState === "applied" && (
              <HStack as="span" gap={1} vAlign="center" className="generation-instructions__note">
                <Icon icon={Check} size="sm" color="secondary" />
                <Text type="supporting" color="secondary" weight="semibold">Applied to current {kind}</Text>
              </HStack>
            )}
            {appliedState === "pending" && (
              <HStack as="span" gap={1} vAlign="center" className="generation-instructions__note job-detail__tone" data-tone="warning">
                <Icon icon={TriangleAlert} size="sm" />
                <Text type="supporting" weight="bold" color="inherit">Not yet applied — Regenerate to apply</Text>
              </HStack>
            )}
          </HStack>
        </VStack>
      )}
    </Collapsible>
  );
}
