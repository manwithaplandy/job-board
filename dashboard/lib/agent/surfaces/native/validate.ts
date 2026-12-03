// Runtime gate for Reactive Native surfaces (spec 09 S3.1, S4.1).
// Strict Zod schema + every jobId, requirementIndex, metricRef, and pending proposalId
// verified against ctx.gathered / the user's RLS-scoped database state.
import { z } from "zod";
import type { GatheredData } from "@/lib/agent/gathered";
import { withUserSql } from "@/lib/db";
import { parseOrNull } from "@/lib/zodParse";
import { ReactiveSurfacePayloadSchema, type ReactiveSurfacePayload } from "./schema";

export type NativeSurfaceValidation =
  | { ok: true; payload: ReactiveSurfacePayload }
  | { ok: false; errors: string[] };

const ERRORS_MAX = 20;
const ERROR_CHARS_MAX = 199;

const has = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);

function line(s: string): string {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length <= ERROR_CHARS_MAX ? flat : `${flat.slice(0, ERROR_CHARS_MAX - 1)}…`;
}

async function defaultIsPendingProposal(userId: string, proposalId: string): Promise<boolean> {
  const rows = await withUserSql(userId, (tx) => tx`
    SELECT 1 AS ok FROM search_memo_proposals
    WHERE id = ${proposalId}::uuid AND user_id = ${userId}::uuid AND status = 'pending'`);
  return parseOrNull(z.object({ ok: z.literal(1) }), rows[0]) !== null;
}

export async function validateNativeSurface(
  raw: unknown,
  ctx: {
    userId: string;
    gathered: GatheredData;
    checkProposal?: (userId: string, proposalId: string) => Promise<boolean>;
  },
): Promise<NativeSurfaceValidation> {
  const parsed = ReactiveSurfacePayloadSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues
        .slice(0, ERRORS_MAX)
        .map((i) => line(`${i.path.join(".") || "payload"}: ${i.message}`)),
    };
  }
  const payload = parsed.data;
  const g = ctx.gathered;
  const errors: string[] = [];
  const proposals = new Map<string, string>();

  const checkJob = (id: string, path: string) => {
    if (!has(g.jobs, id)) errors.push(`${path}: job ${id} was not read this turn`);
  };
  const checkMetric = (ref: number | undefined, path: string) => {
    if (ref !== undefined && ref >= g.metrics.length) {
      errors.push(`${path}: no metric ${ref} was read this turn`);
    }
  };

  payload.sections.forEach((s, i) => {
    const at = `sections.${i}`;
    switch (s.type) {
      case "TradeoffMatrix":
        s.jobIds.forEach((id, k) => checkJob(id, `${at}.jobIds.${k}`));
        break;
      case "JobSpotlight":
        checkJob(s.jobId, `${at}.jobId`);
        break;
      case "ApplicationWorkspace": {
        checkJob(s.jobId, `${at}.jobId`);
        if (s.evidenceRows && s.evidenceRows.length > 0) {
          const reqs = has(g.reviews, s.jobId) ? g.reviews[s.jobId].requirements : null;
          if (reqs === null) {
            errors.push(`${at}.jobId: no review of ${s.jobId} was read this turn`);
          } else {
            s.evidenceRows.forEach((r, k) => {
              if (r.requirementIndex >= reqs.length) {
                errors.push(`${at}.evidenceRows.${k}.requirementIndex: the review has no requirement ${r.requirementIndex}`);
              }
            });
          }
        }
        break;
      }
      case "FunnelDiagnostic":
        checkMetric(s.stageMetricRef, `${at}.stageMetricRef`);
        checkMetric(s.trendMetricRef, `${at}.trendMetricRef`);
        checkMetric(s.responseRateMetricRef, `${at}.responseRateMetricRef`);
        break;
      case "MemoProposal":
        proposals.set(s.proposalId, `${at}.proposalId`);
        break;
      case "IntakeForm":
      case "ProfileSummary":
      case "Callout":
        break;
    }
  });

  const checkProposal = ctx.checkProposal ?? defaultIsPendingProposal;
  for (const [id, path] of proposals) {
    if (!(await checkProposal(ctx.userId, id))) {
      errors.push(`${path}: no pending memo proposal ${id}`);
    }
  }

  return errors.length > 0
    ? { ok: false, errors: errors.slice(0, ERRORS_MAX).map(line) }
    : { ok: true, payload };
}
