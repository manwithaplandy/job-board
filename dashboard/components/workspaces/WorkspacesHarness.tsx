"use client";

import { useCallback, useRef, useState } from "react";
import { VStack } from "@astryxdesign/core/VStack";
import { CompaniesView } from "@/components/companies/CompaniesView";
import { AgentHarnessStubs } from "@/app/ui-gallery/agent/AgentHarnessStubs";
import { useGalleryAnswers, useGenerationsStandIn } from "@/app/ui-gallery/GallerySeal";
import { AgentPageView } from "@/components/agent/AgentPageView";
import { InviteActionsContext, type InviteActions } from "@/components/rolefit/InviteModal";
import { AppHeader } from "@/components/shell/AppHeader";
import { AppShell } from "@/components/shell/AppShell";
import { DocumentsPage } from "@/components/workspaces/DocumentsPage";
import { MemoEditor, type MemoEditorRead } from "@/components/workspaces/MemoEditor";
import { MemoStructured } from "@/components/workspaces/MemoStructured";
import { ShortlistBoard } from "@/components/workspaces/ShortlistBoard";
import { TrackerBoard } from "@/components/workspaces/TrackerBoard";
import { WorkspaceActionsContext, type WorkspaceActions } from "@/components/workspaces/WorkspaceActions";
import { SectionTitle, WorkspaceScreen } from "@/components/workspaces/WorkspaceParts";
import { COMPANIES, EMPTY_COMPANIES, EMPTY_STATE_ROWS, MANY_ACTIVITY, SAMPLE } from "@/components/workspaces/workspacesHarnessData";
import type { CompanyBrowseRow } from "@/lib/types";
import type { ApplicationRow, MemoDoc, MemoVersion, Stage } from "@/lib/workspaces/types";

/** Where the agent page's own navigation goes from the harness: nowhere else. */
const agentThreadHref = (id: string) => `/ui-gallery/workspaces?page=agent&t=${encodeURIComponent(id)}`;

export type HarnessPage = "shortlist" | "applications" | "documents" | "looking-for" | "companies" | "agent";

type Posted = { name: string; args: unknown[] };

/**
 * The documents page's Upload is the page's own fetch to POST /api/agent/upload, not an action the harness could
 * replace, so the gallery's seal refused it and the page said "did not go through" whatever was chosen (Task M fix
 * round 1: a correction to B3). Answered here instead, while the documents page is drawn: the file is recorded as
 * the form field it was sent in, nothing leaves the page, and `fail` answers as the route does when it breaks.
 */
function UploadStandIn({ record, fail, slow }: { record: (posted: Posted) => void; fail: boolean; slow: boolean }) {
  useGalleryAnswers(({ url, method, body }) => {
    if (method !== "POST" || url.pathname !== "/api/agent/upload") return null;
    const fields = body instanceof FormData ? [...body.entries()].map(([field, value]) => (value instanceof File ? [field, value.name, value.type, value.size] : [field, value])) : null;
    record({ name: "upload", args: [url.pathname, fields] });
    return (async () => {
      if (slow) await new Promise((done) => setTimeout(done, 700));
      return fail ? Response.json({ error: "internal" }, { status: 500 }) : Response.json({});
    })();
  });
  return null;
}

/** The generation poll a started generation sets going (see useGenerationsStandIn), answered while a workspace page is drawn. */
function GenerationsStandIn() {
  useGenerationsStandIn();
  return null;
}

