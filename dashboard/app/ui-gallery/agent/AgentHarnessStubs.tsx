"use client";

import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { createUIMessageStreamResponse, type UIMessageChunk } from "ai";
import type { WorkspaceLoad } from "@/app/actions/agent";
import { AgentHostProvider, type AgentHost } from "@/components/agent/agentHost";
import { LIVE_DOCUMENT, LIVE_DOCUMENT_VERSIONS } from "@/components/agent/workspace/liveDocumentFixture";
import { OUTPUT_LIMIT_CODE } from "@/lib/agent/config";
import type { Op } from "@/lib/agent/workspace/ops";
import { WorkspaceActionsContext, type WorkspaceActions } from "@/components/workspaces/WorkspaceActions";

/**
 * The stubs of the agent harness (page.tsx). The page is a SERVER component composed as app/page.tsx
 * is, so its stubs live here, in a client provider:
 *
 * - fetch: the agent's client code reaches three route handlers with fetch (the chat's transport, the upload,
 *   the review poll). While this provider is mounted, and only then, window.fetch answers exactly those three
 *   same-origin paths in the browser: a reply streams in word by word, an upload comes back attached, the review
 *   poll finds nothing running. With `fail`, a send gets a 500, an upload is refused and a workspace action fails.
 *   With `cutoff`, a reply stops after three words with the route's output-limit code (a turn cut off at its
 *   output limit, main #87). With `grows`, a reply is long and arrives a paragraph at a time, and the reload at
 *   the turn's end reads back a workspace the page did not have. With grows=workspace, an edit halfway through
 *   the reply triggers that reload while the reply is still coming in. On unmount (a client-side
 *   navigation out of the harness) the native fetch is put back. Any other non-GET request made through fetch
 *   (a server action is a POST with a Next-Action header), and any other request to a route handler (/api/**)
 *   whatever its method, is refused and recorded, never sent.
 * - the agent host (components/agent/agentHost.tsx): every server action the agent page calls and every
 *   navigation it makes on its own, as gallery-local stand-ins. A conversation opens at
 *   /ui-gallery/agent?state=…&t=…; a navigation anywhere else is recorded and not made.
 * - the workspace actions (the activity footer's Undo), and the sandbox frame's describe and report calls.
 *
 * Nothing here can reach a model or a database. What the stubs answered is recorded in
 * [data-testid=agent-harness-posted], the host's calls in [data-testid=agent-harness-host] and anything refused in
 * [data-testid=agent-harness-blocked] (each as JSON text), so a spec can check what the page asked for.
 */
export const HARNESS_REPLY_WORDS = ["Here", "is", "what", "I", "found:", "Acme", "fits", "you", "best."];
// Between words, so a spec can see the reply stream (the log busy, the working row) before it settles.
const WORD_MS = 250;
/** The only paths the fetch stub answers, on the page's own origin. */
const STUBBED_PATHS = ["/api/agent", "/api/agent/upload", "/api/review/request"] as const;

type Posted = { url: string; body: unknown };
type HostCall = { call: string; args: unknown[] };
/** How every refusal by the gallery starts, in the console and in the error a refused fetch rejects with. */
export const REFUSED = "The gallery refused";

export type Blocked = { kind: "request" | "navigation"; method?: string; url: string; serverAction?: boolean };

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** How many words of the reply arrive before a cut-off turn's stream ends in the output-limit error. */
const CUTOFF_AFTER = 3;

/** How many paragraphs a growing reply has, and its last line (a spec finds the reply's end by it). */
export const GROWING_PARAGRAPHS = 14;
export const GROWING_LAST_LINE = "That is the last line of the reply.";
// Each paragraph opens "Point N of 14:", so a spec can tell how far the reply has come.
const GROWING_PARAGRAPH =
  "Acme Systems fits you best: the role is remote, the pay band starts above your floor and the team builds the developer tooling you have spent the last four years on.";
