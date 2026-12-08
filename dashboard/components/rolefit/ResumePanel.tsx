"use client";

import { CircleCheck, Copy, Download, RefreshCw, Sparkles } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import type { JobRow } from "@/lib/types";
import type { TailoredResume } from "@/lib/rolefit/resumeSchema";
import { renderResumePdf } from "@/lib/rolefit/resumePdf";
import { downloadPdf } from "@/lib/rolefit/downloadPdf";
import { composeResumeText } from "@/lib/rolefit/resumeText";
import { ResumeScorePanel } from "@/components/rolefit/ResumeScorePanel";
import { GenerationInstructions } from "./GenerationInstructions";
import { useRef } from "react";
import { Announce, StableLabel, useFocusReplacement, useRefocusWhenSettled } from "./detailControls";

function legacyCopy(text: string) {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    document.execCommand("copy");
    ta.remove();
  } catch {
    // ignore
  }
}

export interface ResumePanelProps {
  job: JobRow;
  isAuthed: boolean;
  /** Retained content stays readable when review prerequisites do not permit generation. */
  allowGeneration?: boolean;
  /** undefined → idle; "busy" | "done" | "error" */
  state: string | undefined;
  data: TailoredResume | undefined;
  error?: string;
  /** True when the shown résumé was generated from an older profile version. */
  stale?: boolean;
  onGenerate: () => void;
  onRegenerate: () => void;
  /** Parent manages copiedId; call this to trigger the copy + label flip */
  onCopy: () => void;
  copyLabel: string;
  usingSample: boolean;
  onOpenProfile: () => void;
  // Per-job generation instructions — rides the NEXT generate/regenerate request.
  instructions: string;
  onInstructionsChange: (v: string) => void;
  // Save the instruction draft (persists independently of generating) + applied-status.
  onSaveInstructions: () => Promise<void>;
  instructionsDirty: boolean;
  instructionsApplied: "none" | "applied" | "pending";
  // Single generation lock for this job (résumé/cover/prepare) + cancel.
  generating?: boolean;
  onCancelGeneration?: () => void;
}

/** A generation panel's title and one-line description. */
export function PanelCopy({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <VStack gap={0.5}>
      <Text weight="bold">{title}</Text>
      {children && <Text type="supporting" color="secondary" weight="medium">{children}</Text>}
    </VStack>
  );
}

/**
 * A copy button whose words flip ("Copy text" ↔ "Copied!", or "Copy" ↔ "Copied!") without moving:
 * it is as wide as the longer words. Its name is what it shows; "Copied!" is also announced from a
 * live region beside it, not inside it.
 */
export function CopyTextButton({ label, idle = "Copy text", onClick, size }: { label: string; idle?: string; onClick: () => void; size?: "sm" | "md" }) {
  return (
    <>
      <Button variant="secondary" size={size} label={label} icon={<Icon icon={Copy} />} onClick={onClick}>
        <StableLabel shown={label} all={[idle, "Copied!"]} />
      </Button>
      <Announce>{label === "Copied!" ? "Copied!" : ""}</Announce>
    </>
  );
}

