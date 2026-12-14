"use client";

import { useMemo, useState, type ReactNode } from "react";
import { agentPageProps } from "@/components/agent/agentPageFixtureData";
import { isAgentHarnessState } from "@/components/agent/agentPageFixtureStates";
import { InviteActionsContext, type InviteActions } from "@/components/rolefit/InviteModal";
import { WorkspaceActionsContext, type WorkspaceActions } from "@/components/workspaces/WorkspaceActions";
import { AgentHarnessStubs } from "../agent/AgentHarnessStubs";

type Posted = { name: string; args: unknown[] };

/**
 * The stubs every /ui-gallery/states/[state] page is drawn inside (components/ui/VisualStateFixture.tsx).
 *
 * A state page shows production components at rest, for screenshots and review. Several of them are live: the
 * shortlist board's Refresh suggestions and row actions call server actions, the agent chat posts to /api/agent,
 * the account menu's Invite reads and writes invites. A signed-in visitor pressing one would run it on their own
 * account. So every state, whatever it draws, gets:
 *
 * - the agent harness's stubs (../agent/AgentHarnessStubs.tsx): the chat's, the upload's and the review poll's
 *   route handlers answered in the browser, the agent page's server actions and navigations as stand-ins;
 * - a stand-in for every workspace action, in the workspaces harness's form: each records its name and arguments
 *   into [data-testid=posted] and answers as the action does when it succeeds. The rows are fixed, so nothing on
 *   the page changes;
 * - stand-ins for the Invite dialog's three actions.
 *
 * Under all of it is the gallery's seal (../GallerySeal.tsx), which refuses whatever is not answered here.
 */
export function StateStubs({ state, children }: { state: string; children: ReactNode }) {
  const [posted, setPosted] = useState<Posted[]>([]);

  const actions = useMemo<WorkspaceActions>(() => {
    const note = (name: string, args: unknown[]) => setPosted((all) => [...all, { name, args }]);
    return {
      setShortlistState: async (...args) => note("setShortlistState", args),
      refreshSuggested: async () => (note("refreshSuggested", []), 0),
      setStage: async (...args) => note("setStage", args),
      addNote: async (...args) => note("addNote", args),
      setNextStep: async (...args) => note("setNextStep", args),
      saveMemo: async (doc) => (note("saveMemo", [doc]), { ok: true, version: 1 }),
      resolveProposal: async (...args) => (note("resolveProposal", args), { ok: true, version: 1 }),
      restoreMemo: async (version) => (note("restoreMemo", [version]), { ok: true, version: version + 1 }),
      deleteDocument: async (id) => (note("deleteDocument", [id]), { ok: true }),
      restoreResumeVersion: async (version) => (note("restoreResumeVersion", [version]), { ok: true }),
      replaceResume: async (documentId) => (note("replaceResume", [documentId]), { ok: true }),
      undoAgent: async (actionId) => (note("undoAgent", [actionId]), { ok: true }),
      // The route's answer for a generation that started.
      generateDocument: async (jobId, document) => (note("generateDocument", [jobId, document]), Response.json({}, { status: 202 })),
      readGeneratedDocument: async (jobId) => (note("readGeneratedDocument", [jobId]), { ok: false, message: "This is the gallery: there is no generated document to read." }),
    };
  }, []);

  const invites = useMemo<InviteActions>(() => ({
    getInviteStatusAction: async () => ({ ok: true, remaining: 3, granted: 5, emailConfigured: true }),
    sendInvitesAction: async (emails: string) => {
      setPosted((all) => [...all, { name: "sendInvites", args: [emails] }]);
      const list = emails.split(/[\s,;]+/).filter(Boolean);
      return { ok: true, remaining: 3 - list.length, results: list.map((email) => ({ email, status: "sent" as const, detail: "invite sent" })) };
    },
    generateInviteCodeAction: async () => {
      setPosted((all) => [...all, { name: "generateInviteCode", args: [] }]);
      return { ok: true, code: "RF-TEST-0001", link: "https://rolefit.app/signup?code=RF-TEST-0001", remaining: 2 };
    },
  }), []);

  // An agent page state reloads to its own workspace, as it does in the agent harness.
  const workspace = isAgentHarnessState(state) ? agentPageProps(state).workspace : undefined;
  // A conversation opened from a state page opens on that page: the states are fixed.
  const threadHref = useMemo(() => (id: string) => `/ui-gallery/states/${encodeURIComponent(state)}?t=${encodeURIComponent(id)}`, [state]);

  return (
    <AgentHarnessStubs state={state} fail={false} workspace={workspace} threadHref={threadHref}>
      <WorkspaceActionsContext.Provider value={actions}>
        <InviteActionsContext value={invites}>{children}</InviteActionsContext>
      </WorkspaceActionsContext.Provider>
      <div hidden data-testid="posted">{JSON.stringify(posted)}</div>
    </AgentHarnessStubs>
  );
}
