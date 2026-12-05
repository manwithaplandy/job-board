"use client";

import { useEffect, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { SegmentedControl } from "@/components/ui/Navigation";
import { Badge } from "@/components/ui/Panel";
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
      <section className="rf-native-section" aria-label="Application workspace">
        <p className="rf-native-empty">{POSTING_GONE}</p>
      </section>
    );
  }
  if (!job) {
    return (
      <section className="rf-native-section" aria-label="Application workspace">
        <Unavailable />
      </section>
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

  return (
    <section className="rf-native-section rf-native-prep" aria-label={`Application workspace for ${job.title}`}>
      <div className="rf-native-prep__head">
        <JobHeadline job={job} review={review} />
        {closed && <p className="rf-native-empty">{POSTING_CLOSED}</p>}
        <div className="rf-native-prep__toolbar">
          <div className="rf-native-prep__tabs">
            <SegmentedControl
              label="Application workspace sections"
              value={activeTab}
              onChange={(v) => onStateChange({ activePrepTab: v as PrepTab })}
              items={[
                { value: "resume", label: "Tailored résumé" },
                { value: "evidence", label: reqs.length > 0 ? `Evidence (${metCount}/${reqs.length})` : "Evidence" },
                { value: "cover", label: "Cover letter" },
                { value: "answers", label: "ATS answers" },
              ]}
            />
          </div>
          <div className="rf-native-actions">
            {!closed && !fields.resume && (
              <Button size="sm" onClick={() => onIntent({ name: "application.prepare", jobId: section.jobId })}>
                Prepare package
              </Button>
            )}
            {!closed && applyHref && (
              <ButtonLink href={applyHref} size="sm" target="_blank" rel="noopener noreferrer">
                {applyLabel(pkg?.ats ?? null)}
              </ButtonLink>
            )}
            {!closed && (
              <Button
                variant={markedApplied ? "primary" : "outline"}
                size="sm"
                onClick={() => {
                  setMarkedAgainst(gathered);
                  const carried = onIntent({ name: "application.set_stage", jobId: section.jobId, stage: "applied" });
                  // Refused, dropped or failed: not marked, whatever the reload after it does.
                  if (carried) void carried.then((ok) => ok || setMarkedAgainst((prev) => (prev === gathered ? null : prev)));
                }}
              >
                {markedApplied ? "Marked applied" : "Mark applied"}
              </Button>
            )}
          </div>
        </div>
      </div>

      {activeTab === "resume" && (
        <div className="rf-native-prep__panel">
          {section.highlights && section.highlights.length > 0 && stale && <p className="rf-native-empty">{EVIDENCE_STALE}</p>}
          {section.highlights && section.highlights.length > 0 && !stale && (
            <div className="rf-native-highlights">
              <p className="rf-native-highlights__title">
                <Icon name="sparkles" size={16} />
                <span>Tailoring highlights</span>
              </p>
              <ul className="rf-native-highlights__list">
                {section.highlights.map((h, i) => (
                  <li key={i}>
                    <strong>{h.section}:</strong> {h.rationale}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {fields.resume ? (
            <div className="rf-block-doc__page">
              <p className="rf-block-doc__name">{fields.resume.name}</p>
              {fields.resume.headline && <p className="rf-block-doc__headline">{fields.resume.headline}</p>}
              {fields.resume.contact && <p className="rf-block-doc__muted">{fields.resume.contact}</p>}
              {fields.resume.summary && <p className="rf-block-doc__text">{fields.resume.summary}</p>}
              {fields.resume.skills.length > 0 && <p className="rf-block-doc__text">{fields.resume.skills.join(" · ")}</p>}
              {fields.resume.experience.map((e, i) => (
                <div key={i} className="rf-block-doc__role">
                  <p className="rf-block-doc__role-title">{`${e.role} · ${e.company}`}</p>
                  {e.dates && <p className="rf-block-doc__muted">{e.dates}</p>}
                  <ul className="rf-block-doc__bullets">
                    {e.bullets.map((b, k) => (
                      <li key={k}>{b}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : (
            <p className="rf-native-empty">{closed ? "No tailored résumé was generated for this role." : "No tailored résumé has been generated for this role yet. Press Prepare package to generate one."}</p>
          )}

          <div className="rf-native-prep__footer">
            <div className="rf-native-actions">
              {resumeText && (
                <>
                  <Button variant="outline" size="sm" onClick={() => void downloadResume()}>
                    <Icon name="download" size={16} />
                    <span>Download PDF</span>
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void copyString("resume", resumeText)}>
                    <Icon name="copy" size={16} />
                    <span>{copiedKey === "resume" ? "Copied" : "Copy text"}</span>
                  </Button>
                </>
              )}
            </div>
            {onSteer && !closed && fields.resume && (
              <div className="rf-native-steer-row">
                <Button
                  variant="outline"
                  size="sm"
                  className="rf-native-steer-chip"
                  onClick={() => onSteer(`Tighten the tailored résumé summary for ${job.company} to be more concise.`)}
                >
                  <Icon name="sparkles" size={16} />
                  <span>Tighten summary</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="rf-native-steer-chip"
                  onClick={() => onSteer(`Lead with my strongest quantified impact and most relevant achievements for ${job.company}.`)}
                >
                  <Icon name="sparkles" size={16} />
                  <span>Lead with top impact</span>
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === "evidence" && (
        <div className="rf-native-prep__panel">
          {section.evidenceRows && section.evidenceRows.length > 0 && stale ? (
            <p className="rf-native-empty">{EVIDENCE_STALE}</p>
          ) : section.evidenceRows && section.evidenceRows.length > 0 ? (
            <ul className="rf-native-evidence-list">
              {section.evidenceRows.map((row, idx) => {
                const req = reqs[row.requirementIndex];
                return (
                  <li key={idx} className={`rf-native-evidence-row ${row.gap ? "rf-native-evidence-row--gap" : ""}`}>
                    <div className="rf-native-evidence-row__head">
                      <span className="rf-native-evidence-row__req">{req?.text ?? `Requirement #${row.requirementIndex + 1}`}</span>
                      <Badge tone={row.gap ? "warning" : "success"}>{row.gap ? "Honest gap" : "Grounded"}</Badge>
                    </div>
                    <p className="rf-native-evidence-row__text">{row.evidence}</p>
                  </li>
                );
              })}
            </ul>
          ) : reqs.length > 0 ? (
            <ul className="rf-native-evidence-list">
              {reqs.map((r, idx) => (
                <li key={idx} className={`rf-native-evidence-row ${r.met ? "" : "rf-native-evidence-row--gap"}`}>
                  <div className="rf-native-evidence-row__head">
                    <span className="rf-native-evidence-row__req">{r.text}</span>
                    <Badge tone={r.met ? "success" : "warning"}>{r.met ? "Met" : "Gap"}</Badge>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rf-native-empty">No requirement breakdown is available for this job yet.</p>
          )}
        </div>
      )}

      {activeTab === "cover" && (
        <div className="rf-native-prep__panel">
          {fields.coverText ? (
            <>
              <div className="rf-block-doc__page">
                <p className="rf-block-doc__text">{fields.coverText}</p>
              </div>
              <div className="rf-native-prep__footer">
                <div className="rf-native-actions">
                  <Button variant="outline" size="sm" onClick={() => void copyString("cover", fields.coverText!)}>
                    <Icon name="copy" size={16} />
                    <span>{copiedKey === "cover" ? "Copied" : "Copy cover letter"}</span>
                  </Button>
                </div>
                {onSteer && !closed && (
                  <div className="rf-native-steer-row">
                    <Button
                      variant="outline"
                      size="sm"
                      className="rf-native-steer-chip"
                      onClick={() => onSteer(`Make the cover letter for ${job.company} shorter and punchier.`)}
                    >
                      <Icon name="sparkles" size={16} />
                      <span>Shorter</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="rf-native-steer-chip"
                      onClick={() => onSteer(`Make the cover letter for ${job.company} more specific to the role requirements.`)}
                    >
                      <Icon name="sparkles" size={16} />
                      <span>More specific</span>
                    </Button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <p className="rf-native-empty">No cover letter draft is stored for this job yet.</p>
          )}
        </div>
      )}

      {activeTab === "answers" && (
        <div className="rf-native-prep__panel">
          {prefilled && prefilled.length > 0 ? (
            <ul className="rf-native-evidence-list">
              {prefilled.map((a, i) => (
                <li key={i} className="rf-native-answer-row">
                  <div className="rf-native-evidence-row__head">
                    <span className="rf-native-evidence-row__req">{a.question}</span>
                    <Button variant="ghost" size="sm" onClick={() => void copyString(`ans-${i}`, a.answer)}>
                      {copiedKey === `ans-${i}` ? "Copied" : "Copy"}
                    </Button>
                  </div>
                  <p className="rf-native-evidence-row__text">{a.answer}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rf-native-empty">No prefilled ATS screening answers are stored for this job yet.</p>
          )}
        </div>
      )}
    </section>
  );
}
