// The read_workspace tool (plan Task 3.6, spec 10 S7.3): the conversation's workspace as stored,
// read as the caller. Always the index; with element ids, also each named element's stored
// definition and the tab it sits in. Definitions and ids only, never live values (those are read
// when the page draws the workspace), and in this stage no code view document (Task 4.2 adds it).
import { tool } from "ai";
import { z } from "zod";
import type { ToolCtx } from "@/lib/agent/tools";
import { loadWorkspaceBase } from "@/lib/agent/workspace/store";
import { workspaceIndex } from "@/lib/agent/workspace/index";
import { READ_WORKSPACE_IDS_MAX, type ReadWorkspaceOutput } from "@/lib/agent/workspace/readOutput";
import type { WorkspacePayload } from "@/lib/agent/workspace/schema";

export { READ_WORKSPACE_IDS_MAX, type ReadWorkspaceOutput };

// An id that names nothing is not an error (it is in no element), so any short string is taken.
export const ReadWorkspaceInputSchema = z
  .object({ elementIds: z.array(z.string().min(1).max(64)).max(READ_WORKSPACE_IDS_MAX).optional() })
  .strict();
export type ReadWorkspaceInput = z.infer<typeof ReadWorkspaceInputSchema>;

const EMPTY: WorkspacePayload = { variant: 1, version: 3, rev: 0, focusTabId: null, tabs: [] };

export async function runReadWorkspace(ctx: ToolCtx, input: ReadWorkspaceInput): Promise<ReadWorkspaceOutput> {
  const threadId = ctx.threadId;
  if (threadId === null) throw new Error("read_workspace: a workspace needs a thread");
  const workspace = (await loadWorkspaceBase(ctx.userId, threadId)) ?? EMPTY;
  const wanted = new Set(input.elementIds ?? []);
  const elements = workspace.tabs.flatMap((tab) =>
    tab.elements.filter((e) => wanted.has(e.id)).map((element) => ({ id: element.id, tabId: tab.id, element })),
  );
  return { rev: workspace.rev, index: workspaceIndex(workspace), elements };
}

export function readWorkspaceTool(ctx: ToolCtx) {
  return tool({
    description:
      "Read the conversation's workspace: its index (every tab and element id) and, for the element ids you name " +
      `(at most ${READ_WORKSPACE_IDS_MAX}), each element as stored. Call it when the conversation shows no workspace_index ` +
      "or you need an element's fields before changing it with edit_workspace.",
    inputSchema: ReadWorkspaceInputSchema,
    execute: (input): Promise<ReadWorkspaceOutput> => runReadWorkspace(ctx, input),
  });
}
