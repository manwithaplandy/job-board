"use client";

import { useLayoutEffect, useState, type ReactNode } from "react";
import { createUIMessageStreamResponse, type UIMessageChunk } from "ai";

/**
 * The stubs of the agent harness (page.tsx). The page is a SERVER component composed as app/agent/page.tsx
 * is; the agent's client code talks to its routes with fetch (the chat's transport, the upload, the review
 * poll), so this provider answers those requests in the browser instead of the network: a reply streams in
 * word by word, an upload comes back attached, the review poll finds nothing running. With `fail`, a send
 * gets a 500 and an upload is refused, for the error paths. Nothing here can reach a model or a database.
 *
 * Every request the stubs answer is recorded in [data-testid=agent-harness-posted] (its JSON text), so a
 * spec can check what the page sent.
 */
export const HARNESS_REPLY_WORDS = ["Here", "is", "what", "I", "found:", "Acme", "fits", "you", "best."];
// Between words, so a spec can see the reply stream (the log busy, the working row) before it settles.
const WORD_MS = 250;

type Posted = { url: string; body: unknown };
const config: { fail: boolean; record: (p: Posted) => void } = { fail: false, record: () => {} };

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

function streamedReply(): Response {
  const stream = new ReadableStream<UIMessageChunk>({
    async start(controller) {
      const id = `harness-${Date.now()}`;
      controller.enqueue({ type: "start", messageId: id });
      controller.enqueue({ type: "start-step" });
      controller.enqueue({ type: "text-start", id: "t1" });
      for (const [i, word] of HARNESS_REPLY_WORDS.entries()) {
        await sleep(WORD_MS);
        controller.enqueue({ type: "text-delta", id: "t1", delta: i === 0 ? word : ` ${word}` });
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

async function answer(url: string, init: RequestInit | undefined): Promise<Response | null> {
  const path = new URL(url, window.location.href).pathname;
  if (path === "/api/review/request") return Response.json({ status: null });
  if (path === "/api/agent/upload") {
    const body = await bodyOf(init);
    config.record({ url: path, body });
    await sleep(WORD_MS);
    if (config.fail) return Response.json({ error: "too_large" }, { status: 413 });
    const filename = typeof body === "object" && body !== null && "file" in body && typeof body.file === "string" ? body.file : "upload.pdf";
    return Response.json({ document: { id: crypto.randomUUID(), filename, kind: "resume" } });
  }
  if (path === "/api/agent") {
    config.record({ url: path, body: await bodyOf(init) });
    if (config.fail) {
      await sleep(WORD_MS);
      return Response.json({ error: "internal" }, { status: 500 });
    }
    return streamedReply();
  }
  return null;
}

// Installed when this module loads in the browser, before any of the page's effects run (the review poll
// starts on mount).
if (typeof window !== "undefined" && !("__agentHarnessFetch" in window)) {
  const real = window.fetch.bind(window);
  Object.defineProperty(window, "__agentHarnessFetch", { value: true });
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return (await answer(url, init)) ?? real(input, init);
  };
}

export function AgentHarnessStubs({ fail, children }: { fail: boolean; children: ReactNode }) {
  const [posted, setPosted] = useState<Posted[]>([]);
  useLayoutEffect(() => {
    config.fail = fail;
    config.record = (p) => setPosted((all) => [...all, p]);
    return () => {
      config.record = () => {};
    };
  }, [fail]);
  return (
    <>
      {children}
      <output data-testid="agent-harness-posted" hidden>
        {JSON.stringify(posted)}
      </output>
    </>
  );
}