// Between paragraphs: long enough for a frame to be painted after each, short enough for a spec to sit through.
const PARAGRAPH_MS = 120;

type Growth = "finish" | "workspace";

// The new focus tab in the workspace returned by the harness's reload.
const ADD_FOCUS_TAB = {
  op: "add_tab", tabId: "focus", label: "Acme in focus",
  elements: [{ id: "focus-acme", type: "JobSpotlight", jobId: "greenhouse:acme:1001" }],
} satisfies Op;

function streamedReply(cutoff = false, grows?: Growth): Response {
  const stream = new ReadableStream<UIMessageChunk>({
    async start(controller) {
      const id = `harness-${Date.now()}`;
      // Time for the reader to scroll while the provisional working row is still in place.
      if (grows === "workspace") await sleep(1_200);
      controller.enqueue({ type: "start", messageId: id });
      controller.enqueue({ type: "start-step" });
      controller.enqueue({ type: "text-start", id: "t1" });
      if (grows) {
        let textId = "t1";
        for (let i = 1; i <= GROWING_PARAGRAPHS; i++) {
          await sleep(grows === "workspace" ? 350 : PARAGRAPH_MS);
          if (grows === "workspace" && i === 8) {
            controller.enqueue({ type: "text-end", id: textId });
            controller.enqueue({ type: "tool-input-available", toolName: "edit_workspace", toolCallId: id, input: { ops: [ADD_FOCUS_TAB] } });
            controller.enqueue({
              type: "tool-output-available", toolCallId: id,
              output: {
                outcome: "valid", surfaceId: "00000000-0000-4000-8000-0000000000e1", rev: 3, index: "",
                receipt: { text: `Added tab ${ADD_FOCUS_TAB.label}`, tabId: ADD_FOCUS_TAB.tabId, elementIds: ADD_FOCUS_TAB.elements.map((element) => element.id) },
              },
            });
            controller.enqueue({ type: "finish-step" });
            controller.enqueue({ type: "start-step" });
            textId = "t2";
            controller.enqueue({ type: "text-start", id: textId });
          }
          controller.enqueue({ type: "text-delta", id: textId, delta: `${i === 1 ? "" : "\n\n"}Point ${i} of ${GROWING_PARAGRAPHS}: ${GROWING_PARAGRAPH}` });
        }
        await sleep(PARAGRAPH_MS);
        controller.enqueue({ type: "text-delta", id: textId, delta: `\n\n${GROWING_LAST_LINE}` });
        controller.enqueue({ type: "text-end", id: textId });
        controller.enqueue({ type: "finish-step" });
        controller.enqueue({ type: "finish" });
        controller.close();
        return;
      }
      for (const [i, word] of HARNESS_REPLY_WORDS.entries()) {
        await sleep(WORD_MS);
        controller.enqueue({ type: "text-delta", id: "t1", delta: i === 0 ? word : ` ${word}` });
        if (cutoff && i + 1 === CUTOFF_AFTER) {
          // What the route sends for a step that hit its output limit: the fixed code, never the provider's words.
          controller.enqueue({ type: "error", errorText: OUTPUT_LIMIT_CODE });
          controller.close();
          return;
        }
      }
      controller.enqueue({ type: "text-end", id: "t1" });
      controller.enqueue({ type: "finish-step" });
      controller.enqueue({ type: "finish" });
      controller.close();
    },
  });
  return createUIMessageStreamResponse({ stream });
}

async function bodyOf(init: RequestInit | undefined): Promise<unknown> {
  const body = init?.body;
  if (typeof body === "string") {
    try {
      return JSON.parse(body) as unknown;
    } catch {
      return body;
    }
  }
  if (body instanceof FormData) {
    const file = body.get("file");
    return { file: file instanceof File ? file.name : null };
  }
  return null;
}

