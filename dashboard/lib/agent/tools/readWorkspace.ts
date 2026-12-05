// The read_workspace tool (plan Task 3.6, spec 10 S7.3): the conversation's workspace as stored,
// read as the caller. Always the index; with element ids, also each named element's stored
// definition and the tab it sits in. Definitions and ids only, never live values (those are read
// when the page draws the workspace). A requested code view also carries its document (Task 4.2,
// S7.3), inside an untrusted block, when the switch is on now and the row is one edit_code could edit.
import { tool } from "ai";
import { z } from "zod";
import type { ToolCtx } from "@/lib/agent/tools";
import { loadAppSettings } from "@/lib/appSettings";
import { hasClosingTag, untrustedBlock } from "@/lib/agent/untrusted";
import { loadReadableCodeDocuments, loadWorkspaceBase } from "@/lib/agent/workspace/store";
import { workspaceIndex } from "@/lib/agent/workspace/index";
import {
  READ_WORKSPACE_CLOSING_TAG_REASON,
  READ_WORKSPACE_DOCUMENTS_CAP_REASON,
  READ_WORKSPACE_DOCUMENTS_MAX,
  READ_WORKSPACE_DOCUMENTS_PER_RUN,
  READ_WORKSPACE_IDS_MAX,
  READ_WORKSPACE_RUN_BUDGET_REASON,
  type ReadWorkspaceOutput,
} from "@/lib/agent/workspace/readOutput";
import type { WorkspacePayload } from "@/lib/agent/workspace/schema";

export { READ_WORKSPACE_DOCUMENTS_MAX, READ_WORKSPACE_DOCUMENTS_PER_RUN, READ_WORKSPACE_IDS_MAX, type ReadWorkspaceOutput };

// An id that names nothing is not an error (it is in no element), so any short string is taken.
export const ReadWorkspaceInputSchema = z
  .object({ elementIds: z.array(z.string().min(1).max(64)).max(READ_WORKSPACE_IDS_MAX).optional() })
  .strict();
export type ReadWorkspaceInput = z.infer<typeof ReadWorkspaceInputSchema>;

const EMPTY: WorkspacePayload = { variant: 1, version: 3, rev: 0, focusTabId: null, tabs: [] };

type Entry = ReadWorkspaceOutput["elements"][number];

/**
 * The documents of the requested code views, by element id, as untrusted blocks. The switch is read
 * now (not the turn's start value). A document that holds the block's own closing tag would come back
 * altered, so `edit_code` could not match it: it is left out with a reason, as is any past the
 * per-call cap or the turn's budget. The budget is taken in the loop below with no await in it, so
 * parallel calls in one step see each other.
 */
async function documentsFor(ctx: ToolCtx, threadId: string, views: Array<{ id: string; surfaceId: string }>): Promise<Map<string, Pick<Entry, "html" | "htmlOmittedReason">>> {
  const out = new Map<string, Pick<Entry, "html" | "htmlOmittedReason">>();
  if (views.length === 0 || !(await loadAppSettings()).agentVariant3Enabled) return out;
  const docs = await loadReadableCodeDocuments(ctx.userId, threadId, views.map((v) => v.surfaceId));
  let returned = 0;
  for (const view of views) {
    const doc = docs[view.surfaceId];
    if (doc === undefined) continue;
    if (hasClosingTag("code_view", doc)) out.set(view.id, { htmlOmittedReason: READ_WORKSPACE_CLOSING_TAG_REASON });
    else if (returned >= READ_WORKSPACE_DOCUMENTS_MAX) out.set(view.id, { htmlOmittedReason: READ_WORKSPACE_DOCUMENTS_CAP_REASON });
    else if (ctx.documentsRead.n >= READ_WORKSPACE_DOCUMENTS_PER_RUN) out.set(view.id, { htmlOmittedReason: READ_WORKSPACE_RUN_BUDGET_REASON });
    else {
      returned += 1;
      ctx.documentsRead.n += 1;
      out.set(view.id, { html: untrustedBlock("code_view", doc) });
    }
  }
  return out;
}

export async function runReadWorkspace(ctx: ToolCtx, input: ReadWorkspaceInput): Promise<ReadWorkspaceOutput> {
  const threadId = ctx.threadId;
  if (threadId === null) throw new Error("read_workspace: a workspace needs a thread");
  const workspace = (await loadWorkspaceBase(ctx.userId, threadId)) ?? EMPTY;
  const wanted = new Set(input.elementIds ?? []);
  const found = workspace.tabs.flatMap((tab) =>
    tab.elements.filter((e) => wanted.has(e.id)).map((element) => ({ id: element.id, tabId: tab.id, element })),
  );
  const views = found.flatMap((f) => (f.element.type === "CodeView" ? [{ id: f.id, surfaceId: f.element.surfaceId }] : []));
  const documents = await documentsFor(ctx, threadId, views);
  const isView = new Set(views.map((v) => v.id));
  const elements = found.map((f): Entry => {
    if (!isView.has(f.id)) return f;
    const doc = documents.get(f.id);
    return doc?.html !== undefined ? { ...f, html: doc.html } : { ...f, htmlOmitted: true, ...doc };
  });
  return { rev: workspace.rev, index: workspaceIndex(workspace), elements };
}

/** What every turn is told read_workspace does: no code view, no document, no edit_code. */
export const READ_WORKSPACE_DESCRIPTION =
  "Read the conversation's workspace: its index (every tab and element id) and, for the element ids you name " +
  `(at most ${READ_WORKSPACE_IDS_MAX}), each element as stored. Call it when the conversation shows no workspace_index ` +
  "or you need an element's fields before changing it with edit_workspace.";

/** Added only for a turn built with code views on: how a code view's document is returned and used with edit_code. */
export const READ_WORKSPACE_CODE_VIEW_DESCRIPTION =
  `For a code view you name it also returns its document in "html", inside a <code_view> block: the document is the text ` +
  "from the line after the line that says it is untrusted content up to, not including, the newline before the closing tag, " +
  "exactly as stored, so copy edit_code finds from it. " +
  `It returns at most ${READ_WORKSPACE_DOCUMENTS_MAX} code view documents per call and ${READ_WORKSPACE_DOCUMENTS_PER_RUN} per turn; for others, ` +
  "or when code views are off, or the view cannot be edited, it returns htmlOmitted: true. A document you read is out of date after an edit_code, and a " +
  "read_workspace result from an earlier turn always shows htmlOmitted: true: call read_workspace again before edit_code.";

/**
 * The description follows the flag as the turn started (ctx.variant3Enabled), as the edit_workspace
 * schema and the prompt rules do (spec 12: with the switch off the model is shown no code view
 * affordance, stage 4 review F5). Whether a document is returned is still decided when the call runs.
 */
export function readWorkspaceTool(ctx: ToolCtx) {
  const codeViews = ctx.variant3Enabled === true;
  return tool({
    description: codeViews ? `${READ_WORKSPACE_DESCRIPTION} ${READ_WORKSPACE_CODE_VIEW_DESCRIPTION}` : READ_WORKSPACE_DESCRIPTION,
    inputSchema: ReadWorkspaceInputSchema,
    execute: (input): Promise<ReadWorkspaceOutput> => runReadWorkspace(ctx, input),
  });
}
