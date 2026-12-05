// What an `edit_workspace` call returns (spec 10 S7.4, S7.5; plan Tasks 3.5 and 3.6). One schema
// for the shape: the tool builds its output to it and the page reads a stored tool part's output
// through it, as untrusted data. Pure: it bundles for a browser.
import { z } from "zod";
import { SlugSchema } from "@/lib/agent/workspace/schema";
import type { Receipt } from "@/lib/agent/workspace/receipt";

export const EditReceiptSchema = z.object({
  text: z.string().min(1).max(200),
  tabId: SlugSchema.nullable(),
  elementIds: z.array(SlugSchema).max(100),
});

const errors = z.array(z.string()).max(50);

export const EditWorkspaceOutputSchema = z.union([
  z.object({
    outcome: z.enum(["valid", "repaired"]),
    surfaceId: z.uuid(),
    rev: z.number().int().min(1),
    receipt: EditReceiptSchema,
    index: z.string(),
  }),
  z.object({ outcome: z.literal("invalid"), errors, index: z.string() }),
  z.object({ outcome: z.literal("limit"), errors }),
]);
export type EditWorkspaceOutput = z.infer<typeof EditWorkspaceOutputSchema>;

/** The receipt of an accepted edit's output, or null (invalid, limit, or anything that does not parse). */
export function acceptedEditReceipt(output: unknown): Receipt | null {
  const parsed = EditWorkspaceOutputSchema.safeParse(output);
  if (!parsed.success || (parsed.data.outcome !== "valid" && parsed.data.outcome !== "repaired")) return null;
  return parsed.data.receipt;
}