export function requestOf(input: RequestInfo | URL, init: RequestInit | undefined): { url: URL; method: string; headers: Headers } {
  const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  return { url: new URL(href, window.location.href), method, headers };
}

type Answer = { fail: boolean; cutoff?: boolean; grows?: Growth; record: (p: Posted) => void };

async function answer(path: (typeof STUBBED_PATHS)[number], init: RequestInit | undefined, { fail, cutoff = false, grows, record }: Answer): Promise<Response> {
  if (path === "/api/review/request") return Response.json({ status: null });
  if (path === "/api/agent/upload") {
    const body = await bodyOf(init);
    record({ url: path, body });
    await sleep(WORD_MS);
    if (fail) return Response.json({ error: "too_large" }, { status: 413 });
    const filename = typeof body === "object" && body !== null && "file" in body && typeof body.file === "string" ? body.file : "upload.pdf";
    return Response.json({ document: { id: crypto.randomUUID(), filename, kind: "resume" } });
  }
  record({ url: path, body: await bodyOf(init) });
  if (fail) {
    await sleep(WORD_MS);
    return Response.json({ error: "internal" }, { status: 500 });
  }
  return streamedReply(cutoff, grows);
}

/** A request for one of this app's route handlers (/api/**), whatever it asks: a read of one is still production's. */
export function isRouteHandlerRequest(url: URL): boolean {
  return url.origin === window.location.origin && (url.pathname === "/api" || url.pathname.startsWith("/api/"));
}

/**
 * The fetch the harness installs: the three stubbed paths answered here, and everything else that could reach the
 * app's own server code refused. That is every request that is not a GET or a HEAD (a server action is a POST), and
 * every request to a route handler (/api/**) whatever its method: a GET handler answers with the visitor's own data,
 * read with their credentials, and can record what it served (Task M fix round 2, A1: the gallery board read the
 * visitor's saved filters and asked for a job's detail). What is left goes on: a page the gallery navigates to,
 * a framework asset, /_next/**, another origin's GET.
 * With no `answers` nothing is stubbed: that is the seal every gallery page stands on (../GallerySeal.tsx).
 */
export function harnessFetch(real: typeof fetch, answers: Answer | null, block: (b: Blocked) => void): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const { url, method, headers } = requestOf(input, init);
    const sameOrigin = url.origin === window.location.origin;
    const stubbed = answers && sameOrigin ? STUBBED_PATHS.find((p) => p === url.pathname) : undefined;
    if (answers && stubbed) return answer(stubbed, init, answers);
    const writes = method !== "GET" && method !== "HEAD";
    if (writes || isRouteHandlerRequest(url)) {
      block({ kind: "request", method, url: url.href, serverAction: headers.has("next-action") });
      // Said aloud as well: the record above is lost if the page navigates, and a developer should see it.
      console.warn(`${REFUSED} ${method} ${url.pathname}${headers.has("next-action") ? " (a server action)" : ""}`);
      throw new TypeError(`${REFUSED} ${method} ${url.pathname}: ${writes ? "the gallery never writes" : "the gallery asks the app's server for nothing, and no stand-in answers this"}.`);
    }
    return real(input, init);
  };
}

/** Where a conversation opens inside the harness. */
export function harnessThreadHref(state: string, id: string, compare?: readonly [string, string]): string {
  const params = new URLSearchParams({ state, t: id });
  if (compare) params.set("compare", compare.join(","));
  return `/ui-gallery/agent?${params.toString()}`;
}

const isGalleryHref = (href: string) => href.startsWith("/ui-gallery/") && !href.startsWith("//");

const GALLERY_TOAST = "Nothing was saved: this is the gallery.";

// The page's own fetch, kept once while any harness provider is mounted, with the providers that are (fix round 2,
// A7). The last mounted provider's stub answers; when the count returns to zero the kept original is put back,
// whatever order the providers unmounted in.
let original: typeof fetch | null = null;
const mountedStubs: (typeof fetch)[] = [];

