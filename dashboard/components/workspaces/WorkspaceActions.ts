"use client";

import { createContext, useContext } from "react";
import type { undoAgentAction } from "@/app/actions/agent";
import type { deleteDocumentAction, readGeneratedDocumentAction, restoreResumeVersionAction, useAsResumeAction } from "@/app/actions/documents";
import type { resolveProposalAction, restoreMemoAction, saveMemoAction } from "@/app/actions/memo";
import type { refreshSuggestedAction, setShortlistStateAction } from "@/app/actions/shortlist";
import type { addNoteAction, setNextStepAction, setStageAction } from "@/app/actions/tracker";

/**
 * Replacements for the server actions the workspace pages call, by name. The pages call the
 * real actions; the browser harness (`/ui-gallery/workspaces`) provides stubs that record what
 * they received, so a Playwright spec can drive the production components without a database.
 * Each component uses `actions.x ?? realX`, so the real action stays the default and the
 * component keeps importing it. Nothing else in the app provides this.
 */
export interface WorkspaceActions {
  /** Search and industry navigation would replace the gallery's own ?page=companies query. */
  replaceCompanyFilters?: (href: string, options: { scroll: false }) => void;
  setShortlistState: typeof setShortlistStateAction;
  refreshSuggested: typeof refreshSuggestedAction;
  setStage: typeof setStageAction;
  addNote: typeof addNoteAction;
  setNextStep: typeof setNextStepAction;
  saveMemo: typeof saveMemoAction;
  resolveProposal: typeof resolveProposalAction;
  restoreMemo: typeof restoreMemoAction;
  deleteDocument: typeof deleteDocumentAction;
  restoreResumeVersion: typeof restoreResumeVersionAction;
  /** "Use as résumé": replaces the résumé with an upload's text. */
  replaceResume: typeof useAsResumeAction;
  undoAgent: typeof undoAgentAction;
  /** A shortlist row's Generate résumé / Generate cover letter: the POST to /api/documents/generate, answered as that route answers. */
  generateDocument: (jobId: string, document: "resume" | "cover") => Promise<Response>;
  /** "View résumé" / "View cover letter" on the documents page: one job's generated documents. */
  readGeneratedDocument: typeof readGeneratedDocumentAction;
}

export const WorkspaceActionsContext = createContext<Partial<WorkspaceActions>>({});

export function useWorkspaceActions(): Partial<WorkspaceActions> {
  return useContext(WorkspaceActionsContext);
}
