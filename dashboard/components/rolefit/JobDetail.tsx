"use client";
import { lifecycleLabels } from "@/lib/jobLifecycleState";

import { useState } from "react";
import type { JobReviewDetail, JobRow } from "@/lib/types";
import { fitColor, initialsOf, fmtPay, fmtPosted } from "@/lib/rolefit/fit";
import { displayEnumLabel } from "@/lib/rolefit/taxonomy";
import { applyUrl as normalizeApplyUrl } from "@/lib/rolefit/applyUrl";
import { ReviewPanel } from "./ReviewPanel";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { ErrorState, LoadingState } from "@/components/ui/SystemStates";

// "Apply" link → the job's ATS posting. Opens a new tab; rel guards the opener.
function ApplyButton({ url }: { url: string }) {
  return (
    <ButtonLink
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      variant="primary"
      size="sm"
    >
      Apply
      <Icon name="arrow-right" size={16} />
    </ButtonLink>
  );
}

// Palette from reference getBaseJobs() — same as JobCard
const LOGO_COLORS = [
  "var(--logo-1)", "var(--logo-2)", "var(--logo-3)", "var(--logo-4)", "var(--logo-5)",
  "var(--logo-6)", "var(--logo-7)", "var(--logo-8)", "var(--logo-9)", "var(--logo-10)",
  "var(--logo-11)", "var(--logo-12)", "var(--logo-13)", "var(--logo-14)", "var(--logo-15)", "var(--logo-16)",
];

function logoColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = ((h * 31) + name.charCodeAt(i)) >>> 0;
  return LOGO_COLORS[h % LOGO_COLORS.length];
}

export interface JobDetailProps {
  job: JobRow;
  nowIso: string;
  detailState?: { status: "loading" } | { status: "error" } | { status: "done"; detail: JobReviewDetail } | undefined;
  onRetryDetail?: () => void;
}

