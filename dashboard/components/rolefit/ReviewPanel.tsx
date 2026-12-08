"use client";

import { use, useEffect, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import type { JobRow } from "@/lib/types";
import type { CorrectionForm } from "@/lib/rolefit/correction";
import { DetailActionsContext } from "./DetailActions";
import { Announce, StableLabel, useFocusReplacement } from "./detailControls";
import {
  VERDICTS, EXPERIENCE_MATCH, INDUSTRIES, SUBCATEGORIES_BY_INDUSTRY,
  ROLE_CATEGORIES, SENIORITY, WORK_ARRANGEMENT, CONFIDENCE, taxonomyLabel,
} from "@/lib/rolefit/taxonomy";

const SAVING = "Saving…";

function initialForm(job: JobRow): CorrectionForm {
  return {
    verdict: job.verdict ?? null,
    experienceMatch: job.experience_match ?? null,
    industry: job.industry ?? null,
    industrySubcategory: job.industry_subcategory ?? null,
    confidence: job.confidence ?? null,
    roleCategory: job.role_category ?? null,
    seniority: job.seniority ?? null,
    workArrangement: job.work_arrangement ?? null,
    skillsScore: job.skills_score ?? null,
    experienceScore: job.experience_score ?? null,
    compScore: job.comp_score ?? null,
    reasoning: job.reasoning ?? null,
    about: job.about ?? null,
    payMin: job.pay_min ?? null,
    payMax: job.pay_max ?? null,
    payCurrency: job.pay_currency ?? null,
    payPeriod: job.pay_period ?? null,
    headcount: job.headcount ?? null,
    redFlags: job.red_flags ?? [],
    skillGaps: job.skill_gaps ?? [],
    benefits: job.benefits ?? [],
    requirements: job.requirements ?? [],
    note: job.note ?? null,
  };
}

export function ReviewPanel({
  job,
  isAuthed,
  onCorrected,
  onEditingChange,
}: {
  job: JobRow;
  isAuthed: boolean;
  onCorrected?: (jobId: string, form: CorrectionForm) => void;
  // Notifies the board when the inline editor opens/closes so it can suppress global
  // keyboard nav — nav would remount this pane and silently drop the unsaved correction.
  onEditingChange?: (editing: boolean) => void;
}) {
  const { saveReviewCorrection } = use(DetailActionsContext);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<CorrectionForm>(() => initialForm(job));
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // A score field that refused its text is redrawn from the form's value (see `num`): a new key
  // per redraw, and whether it should keep focus (Enter) or not (it was left).
  const [scoreNotice, setScoreNotice] = useState<string | null>(null);
  const [scoreRedraw, setScoreRedraw] = useState<Record<string, { n: number; focus: boolean }>>({});
  // The score field that should keep focus when it is redrawn (Enter in it, or focus moving to its
  // own clear button).
  const keepFocusIn = useRef<string | null>(null);
  // Opening the form moves focus to its first field; closing it (Save, Cancel) back to the
  // button that opens it. Each pressed control unmounts itself.
  const { arm: armFocus, takeFocus } = useFocusReplacement();
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (toastTimerRef.current) clearTimeout(toastTimerRef.current); }, []);
  // Mirror `editing` up to the board, and — critically — reset it to false on unmount so a
  // mouse-driven job change (which remounts this panel while editing) can't leave the board
  // stuck suppressing nav forever.
  useEffect(() => {
    onEditingChange?.(editing);
    return () => {
      if (editing) onEditingChange?.(false);
    };
  }, [editing, onEditingChange]);

  function set<K extends keyof CorrectionForm>(k: K, v: CorrectionForm[K]) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  function announce(msg: string) {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
  }

  async function onSave() {
    setSaving(true);
    try {
      const res = await saveReviewCorrection(job.id, form);
      announce(res.langfuseSynced ? "Saved." : "Saved. LangFuse sync failed — will reconcile.");
      armFocus();
      setEditing(false);
      onCorrected?.(job.id, form);
    } catch (e) {
      console.error(e);
      announce(`Save failed: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  // A taxonomy select: "—" (no value, saved as null) then each option by its label; the
  // token is what is saved.
  const sel = (label: string, k: keyof CorrectionForm, opts: readonly string[], first = false) => (
    <Selector
      ref={first ? takeFocus : undefined}
      label={label}
      value={(form[k] as string | null) ?? ""}
      onChange={(v) => set(k, (v || null) as CorrectionForm[typeof k])}
      options={[{ value: "", label: "—" }, ...opts.map((o) => ({ value: o, label: taxonomyLabel(o) }))]}
    />
  );

  // A 0–100 score: committed when the field is left or Enter is pressed (Astryx clamps a number
  // outside 0–100 to the nearer end as it commits); cleared, it saves null. Text that is not a
  // number is refused when it is committed: the field goes back to the last value it held and the
  // refusal is announced, so the field always shows what Save will post.
  const num = (label: string, k: "skillsScore" | "experienceScore" | "compScore") => {
    const redraw = scoreRedraw[k];
    return (
      <div
        key={`${k}:${redraw?.n ?? 0}`}
        // Where focus is headed when the field is left: inside it (its clear button), the redrawn
        // field takes focus back; elsewhere, it stays where it went.
        onKeyDownCapture={(e) => { if (e.key === "Enter") keepFocusIn.current = k; }}
        onBlurCapture={(e) => {
          keepFocusIn.current = e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget) ? k : null;
        }}
      >
        <NumberInput
          label={label}
          description="0–100"
          value={form[k]}
          onChange={(v) => { setScoreNotice(null); set(k, v); }}
          entryErrorBehavior="blur-or-enter"
          onEntryErrorChange={(error) => {
            if (!error) return;
            const keepFocus = keepFocusIn.current === k;
            keepFocusIn.current = null;
            setScoreRedraw((all) => ({ ...all, [k]: { n: (all[k]?.n ?? 0) + 1, focus: keepFocus } }));
            setScoreNotice(`${label} must be a number from 0 to 100.`);
          }}
          hasAutoFocus={redraw?.focus ?? false}
          min={0}
          max={100}
          hasClear
          width={140}
        />
      </div>
    );
  };

  // Sub-score bars
  const subScores: { label: string; value: number | null }[] = [
    { label: "Skills match", value: job.skills_score },
    { label: "Experience level", value: job.experience_score },
    { label: "Comp & seniority", value: job.comp_score },
  ];

  // Red flags / skill gaps
  const redFlags = job.red_flags ?? [];
  const skillGaps = job.skill_gaps ?? [];

  return (
    <Card className="generation-panel">
      <VStack gap={4}>
        <HStack gap={3} vAlign="center" wrap="wrap">
          <Badge variant="highlight" label="AI" />
          <Text weight="bold">Review</Text>
          {job.role_category && (
            <Text type="supporting" color="secondary" weight="semibold" className="generation-row__end">
              Auto-categorized · <Text type="inherit" weight="bold">{job.role_category}</Text>
            </Text>
          )}
        </HStack>

        {isAuthed && (
          <VStack gap={2}>
            {!editing ? (
              <HStack>
                <Button ref={takeFocus} variant="secondary" label={job.corrected ? "Edit correction" : "Correct job details"} onClick={() => { setForm(initialForm(job)); setScoreRedraw({}); setScoreNotice(null); armFocus(); setEditing(true); }} />
              </HStack>
            ) : (
              <Card padding={4}>
                <VStack gap={4}>
                  <Grid columns={{ minWidth: 180, repeat: "fill" }} gap={3}>
                    {sel("Verdict", "verdict", VERDICTS, true)}
                    {sel("Experience match", "experienceMatch", EXPERIENCE_MATCH)}
                    {sel("Confidence", "confidence", CONFIDENCE)}
                    {sel("Role category", "roleCategory", ROLE_CATEGORIES)}
                    {sel("Seniority", "seniority", SENIORITY)}
                    {sel("Work arrangement", "workArrangement", WORK_ARRANGEMENT)}
                    {sel("Industry", "industry", INDUSTRIES)}
                    {sel("Subcategory", "industrySubcategory",
                      form.industry ? (SUBCATEGORIES_BY_INDUSTRY[form.industry] ?? []) : [])}
                  </Grid>
                  <HStack gap={3} wrap="wrap">
                    {num("Skills", "skillsScore")}
                    {num("Experience", "experienceScore")}
                    {num("Comp", "compScore")}
                  </HStack>
                  <TextArea label="Reasoning" value={form.reasoning ?? ""} rows={3} onChange={(v) => set("reasoning", v || null)} />
                  <TextInput label="Note (why corrected)" value={form.note ?? ""} onChange={(v) => set("note", v || null)} />
                  <HStack gap={3} wrap="wrap">
                    <Button variant="secondary" label={saving ? SAVING : "Save correction"} onClick={onSave} isLoading={saving}>
                      <StableLabel shown={saving ? SAVING : "Save correction"} all={[SAVING, "Save correction"]} />
                    </Button>
                    <Announce>{saving ? SAVING : ""}</Announce>
                    <Button variant="secondary" label="Cancel" onClick={() => { armFocus(); setEditing(false); }} isDisabled={saving} />
                  </HStack>
                </VStack>
              </Card>
            )}
            {/* Live region is ALWAYS mounted (empty when idle) so a screen reader observes it
                before its content changes — a region added to the DOM together with its content
                is not reliably announced (mirrors the board toasts). Only the text toggles. */}
            <div role="status" aria-live="polite">
              {toast && <Text type="supporting" color="secondary">{toast}</Text>}
            </div>
            {/* A refused score's message has a region of its own, outside the form, so a Save
                pressed straight from that field neither replaces it ("Saved.") nor takes it away
                with the closing form before it is read. It clears on the next valid score or
                when the form is opened again. */}
            <div role="status" aria-live="polite" className="job-detail__tone" data-tone="warning">
              {scoreNotice && <Text type="supporting" weight="semibold" color="inherit">{scoreNotice}</Text>}
            </div>
          </VStack>
        )}

        {/* Sub-score bars: each a progress bar named by its label, with its percentage beside it. */}
        <VStack gap={2}>
          {subScores.map((r) =>
            r.value !== null ? (
              <HStack key={r.label} gap={3} vAlign="center">
                <Text type="supporting" color="secondary" weight="semibold" className="job-detail__subscore-label" aria-hidden="true">{r.label}</Text>
                <div className="job-detail__subscore-bar">
                  <ProgressBar label={r.label} isLabelHidden value={r.value} />
                </div>
                <Text type="supporting" weight="bold" className="job-detail__subscore-value" aria-hidden="true">{r.value}%</Text>
              </HStack>
            ) : null,
          )}
        </VStack>

        {job.reasoning && <Text as="p" type="large">{job.reasoning}</Text>}

        {/* Red flags (error tone) + skill gaps (warning tone), each under its own words. */}
        {(redFlags.length > 0 || skillGaps.length > 0) && (
          <HStack gap={6} wrap="wrap" className="job-detail__flags">
            {redFlags.length > 0 && (
              <VStack gap={2}>
                <Text type="supporting" weight="bold" color="inherit" className="job-detail__tone job-detail__caps" data-tone="error">Red flags</Text>
                {redFlags.map((flag) => (
                  <HStack key={flag} gap={2} vAlign="start">
                    <span className="job-detail__tone" data-tone="error"><Icon icon={TriangleAlert} size="sm" /></span>
                    <Text type="supporting">{flag}</Text>
                  </HStack>
                ))}
              </VStack>
            )}
            {skillGaps.length > 0 && (
              <VStack gap={2}>
                <Text type="supporting" weight="bold" color="inherit" className="job-detail__tone job-detail__caps" data-tone="warning">Skill gaps</Text>
                <HStack gap={1.5} wrap="wrap">
                  {skillGaps.map((gap) => <Badge key={gap} variant="warning" label={gap} />)}
                </HStack>
              </VStack>
            )}
          </HStack>
        )}
      </VStack>
    </Card>
  );
}
