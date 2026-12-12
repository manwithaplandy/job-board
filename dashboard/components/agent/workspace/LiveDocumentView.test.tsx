// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { AgentHostProvider, type AgentHost } from "@/components/agent/agentHost";
import { LiveDocumentView } from "@/components/agent/workspace/LiveDocumentView";
import type { HostLiveDocumentElement } from "@/lib/agent/workspace/host";
import { LIVE_DOCUMENT_VERSION, type LiveDocumentPayload } from "@/lib/agent/workspace/liveDocument";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));

const THREAD_ID = "11111111-1111-4111-8111-111111111111";
const SURFACE_V1 = "33333333-3333-4333-8333-333333333331";
const SURFACE_V2 = "33333333-3333-4333-8333-333333333332";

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

function makeElement(doc: LiveDocumentPayload = sampleDoc()): HostLiveDocumentElement {
  return {
    id: doc.documentId,
    kind: "document",
    type: "LiveDocument",
    title: doc.title,
    surfaceId: SURFACE_V1,
    document: doc,
  };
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

    render(
      <AgentHostProvider host={makeHost({ saveLiveDocument })}>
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
      });
    });
    expect(onRefreshWorkspace).toHaveBeenCalled();
    expect(onSteer).toHaveBeenCalledWith(expect.stringContaining("Principal Backend Résumé"));
    expect(screen.getByText("v2")).toBeTruthy();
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
      .mockResolvedValueOnce({ ok: true, document: afterResolve, surfaceId: SURFACE_V2, rev: 3, commentId: "c-1" });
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
        action: "resolve",
        commentId: "c-1",
      });
    });

    // Click "Ask assistant to address open comments (1)"
    fireEvent.click(within(comments).getByRole("button", { name: /Ask assistant to address open comments \(1\)/ }));
    expect(onSteer).toHaveBeenCalledWith(expect.stringContaining("documentId: staff-resume"));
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
    const restoreLiveDocumentVersion = vi.fn(async () => ({ ok: true as const, document: restoredDoc, surfaceId: SURFACE_V2, rev: 4 }));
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
      expect(saveLiveDocumentAsProfileResume).toHaveBeenCalledWith(THREAD_ID, "staff-resume");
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
      expect(restoreLiveDocumentVersion).toHaveBeenCalledWith(THREAD_ID, "staff-resume", SURFACE_V1);
    });
    expect(screen.getByText("Original draft.")).toBeTruthy();
  });
});