/** The fetch that was there before the first harness provider mounted (the current one when none is mounted). */
export function fetchBeforeHarness(): typeof fetch {
  return original ?? window.fetch;
}

/**
 * Installs `stub` for one mounted provider; the returned cleanup removes it, restoring the original after the last.
 * The stub is installed first and recorded after (fix round 3, A7), so an assignment that throws leaves no entry.
 *
 * `base` is the gallery's seal (../GallerySeal.tsx): it goes UNDER every harness's stub, whichever mounted first
 * (a page's effects run before its layout's), so a harness's answers still reach the page and the seal is what is
 * left when the harness unmounts.
 */
export function mountHarnessFetch(stub: typeof fetch, base = false): () => void {
  const before = window.fetch;
  const top = base ? (mountedStubs.at(-1) ?? stub) : stub;
  window.fetch = top;
  if (mountedStubs.length === 0) original = before;
  if (base) mountedStubs.unshift(stub);
  else mountedStubs.push(stub);
  return () => {
    const i = mountedStubs.lastIndexOf(stub);
    if (i !== -1) mountedStubs.splice(i, 1);
    const top = mountedStubs.at(-1);
    if (top) window.fetch = top;
    else if (original) {
      window.fetch = original;
      original = null;
    }
  };
}

export function AgentHarnessStubs({
  state,
  fail,
  cutoff = false,
  grows,
  workspace,
  threadHref,
  children,
}: {
  state: string;
  fail: boolean;
  /** A sent turn is cut off at its output limit after a few words. */
  cutoff?: boolean;
  /**
   * A sent turn's reply is long and arrives a paragraph at a time, and once a turn was sent a reload reads back this
   * workspace instead of the state's own: the reply that opens the workspace pane.
   */
  grows?: { when: Growth; load: WorkspaceLoad };
  /** The state's workspace and memo rows, as the page was given them: what a reload reads back. */
  workspace?: WorkspaceLoad;
  /** Where a conversation opens, when not in the agent harness (a state page opens it on itself). */
  threadHref?: AgentHost["threadHref"];
  children: ReactNode;
}) {
  const router = useRouter();
  const [posted, setPosted] = useState<Posted[]>([]);
  const [calls, setCalls] = useState<HostCall[]>([]);
  const [blocked, setBlocked] = useState<Blocked[]>([]);
  const created = useRef(0);
  const sent = useRef(0);
  const hostLog = useRef<HTMLOutputElement>(null);

  // A layout effect of this provider runs before any passive effect of the page under it (the review poll starts
  // in one), and its cleanup runs when the harness unmounts, so the stub lives exactly as long as the harness.
  useLayoutEffect(() => {
    const record = (p: Posted) => {
      if (p.url === "/api/agent") sent.current += 1;
      setPosted((all) => [...all, p]);
    };
    const installed = harnessFetch(fetchBeforeHarness(), { fail, cutoff, grows: grows?.when, record }, (b) => setBlocked((all) => [...all, b]));
    const unmount = mountHarnessFetch(installed);
    // A quiet network can precede React attaching the controls in a cold build.
    const log = hostLog.current;
    if (log) log.dataset.ready = "true";
    return () => {
      if (log) delete log.dataset.ready;
      unmount();
    };
  }, [fail, cutoff, grows]);

  const host = useMemo<AgentHost>(() => {
    const log = (call: string, ...args: unknown[]) => setCalls((all) => [...all, { call, args }]);
    const go = (how: "push" | "replace") => (href: string) => {
      log(how, href);
      if (isGalleryHref(href)) router[how](href);
      else setBlocked((all) => [...all, { kind: "navigation", url: href }]);
    };
    return {
      newThread: async () => {
        log("newThread");
        created.current += 1;
        return { id: `harness-new-${created.current}` };
      },
      renameThread: async (id, title) => (log("renameThread", id, title), { ok: true }),
      describeApproval: async (threadId, approvalId) => (log("describeApproval", threadId, approvalId), { status: "invalid" }),
      // With `fail`, a workspace control's action fails too, for the error toast.
      executeIntent: async (threadId, surfaceId, raw, source) => {
        log("executeIntent", threadId, surfaceId, raw, source);
        if (fail) throw new Error("The gallery's action failed, as asked (?fail=1).");
        return { kind: "done", toast: GALLERY_TOAST };
      },
      executeMemoIntent: async (threadId, raw) => (log("executeMemoIntent", threadId, raw), { kind: "done", toast: GALLERY_TOAST }),
      confirmIntent: async (token) => (log("confirmIntent", token), { kind: "done", toast: GALLERY_TOAST }),
      // A reload reads back the state's workspace, as a successful reload does in production (fix round 4, B1: it
      // answered null, the page's failed reload, so every press in the gallery showed "could not be loaded"). With
      // `fail` it fails. A state with no workspace reloads to none.
      loadWorkspace: async (threadId) => {
        log("loadWorkspace", threadId);
        if (fail) return null;
        if (grows !== undefined && sent.current > 0) return grows.load;
        return workspace ?? { workspace: null, memo: null };
      },
      saveLiveDocument: async (threadId, input) => {
        log("saveLiveDocument", threadId, input.documentId);
        return { ok: false, reason: "invalid", message: "Gallery preview cannot save changes." };
      },
      commentLiveDocument: async (threadId, input) => {
        log("commentLiveDocument", threadId, input.documentId, input.action);
        return { ok: false, reason: "invalid", message: "Gallery preview cannot save comments." };
      },
      listLiveDocumentVersions: async (threadId, documentId) => {
        log("listLiveDocumentVersions", threadId, documentId);
        return !fail && state === "agent-page-live-document" && documentId === LIVE_DOCUMENT.documentId ? LIVE_DOCUMENT_VERSIONS : [];
      },
      restoreLiveDocumentVersion: async (threadId, documentId, targetSurfaceId) => {
        log("restoreLiveDocumentVersion", threadId, documentId, targetSurfaceId);
        return { ok: false, reason: "invalid", message: "Gallery preview cannot restore versions." };
      },
      saveLiveDocumentAsProfileResume: async (threadId, documentId) => {
        log("saveLiveDocumentAsProfileResume", threadId, documentId);
        return { ok: false, message: "Gallery preview cannot update your profile résumé." };
      },
      undo: async (actionId) => (log("undo", actionId), { ok: true }),
      refreshSuggested: async () => (log("refreshSuggested"), 0),
      threadHref: threadHref ?? ((id, compare) => harnessThreadHref(state, id, compare)),
      push: go("push"),
      replace: go("replace"),
      // The sandbox frame's describe and report: no chip from database values, no stored fallback.
      frameServer: {
        describe: async (threadId, surfaceId, name) => (log("frame.describe", threadId, surfaceId, name), null),
        report: async (surfaceId, reason) => (log("frame.report", surfaceId, reason), null),
      },
    };
  }, [router, state, fail, workspace, grows, threadHref]);

  const workspaceActions = useMemo<Partial<WorkspaceActions>>(
    () => ({ undoAgent: host.undo, refreshSuggested: host.refreshSuggested }),
    [host],
  );

  return (
    <AgentHostProvider host={host}>
      <WorkspaceActionsContext.Provider value={workspaceActions}>{children}</WorkspaceActionsContext.Provider>
      <output data-testid="agent-harness-posted" hidden>
        {JSON.stringify(posted)}
      </output>
      <output ref={hostLog} data-testid="agent-harness-host" hidden>
        {JSON.stringify(calls)}
      </output>
      <output data-testid="agent-harness-blocked" hidden>
        {JSON.stringify(blocked)}
      </output>
    </AgentHostProvider>
  );
}
