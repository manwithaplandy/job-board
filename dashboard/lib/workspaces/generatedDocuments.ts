// The generated résumés and cover letters, one row per job with a prepared package
// (plan Task 1.11's third documents section). Read-only, under RLS. Outdated is the
// board's own test (isResumeStale): the package was generated from an older profile.
// readGeneratedDocument opens one job's documents for the page's View, Download and Copy.
import { z } from "zod";
import { withUserSql } from "@/lib/db";
import { catalogNow } from "@/lib/catalogClock";
import { isResumeStale } from "@/lib/resumeStale";
import { composeCoverLetterText } from "@/lib/rolefit/coverLetterText";
import { parseTailoredCoverLetter, parseTailoredResume } from "@/lib/rolefit/packageCodec";
import type { TailoredResume } from "@/lib/rolefit/resumeSchema";
import { parseOrNull } from "@/lib/zodParse";
import { jobFactsRowSchema, toJobFacts } from "@/lib/workspaces/jobFacts";
import type { JobFacts } from "@/lib/workspaces/types";

export interface GeneratedDocuments {
  job: JobFacts;
  status: "prepared" | "applied";
  resume: boolean;
  cover: boolean;
  outdated: boolean;
  preparedAt: string;
}

const rowSchema = jobFactsRowSchema.extend({
  status: z.enum(["prepared", "applied"]),
  has_resume: z.boolean(),
  has_cover: z.boolean(),
  package_profile_version: z.string().nullable(),
  current_profile_version: z.string().nullable(),
  prepared_at: z.coerce.date(),
});

/** The caller's packages that hold a résumé or a cover letter, most recently prepared first. */
export async function listGeneratedDocuments(userId: string): Promise<GeneratedDocuments[]> {
  const rows = await withUserSql(userId, (tx) => tx`
    SELECT p.status, p.prepared_at,
           COALESCE(jsonb_typeof(p.resume_json) = 'object', false) AS has_resume,
           (COALESCE(jsonb_typeof(p.cover_letter_json) = 'object', false) OR e.edited_text IS NOT NULL) AS has_cover,
           p.profile_version AS package_profile_version, pr.profile_version AS current_profile_version,
           j.id AS j_id, j.title AS j_title, COALESCE(c.display_name, c.name) AS j_company,
           j.location AS j_location, j.remote AS j_remote, j.url AS j_url, j.first_seen_at AS j_first_seen_at,
           (public.lifecycle_source_closed(j.id, j.closed_at)) IS TRUE AS j_closed
    FROM application_packages p
    JOIN jobs j ON j.id = p.job_id
    JOIN companies c ON c.id = j.company_id
    LEFT JOIN profiles pr ON pr.user_id = p.user_id
    LEFT JOIN cover_letter_edits e ON e.user_id = p.user_id AND e.job_id = p.job_id AND e.superseded_at IS NULL
    WHERE p.user_id = ${userId}::uuid
    ORDER BY p.prepared_at DESC, p.job_id`);
  const { now } = await catalogNow();
  const out: GeneratedDocuments[] = [];
  for (const raw of rows) {
    const r = parseOrNull(rowSchema, raw);
    if (!r || Number.isNaN(r.prepared_at.getTime()) || (!r.has_resume && !r.has_cover)) continue;
    const job = toJobFacts(r, now);
    if (!job) continue;
    out.push({
      job,
      status: r.status,
      resume: r.has_resume,
      cover: r.has_cover,
      outdated: isResumeStale({
        hasResume: r.has_resume,
        packageProfileVersion: r.package_profile_version,
        currentProfileVersion: r.current_profile_version,
      }),
      preparedAt: r.prepared_at.toISOString(),
    });
  }
  return out;
}

/** One job's generated documents, ready to show: the parsed résumé and the letter's text. */
export interface GeneratedDocument {
  resume: TailoredResume | null;
  /** The letter as the user will send it: their current edit, else the generated letter. */
  coverText: string | null;
}

const documentRowSchema = z.object({
  resume_json: z.unknown(),
  cover_letter_json: z.unknown(),
  edited_text: z.string().nullable(),
});

/**
 * The caller's résumé and cover letter for one job, or null when they have no package for
 * it. Each jsonb column goes through the package codec, so a malformed document reads as
 * absent (the same rule as the agent's blocks, components/agent/blocks/packageFields.ts).
 */
export async function readGeneratedDocument(userId: string, jobId: string): Promise<GeneratedDocument | null> {
  const rows = await withUserSql(userId, (tx) => tx`
    SELECT p.resume_json, p.cover_letter_json, e.edited_text
    FROM application_packages p
    LEFT JOIN cover_letter_edits e ON e.user_id = p.user_id AND e.job_id = p.job_id AND e.superseded_at IS NULL
    WHERE p.user_id = ${userId}::uuid AND p.job_id = ${jobId}
    LIMIT 1`);
  const r = parseOrNull(documentRowSchema, rows[0]);
  if (!r) return null;
  const cover = parseTailoredCoverLetter(r.cover_letter_json);
  const edited = r.edited_text !== null && r.edited_text.trim() !== "" ? r.edited_text : null;
  return {
    resume: parseTailoredResume(r.resume_json),
    coverText: edited ?? (cover ? composeCoverLetterText(cover) : null),
  };
}
