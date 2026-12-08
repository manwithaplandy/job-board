import type { JobRow } from "@/lib/types";
import { Panel } from "@/components/ui/Panel";
import { Icon } from "@/components/ui/Icon";

/** The AI review of one role, read-only: sub-scores, reasoning, red flags and skill gaps. */
export function ReviewPanel({ job }: { job: JobRow }) {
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
    <Panel className="rf-review-panel" style={{ marginTop: "18px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
        <span
          style={{
            fontSize: "10px",
            fontWeight: 800,
            color: "var(--text-on-accent)",
            background: "var(--accent)",
            borderRadius: "6px",
            padding: "3px 8px",
            letterSpacing: ".5px",
          }}
        >
          AI
        </span>
        <div style={{ fontWeight: 800, fontSize: "15px", color: "var(--text-primary)" }}>Review</div>
        <div style={{ flex: 1 }} />
        {job.role_category && (
          <div style={{ fontSize: "11.5px", color: "var(--text-secondary)", fontWeight: 600 }}>
            Auto-categorized ·{" "}
            <span style={{ color: "var(--text-secondary)", fontWeight: 700 }}>{job.role_category}</span>
          </div>
        )}
      </div>

      {/* Sub-score bars */}
      <div style={{ marginTop: "15px" }}>
        {subScores.map((r) =>
          r.value !== null ? (
            <div
              key={r.label}
              style={{ display: "flex", alignItems: "center", gap: "13px", marginTop: "9px" }}
            >
              <div
                style={{
                  width: "128px",
                  fontSize: "12.5px",
                  fontWeight: 600,
                  color: "var(--text-secondary)",
                }}
              >
                {r.label}
              </div>
              <div
                style={{
                  flex: 1,
                  height: "8px",
                  background: "var(--bg-muted)",
                  borderRadius: "5px",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    height: "100%",
                    width: `${r.value}%`,
                    background: "var(--accent)",
                    borderRadius: "5px",
                  }}
                />
              </div>
              <div
                style={{
                  width: "38px",
                  textAlign: "right",
                  fontSize: "12px",
                  fontWeight: 800,
                  color: "var(--accent)",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {r.value}%
              </div>
            </div>
          ) : null,
        )}
      </div>

      {job.reasoning && (
        <p
          style={{
            fontSize: "14px",
            lineHeight: 1.62,
            color: "var(--text-primary)",
            margin: "17px 0 0",
            fontWeight: 500,
          }}
        >
          {job.reasoning}
        </p>
      )}

      {/* Red flags + skill gaps */}
      {(redFlags.length > 0 || skillGaps.length > 0) && (
        <div
          style={{ display: "flex", gap: "24px", marginTop: "18px", flexWrap: "wrap" }}
        >
          {redFlags.length > 0 && (
            <div style={{ flex: 1, minWidth: "230px" }}>
              <div
                style={{
                  fontSize: "12px",
                  fontWeight: 800,
                  color: "var(--danger)",
                  letterSpacing: ".3px",
                  textTransform: "uppercase",
                }}
              >
                Red flags
              </div>
              {redFlags.map((flag) => (
                <div
                  key={flag}
                  style={{
                    display: "flex",
                    gap: "9px",
                    alignItems: "flex-start",
                    marginTop: "8px",
                  }}
                >
                  <span
                    style={{
                      color: "var(--danger)",
                      fontSize: "11px",
                      lineHeight: 1.5,
                      flex: "0 0 auto",
                    }}
                  >
                    <Icon name="warning" size={16} />
                  </span>
                  <span
                    style={{ fontSize: "13px", color: "var(--text-primary)", lineHeight: 1.5, fontWeight: 500 }}
                  >
                    {flag}
                  </span>
                </div>
              ))}
            </div>
          )}
          {skillGaps.length > 0 && (
            <div style={{ flex: 1, minWidth: "230px" }}>
              <div
                style={{
                  fontSize: "12px",
                  fontWeight: 800,
                  color: "var(--warning)",
                  letterSpacing: ".3px",
                  textTransform: "uppercase",
                }}
              >
                Skill gaps
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "7px", marginTop: "10px" }}>
                {skillGaps.map((gap) => (
                  <span
                    key={gap}
                    style={{
                      fontSize: "12px",
                      fontWeight: 700,
                      color: "var(--warning)",
                      background: "var(--warning-bg)",
                      border: "1px solid var(--warning-border)",
                      borderRadius: "7px",
                      padding: "3px 10px",
                    }}
                  >
                    {gap}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
