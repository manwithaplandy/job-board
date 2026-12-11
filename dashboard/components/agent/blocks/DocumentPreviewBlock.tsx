"use client";

import { useEffect, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { Announce, StableLabel } from "@/components/rolefit/detailControls";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { badgeVariant } from "../tones";
import type { GatheredData } from "@/lib/agent/gathered";
import type { V1Block } from "@/lib/agent/surfaces/v1/blocks";
import { safeHttpUrl } from "@/lib/rolefit/applyUrl";
import { downloadCoverLetterPdf, downloadResumePdf } from "@/lib/rolefit/documentDownload";
import { composeResumeText } from "@/lib/rolefit/resumeText";
import type { TailoredResume } from "@/lib/rolefit/resumeSchema";
import { packageFields } from "./packageFields";
import { BlockActions, BlockFrame, BlockNote, Unavailable, own } from "./shared";
import type { BlockRows, OnIntent } from "./types";
import { POSTING_CLOSED } from "@/components/agent/native/liveStates";

type DocumentPreview = Extract<V1Block, { type: "DocumentPreview" }>;

const ATS_NAMES: Record<string, string> = {
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  workable: "Workable",
  smartrecruiters: "SmartRecruiters",
  workday: "Workday",
};

/** "Apply on {ATS}" from the job's ats column; an unknown ATS reads as the company site. */
export function applyLabel(ats: string | null): string {
  const name = ats ? ATS_NAMES[ats.toLowerCase()] : undefined;
  return name ? `Apply on ${name}` : "Apply on the company site";
}

const COPY_LABELS = ["Copy", "Copied"] as const;

/** How long the Copy button reads "Copied" before it resets. */
export const COPIED_RESET_MS = 2_000;

/** Stored document text: line breaks kept, long words wrapped. */
function DocText({ children }: { children: string }) {
  return (
    <Text as="p" type="supporting" className="agent-block-text">
      {children}
    </Text>
  );
}

/**
 * The document's page scrolls inside itself past its height, so it is a named region the keyboard can reach and
 * scroll (the way the documents page's text regions are), with the theme's focus ring (blocks-layout.css).
 */
const pageRegion = (label: string) => ({ className: "agent-block-page", role: "region", "aria-label": label, tabIndex: 0 }) as const;

function ResumePreview({ resume, label }: { resume: TailoredResume; label: string }) {
  return (
    <div {...pageRegion(label)}>
      <Text as="p" weight="bold" className="agent-block-wrap">
        {resume.name}
      </Text>
      {resume.headline && (
        <Text as="p" color="secondary" weight="semibold" className="agent-block-wrap">
          {resume.headline}
        </Text>
      )}
      {resume.contact && <BlockNote>{resume.contact}</BlockNote>}
      {resume.summary && <DocText>{resume.summary}</DocText>}
      {resume.skills.length > 0 && <DocText>{resume.skills.join(" · ")}</DocText>}
      {resume.experience.map((e, i) => (
        <VStack key={i} gap={1}>
          <Text as="p" type="supporting" weight="semibold" className="agent-block-wrap">{`${e.role} · ${e.company}`}</Text>
          {e.dates && <BlockNote>{e.dates}</BlockNote>}
          <ul className="agent-block-bullets">
            {e.bullets.map((b, k) => (
              <li key={k}>
                <Text type="supporting" className="agent-block-wrap">{b}</Text>
              </li>
            ))}
          </ul>
        </VStack>
      ))}
      {resume.education.length > 0 && <DocText>{resume.education.join(" · ")}</DocText>}
      {resume.certifications.length > 0 && <DocText>{resume.certifications.join(" · ")}</DocText>}
    </div>
  );
}

/**
 * A generated document (spec 5(c) step 5): the tailored résumé or cover letter from the
 * job's package row, parsed with the package codec and shown as plain text, with fixed
 * controls only: Download PDF, Copy, "Apply on {ATS}" (href from the package's
 * apply_url) and Mark applied (emits application.set_stage). The product never submits.
 */
export function DocumentPreviewBlock({ block, gathered, rows, onIntent }: { block: DocumentPreview; gathered: GatheredData; rows: BlockRows; onIntent: OnIntent }) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (copy !== "copied") return;
    const t = setTimeout(() => setCopy("idle"), COPIED_RESET_MS);
    return () => clearTimeout(t);
  }, [copy]);
  const job = own(gathered.jobs, block.jobId);
  const title = block.doc === "resume" ? "Tailored résumé" : "Cover letter";
  const copyLabel = copy === "copied" ? "Copied" : "Copy";
  if (!job) {
    return (
      <BlockFrame title={title}>
        <Unavailable />
      </BlockFrame>
    );
  }
  const view = rows.packages ? own(rows.packages, block.jobId) : null;
  const fields = packageFields(view);
  const text = block.doc === "resume" ? (fields.resume ? composeResumeText(fields.resume) : null) : fields.coverText;
  const applyHref = view?.applyUrl ? safeHttpUrl(view.applyUrl) : null;

  const download = async () => {
    if (text === null) return;
    if (block.doc === "resume" && fields.resume) await downloadResumePdf(job, fields.resume);
    else await downloadCoverLetterPdf(job, text);
  };
  const copyText = async () => {
    if (text === null) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  };

  return (
    <BlockFrame title={`${title} for ${job.title} at ${job.company}`}>
      {job.closed && (
        <div>
          <Badge variant={badgeVariant("warning")} label={POSTING_CLOSED} />
        </div>
      )}
      {text === null ? (
        <BlockNote>{block.doc === "resume" ? "No tailored résumé for this job yet." : "No cover letter for this job yet."}</BlockNote>
      ) : block.doc === "resume" && fields.resume ? (
        <ResumePreview resume={fields.resume} label={`${title} text`} />
      ) : (
        <div {...pageRegion(`${title} text`)}>
          <DocText>{text}</DocText>
        </div>
      )}
      <BlockActions>
        {text !== null && (
          <>
            <Button variant="secondary" label="Download PDF" onClick={() => void download()} />
            <Button variant="secondary" label={copyLabel} onClick={() => void copyText()}>
              <StableLabel shown={copyLabel} all={COPY_LABELS} />
            </Button>
          </>
        )}
        {!job.closed && applyHref && (
          <Button variant="secondary" label={applyLabel(view?.ats ?? null)} href={applyHref} target="_blank" rel="noopener noreferrer" />
        )}
        {view?.status === "applied" ? (
          <Badge variant={badgeVariant("success")} label="Applied" />
        ) : (
          view &&
          !job.closed && (
            <Button variant="ghost" label="Mark applied" onClick={() => onIntent({ name: "application.set_stage", jobId: block.jobId, stage: "applied" })} />
          )
        )}
      </BlockActions>
      <Announce>{copy === "copied" ? "Copied to the clipboard." : ""}</Announce>
      {copy === "failed" && <InlineAlert>Copying didn&apos;t work here. Select the text instead.</InlineAlert>}
    </BlockFrame>
  );
}
