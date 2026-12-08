"use client";

import { use, useState } from "react";
import { Check, Star, X } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { VStack } from "@astryxdesign/core/VStack";
import type { JobRow } from "@/lib/types";
import type { TailoredResume } from "@/lib/rolefit/resumeSchema";
import { resumeChecks } from "@/lib/rolefit/resumeChecks";
import { resumeOverall } from "@/lib/rolefit/resumeScore";
import { DetailActionsContext } from "./DetailActions";
import { Announce, StableLabel, useFocusReplacement } from "./detailControls";

export interface ResumeScorePanelProps {
  job: JobRow;
  resume: TailoredResume;
  isAuthed: boolean;
}

const DIMS = [1, 2, 3, 4, 5];
const SAVING = "Saving…";

export function ResumeScorePanel({ job, resume, isAuthed }: ResumeScorePanelProps) {
  const { saveResumeScore } = use(DetailActionsContext);
  const [open, setOpen] = useState(false);
  const [grounding, setGrounding] = useState<number | null>(null);
  const [jd, setJd] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [status, setStatus] = useState<null | { ok: boolean; text: string }>(null);
  const [saving, setSaving] = useState(false);
  // Opening moves focus to the first score; Cancel back to "Score résumé".
  const { arm: armFocus, takeFocus } = useFocusReplacement();

  if (!isAuthed) return null;

  // Résumé-only mechanical checks (no ParsedProfile client-side).
  const { checks } = resumeChecks(resume);
  const canSave = grounding !== null && jd !== null && !saving;

  const onSave = async () => {
    if (grounding === null || jd === null) return;
    setSaving(true); setStatus(null);
    try {
      const form = { grounding, jdRelevance: jd, comment: comment.trim() || null };
      const res = await saveResumeScore(job.id, form);
      setStatus({
        ok: res.langfuseSynced,
        text: res.langfuseSynced ? "Score saved." : "Saved. LangFuse sync failed — will reconcile.",
      });
    } catch {
      setStatus({ ok: false, text: "Save failed — try again." });
    } finally {
      setSaving(false);
    }
  };

  // A 1–5 scale: its label and five 44px toggle buttons (the chosen one pressed), grouped
  // under the label so "4" is announced as part of "JD relevance".
  const scale = (value: number | null, set: (n: number) => void, label: string, first = false) => (
    <div className="resume-score-row" role="group" aria-label={label}>
      <Text type="supporting" weight="bold" className="resume-score-row__label">{label}</Text>
      {DIMS.map((n) => (
        <Button key={n} ref={first && n === 1 ? takeFocus : undefined} variant="secondary" size="sm" label={String(n)} aria-pressed={value === n} onClick={() => set(n)} />
      ))}
    </div>
  );

  return (
    <div className="generation-subsection">
      {!open ? (
        <Button ref={takeFocus} variant="secondary" size="sm" label="Score résumé" icon={<Icon icon={Star} />} onClick={() => { armFocus(); setOpen(true); }} />
      ) : (
        <VStack gap={2}>
          <Text weight="bold" type="supporting">Score this résumé (1–5)</Text>

          {/* Mechanical checks guide the human score; each says pass or fail in its icon and words. */}
          <HStack gap={1.5} wrap="wrap">
            {checks.map((c) => (
              <span key={c.id} title={c.detail ?? c.label}>
                <Badge variant={c.pass ? "success" : "error"} icon={<Icon icon={c.pass ? Check : X} size="sm" />} label={c.label} />
              </span>
            ))}
          </HStack>

          {scale(grounding, setGrounding, "Grounding (truthful)", true)}
          {scale(jd, setJd, "JD relevance")}
          {grounding !== null && jd !== null && (
            <Text type="supporting" color="secondary" weight="semibold">
              Overall: {resumeOverall(grounding, jd)} (grounding-weighted 0.7/0.3)
            </Text>
          )}

          <TextArea label="Comment" isLabelHidden value={comment} onChange={(v) => setComment(v)} placeholder="Comment (optional)…" rows={2} />

          <HStack gap={2} vAlign="center" wrap="wrap" className="generation-actions">
            <Button
              variant="secondary"
              label={saving ? SAVING : "Save score"}
              onClick={onSave}
              isLoading={saving}
              isDisabled={!saving && !canSave}
            >
              <StableLabel shown={saving ? SAVING : "Save score"} all={[SAVING, "Save score"]} />
            </Button>
            <Announce>{saving ? SAVING : ""}</Announce>
            <Button variant="secondary" label="Cancel" onClick={() => { armFocus(); setOpen(false); setStatus(null); }} />
            <span role="status" aria-live="polite" className="job-detail__tone" data-tone={status ? (status.ok ? "success" : "error") : undefined}>
              {status && <Text type="supporting" weight="semibold" color="inherit">{status.text}</Text>}
            </span>
          </HStack>
        </VStack>
      )}
    </div>
  );
}
