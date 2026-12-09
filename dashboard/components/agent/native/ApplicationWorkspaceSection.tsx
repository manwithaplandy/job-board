"use client";

import { useEffect, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { Check, Copy, Download, Sparkles } from "lucide-react";
import { Announce, StableLabel } from "@/components/rolefit/detailControls";
import { applyLabel, COPIED_RESET_MS } from "@/components/agent/blocks/DocumentPreviewBlock";
import { packageFields } from "@/components/agent/blocks/packageFields";
import { JobHeadline, Unavailable, own } from "@/components/agent/blocks/shared";
import type { BlockRows, OnIntent } from "@/components/agent/blocks/types";
import type { GatheredData } from "@/lib/agent/gathered";
import type { PrepTab, ReactiveSection, ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import { safeHttpUrl } from "@/lib/rolefit/applyUrl";
import { downloadPdf } from "@/lib/rolefit/downloadPdf";
import { renderResumePdf } from "@/lib/rolefit/resumePdf";
import { composeResumeText } from "@/lib/rolefit/resumeText";
import { parsePrefilledAnswers } from "@/lib/rolefit/packageCodec";
import { EVIDENCE_STALE, POSTING_CLOSED, POSTING_GONE } from "./liveStates";
import { NativeEmpty, NativeSection } from "./NativeParts";

/** A steering prompt's button: the agent rewrites the document from it (Tighten summary, Shorter, ...). */
function SteerButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <Button variant="secondary" size="sm" label={label} icon={<Icon icon={Sparkles} size="sm" />} onClick={onClick} />;
}

type ApplicationWorkspace = Extract<ReactiveSection, { type: "ApplicationWorkspace" }>;

const fileSafe = (s: string) => s.replace(/[\\/:*?"<>|]/g, " ");

export function ApplicationWorkspaceSection({
  section,
  gathered,
  rows,
  state,
  onStateChange,
  onIntent,
  onSteer,
}: {
  section: ApplicationWorkspace;
  gathered: GatheredData;
  rows: BlockRows;
  state: ReactiveSurfaceState;
  onStateChange: (patch: Partial<ReactiveSurfaceState>) => void;
  onIntent: OnIntent;
  onSteer?: (text: string) => void;
}) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  // "Marked applied" before the write returns bridges to the next live read only: it holds for the
  // gathered data it was pressed against. A refresh (after the write, a refusal, a failure or an
  // undo) brings new gathered data, and then the package row's status shows.
  const [markedAgainst, setMarkedAgainst] = useState<GatheredData | null>(null);

  useEffect(() => {
    if (!copiedKey) return;
    const t = setTimeout(() => setCopiedKey(null), COPIED_RESET_MS);
    return () => clearTimeout(t);
  }, [copiedKey]);

  const job = own(gathered.jobs, section.jobId);
  const review = own(gathered.reviews, section.jobId);
  // Gone wins over stale: a deleted job whose review changed shows only that it is gone.
  if (rows.missingJobs?.includes(section.jobId)) {
    return (
      <NativeSection label="Application workspace">
        <NativeEmpty>{POSTING_GONE}</NativeEmpty>
      </NativeSection>
    );
  }
  if (!job) {
    return (
      <NativeSection label="Application workspace">
        <Unavailable />
      </NativeSection>
    );
  }
  const closed = job.closed;
  const stale = rows.staleEvidence?.includes(section.jobId) ?? false;

  const activeTab: PrepTab = state.activePrepTab ?? section.defaultTab ?? "resume";
  const pkg = rows.packages ? own(rows.packages, section.jobId) : null;
  const markedApplied = markedAgainst === gathered || pkg?.status === "applied";
  const fields = packageFields(pkg);
  const resumeText = fields.resume ? composeResumeText(fields.resume) : null;
  const applyHref = pkg?.applyUrl ? safeHttpUrl(pkg.applyUrl) : safeHttpUrl(job.url);
  const prefilled = pkg?.prefilledAnswers ? parsePrefilledAnswers(pkg.prefilledAnswers) : null;
  const reqs = review?.requirements ?? [];
  const metCount = reqs.filter((r) => r.met).length;

  const copyString = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
    } catch {
      setCopiedKey(null);
    }
  };

  const downloadResume = async () => {
    if (!fields.resume || !resumeText) return;
    const resume = fields.resume;
    await downloadPdf(fileSafe(`Resume - ${job.company} - ${job.title}.pdf`), (doc) => renderResumePdf(doc, resume), resumeText);
  };

  const copyLabel = (key: string, idle: string) => (copiedKey === key ? "Copied" : idle);
  const tabs: Array<{ value: PrepTab; label: string }> = [
    { value: "resume", label: "Tailored résumé" },
    { value: "evidence", label: reqs.length > 0 ? `Evidence (${metCount}/${reqs.length})` : "Evidence" },
    { value: "cover", label: "Cover letter" },
    { value: "answers", label: "ATS answers" },
  ];
  // The one main fill here is the first step still to take: Prepare package while there is none, else Apply.
  const preparing = !closed && !fields.resume;

  return (
    <NativeSection label={`Application workspace for ${job.title}`}>
      <VStack gap={3}>
        <JobHeadline job={job} review={review} />
        {closed && <NativeEmpty>{POSTING_CLOSED}</NativeEmpty>}
        <HStack gap={2} wrap="wrap" justify="between" vAlign="center">
          <div className="native-prep__tabs">
            <SegmentedControl label="Application workspace sections" value={activeTab} onChange={(v) => onStateChange({ activePrepTab: v as PrepTab })}>
              {tabs.map((t) => (
                <SegmentedControlItem key={t.value} value={t.value} label={t.label} />
              ))}
            </SegmentedControl>
          </div>
          <HStack gap={2} wrap="wrap" vAlign="center">
            {preparing && <Button variant="primary" size="sm" label="Prepare package" onClick={() => onIntent({ name: "application.prepare", jobId: section.jobId })} />}
            {!closed && applyHref && (
              <Button variant={preparing ? "secondary" : "primary"} size="sm" label={applyLabel(pkg?.ats ?? null)} href={applyHref} target="_blank" rel="noopener noreferrer" />
            )}
            {!closed && (
              <Button
                variant="secondary"
                size="sm"
                label={markedApplied ? "Marked applied" : "Mark applied"}
                icon={markedApplied ? <Icon icon={Check} size="sm" /> : undefined}
                onClick={() => {
                  setMarkedAgainst(gathered);
                  const carried = onIntent({ name: "application.set_stage", jobId: section.jobId, stage: "applied" });
                  // Refused, dropped or failed: not marked, whatever the reload after it does.
                  if (carried) void carried.then((ok) => ok || setMarkedAgainst((prev) => (prev === gathered ? null : prev)));
                }}
              >
                <StableLabel shown={markedApplied ? "Marked applied" : "Mark applied"} all={["Mark applied", "Marked applied"]} />
              </Button>
            )}
          </HStack>
        </HStack>
      </VStack>
      {/* A copy is announced once, from outside the button that did it. */}
      <Announce>{copiedKey ? "Copied" : ""}</Announce>

      {activeTab === "resume" && (
        <VStack gap={3}>
          {section.highlights && section.highlights.length > 0 && stale && <NativeEmpty>{EVIDENCE_STALE}</NativeEmpty>}
          {section.highlights && section.highlights.length > 0 && !stale && (
            <div className="native-soft-panel">
              <HStack as="p" gap={2} vAlign="center">
                <Icon icon={Sparkles} size="sm" color="accent" />
                <Text type="supporting" weight="bold" color="accent">
                  Tailoring highlights
                </Text>
              </HStack>
              <ul className="native-soft-panel__list">
                {section.highlights.map((h, i) => (
                  <li key={i}>
                    <Text type="supporting" className="native-plain-text">
                      <strong>{h.section}:</strong> {h.rationale}
                    </Text>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {fields.resume ? (
            <div className="native-doc">
              <Text as="p" weight="bold">{fields.resume.name}</Text>
              {fields.resume.headline && <Text as="p" weight="semibold" color="secondary">{fields.resume.headline}</Text>}
              {fields.resume.contact && <Text as="p" type="supporting" color="secondary">{fields.resume.contact}</Text>}
              {fields.resume.summary && <Text as="p" type="supporting">{fields.resume.summary}</Text>}
              {fields.resume.skills.length > 0 && <Text as="p" type="supporting">{fields.resume.skills.join(" · ")}</Text>}
              {fields.resume.experience.map((e, i) => (
                <VStack key={i} gap={1}>
                  <Text as="p" type="supporting" weight="semibold">{`${e.role} · ${e.company}`}</Text>
                  {e.dates && <Text as="p" type="supporting" color="secondary">{e.dates}</Text>}
                  <ul className="native-doc__bullets">
                    {e.bullets.map((b, k) => (
                      <li key={k}>
                        <Text type="supporting">{b}</Text>
                      </li>
                    ))}
                  </ul>
                </VStack>
              ))}
            </div>
          ) : (
            <NativeEmpty>{closed ? "No tailored résumé was generated for this role." : "No tailored résumé has been generated for this role yet. Press Prepare package to generate one."}</NativeEmpty>
          )}

          <HStack gap={2} wrap="wrap" justify="between" vAlign="center">
            {resumeText && (
              <HStack gap={2} wrap="wrap" vAlign="center">
                <Button variant="secondary" size="sm" label="Download PDF" icon={<Icon icon={Download} size="sm" />} onClick={() => void downloadResume()} />
                <Button variant="secondary" size="sm" label={copyLabel("resume", "Copy text")} icon={<Icon icon={Copy} size="sm" />} onClick={() => void copyString("resume", resumeText)}>
                  <StableLabel shown={copyLabel("resume", "Copy text")} all={["Copy text", "Copied"]} />
                </Button>
              </HStack>
            )}
            {onSteer && !closed && fields.resume && (
              <HStack gap={2} wrap="wrap">
                <SteerButton label="Tighten summary" onClick={() => onSteer(`Tighten the tailored résumé summary for ${job.company} to be more concise.`)} />
                <SteerButton label="Lead with top impact" onClick={() => onSteer(`Lead with my strongest quantified impact and most relevant achievements for ${job.company}.`)} />
              </HStack>
            )}
          </HStack>
        </VStack>
      )}

      {activeTab === "evidence" && (
        <VStack gap={3}>
          {section.evidenceRows && section.evidenceRows.length > 0 && stale ? (
            <NativeEmpty>{EVIDENCE_STALE}</NativeEmpty>
          ) : section.evidenceRows && section.evidenceRows.length > 0 ? (
            <ul className="native-evidence-list">
              {section.evidenceRows.map((row, idx) => {
                const req = reqs[row.requirementIndex];
                return (
                  <li key={idx} className="native-evidence-row" data-tone={row.gap ? "gap" : "met"}>
                    <HStack gap={2} wrap="wrap" justify="between" vAlign="center">
                      <Text weight="semibold" className="native-plain-text">{req?.text ?? `Requirement #${row.requirementIndex + 1}`}</Text>
                      <Badge variant={row.gap ? "warning" : "success"} label={row.gap ? "Honest gap" : "Grounded"} />
                    </HStack>
                    <Text as="p" type="supporting" color="secondary" className="native-plain-text">{row.evidence}</Text>
                  </li>
                );
              })}
            </ul>
          ) : reqs.length > 0 ? (
            <ul className="native-evidence-list">
              {reqs.map((r, idx) => (
                <li key={idx} className="native-evidence-row" data-tone={r.met ? "met" : "gap"}>
                  <HStack gap={2} wrap="wrap" justify="between" vAlign="center">
                    <Text weight="semibold" className="native-plain-text">{r.text}</Text>
                    <Badge variant={r.met ? "success" : "warning"} label={r.met ? "Met" : "Gap"} />
                  </HStack>
                </li>
              ))}
            </ul>
          ) : (
            <NativeEmpty>No requirement breakdown is available for this job yet.</NativeEmpty>
          )}
        </VStack>
      )}

      {activeTab === "cover" && (
        <VStack gap={3}>
          {fields.coverText ? (
            <>
              <div className="native-doc">
                <Text as="p" type="supporting">{fields.coverText}</Text>
              </div>
              <HStack gap={2} wrap="wrap" justify="between" vAlign="center">
                <Button
                  variant="secondary"
                  size="sm"
                  label={copyLabel("cover", "Copy cover letter")}
                  icon={<Icon icon={Copy} size="sm" />}
                  onClick={() => void copyString("cover", fields.coverText!)}
                >
                  <StableLabel shown={copyLabel("cover", "Copy cover letter")} all={["Copy cover letter", "Copied"]} />
                </Button>
                {onSteer && !closed && (
                  <HStack gap={2} wrap="wrap">
                    <SteerButton label="Shorter" onClick={() => onSteer(`Make the cover letter for ${job.company} shorter and punchier.`)} />
                    <SteerButton label="More specific" onClick={() => onSteer(`Make the cover letter for ${job.company} more specific to the role requirements.`)} />
                  </HStack>
                )}
              </HStack>
            </>
          ) : (
            <NativeEmpty>No cover letter draft is stored for this job yet.</NativeEmpty>
          )}
        </VStack>
      )}

      {activeTab === "answers" && (
        <VStack gap={3}>
          {prefilled && prefilled.length > 0 ? (
            <ul className="native-evidence-list">
              {prefilled.map((a, i) => (
                <li key={i} className="native-evidence-row" data-tone="answer">
                  <HStack gap={2} wrap="wrap" justify="between" vAlign="center">
                    <Text weight="semibold" className="native-plain-text">{a.question}</Text>
                    <Button variant="ghost" size="sm" label={copyLabel(`ans-${i}`, "Copy")} onClick={() => void copyString(`ans-${i}`, a.answer)}>
                      <StableLabel shown={copyLabel(`ans-${i}`, "Copy")} all={["Copy", "Copied"]} />
                    </Button>
                  </HStack>
                  <Text as="p" type="supporting" color="secondary" className="native-plain-text">{a.answer}</Text>
                </li>
              ))}
            </ul>
          ) : (
            <NativeEmpty>No prefilled ATS screening answers are stored for this job yet.</NativeEmpty>
          )}
        </VStack>
      )}
    </NativeSection>
  );
}
