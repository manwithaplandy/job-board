"use client";

import { createContext } from "react";
import { saveReviewCorrection } from "@/app/actions/corrections";
import { saveCoverLetterEdit, deleteCoverLetterEdit } from "@/app/actions/coverLetterEdits";
import { saveResumeScore } from "@/app/actions/resumeScores";

/**
 * The server actions the detail pane's own forms call: the review correction, the cover-letter
 * edit (save and reset) and the résumé score. The default is the real actions; the public
 * board harness (components/rolefit/DetailHarness.tsx) fills it with stubs that record what
 * they received, so tests/theme/board.spec.ts can type with real keys and read what was sent.
 */
export interface DetailActions {
  saveReviewCorrection: typeof saveReviewCorrection;
  saveCoverLetterEdit: typeof saveCoverLetterEdit;
  deleteCoverLetterEdit: typeof deleteCoverLetterEdit;
  saveResumeScore: typeof saveResumeScore;
}

export const DetailActionsContext = createContext<DetailActions>({
  saveReviewCorrection,
  saveCoverLetterEdit,
  deleteCoverLetterEdit,
  saveResumeScore,
});
