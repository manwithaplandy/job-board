// What a `read_workspace` call returns (spec 10 S7.3; plan Tasks 3.6 and 4.2). One schema for the
// shape: the tool builds its output to it, and the loop reads a stored result's `rev` through it to
// decide whether the history already holds the newest index. Pure: it bundles for a browser.
import { z } from "zod";
import { SlugSchema, WorkspaceElementSchema } from "@/lib/agent/workspace/schema";

/** The most element ids one read_workspace call may name. */
export const READ_WORKSPACE_IDS_MAX = 12;

/** The most code view documents one read_workspace call returns (each is up to 60,000 bytes). */
export const READ_WORKSPACE_DOCUMENTS_MAX = 2;

/** The most code view documents read_workspace returns in one turn, over all its calls. */
export const READ_WORKSPACE_DOCUMENTS_PER_RUN = 4;

/** Why a document past READ_WORKSPACE_DOCUMENTS_PER_RUN was left out. */
export const READ_WORKSPACE_RUN_BUDGET_REASON = `This turn's document budget (${READ_WORKSPACE_DOCUMENTS_PER_RUN} code view documents) is used up: work from the documents already read.`;

/** Why a document past READ_WORKSPACE_DOCUMENTS_MAX was left out. */
export const READ_WORKSPACE_DOCUMENTS_CAP_REASON = `Only ${READ_WORKSPACE_DOCUMENTS_MAX} code view documents are returned per call: ask again for fewer element ids.`;

/** Why a document that holds the untrusted block's own closing tag was left out. */
export const READ_WORKSPACE_CLOSING_TAG_REASON =
  "This document contains the text </code_view>, so it cannot be read or edited in place. To change this view, remove the element and add a new code view.";

// html: the document inside an untrusted code_view block (a code view element only). null in a
// stored result (messageCodec.redactForStorage). htmlOmitted: true when the document is not here.
export const ReadWorkspaceOutputSchema = z.object({
  rev: z.number().int().min(0),
  index: z.string(),
  elements: z
    .array(
      z.object({
        id: SlugSchema,
        tabId: SlugSchema,
        element: WorkspaceElementSchema,
        html: z.string().nullable().optional(),
        htmlOmitted: z.literal(true).optional(),
        htmlOmittedReason: z.string().optional(),
      }),
    )
    .max(READ_WORKSPACE_IDS_MAX),
});
export type ReadWorkspaceOutput = z.infer<typeof ReadWorkspaceOutputSchema>;
