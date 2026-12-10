import { describe, expect, test } from "vitest";
import { toApplicationPackage } from "@/lib/queries";

// toApplicationPackage maps the cover-letter edit and instruction columns; a reader that
// does not join or select them gets null, never undefined.
describe("toApplicationPackage", () => {
  test("missing edit/instruction columns (upsert RETURNING path) map to null", () => {
    const pkg = toApplicationPackage({
      job_id: "j", status: "prepared", resume_json: null, cover_letter_json: null,
      prefilled_answers: null,
      apply_url: null, profile_version: null, prepared_at: new Date(), applied_at: null,
    });
    expect(pkg.coverLetterEditedText).toBeNull();
    expect(pkg.resumeInstructions).toBeNull();
    expect(pkg.coverLetterInstructions).toBeNull();
  });
});