// The production workspace and companies pages' bodies, inside the app shell, with fixed sample data and
// stubbed server actions, for tests/theme/workspaces.spec.ts. The page files read the signed-in user's
// data under RLS, so nothing can render them without a database; this renders the same components with
// the same layout. Each stub records its name and arguments into [data-testid=posted], then changes the
// harness's own copy of the data the way the real action and the refresh after it would. `fail` makes
// every stub throw after recording (a document's generation answers with the route's refusal instead);
// `empty` renders the empty states. The account menu's Invite dialog talks to stub actions too, for a user
// with a plan (3 of 5 invites left): they record what was sent and never fail.
export function WorkspacesHarness({ page, fail = false, empty = false, slow = false }: { page: HarnessPage; fail?: boolean; empty?: boolean; slow?: boolean }) {
  const initial = empty ? EMPTY_STATE_ROWS : SAMPLE;
  const [posted, setPosted] = useState<Posted[]>([]);
  const record = useCallback((p: Posted) => setPosted((all) => [...all, p]), []);
  const [shortlist, setShortlist] = useState(initial.shortlist);
  const [markers, setMarkers] = useState(initial.shortlistMarkers);
  const [stages, setStages] = useState<Record<string, Stage>>(initial.stages);
  const [rowDocuments, setRowDocuments] = useState(initial.rowDocuments);
  const [applications, setApplications] = useState(initial.applications);
  const [appMarkers, setAppMarkers] = useState(initial.applicationMarkers);
  const [memo, setMemo] = useState<MemoEditorRead>(initial.memo);
  const [memoVersions, setMemoVersions] = useState<MemoVersion[]>(initial.memoVersions);
  const [documents, setDocuments] = useState(initial.documents);
  const [resume, setResume] = useState(initial.resume);
  const resumeVersions = initial.resumeVersions;
  const activity = initial.activity;
  const [companies, setCompanies] = useState<CompanyBrowseRow[]>(empty ? EMPTY_COMPANIES : COMPANIES);
  const [filters, setFilters] = useState({ industry: "", query: "" });
  const replaceCompanyFilters = useCallback((href: string) => {
    record({ name: "replaceCompanyFilters", args: [href] });
    const params = new URLSearchParams(href);
    setFilters({ industry: params.get("industry") ?? "", query: params.get("q") ?? "" });
  }, [record]);
  const tick = useRef(0);
  const stamp = () => `2026-11-${String(20 + ++tick.current).padStart(2, "0")}T12:00:00.000Z`;

  /** Records the call, then fails or runs `apply`. */
  async function stub<T>(name: string, args: unknown[], ok: T, apply: () => void): Promise<T> {
    setPosted((all) => [...all, { name, args }]);
    if (slow) await new Promise((done) => setTimeout(done, 700));
    if (fail) throw new Error(`${name} failed`);
    apply();
    return ok;
  }

  const [invites] = useState<InviteActions>(() => ({
    getInviteStatusAction: async () => ({ ok: true, remaining: 3, granted: 5, emailConfigured: true }),
    sendInvitesAction: async (emails: string) => {
      setPosted((all) => [...all, { name: "sendInvites", args: [emails] }]);
      const list = emails.split(/[\s,;]+/).filter(Boolean);
      return { ok: true, remaining: 3 - list.length, results: list.map((email) => ({ email, status: "sent" as const, detail: "invite sent" })) };
    },
    generateInviteCodeAction: async () => ({ ok: true, code: "RF-TEST-0001", link: "https://rolefit.app/signup?code=RF-TEST-0001", remaining: 2 }),
  }));

  const actions: WorkspaceActions = {
    replaceCompanyFilters,
    setShortlistState: (jobId, state, reasonCode, reasonText) =>
      stub("setShortlistState", [jobId, state, ...(reasonCode === undefined ? [] : [reasonCode, reasonText])], undefined, () => {
        setShortlist((rows) => rows.map((r) => (r.jobId === jobId ? { ...r, state, setBy: "user", reasonCode: reasonCode ?? null, reasonText: reasonText ?? null } : r)));
        setMarkers((m) => Object.fromEntries(Object.entries(m).filter(([id]) => id !== jobId)));
      }),
    refreshSuggested: () =>
      stub("refreshSuggested", [], 2, () =>
        setShortlist((rows) => [...rows, ...initial.refreshed.filter((r) => !rows.some((x) => x.jobId === r.jobId))]),
      ),
    setStage: (jobId, stage, closedReason) =>
      stub("setStage", [jobId, stage, ...(closedReason ? [closedReason] : [])], undefined, () => {
        setStages((s) => ({ ...s, [jobId]: stage }));
        setApplications((rows) => {
          const known = rows.find((r) => r.jobId === jobId);
          if (known) {
            return rows.map((r): ApplicationRow => r.jobId !== jobId ? r : {
              ...r, stage, closedReason: closedReason ?? null, updatedAt: stamp(),
              events: [...r.events, { id: 900 + r.events.length, kind: "stage", fromStage: r.stage, toStage: stage, note: null, actor: "user", createdAt: stamp() }],
            });
          }
          const from = shortlist.find((r) => r.jobId === jobId);
          if (!from) return rows;
          return [...rows, {
            id: `app-${jobId}`, jobId, stage, closedReason: null, nextStepOn: null, updatedAt: stamp(), job: from.job,
            events: [{ id: 950, kind: "stage", fromStage: null, toStage: stage, note: null, actor: "user", createdAt: stamp() }],
            documents: { resume: false, cover: false, outdated: false },
          }];
        });
        setAppMarkers((m) => Object.fromEntries(Object.entries(m).filter(([id]) => id !== jobId)));
      }),
    addNote: (jobId, note) =>
      stub("addNote", [jobId, note], undefined, () =>
        setApplications((rows) => rows.map((r) => r.jobId !== jobId ? r : {
          ...r, updatedAt: stamp(),
          events: [...r.events, { id: 800 + r.events.length, kind: "note", fromStage: null, toStage: null, note, actor: "user", createdAt: stamp() }],
        })),
      ),
    setNextStep: (jobId, date) =>
      stub("setNextStep", [jobId, date], undefined, () =>
        setApplications((rows) => rows.map((r) => (r.jobId === jobId ? { ...r, nextStepOn: date, updatedAt: stamp() } : r))),
      ),
    saveMemo: (doc: MemoDoc) =>
      stub("saveMemo", [doc], { ok: true as const, version: memo.version + 1 }, () => {
        setMemoVersions((v) => [{ version: memo.version + 1, doc, changedBy: "user", createdAt: stamp() }, ...v]);
        setMemo((m) => ({ ...m, version: m.version + 1, doc }));
      }),
    resolveProposal: (id, decision, doc) =>
      stub("resolveProposal", [id, decision, ...(doc ? [doc] : [])], { ok: true as const, version: decision === "approve" ? memo.version + 1 : memo.version }, () => {
        const proposal = memo.pending.find((p) => p.id === id);
        setMemo((m) => {
          const next = decision === "approve" ? (doc ?? proposal?.proposedDoc ?? m.doc) : m.doc;
          return { ...m, version: decision === "approve" ? m.version + 1 : m.version, doc: next, pending: m.pending.filter((p) => p.id !== id) };
        });
        if (decision === "approve") {
          setMemoVersions((v) => [{ version: memo.version + 1, doc: doc ?? proposal?.proposedDoc ?? memo.doc, changedBy: "proposal", createdAt: stamp() }, ...v]);
        }
      }),
    restoreMemo: (version) =>
      stub("restoreMemo", [version], { ok: true as const, version: memo.version + 1 }, () => {
        const found = memoVersions.find((v) => v.version === version);
        if (!found) return;
        setMemoVersions((v) => [{ version: memo.version + 1, doc: found.doc, changedBy: "restore", createdAt: stamp() }, ...v]);
        setMemo((m) => ({ ...m, version: m.version + 1, doc: found.doc }));
      }),
    deleteDocument: (id) =>
      stub("deleteDocument", [id], { ok: true as const }, () => setDocuments((d) => d.filter((x) => x.id !== id))),
    restoreResumeVersion: (version) =>
      stub("restoreResumeVersion", [version], { ok: true as const }, () => {
        const found = resumeVersions.find((v) => v.version === version);
        if (found) setResume((r) => ({ ...r, text: found.text }));
      }),
    replaceResume: (documentId) =>
      stub("replaceResume", [documentId], { ok: true as const }, () => setResume((r) => ({ ...r, text: `Text read from ${documents.find((d) => d.id === documentId)?.filename ?? "a file"}.` }))),
    readGeneratedDocument: (jobId) =>
      stub("readGeneratedDocument", [jobId], { ok: true as const, document: initial.generatedDocument }, () => {}),
    // POST /api/documents/generate, as the route answers it: a refusal with its sentence, "the posting's details
    // are still being fetched" (job 4), or 202 for a started generation. The harness has no background job, so the
    // row gets its document at once, as the refresh after the generation settles would show it.
    generateDocument: async (jobId, document) => {
      setPosted((all) => [...all, { name: "generateDocument", args: [jobId, document] }]);
      if (slow) await new Promise((done) => setTimeout(done, 700));
      if (fail) return Response.json({ error: "You’ve used this month’s generations. They reset next month." }, { status: 429 });
      if (jobId === "gh:acme:4") {
        return Response.json({ payload: { status: "pending" }, message: "Job details are being prepared. Try again shortly." }, { status: 202 });
      }
      setRowDocuments((all) => ({ ...all, [jobId]: { ...(all[jobId] ?? { resume: false, cover: false }), [document]: true } }));
      return Response.json({}, { status: 202 });
    },
    undoAgent: (actionId) =>
      stub("undoAgent", [actionId], { ok: true as const }, () => {
        // The agent's skip goes back to Suggested; the agent's stage move goes back a stage.
        setShortlist((rows) => rows.map((r) => (markers[r.jobId] === actionId ? { ...r, state: "suggested", setBy: "system", reasonCode: null, reasonText: null } : r)));
        setMarkers((m) => Object.fromEntries(Object.entries(m).filter(([, id]) => id !== actionId)));
        setApplications((rows) => rows.map((r) => (appMarkers[r.jobId] === actionId ? { ...r, stage: "ready", updatedAt: stamp(), events: [...r.events, { id: 970 + r.events.length, kind: "stage", fromStage: r.stage, toStage: "ready", note: null, actor: "user", createdAt: stamp() }] } : r)));
        setAppMarkers((m) => Object.fromEntries(Object.entries(m).filter(([, id]) => id !== actionId)));
      }),
  };

  const override = async (companyId: number, verdict: "include" | "exclude") => {
    await stub("setCompanyOverride", [companyId, verdict], undefined, () =>
      setCompanies((rows) => rows.map((c) => (c.id === companyId ? { ...c, override_verdict: verdict } : c))),
    );
  };
  const refreshDiscovery = async () => {
    await stub("refreshCompanyDiscoveryStatus", [], undefined, () => {});
  };

  const body = (() => {
    switch (page) {
      case "shortlist":
        return (
          <WorkspaceScreen page="shortlist" activity={activity}>
            <ShortlistBoard rows={shortlist} markers={markers} stages={stages} documents={rowDocuments} browse={initial.browse} filters={{ verdict: null, minFit: null, remote: false }} browseError={false} />
          </WorkspaceScreen>
        );
      case "applications":
        return (
          <WorkspaceScreen page="applications" activity={activity}>
            <TrackerBoard rows={applications} markers={appMarkers} />
          </WorkspaceScreen>
        );
      case "documents":
        return (
          <WorkspaceScreen page="documents" activity={activity}>
            <UploadStandIn record={record} fail={fail} slow={slow} />
            <DocumentsPage resume={resume} versions={resumeVersions} documents={documents} generated={initial.generated} />
          </WorkspaceScreen>
        );
      case "looking-for":
        return (
          <WorkspaceScreen page="looking-for" activity={activity}>
            <MemoEditor memo={memo} versions={memoVersions} />
            <VStack as="section" gap={3} aria-labelledby="ws-memo-structured">
              <SectionTitle id="ws-memo-structured">Locations and company filters</SectionTitle>
              <MemoStructured locations={empty ? [] : ["Remote", "New York, NY"]} exclusions={{ industries: empty ? [] : ["fintech_finance"], sizes: [], redFlagCategories: [], countries: [] }} />
            </VStack>
          </WorkspaceScreen>
        );
      case "agent":
        // The agent page's layout (its thread list and the activity panel in the sidebar's footer) with
        // twenty-five changes, to check the panel's height is capped and it scrolls inside itself.
        // New conversation, a rename and the footer's Undo are server actions and navigations of the agent page: they
        // get the agent harness's stand-ins, and a conversation it opens opens on this page.
        return (
          <AgentHarnessStubs state="agent-page-conversation" fail={fail} threadHref={agentThreadHref}>
          <AgentPageView
            badge={null}
            threads={[
              { id: "00000000-0000-4000-8000-0000000000a2", title: "Compare Acme and Globex" },
              { id: "00000000-0000-4000-8000-0000000000a3", title: "Prep my Acme application" },
              { id: "00000000-0000-4000-8000-0000000000a4", title: "Which roles went stale this week?" },
            ]}
            currentId="00000000-0000-4000-8000-0000000000a2"
            notFound={false}
            activity={MANY_ACTIVITY}
          >
            <div data-testid="agent-conversation">The conversation</div>
          </AgentPageView>
          </AgentHarnessStubs>
        );
      case "companies":
        return (
          <CompaniesView
            companies={companies}
            counts={empty ? { all: 0, included: 0, excluded: 0 } : { all: 214, included: 12, excluded: 31 }}
            state={{ halted_no_credits: !empty, resume_requested_at: null, backlog: 1200 }}
            activeBucket="all"
            industry={filters.industry}
            query={filters.query}
            override={override}
            refresh={refreshDiscovery}
            canRefresh={!empty}
          />
        );
    }
  })();

  return (
    <WorkspaceActionsContext.Provider value={actions}>
      <InviteActionsContext value={invites}>
      <AppShell
        header={<AppHeader current={page === "companies" ? "companies" : page} email="ada@example.com" isAdmin={false} />}
        {...(page === "agent" ? { height: "fill" as const, className: "agent-page-frame" } : null)}
      >
        {/* Not on the agent page: its harness's own fetch answers that page, and the two do not stack. */}
        {page === "agent" ? null : <GenerationsStandIn />}
        {body}
      </AppShell>
      </InviteActionsContext>
      <div hidden data-testid="posted">{JSON.stringify(posted)}</div>
    </WorkspaceActionsContext.Provider>
  );
}