export function ResumePanel({
  job,
  isAuthed,
  allowGeneration = true,
  state,
  data,
  error,
  stale,
  onGenerate,
  onRegenerate,
  onCopy,
  copyLabel,
  usingSample,
  onOpenProfile,
  instructions,
  onInstructionsChange,
  onSaveInstructions,
  instructionsDirty,
  instructionsApplied,
  generating,
  onCancelGeneration,
}: ResumePanelProps) {
  const isIdle = !state || state === "idle";
  const isBusy = state === "busy";
  const isDone = state === "done";
  const isError = state === "error";
  // A pressed Generate / Regenerate / Retry / Cancel unmounts itself: focus goes to whichever
  // control the panel shows next (Cancel, or the busy row; then Generate, Regenerate or Retry),
  // and when a busy row settles, to the panel's first control.
  const { arm: armFocus, takeFocus } = useFocusReplacement();
  const panelRef = useRef<HTMLDivElement>(null);
  useRefocusWhenSettled(panelRef, isBusy);

  // jsPDF download — shared helper handles the dynamic import + .txt fallback.
  // Layout lives in lib/rolefit/resumePdf so it's shared with the CLI harness.
  const handleDownload = async () => {
    if (!data) return;
    const fname = `Resume - ${job.company_name} - ${job.title}.pdf`.replace(/[\\/:*?"<>|]/g, " ");
    await downloadPdf(fname, (doc) => renderResumePdf(doc, data), composeResumeText(data));
  };

  const instructionsBox = allowGeneration && (
    <GenerationInstructions
      value={instructions}
      onChange={onInstructionsChange}
      kind="résumé"
      onSave={onSaveInstructions}
      dirty={instructionsDirty}
      appliedState={instructionsApplied}
    />
  );

  return (
    <Card ref={panelRef} padding={0} className="generation-panel">
      {/* ── Anon: sign-in prompt ── */}
      {allowGeneration && isAuthed === false && isIdle && (
        <HStack gap={4} vAlign="center" className="generation-row" data-tone="muted">
          <div className="generation-row__copy">
            <PanelCopy title="Tailored résumé">Generate a résumé focused on this exact role, ready to download.</PanelCopy>
          </div>
          <Button variant="secondary" href="/login" label="Sign in to tailor a résumé" />
        </HStack>
      )}

      {/* ── Idle (authed) ── */}
      {allowGeneration && isAuthed !== false && isIdle && (
        <HStack gap={4} vAlign="center" className="generation-row" data-tone="muted">
          <div className="generation-row__copy">
            <PanelCopy title="Tailored résumé">Generate a résumé focused on this exact role, ready to download.</PanelCopy>
            {usingSample && (
              <Text as="p" type="supporting" weight="semibold" className="job-detail__tone" data-tone="warning" color="inherit">
                Using a sample profile — <Link onClick={onOpenProfile} type="inherit">add yours</Link> for a sharper result.
              </Text>
            )}
            {instructionsBox}
          </div>
          <Button ref={takeFocus} variant="secondary" label="Generate résumé" icon={<Icon icon={Sparkles} />} onClick={() => { armFocus(); onGenerate(); }} isDisabled={generating} />
        </HStack>
      )}

      {/* ── Busy ── */}
      {isBusy && (
        <HStack ref={takeFocus} tabIndex={-1} gap={4} vAlign="center" className="generation-row" data-tone="muted">
          <Spinner size="xl" aria-label="Generating" />
          <div className="generation-row__copy">
            <PanelCopy title={`Tailoring your résumé to ${job.company_name}…`}>
              Matching your background against this role&apos;s requirements. Usually about 30 seconds.
            </PanelCopy>
          </div>
          {onCancelGeneration && <Button ref={takeFocus} variant="secondary" size="sm" label="Cancel" onClick={() => { armFocus(); onCancelGeneration(); }} />}
        </HStack>
      )}

      {/* ── Done ── */}
      {isDone && data && (
        <VStack gap={0} className="generation-row generation-done" data-tone="success">
          <HStack gap={2} vAlign="center">
            <Icon icon={CircleCheck} color="success" />
            <Text weight="bold" className="generation-row__copy">Résumé ready — tailored to {job.company_name}</Text>
            {stale && (
              <span className="generation-row__end">
                <Badge variant="warning" label={allowGeneration ? "Outdated — regenerate" : "Older profile version"} />
              </span>
            )}
          </HStack>
          <VStack gap={2} className="generation-artifact">
            <Text weight="bold">{data.name}</Text>
            <Text as="p" type="supporting" color="secondary" className="generation-artifact__summary">{data.summary}</Text>
            <HStack gap={1.5} wrap="wrap">
              {data.skills.map((sk) => <Badge key={sk} variant="highlight" label={sk} />)}
            </HStack>
          </VStack>
          <HStack gap={2} vAlign="center" wrap="wrap" className="generation-actions">
            <Button variant="secondary" label="Download PDF" icon={<Icon icon={Download} />} onClick={handleDownload} />
            <CopyTextButton label={copyLabel} onClick={onCopy} />
            {allowGeneration && (
              <Button ref={takeFocus} variant="secondary" label="Regenerate" icon={<Icon icon={RefreshCw} />} onClick={() => { armFocus(); onRegenerate(); }} isDisabled={generating} />
            )}
          </HStack>
          {instructionsBox}
          {allowGeneration && <ResumeScorePanel job={job} resume={data} isAuthed={isAuthed} />}
        </VStack>
      )}

      {/* ── Error ── */}
      {allowGeneration && isError && (
        <HStack gap={4} vAlign="center" className="generation-row" data-tone="error">
          <div className="generation-row__copy">
            <VStack gap={0.5}>
              <Text weight="bold" color="inherit" className="job-detail__tone" data-tone="error">Generation failed</Text>
              {error && <Text type="supporting" color="secondary" weight="medium">{error}</Text>}
            </VStack>
          </div>
          <Button ref={takeFocus} variant="secondary" label="Retry" onClick={() => { armFocus(); onGenerate(); }} isDisabled={generating} />
        </HStack>
      )}
    </Card>
  );
}

// Re-export for use in RolefitBoard copy handler
export { legacyCopy };
export { composeResumeText } from "@/lib/rolefit/resumeText";