export function JobDetail({ job, nowIso, detailState, onRetryDetail }: JobDetailProps) {
  const hasReview = job.fit_score != null;
  const fit = job.fit_score ?? 0;
  const c = fitColor(fit);
  const CIRC = 2 * Math.PI * 34;
  const ringOffset = CIRC * (1 - fit / 100);

  const logoBg = logoColor(job.company_name);
  const initials = initialsOf(job.company_name);
  const payLabel = fmtPay(job);
  const rawArrangement = job.work_arrangement;
  // displayEnumLabel hides the literal "unknown" taxonomy value and Title-Cases the rest,
  // matching JobCard (and the seniority pill below) so the treatments can't drift.
  const arrangement = displayEnumLabel(rawArrangement);
  const seniorityLabel = displayEnumLabel(job.seniority);
  const metaLine = [job.company_name, job.location, arrangement]
    .filter(Boolean)
    .join(" · ");
  const postedText = "Discovered " + fmtPosted(job.first_seen_at, nowIso);

  // Requirements
  const reqs = job.requirements ?? [];

  const benefits = job.benefits ?? [];

  // Apply link + full JD — both arrive on the lazy /api/jobs/[id] fetch, so they
  // pop in a beat after open (like the other detail-only fields). Collapsed by
  // default; toggle resets per job via key={job.id} on this component.
  const applyUrl = normalizeApplyUrl(job.ats, job.url);
  const fullJD = job.description;
  const [showJD, setShowJD] = useState(false);

  return (
    <div className="rf-job-detail" style={{ maxWidth: "880px", margin: "0 auto", padding: "30px 36px 70px" }}>

      {/* ── HEADER ── */}
      <div style={{ display: "flex", gap: "18px", alignItems: "flex-start" }}>
        {/* Logo */}
        <div
          style={{
            flex: "0 0 54px",
            height: "54px",
            borderRadius: "13px",
            background: logoBg,
            color: "var(--text-on-accent)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontWeight: 800,
            fontSize: "20px",
            letterSpacing: ".4px",
          }}
        >
          {initials}
        </div>

        {/* Title + meta */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1
            style={{
              margin: 0,
              fontSize: "24px",
              fontWeight: 800,
              letterSpacing: "-.4px",
              color: "var(--text-primary)",
              lineHeight: 1.15,
            }}
          >
            {job.title}
          </h1>
          <div
            style={{ fontSize: "14px", color: "var(--text-secondary)", marginTop: "5px", fontWeight: 600 }}
          >
            {metaLine}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "7px", marginTop: "13px" }}>
            {job.role_category && (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  fontSize: "11.5px",
                  fontWeight: 700,
                  color: "var(--text-primary)",
                  background: "var(--bg-muted)",
                  border: "1px solid var(--border)",
                  borderRadius: "7px",
                  padding: "4px 10px",
                }}
              >
                {job.role_category}
              </span>
            )}
            {seniorityLabel && (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  fontSize: "11.5px",
                  fontWeight: 700,
                  color: "var(--text-primary)",
                  background: "var(--bg-muted)",
                  border: "1px solid var(--border)",
                  borderRadius: "7px",
                  padding: "4px 10px",
                }}
              >
                {seniorityLabel}
              </span>
            )}
            {job.headcount && (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  fontSize: "11.5px",
                  fontWeight: 700,
                  color: "var(--text-primary)",
                  background: "var(--bg-muted)",
                  border: "1px solid var(--border)",
                  borderRadius: "7px",
                  padding: "4px 10px",
                }}
              >
                {job.headcount} people
              </span>
            )}
            {payLabel && (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  fontSize: "11.5px",
                  fontWeight: 700,
                  color: "var(--text-primary)",
                  background: "var(--bg-muted)",
                  border: "1px solid var(--border)",
                  borderRadius: "7px",
                  padding: "4px 10px",
                }}
              >
                {payLabel}
              </span>
            )}
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                fontSize: "11.5px",
                fontWeight: 700,
                color: "var(--text-secondary)",
                borderRadius: "7px",
                padding: "4px 2px",
              }}
            >
              {postedText}
              {lifecycleLabels(job.lifecycle,nowIso).map(label => <span key={label}> · {label}</span>)}
            </span>
          </div>
        </div>

        {/* Fit ring — only when reviewed */}
        {hasReview && (
          <div
            style={{
              flex: "0 0 auto",
              position: "relative",
              width: "88px",
              height: "88px",
            }}
          >
            <svg data-fit-score-ring="review fit score" width="88" height="88" viewBox="0 0 88 88">
              <circle cx="44" cy="44" r="34" fill="none" stroke="var(--bg-muted)" strokeWidth="9" />
              <circle
                cx="44"
                cy="44"
                r="34"
                fill="none"
                stroke={c.strong}
                strokeWidth="9"
                strokeLinecap="round"
                strokeDasharray={CIRC.toFixed(1)}
                strokeDashoffset={ringOffset.toFixed(1)}
                transform="rotate(-90 44 44)"
              />
            </svg>
            <div
              style={{
                position: "absolute",
                inset: 0,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <div
                style={{
                  fontSize: "23px",
                  fontWeight: 800,
                  color: "var(--text-primary)",
                  lineHeight: 1,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {job.fit_score ?? "—"}
              </div>
              <div
                style={{
                  fontSize: "9px",
                  fontWeight: 700,
                  letterSpacing: "1.2px",
                  color: "var(--text-secondary)",
                  marginTop: "3px",
                }}
              >
                FIT
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── NOT YET REVIEWED branch ── */}
      {!hasReview && (
        <div
          style={{
            marginTop: "24px",
            border: "1px solid var(--border)",
            borderRadius: "16px",
            padding: "24px 20px",
            background: "var(--bg-muted)",
            textAlign: "center",
          }}
        >
          <div style={{ fontSize: "14px", fontWeight: 700, color: "var(--text-secondary)" }}>
            Not yet reviewed
          </div>
          <div
            style={{ fontSize: "13px", color: "var(--text-muted)", marginTop: "6px", fontWeight: 500 }}
          >
            AI analysis for this role is pending.
          </div>
        </div>
      )}

      {/* ── REVIEWED content ── */}
      {hasReview && (
        <>
          <ReviewPanel job={job} />

          {/* ── Requirements ── */}
          {reqs.length > 0 && (
            <div style={{ marginTop: "24px" }}>
              <div
                style={{
                  fontSize: "13px",
                  fontWeight: 800,
                  color: "var(--text-primary)",
                  letterSpacing: "-.2px",
                }}
              >
                What they&apos;re looking for
              </div>
              <div
                style={{ marginTop: "12px", display: "flex", flexDirection: "column", gap: "9px" }}
              >
                {reqs.map((req) => (
                  <div key={req.text} style={{ display: "flex", gap: "11px", alignItems: "center" }}>
                    <span
                      style={{
                        flex: "0 0 auto",
                        width: "21px",
                        height: "21px",
                        borderRadius: "6px",
                        background: req.met ? "var(--success-bg)" : "var(--warning-bg)",
                        color: req.met ? "var(--success)" : "var(--warning)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: "11px",
                        fontWeight: 800,
                      }}
                    >
                      <Icon name={req.met ? "check" : "warning"} size={16} />
                    </span>
                    <span
                      style={{ fontSize: "13.5px", color: "var(--text-primary)", fontWeight: 500 }}
                    >
                      {req.text}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ── Benefits ── */}
          {benefits.length > 0 && (
            <div style={{ marginTop: "24px" }}>
              <div
                style={{
                  fontSize: "13px",
                  fontWeight: 800,
                  color: "var(--text-primary)",
                  letterSpacing: "-.2px",
                }}
              >
                Benefits
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginTop: "12px" }}>
                {benefits.map((b) => (
                  <span
                    key={b}
                    style={{
                      fontSize: "12px",
                      fontWeight: 700,
                      color: "var(--success)",
                      background: "var(--success-bg)",
                      border: "1px solid var(--success-border)",
                      borderRadius: "8px",
                      padding: "5px 11px",
                    }}
                  >
                    {b}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* ── About ── */}
          {job.about && (
            <div
              style={{ marginTop: "24px", borderTop: "1px solid var(--bg-muted)", paddingTop: "20px" }}
            >
              <div
                style={{
                  fontSize: "13px",
                  fontWeight: 800,
                  color: "var(--text-primary)",
                  letterSpacing: "-.2px",
                }}
              >
                About {job.company_name}
              </div>
              <p
                style={{
                  fontSize: "13.5px",
                  lineHeight: 1.6,
                  color: "var(--text-secondary)",
                  margin: "10px 0 0",
                  fontWeight: 500,
                }}
              >
                {job.about}
              </p>
            </div>
          )}
        </>
      )}

      {/* The description and apply link are still loading */}
      {detailState?.status === "loading" && (
        <LoadingState className="rf-job-detail-system-state" label="Loading full job details" />
      )}
      {/* The detail fetch failed */}
      {detailState?.status === "error" && (
        <ErrorState className="rf-job-detail-system-state" title="Couldn’t load full job details" description="The summary is still available. Try loading the full description again."
          action={onRetryDetail && <Button variant="ghost" onClick={onRetryDetail}>Retry</Button>} />
      )}

      {/* Full description and the Apply link */}
      {(fullJD || applyUrl) && (
        <div
          style={{ marginTop: "24px", borderTop: "1px solid var(--bg-muted)", paddingTop: "20px" }}
        >
          {fullJD && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowJD((v) => !v)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "7px",
                  fontWeight: 700,
                  fontSize: "13px",
                  color: "var(--accent)",
                  background: "var(--bg-surface)",
                  border: "1px solid var(--accent-border)",
                  borderRadius: "9px",
                  padding: "8px 16px",
                  cursor: "pointer",
                }}
              >
                {showJD ? "Hide full job description" : "Show full job description"}
                <Icon name={showJD ? "chevron-up" : "chevron-down"} size={16} />
              </Button>
              {showJD && (
                <div
                  style={{
                    whiteSpace: "pre-wrap",
                    fontSize: "13.5px",
                    lineHeight: 1.6,
                    color: "var(--text-secondary)",
                    marginTop: "16px",
                    fontWeight: 500,
                  }}
                >
                  {fullJD}
                </div>
              )}
            </>
          )}
          {applyUrl && (
            <div style={{ marginTop: "18px" }}>
              <ApplyButton url={applyUrl} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
