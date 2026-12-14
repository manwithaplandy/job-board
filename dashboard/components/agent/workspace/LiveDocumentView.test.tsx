// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { AgentHostProvider, type AgentHost } from "@/components/agent/agentHost";
import { LiveDocumentView } from "@/components/agent/workspace/LiveDocumentView";
import { useWorkspace } from "@/components/agent/workspace/useWorkspace";
import { emptyGathered } from "@/lib/agent/gathered";
import { assembleStoredWorkspace } from "@/lib/agent/workspace/assemble";
import type { HostLiveDocumentElement } from "@/lib/agent/workspace/host";
import { LIVE_DOCUMENT_VERSION, type LiveDocumentPayload, type LiveDocumentVersionSummary } from "@/lib/agent/workspace/liveDocument";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));

const THREAD_ID = "11111111-1111-4111-8111-111111111111";
const SURFACE_V1 = "33333333-3333-4333-8333-333333333331";
const SURFACE_V2 = "33333333-3333-4333-8333-333333333332";
const SURFACE_V3 = "33333333-3333-4333-8333-333333333333";
const REPLACEMENT = "44444444-4444-4444-8444-444444444441";
const SURFACES = [SURFACE_V1, SURFACE_V2, SURFACE_V3];

function sampleDoc(overrides: Partial<LiveDocumentPayload> = {}): LiveDocumentPayload {
  return {
    version: LIVE_DOCUMENT_VERSION,
    kind: "live_document",
    documentId: "staff-resume",
    docKind: "resume",
    title: "Staff Backend Résumé",
    content: "# Alex Rivera\n\n## Experience\n\n- Built distributed ledger handling **2M req/s**.\n- Cut deploy time by 60%.",
    docRev: 1,
    updatedBy: "agent",
    updatedAt: "2026-12-10T18:00:00.000Z",
    changeSummary: "Initial draft",
    comments: [
      {
        id: "c-1",
        author: "agent",
        quote: "Cut deploy time by 60%.",
        body: "Mention the CI/CD tooling you migrated to here.",
        status: "open",
        replies: [],
        createdAt: "2026-12-10T18:00:00.000Z",
      },
    ],
    ...overrides,
  };
}

function makeElement(doc: LiveDocumentPayload = sampleDoc(), surfaceId = SURFACES[doc.docRev - 1]): HostLiveDocumentElement {
  const { documentId: id, title, docKind, docRev, updatedBy } = doc;
  const workspace = assembleStoredWorkspace({
    head: {
      id: "workspace", threadId: THREAD_ID, createdAt: doc.updatedAt,
      payload: {
        variant: 1, version: 3, rev: docRev, focusTabId: "resume",
        tabs: [{ id: "resume", label: title, elements: [
          { id, title, type: "LiveDocument", docKind, surfaceId, docRev, updatedBy, openCommentCount: 1 },
        ] }],
      },
    },
    document: () => ({ document: doc, earlierIds: surfaceId === REPLACEMENT ? [] : SURFACES.slice(0, docRev - 1) }),
    view: () => null, gathered: emptyGathered(), rows: {}, codeViewsEnabled: false,
  });
  const element = workspace.tabs[0].elements[0];
  if (element.kind !== "document") throw new Error("expected live document");
  return element;
}

function makeHost(overrides: Partial<AgentHost> = {}): AgentHost {
  return {
    newThread: vi.fn(),
    renameThread: vi.fn(),
    describeApproval: vi.fn(),
    executeIntent: vi.fn(),
    executeMemoIntent: vi.fn(),
    confirmIntent: vi.fn(),
    loadWorkspace: vi.fn(),
    saveLiveDocument: vi.fn(),
    commentLiveDocument: vi.fn(),
    listLiveDocumentVersions: vi.fn(async () => []),
    restoreLiveDocumentVersion: vi.fn(),
    saveLiveDocumentAsProfileResume: vi.fn(async () => ({ ok: true as const, changed: true })),
    undo: vi.fn(),
    refreshSuggested: vi.fn(),
    threadHref: (id) => `/?t=${id}`,
    push: vi.fn(),
    replace: vi.fn(),
    ...overrides,
  };
}

