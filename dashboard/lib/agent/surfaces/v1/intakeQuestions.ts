// The shape of the agent's intake questions: one schema for the ask_user tool's input, the
// IntakeQuestions block and the chat's AskUserCard. Pure (zod only, no database import), so
// the browser can import it; blocks.ts re-exports it for its other importers.
import { z } from "zod";

// The answer intent's question id (lib/agent/actions/intents.ts), so an answer always
// names a question this block asked.
const QUESTION_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

export const QUESTION_KINDS = ["text", "choice", "multi", "locations"] as const;

/** Plain text, 1 to `max` characters, not only whitespace. */
const text = (max: number) =>
  z.string().min(1).max(max).refine((s) => s.trim().length > 0, { message: "must not be blank" });

export const IntakeQuestion = z
  .object({
    id: z.string().regex(QUESTION_ID_RE),
    label: text(120),
    kind: z.enum(QUESTION_KINDS),
    // Options are selected by their text, so two equal options (after trimming) would
    // toggle together: refused, and validateSurface then renders the fallback.
    options: z
      .array(text(60))
      .min(2)
      .max(10)
      .refine((opts) => new Set(opts.map((o) => o.trim())).size === opts.length, { message: "options must be unique" })
      .optional(),
  })
  .strict()
  .refine((q) => (q.kind === "choice" || q.kind === "multi") === (q.options !== undefined), {
    message: "choice and multi questions need options; text and locations take none",
    path: ["options"],
  });

export const IntakeQuestionsShape = {
  questions: z
    .array(IntakeQuestion)
    .min(1)
    .max(6)
    .refine((qs) => new Set(qs.map((q) => q.id)).size === qs.length, { message: "question ids must be unique" }),
};

/** ask_user's input, and the stored part's input the card reads. */
export const AskUserInputSchema = z.object(IntakeQuestionsShape).strict();
