"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  commentLiveDocumentAction,
  confirmIntentAction,
  describeApprovalAction,
  executeIntentAction,
  executeMemoIntentAction,
  listLiveDocumentVersionsAction,
  loadWorkspaceAction,
  newThread,
  renameThreadAction,
  restoreLiveDocumentVersionAction,
  saveLiveDocumentAction,
  saveLiveDocumentAsProfileResumeAction,
  undoAgentAction,
} from "@/app/actions/agent";
import { refreshSuggestedAction } from "@/app/actions/shortlist";
import type { SandboxFrameServer } from "./sandbox/SandboxFrame";

/**
 * Everything the agent page asks of the server (its server actions) and every navigation it makes
 * on its own (opening a conversation, an intent's link, a toast's View). The real page
 * uses the real ones (the default, with no provider). The gallery harness (app/ui-gallery/agent)
 * provides gallery-local ones through AgentHostProvider, so no gallery state can call a server
 * action or navigate out of /ui-gallery. The chat's, the upload's and the review poll's route
 * handlers are reached with fetch, which the harness answers separately (AgentHarnessStubs).
 */
export type AgentHost = {
  newThread: typeof newThread;
  renameThread: typeof renameThreadAction;
  describeApproval: typeof describeApprovalAction;
  executeIntent: typeof executeIntentAction;
  executeMemoIntent: typeof executeMemoIntentAction;
  confirmIntent: typeof confirmIntentAction;
  loadWorkspace: typeof loadWorkspaceAction;
  saveLiveDocument: typeof saveLiveDocumentAction;
  commentLiveDocument: typeof commentLiveDocumentAction;
  listLiveDocumentVersions: typeof listLiveDocumentVersionsAction;
  restoreLiveDocumentVersion: typeof restoreLiveDocumentVersionAction;
  saveLiveDocumentAsProfileResume: typeof saveLiveDocumentAsProfileResumeAction;
  undo: typeof undoAgentAction;
  refreshSuggested: typeof refreshSuggestedAction;
  /** Where a conversation opens (with the compare a new comparison carries). */
  threadHref(id: string, compare?: readonly [string, string]): string;
  push(href: string): void;
  replace(href: string): void;
  /** The frame host's two server calls (describe a chip, report a failure); absent, the frame uses the server actions. */
  frameServer?: SandboxFrameServer;
};

/** The real page's conversation URL. */
export function agentThreadHref(id: string, compare?: readonly [string, string]): string {
  const base = `/?t=${encodeURIComponent(id)}`;
  return compare ? `${base}&compare=${compare.map((j) => encodeURIComponent(j)).join(",")}` : base;
}

const AgentHostContext = createContext<AgentHost | null>(null);

export function AgentHostProvider({ host, children }: { host: AgentHost; children: ReactNode }) {
  return <AgentHostContext.Provider value={host}>{children}</AgentHostContext.Provider>;
}

/** The frame host's server calls a provided host replaces, or undefined (the frame's own default, the server actions). */
export function useAgentFrameServer(): SandboxFrameServer | undefined {
  return useContext(AgentHostContext)?.frameServer;
}

/** The provided host, or the real server actions and the Next router. */
export function useAgentHost(): AgentHost {
  const provided = useContext(AgentHostContext);
  const router = useRouter();
  return useMemo(
    () =>
      provided ?? {
        // Each action is read when it is called, not when the host is built.
        newThread: () => newThread(),
        renameThread: (id, title) => renameThreadAction(id, title),
        describeApproval: (threadId, approvalId) => describeApprovalAction(threadId, approvalId),
        executeIntent: (threadId, surfaceId, raw, source) => executeIntentAction(threadId, surfaceId, raw, source),
        executeMemoIntent: (threadId, raw) => executeMemoIntentAction(threadId, raw),
        confirmIntent: (token) => confirmIntentAction(token),
        loadWorkspace: (threadId) => loadWorkspaceAction(threadId),
        saveLiveDocument: (threadId, input) => saveLiveDocumentAction(threadId, input),
        commentLiveDocument: (threadId, input) => commentLiveDocumentAction(threadId, input),
        listLiveDocumentVersions: (threadId, documentId) => listLiveDocumentVersionsAction(threadId, documentId),
        restoreLiveDocumentVersion: (threadId, documentId, targetSurfaceId) =>
          restoreLiveDocumentVersionAction(threadId, documentId, targetSurfaceId),
        saveLiveDocumentAsProfileResume: (threadId, documentId, expectedDocRev) =>
          saveLiveDocumentAsProfileResumeAction(threadId, documentId, expectedDocRev),
        undo: (actionId) => undoAgentAction(actionId),
        refreshSuggested: () => refreshSuggestedAction(),
        threadHref: agentThreadHref,
        push: (href) => router.push(href),
        replace: (href) => router.replace(href),
      },
    [provided, router],
  );
}
