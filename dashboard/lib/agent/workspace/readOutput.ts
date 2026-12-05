// What a `read_workspace` call returns (spec 10 S7.3; plan Tasks 3.6 and 4.2). One schema for the
// shape: the tool builds its output to it, and the loop reads a stored result's `rev` through it to
// decide whether the history already holds the newest index. Pure: it bundles for a browser.
import { z } from "zod";
import { SlugSchema, WorkspaceElementSchema } from "@/lib/agent/workspace/schema";

/** The most element ids one read_workspace call may name. */
export const READ_WORKSPACE_IDS_MAX = 12;

export const ReadWorkspaceOutputSchema = z.object({
  rev: z.number().int().min(0),
  index: z.string(),
  elements: z
    .array(z.object({ id: SlugSchema, tabId: SlugSchema, element: WorkspaceElementSchema }))
    .max(READ_WORKSPACE_IDS_MAX),
});
export type ReadWorkspaceOutput = z.infer<typeof ReadWorkspaceOutputSchema>;