function renderEditor(host: AgentHost) {
  const onSteer = vi.fn();
  const view = (element: HostLiveDocumentElement) => (
    <AgentHostProvider host={host}>
      <LiveDocumentView threadId={THREAD_ID} element={element} onSteer={onSteer} />
    </AgentHostProvider>
  );
  const { rerender } = render(view(makeElement()));
  fireEvent.click(screen.getByRole("radio", { name: "Edit" }));
  const editor = () => screen.getByLabelText("Document content (Markdown)") as HTMLTextAreaElement;
  return {
    onSteer,
    editor,
    edit: (value: string) => fireEvent.change(editor(), { target: { value } }),
    refresh: (element: HostLiveDocumentElement) => rerender(view(element)),
    button: (name: string) => screen.getByRole("button", { name }),
  };
}

afterEach(() => {
  cleanup();
});

describe("LiveDocumentView", () => {
  test("renders formatted resume with highlighted comment quote and comment thread", () => {
    const host = makeHost();
    render(
      <AgentHostProvider host={host}>
        <LiveDocumentView threadId={THREAD_ID} element={makeElement()} />
      </AgentHostProvider>,
    );

    expect(screen.getByText("Staff Backend Résumé")).toBeTruthy();
    expect(screen.getByText("Résumé")).toBeTruthy();
    expect(screen.getByText("v1")).toBeTruthy();
    const paper = screen.getByTestId("live-doc-paper");
    expect(within(paper).getByText("Alex Rivera")).toBeTruthy();
    // Anchored quote is highlighted in <mark>
    const mark = paper.querySelector('mark[data-comment-id="c-1"]');
    expect(mark?.textContent).toBe("Cut deploy time by 60%.");
    // Comment appears in the comments rail
    const comments = screen.getByTestId("live-doc-comments");
    expect(within(comments).getByText("Mention the CI/CD tooling you migrated to here.")).toBeTruthy();
  });

  test("lets the user directly edit content, save, and ask the assistant to review", async () => {
    const doc = sampleDoc();
    const updatedDoc: LiveDocumentPayload = {
      ...doc,
      title: "Principal Backend Résumé",
      content: `${doc.content}\n- Mentored 6 senior engineers.`,
      docRev: 2,
      updatedBy: "user",
      changeSummary: "Direct edit",
    };
    const saveLiveDocument = vi.fn(async () => ({ ok: true as const, document: updatedDoc, surfaceId: SURFACE_V2, rev: 2 }));
    const onRefreshWorkspace = vi.fn(async () => true);
    const onSteer = vi.fn();

    const host = makeHost({ saveLiveDocument });
    render(
      <AgentHostProvider host={host}>
        <LiveDocumentView threadId={THREAD_ID} element={makeElement(doc)} onRefreshWorkspace={onRefreshWorkspace} onSteer={onSteer} />
      </AgentHostProvider>,
    );

    // Switch to Edit mode
    fireEvent.click(screen.getByRole("radio", { name: "Edit" }));
    const editor = screen.getByTestId("live-doc-editor");
    const titleInput = within(editor).getByLabelText("Document title");
    const contentArea = within(editor).getByLabelText("Document content (Markdown)");

    fireEvent.change(titleInput, { target: { value: "Principal Backend Résumé" } });
    fireEvent.change(contentArea, { target: { value: `${doc.content}\n- Mentored 6 senior engineers.` } });

    expect(screen.getByText("Unsaved edits")).toBeTruthy();

    fireEvent.click(within(editor).getByRole("button", { name: "Save & ask assistant" }));

    await waitFor(() => {
      expect(saveLiveDocument).toHaveBeenCalledWith(THREAD_ID, {
        documentId: "staff-resume",
        title: "Principal Backend Résumé",
        content: `${doc.content}\n- Mentored 6 senior engineers.`,
        expectedDocRev: 1,
        expectedSurfaceId: SURFACE_V1,
      });
    });
    expect(onRefreshWorkspace).toHaveBeenCalled();
    expect(onSteer).toHaveBeenCalledWith(expect.stringContaining("Principal Backend Résumé"));
    expect(screen.getByText("v2")).toBeTruthy();
    // The workspace prop is still v1. The visible, newly saved v2 is what gets confirmed.
    fireEvent.click(screen.getByRole("button", { name: "Use as profile résumé" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm replacement" }));
    await waitFor(() => expect(host.saveLiveDocumentAsProfileResume).toHaveBeenCalledWith(THREAD_ID, "staff-resume", 2, SURFACE_V2));
  });

  test("lets the user add a comment, reply, resolve, and ask the assistant to address open comments", async () => {
    const doc = sampleDoc();
    const afterAdd: LiveDocumentPayload = {
      ...doc,
      docRev: 2,
      updatedBy: "user",
      comments: [
        ...doc.comments,
        {
          id: "c-2",
          author: "user",
          body: "Can you tighten the summary for Stripe?",
          status: "open",
          replies: [],
          createdAt: "2026-12-10T18:05:00.000Z",
        },
      ],
    };
    const afterResolve: LiveDocumentPayload = {
      ...afterAdd,
      docRev: 3,
      comments: afterAdd.comments.map((c) => (c.id === "c-1" ? { ...c, status: "resolved" } : c)),
    };

    const commentLiveDocument = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, document: afterAdd, surfaceId: SURFACE_V2, rev: 2, commentId: "c-2" })
      .mockResolvedValueOnce({ ok: true, document: afterResolve, surfaceId: SURFACE_V3, rev: 3, commentId: "c-1" });
    const onSteer = vi.fn();

    render(
      <AgentHostProvider host={makeHost({ commentLiveDocument })}>
        <LiveDocumentView threadId={THREAD_ID} element={makeElement(doc)} onSteer={onSteer} />
      </AgentHostProvider>,
    );

    const comments = screen.getByTestId("live-doc-comments");
    fireEvent.click(within(comments).getByRole("button", { name: "Add comment" }));
    const composer = screen.getByTestId("live-doc-comment-composer");
    fireEvent.change(within(composer).getByLabelText("New comment"), {
      target: { value: "Can you tighten the summary for Stripe?" },
    });
    fireEvent.click(within(composer).getByRole("button", { name: "Post comment" }));

    await waitFor(() => {
      expect(commentLiveDocument).toHaveBeenCalledWith(THREAD_ID, {
        documentId: "staff-resume",
        expectedSurfaceId: SURFACE_V1,
        action: "add",
        body: "Can you tighten the summary for Stripe?",
      });
    });
    expect(within(comments).getByText("Can you tighten the summary for Stripe?")).toBeTruthy();

    // Resolve c-1
    const c1Card = comments.querySelector('[data-comment-card="c-1"]') as HTMLElement;
    fireEvent.click(within(c1Card).getByRole("button", { name: "Resolve" }));
    await waitFor(() => {
      expect(commentLiveDocument).toHaveBeenCalledWith(THREAD_ID, {
        documentId: "staff-resume",
        expectedSurfaceId: SURFACE_V2,
        action: "resolve",
        commentId: "c-1",
      });
    });

    // Click "Ask assistant to address open comments (1)"
    fireEvent.click(within(comments).getByRole("button", { name: /Ask assistant to address open comments \(1\)/ }));
    expect(onSteer).toHaveBeenCalledWith(expect.stringContaining("documentId: staff-resume"));
  });

  test("a workspace refresh never rebases a draft over newer text or loses it when reviewing changes", async () => {
    const v1 = sampleDoc();
    const v2 = sampleDoc({ docRev: 2, content: "Assistant revision" });
    const v3 = sampleDoc({ docRev: 3, content: "A newer revision" });
    const saveLiveDocument = vi.fn(async () => ({
      ok: false as const, reason: "conflict" as const, currentDocRev: 3, currentDocument: v3,
      currentSurfaceId: SURFACE_V3, currentEarlierIds: [SURFACE_V2, SURFACE_V1],
    }));
    const host = makeHost({ saveLiveDocument });
    const onSteer = vi.fn();
    const view = (doc: LiveDocumentPayload) => (
      <AgentHostProvider host={host}>
        <LiveDocumentView threadId={THREAD_ID} element={makeElement(doc)} onSteer={onSteer} />
      </AgentHostProvider>
    );
    const { rerender } = render(view(v1));
    const edit = () => fireEvent.click(screen.getByRole("radio", { name: "Edit" }));
    const editor = () => screen.getByLabelText("Document content (Markdown)") as HTMLTextAreaElement;
    const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
    edit();
    fireEvent.change(editor(), { target: { value: "My draft" } });
    rerender(view(v2));
    expect(button("Save").getAttribute("aria-disabled")).toBe("true");
    expect(button("Save & ask assistant").getAttribute("aria-disabled")).toBe("true");
    fireEvent.keyDown(editor(), { ctrlKey: true, key: "s" });
    fireEvent.keyDown(editor(), { metaKey: true, key: "s" });
    expect(saveLiveDocument).not.toHaveBeenCalled();
    expect(onSteer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: "Review" }));
    expect(screen.getByText("Assistant revision")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "History" }));
    await waitFor(() => expect(host.listLiveDocumentVersions).toHaveBeenCalled());
    edit();
    expect(editor().value).toBe("My draft");
    fireEvent.click(button("Save my version anyway"));
    expect(saveLiveDocument).toHaveBeenCalledWith(THREAD_ID, expect.objectContaining({
      content: "My draft", expectedDocRev: 2, expectedSurfaceId: SURFACE_V2,
    }));
    await screen.findByText(/document moved to v3/);
    expect(editor().value).toBe("My draft");
    fireEvent.click(button("Load latest"));
    expect(editor().value).toBe(v3.content);
    expect(screen.queryByText("Unsaved edits")).toBeNull();
  });

  test("unsent replies and comments stay available to copy without attaching to a replacement", () => {
    const commentLiveDocument = vi.fn();
    const { button, refresh } = renderEditor(makeHost({ commentLiveDocument }));
    fireEvent.click(button("Reply"));
    fireEvent.change(screen.getByLabelText("Reply to c-1"), { target: { value: "My first reply" } });
    fireEvent.click(button("Add comment"));
    fireEvent.change(screen.getByLabelText("New comment"), { target: { value: "My first comment" } });
    refresh(makeElement(sampleDoc({ title: "New résumé" }), REPLACEMENT));
    expect(screen.queryByRole("button", { name: /^Post (reply|comment)$/ })).toBeNull();
    expect((screen.getByLabelText("Unsent reply") as HTMLTextAreaElement).value).toBe("My first reply");
    expect((screen.getByLabelText("Unsent comment") as HTMLTextAreaElement).value).toBe("My first comment");
    fireEvent.click(button("Discard reply"));
    fireEvent.click(button("Discard comment"));
    fireEvent.click(button("Reply"));
    expect((screen.getByLabelText("Reply to c-1") as HTMLTextAreaElement).value).toBe("");
    expect(commentLiveDocument).not.toHaveBeenCalled();
  });

  test("a comment-only refresh preserves a reply until the original thread is removed or reused", () => {
    const { button, refresh } = renderEditor(makeHost());
    fireEvent.click(button("Reply"));
    fireEvent.change(screen.getByLabelText("Reply to c-1"), { target: { value: "My draft" } });
    refresh(makeElement(sampleDoc({ docRev: 2 })));
    expect((screen.getByLabelText("Reply to c-1") as HTMLTextAreaElement).value).toBe("My draft");
    refresh(makeElement(sampleDoc({
      docRev: 3, comments: [{ ...sampleDoc().comments[0], body: "A completely different question" }],
    })));
    expect(screen.queryByRole("button", { name: "Post reply" })).toBeNull();
    expect((screen.getByLabelText("Unsent reply") as HTMLTextAreaElement).value).toBe("My draft");
  });

  test("a stale comment action explains why the change was refused outside the composer", async () => {
    const commentLiveDocument = vi.fn().mockResolvedValue({
      ok: false, reason: "invalid", message: "Review the latest version before commenting.",
    });
    const { button } = renderEditor(makeHost({ commentLiveDocument }));
    fireEvent.click(button("Resolve"));
    expect((await screen.findByText(/review the latest version before commenting/i)).closest('[role="alert"]')).toBeTruthy();
  });

  test.each([
    sampleDoc({ content: "Replacement" }),
    sampleDoc(),
    sampleDoc({ docRev: 2, comments: [] }),
  ])("a new surface outside the draft's history requires explicit overwrite (v$docRev)", async (replacement) => {
    const saveLiveDocument = vi.fn().mockResolvedValue({ ok: false, reason: "invalid", message: "Rejected" });
    const { edit, editor, refresh, button, onSteer } = renderEditor(makeHost({ saveLiveDocument }));
    edit("My draft");
    refresh(makeElement(replacement, REPLACEMENT));
    expect(editor().value).toBe("My draft");
    expect(button("Save").getAttribute("aria-disabled")).toBe("true");
    expect(button("Save & ask assistant").getAttribute("aria-disabled")).toBe("true");
    fireEvent.keyDown(editor(), { ctrlKey: true, key: "s" });
    expect(saveLiveDocument).not.toHaveBeenCalled();
    expect(onSteer).not.toHaveBeenCalled();
    fireEvent.click(button("Save my version anyway"));
    expect(saveLiveDocument).toHaveBeenCalledWith(THREAD_ID, expect.objectContaining({
      content: "My draft", expectedDocRev: replacement.docRev, expectedSurfaceId: REPLACEMENT,
    }));
    await screen.findByText("Rejected");
    fireEvent.click(button("Load latest"));
    expect(editor().value).toBe(replacement.content);
  });

  test("a conflict at the same slug and revision uses the server's new surface for a guarded retry", async () => {
    const saveLiveDocument = vi.fn()
      .mockResolvedValueOnce({
        ok: false, reason: "conflict", currentDocRev: 1, currentSurfaceId: REPLACEMENT,
        currentDocument: sampleDoc({ content: "Replacement" }), currentEarlierIds: [],
      })
      .mockResolvedValueOnce({ ok: false, reason: "invalid", message: "Rejected" });
    const { edit, editor, button } = renderEditor(makeHost({ saveLiveDocument }));
    edit("My draft");
    fireEvent.click(button("Save"));
    await screen.findByRole("button", { name: "Save my version anyway" });
    expect(editor().value).toBe("My draft");
    const alerts = within(screen.getByTestId("live-doc-editor")).getAllByRole("alert").filter((el) => el.textContent);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].textContent).toMatch(/replaced/i);
    fireEvent.click(button("Save my version anyway"));
    expect(saveLiveDocument).toHaveBeenLastCalledWith(THREAD_ID, expect.objectContaining({
      content: "My draft", expectedDocRev: 1, expectedSurfaceId: REPLACEMENT,
    }));
    await screen.findByText("Rejected");
  });

  test("a comment-only race announces that Save failed and keeps the draft ready for retry", async () => {
    const saveLiveDocument = vi.fn()
      .mockResolvedValueOnce({
        ok: false, reason: "conflict", currentDocRev: 2, currentDocument: sampleDoc({ docRev: 2, comments: [] }),
        currentSurfaceId: SURFACE_V2, currentEarlierIds: [SURFACE_V1],
      })
      .mockResolvedValueOnce({
        ok: true, document: sampleDoc({ content: "My draft", docRev: 3, comments: [] }), surfaceId: SURFACE_V3, rev: 3,
      });
    const { edit, editor, button } = renderEditor(makeHost({ saveLiveDocument }));
    edit("My draft");
    fireEvent.click(button("Save"));
    expect((await screen.findByText(/not saved/i)).closest('[role="alert"]')).toBeTruthy();
    expect(editor().value).toBe("My draft");
    fireEvent.click(button("Save"));
    await screen.findByText("v3");
    expect(saveLiveDocument).toHaveBeenLastCalledWith(THREAD_ID, expect.objectContaining({
      expectedDocRev: 2, expectedSurfaceId: SURFACE_V2, content: "My draft",
    }));
    expect(screen.queryByText(/not saved/i)).toBeNull();
  });

  test("a replacement invalidates confirmation and updates a clean editor at the same revision", async () => {
    const host = makeHost();
    const { editor, refresh, button } = renderEditor(host);
    fireEvent.click(button("Use as profile résumé"));
    refresh(makeElement(sampleDoc({ content: "Replacement" }), REPLACEMENT));
    expect(screen.queryByText("Confirm replacement")).toBeNull();
    expect(editor().value).toBe("Replacement");
    fireEvent.click(button("Use as profile résumé"));
    fireEvent.click(button("Confirm replacement"));
    await waitFor(() => expect(host.saveLiveDocumentAsProfileResume).toHaveBeenCalledWith(THREAD_ID, "staff-resume", 1, REPLACEMENT));
  });

  test.each([1, 2])("an optimistic v2 never masks an unrelated v%i, including pending confirmation", async (docRev) => {
    const host = makeHost({
      saveLiveDocument: vi.fn().mockResolvedValue({
        ok: true, document: sampleDoc({ content: "My draft", docRev: 2 }), surfaceId: SURFACE_V2, rev: 2,
      }),
    });
    const { edit, editor, refresh, button } = renderEditor(host);
    edit("My draft");
    fireEvent.click(button("Save"));
    await screen.findByText("v2");
    fireEvent.click(button("Use as profile résumé"));
    expect(screen.getByText("Confirm replacement")).toBeTruthy();
    refresh(makeElement(sampleDoc({ content: "Replacement", docRev }), REPLACEMENT));
    expect(screen.queryByText("Confirm replacement")).toBeNull();
    expect(editor().value).toBe("Replacement");
  });

  test.each([true, false])("Save & ask only sends when its own reload returns the saved document (match=%s)", async (matches) => {
    const saved = sampleDoc({ content: "My draft", docRev: 2 });
    const workspace = (doc: HostLiveDocumentElement, rev: number) => ({
      surfaceId: `workspace-${rev}`, rev, focusTabId: "resume", gathered: emptyGathered(), rows: {},
      codeViewsEnabled: false, tabOfSurface: {}, tabs: [{ id: "resume", label: doc.title, elements: [doc] }],
    });
    const next = matches ? makeElement(saved) : makeElement(sampleDoc({ content: "Replacement" }), REPLACEMENT);
    const host = makeHost({
      saveLiveDocument: async () => ({ ok: true, document: saved, surfaceId: SURFACE_V2, rev: 2 }),
      loadWorkspace: async () => ({ workspace: workspace(next, 4), memo: null }),
    });
    const onSteer = vi.fn();
    function Workspace() {
      const state = useWorkspace({
        threadId: THREAD_ID, initial: { workspace: workspace(makeElement(), 1), memo: null }, load: host.loadWorkspace,
      });
      const element = state.workspace!.tabs[0].elements[0];
      if (element.kind !== "document") throw new Error("expected document");
      return <LiveDocumentView threadId={THREAD_ID} element={element} onRefreshWorkspace={state.refresh} onSteer={onSteer} />;
    }
    render(<AgentHostProvider host={host}><Workspace /></AgentHostProvider>);
    fireEvent.click(screen.getByRole("radio", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Document content (Markdown)"), { target: { value: "My draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Save & ask assistant" }));
    if (matches) await waitFor(() => expect(onSteer).toHaveBeenCalledTimes(1));
    else {
      expect((await screen.findByText(/assistant.*not asked/i)).closest('[role="alert"]')).toBeTruthy();
      expect(onSteer).not.toHaveBeenCalled();
    }
  });

  test("a delayed save result cannot clear a draft or ask about a replacement that arrived while saving", async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<AgentHost["saveLiveDocument"]>>>();
    const { edit, editor, refresh, button, onSteer } = renderEditor(makeHost({ saveLiveDocument: () => pending.promise }));
    edit("My draft");
    fireEvent.click(button("Save & ask assistant"));
    refresh(makeElement(sampleDoc({ content: "Replacement" }), REPLACEMENT));
    await act(async () => pending.resolve({
      ok: true, document: sampleDoc({ content: "My draft", docRev: 2 }), surfaceId: SURFACE_V2, rev: 2,
    }));
    expect(onSteer).not.toHaveBeenCalled();
    expect(editor().value).toBe("My draft");
    fireEvent.click(button("Load latest"));
    expect(editor().value).toBe("Replacement");
  });

  test.each([
    { dirty: true, incoming: sampleDoc({ docRev: 2, comments: [] }) },
    { dirty: false, incoming: sampleDoc({ docRev: 2, content: "Assistant revision" }) },
  ])("a failed Save & ask is announced even without a manual conflict (dirty=$dirty)", async ({ dirty, incoming }) => {
    const saveLiveDocument = vi.fn()
      .mockResolvedValueOnce({
        ok: false, reason: "conflict", currentDocRev: 2, currentDocument: incoming,
        currentSurfaceId: SURFACE_V2, currentEarlierIds: [SURFACE_V1],
      })
      .mockResolvedValueOnce({ ok: false, reason: "invalid", message: "Rejected" });
    const { edit, editor, button, onSteer } = renderEditor(makeHost({ saveLiveDocument }));
    if (dirty) edit("My draft");
    fireEvent.click(button("Save & ask assistant"));
    expect((await screen.findByText(/assistant.*not asked/i)).closest('[role="alert"]')).toBeTruthy();
    expect(onSteer).not.toHaveBeenCalled();
    expect(editor().value).toBe(dirty ? "My draft" : incoming.content);
    expect(screen.queryByText("Save my version anyway")).toBeNull();
    fireEvent.click(button("Save & ask assistant"));
    expect(saveLiveDocument).toHaveBeenLastCalledWith(THREAD_ID, expect.objectContaining({
      content: editor().value, expectedDocRev: 2, expectedSurfaceId: SURFACE_V2,
    }));
    await screen.findByText("Rejected");
  });

  test("clean editors follow new revisions, and comment-only updates keep the draft", () => {
    const host = makeHost();
    const view = (doc: LiveDocumentPayload) => (
      <AgentHostProvider host={host}>
        <LiveDocumentView threadId={THREAD_ID} element={makeElement(doc)} />
      </AgentHostProvider>
    );
    const { rerender } = render(view(sampleDoc()));
    fireEvent.click(screen.getByRole("radio", { name: "Edit" }));
    const v2 = sampleDoc({ docRev: 2, title: "Updated title" });
    rerender(view(v2));
    const title = screen.getByLabelText("Document title") as HTMLInputElement;
    expect(title.value).toBe(v2.title);
    expect(screen.queryByText("Unsaved edits")).toBeNull();
    fireEvent.change(title, { target: { value: "Local title" } });
    rerender(view({ ...v2, docRev: 3, comments: [] }));
    expect(title.value).toBe("Local title");
    expect(screen.queryByText(/document moved/)).toBeNull();
    expect(screen.getByText("Unsaved edits")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(title.value).toBe(v2.title);
  });

  test("a résumé replacement needs a clean draft and fresh confirmation of the displayed revision", () => {
    const host = makeHost();
    const view = (doc: LiveDocumentPayload) => (
      <AgentHostProvider host={host}>
        <LiveDocumentView threadId={THREAD_ID} element={makeElement(doc)} />
      </AgentHostProvider>
    );
    const { rerender } = render(view(sampleDoc()));
    const promote = () => screen.getByRole("button", { name: "Use as profile résumé" }) as HTMLButtonElement;
    fireEvent.click(promote());
    expect(screen.getByText("Confirm replacement")).toBeTruthy();
    rerender(view(sampleDoc({ docRev: 2, content: "Assistant revision" })));
    expect(screen.queryByText("Confirm replacement")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Edit" }));
    fireEvent.click(promote());
    fireEvent.change(screen.getByLabelText("Document title"), { target: { value: "Local title" } });
    expect(promote().getAttribute("aria-disabled")).toBe("true");
    expect(screen.queryByText("Confirm replacement")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(promote().getAttribute("aria-disabled")).not.toBe("true");
    expect(screen.queryByText("Confirm replacement")).toBeNull();
    expect(host.saveLiveDocumentAsProfileResume).not.toHaveBeenCalled();
  });

  test("History ignores a delayed list for the previous document and only offers the new versions", async () => {
    const pending = Promise.withResolvers<LiveDocumentVersionSummary[]>();
    const version = (surfaceId: string, changeSummary: string): LiveDocumentVersionSummary => ({
      ...sampleDoc(), surfaceId, changeSummary, openCommentCount: 1, contentPreview: changeSummary,
    });
    const listLiveDocumentVersions = vi.fn()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce([version(REPLACEMENT, "Replacement revision")]);
    const { refresh } = renderEditor(makeHost({ listLiveDocumentVersions }));
    fireEvent.click(screen.getByRole("radio", { name: "History" }));
    refresh(makeElement(sampleDoc({ title: "New résumé" }), REPLACEMENT));
    await act(async () => pending.resolve([version(SURFACE_V1, "Old revision")]));
    expect(await screen.findByText("Replacement revision")).toBeTruthy();
    expect(screen.queryByText("Old revision")).toBeNull();
    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
  });

  test("loads history and restores an earlier revision, and confirms profile résumé promotion", async () => {
    const docV2 = sampleDoc({ docRev: 2, content: "# Alex Rivera\n\nUpdated text." });
    const listLiveDocumentVersions = vi.fn(async () => [
      {
        surfaceId: SURFACE_V2,
        docRev: 2,
        title: "Staff Backend Résumé",
        updatedBy: "user" as const,
        updatedAt: "2026-12-10T18:10:00.000Z",
        changeSummary: "Direct edit",
        openCommentCount: 1,
        contentPreview: "# Alex Rivera · Updated text.",
        content: "# Alex Rivera\n\nUpdated text.",
      },
      {
        surfaceId: SURFACE_V1,
        docRev: 1,
        title: "Staff Backend Résumé",
        updatedBy: "agent" as const,
        updatedAt: "2026-12-10T18:00:00.000Z",
        changeSummary: "Initial draft",
        openCommentCount: 1,
        contentPreview: "# Alex Rivera · Built distributed ledger",
        content: "# Alex Rivera\n\nOriginal draft.",
      },
    ]);
    const restoredDoc = sampleDoc({ docRev: 3, content: "# Alex Rivera\n\nOriginal draft.", changeSummary: "Restored from v1" });
    const restoreLiveDocumentVersion = vi.fn(async () => ({ ok: true as const, document: restoredDoc, surfaceId: SURFACE_V3, rev: 4 }));
    const saveLiveDocumentAsProfileResume = vi.fn(async () => ({ ok: true as const, changed: true }));

    render(
      <AgentHostProvider host={makeHost({ listLiveDocumentVersions, restoreLiveDocumentVersion, saveLiveDocumentAsProfileResume })}>
        <LiveDocumentView threadId={THREAD_ID} element={makeElement(docV2)} />
      </AgentHostProvider>,
    );

    // Promote to profile résumé requires confirmation
    fireEvent.click(screen.getByRole("button", { name: "Use as profile résumé" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm replacement" }));
    await waitFor(() => {
      expect(saveLiveDocumentAsProfileResume).toHaveBeenCalledWith(THREAD_ID, "staff-resume", 2, SURFACE_V2);
    });

    // Switch to History and restore v1
    fireEvent.click(screen.getByRole("radio", { name: "History" }));
    await waitFor(() => {
      expect(screen.getByText("Initial draft")).toBeTruthy();
    });
    const previews = screen.getAllByRole("button", { name: "Preview" });
    expect(previews).toHaveLength(2);
    fireEvent.click(previews[1]);
    const preview = screen.getByRole("region", { name: "Staff Backend Résumé, version 1 preview" });
    expect(preview.tabIndex).toBe(0);
    expect(preview.textContent).toBe("# Alex Rivera\n\nOriginal draft.");
    fireEvent.click(screen.getByRole("button", { name: "Hide preview" }));
    expect(preview.isConnected).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => {
      expect(restoreLiveDocumentVersion).toHaveBeenCalledWith(THREAD_ID, "staff-resume", SURFACE_V1, SURFACE_V2);
    });
    expect(screen.getByText("Original draft.")).toBeTruthy();
  });
});
