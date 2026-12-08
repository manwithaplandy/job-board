"use client";

import { use, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import type { JobRow } from "@/lib/types";
import { DetailActionsContext } from "./DetailActions";
import { Announce, StableLabel, useFocusReplacement } from "./detailControls";

export interface CoverLetterEditorProps {
  job: JobRow;
  /** Current display text: the live edit when one exists, else the composed original. */
  letterText: string;
  /** True when a current (non-superseded) edit overlays the generated letter. */
  hasEdit: boolean;
  isAuthed: boolean;
  onSaved: (jobId: string, editedText: string) => void;
  onReset: (jobId: string) => void;
}

const SAVING = "Saving…";

/** The save or reset result, in an always-mounted status region so it is announced. */
function StatusLine({ status }: { status: null | { ok: boolean; text: string } }) {
  return (
    <span role="status" aria-live="polite" className="job-detail__tone" data-tone={status ? (status.ok ? "success" : "error") : undefined}>
      {status && <Text type="supporting" weight="semibold" color="inherit">{status.text}</Text>}
    </span>
  );
}

// Plain-text single-window editor for the generated cover letter (spec: we never
// reconstruct the structured TailoredCoverLetter from edited text). Mirrors
// ResumeScorePanel's save/UI conventions: DB-first server action, sync status note.
export function CoverLetterEditor({ job, letterText, hasEdit, isAuthed, onSaved, onReset }: CoverLetterEditorProps) {
  const { saveCoverLetterEdit, deleteCoverLetterEdit } = use(DetailActionsContext);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(letterText);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<null | { ok: boolean; text: string }>(null);
  // "Reset to generated" goes away once the edit is gone: focus moves to "Edit letter".
  const editRef = useRef<HTMLButtonElement | null>(null);
  // Opening moves focus to the letter; Save edit and Cancel back to "Edit letter".
  const { arm: armFocus, takeFocus } = useFocusReplacement();

  if (!isAuthed) return null;

  const onSave = async () => {
    setBusy(true); setStatus(null);
    try {
      const res = await saveCoverLetterEdit(job.id, text, comment.trim() || null);
      setStatus({
        ok: res.langfuseSynced,
        text: res.langfuseSynced ? "Edit saved." : "Saved. LangFuse sync failed — will reconcile.",
      });
      onSaved(job.id, text.trim());
      armFocus();
      setOpen(false);
    } catch {
      setStatus({ ok: false, text: "Save failed — try again." });
    } finally {
      setBusy(false);
    }
  };

  const onResetClick = async () => {
    setBusy(true); setStatus(null);
    try {
      await deleteCoverLetterEdit(job.id);
      editRef.current?.focus();
      onReset(job.id);
      setOpen(false);
    } catch {
      setStatus({ ok: false, text: "Reset failed — try again." });
    } finally {
      setBusy(false);
    }
  };

  // One actions row for both modes, so the status region stays mounted (and its message is
  // announced) when a save closes the editor.
  return (
    <VStack gap={2} className="generation-subsection">
      {open && (
        <>
          <Text weight="bold" type="supporting">Edit cover letter</Text>
          <TextArea
            ref={takeFocus}
            label="Edited cover letter"
            isLabelHidden
            value={text}
            onChange={(v) => setText(v)}
            rows={14}
            htmlMaxLength={20000}
          />
          <TextInput
            label="Edit comment"
            isLabelHidden
            value={comment}
            onChange={(v) => setComment(v)}
            placeholder="Why this edit? (optional — travels with the golden item)"
          />
        </>
      )}
      <HStack gap={2} vAlign="center" wrap="wrap" className="generation-actions">
        {open ? (
          <>
            <Button
              key="save"
              variant="secondary"
              label={busy ? SAVING : "Save edit"}
              onClick={onSave}
              isLoading={busy}
              isDisabled={!busy && !text.trim()}
            >
              <StableLabel shown={busy ? SAVING : "Save edit"} all={[SAVING, "Save edit"]} />
            </Button>
            <Button key="cancel" variant="secondary" label="Cancel" onClick={() => { armFocus(); setOpen(false); setStatus(null); }} />
          </>
        ) : (
          <>
            <Button
              key="edit"
              ref={(el: HTMLButtonElement | null) => { editRef.current = el; takeFocus(el); }}
              variant="secondary"
              size="sm"
              label="Edit letter"
              icon={<Icon icon={Pencil} />}
              onClick={() => { setText(letterText); armFocus(); setOpen(true); }}
            />
            {hasEdit && (
              <Button variant="secondary" size="sm" label="Reset to generated" onClick={onResetClick} isDisabled={busy} />
            )}
          </>
        )}
        <StatusLine status={status} />
        <Announce>{busy ? SAVING : ""}</Announce>
      </HStack>
    </VStack>
  );
}
