"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { REFUSED, fetchBeforeHarness, harnessFetch, isRouteHandlerRequest, mountHarnessFetch, requestOf, type Blocked } from "./agent/AgentHarnessStubs";

/**
 * The seal every page under /ui-gallery stands on (layout.tsx). The gallery draws production components with
 * fixed data, for review and for the browser specs, and a signed-in visitor can open it: so nothing a gallery
 * page does may change anything. Each harness gives its components stand-ins for their server actions; this is
 * what holds when one was missed.
 *
 * - fetch: while a gallery page is mounted, every request through window.fetch that is not a GET or a HEAD is
 *   refused in the browser and recorded, never sent (a server action is a POST with a Next-Action header). So is
 *   every request to one of the app's route handlers (/api/**), a GET included: a GET handler answers with the
 *   visitor's own data, read with their credentials, and can record what it served, so the gallery showing it
 *   would be the gallery showing production (Task M fix round 2, A1). What is left goes on: a page the gallery
 *   navigates to, a framework asset, /_next/**, a GET to another origin. A harness that answers some paths itself
 *   (the agent's three route handlers, ./agent/AgentHarnessStubs.tsx; useGalleryAnswers below) sits on top of
 *   this, so its answers still reach the page.
 * - beacons: navigator.sendBeacon is refused and recorded the same way, unless a harness answers it itself.
 * - links: clicking through to a route handler is refused. The sweep also checks hrefs directly, since
 *   opening a URL from the context menu need not dispatch a click on this page.
 * - forms: a native post or a native GET to a route handler is stopped at the window and recorded.
 *   A form React submits (an action function, or an onSubmit that prevents the default)
 *   is already prevented by the time the event gets here and is left alone: what it calls goes through fetch.
 *
 * What was refused is in [data-testid=gallery-blocked] (JSON) and in the console ("The gallery refused POST …"),
 * so a spec can tell a control that reached the seal (a missing stub) from one its harness answered.
 * tests/theme/gallery.spec.ts presses every control of every gallery page and state and fails on either a request
 * that left the page for the app's server code or a refusal recorded here.
 *
 * What this does not see: a request that is not made with fetch or sendBeacon (an image, XMLHttpRequest, an
 * EventSource). No gallery page makes one to the app's server; the sweep watches the network for any that would.
 */

/** A harness's own answer to a beacon: true when it took it (and recorded it), so the seal sends and refuses nothing. */
type BeaconStub = (url: URL, data?: BodyInit | null) => boolean;
const beaconStubs: BeaconStub[] = [];

/** Registers a harness's beacon stub while the harness is mounted; the returned cleanup removes it. */
export function mountBeaconStub(stub: BeaconStub): () => void {
  beaconStubs.push(stub);
  return () => {
    const i = beaconStubs.lastIndexOf(stub);
    if (i !== -1) beaconStubs.splice(i, 1);
  };
}

/** A request a harness answers itself, as its component made it. */
export type GalleryRequest = { url: URL; method: string; body: BodyInit | null | undefined };

type Answerer = { current: (request: GalleryRequest) => Response | Promise<Response> | null };
/** The stand-ins mounted now, in the order they mounted, behind one fetch (`unmountAnswers` takes it down). */
const answerers: Answerer[] = [];
let unmountAnswers: (() => void) | null = null;
const RecordRefusal = createContext<(b: Blocked) => void>(() => {});

/**
 * A harness's own answers to the requests its components make with fetch, reads and writes alike, while the
 * harness is mounted: `answer` returns the response for a same-origin request it stands in for (recording it for
 * the spec), or null, and then the request meets the seal like any other. For a component whose request is its own
 * fetch call, not a prop the harness could replace (the board's filters and postings, the billing buttons).
 *
 * A page can mount several (the profile forms' harness answers the Stripe routes and the résumé extract): a request
 * is offered to each, the last mounted first, and the seal takes what none answers. They share one fetch, because
 * only the last fetch installed is the page's: with one each, what the last did not answer went straight to the
 * seal and the earlier stand-ins were never asked (Task M fix round 1).
 */
export function useGalleryAnswers(answer: (request: GalleryRequest) => Response | Promise<Response> | null): void {
  const block = useContext(RecordRefusal);
  const latest = useRef(answer);
  useLayoutEffect(() => {
    latest.current = answer;
  });
  useLayoutEffect(() => {
    answerers.push(latest);
    if (answerers.length === 1) {
      const sealed = harnessFetch(fetchBeforeHarness(), null, block);
      unmountAnswers = mountHarnessFetch(async (input, init) => {
        const { url, method } = requestOf(input, init);
        if (url.origin === window.location.origin) {
          for (let i = answerers.length - 1; i >= 0; i--) {
            const own = answerers[i].current({ url, method, body: init?.body });
            if (own) return own;
          }
        }
        return sealed(input, init);
      });
    }
    return () => {
      const i = answerers.lastIndexOf(latest);
      if (i !== -1) answerers.splice(i, 1);
      if (answerers.length === 0) {
        unmountAnswers?.();
        unmountAnswers = null;
      }
    };
  }, [block]);
}

/** What the résumé extract stand-in answers with: the text a gallery page's résumé field is given. */
export const GALLERY_EXTRACTED_RESUME = "# Ada Lovelace\n\nText the gallery made up: the file you chose was not sent anywhere.";

/**
 * The résumé field (components/rolefit/ResumeUploadField.tsx) posts a file to POST /api/resume/extract the moment
 * it is chosen: its own fetch, not a prop a harness could replace. Without this the seal refused it and the field
 * said the file could not be read (found by the sweep once it chose a file for every file input: Task M fix round
 * 1, a second correction to B3). A gallery page that draws the field calls this: the request is answered in the
 * browser with fixed text, `record` is told each form field it held (a file as its name, type and size), and
 * nothing leaves the page. `fail` answers as the route does for a file it cannot read.
 */
export function useResumeExtractStandIn(record?: (fields: string[][]) => void, fail = false): void {
  useGalleryAnswers(({ url, method, body }) => {
    if (method !== "POST" || url.pathname !== "/api/resume/extract") return null;
    record?.(body instanceof FormData ? [...body.entries()].map(([field, value]) => (value instanceof File ? [field, value.name, value.type, String(value.size)] : [field, value])) : []);
    return fail ? Response.json({ error: "could not read that file" }, { status: 422 }) : Response.json({ markdown: GALLERY_EXTRACTED_RESUME });
  });
}

/**
 * The root layout's generation provider (components/generation/GenerationToastProvider.tsx) polls
 * GET /api/generations while a generation it was told of is pending: its own fetch, on every page. A gallery page
 * whose stand-in "starts" a generation (the shortlist's and the companies page's Generate buttons) sets that poll
 * going, and it asked the real route with the visitor's credentials (Task M fix round 2, A1: found by the sweep once
 * the seal refused reads of route handlers). A page that can start one calls this: the poll is answered in the
 * browser as the route answers when nothing is running, which is true of the gallery.
 */
export function useGenerationsStandIn(): void {
  useGalleryAnswers(({ url, method }) => (method === "GET" && url.pathname === "/api/generations" ? Response.json({ generations: [] }) : null));
}

export function GallerySeal({ children }: { children: ReactNode }) {
  const [blocked, setBlocked] = useState<Blocked[]>([]);
  const block = useCallback((b: Blocked) => setBlocked((all) => [...all, b]), []);

  useLayoutEffect(() => {
    const unmountFetch = mountHarnessFetch(harnessFetch(fetchBeforeHarness(), null, block), true);
    const onSubmit = (event: SubmitEvent) => {
      const form = event.target;
      if (event.defaultPrevented || !(form instanceof HTMLFormElement)) return;
      const method = (event.submitter?.getAttribute("formmethod") ?? form.method).toUpperCase();
      const url = new URL(event.submitter?.getAttribute("formaction") ?? form.action, document.baseURI);
      if (method === "GET" && !isRouteHandlerRequest(url)) return;
      event.preventDefault();
      block({ kind: "request", method, url: url.href });
      console.warn(`${REFUSED} ${method} ${url.pathname} (a form)`);
    };
    window.addEventListener("submit", onSubmit);
    const onLink = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a[href], area[href]") : null;
      if (!link) return;
      const url = URL.parse(link.getAttribute("href")!, document.baseURI);
      if (!url || !isRouteHandlerRequest(url)) return;
      event.preventDefault();
      event.stopPropagation();
      block({ kind: "navigation", method: "GET", url: url.href });
      console.warn(`${REFUSED} GET ${url.pathname} (a link)`);
    };
    window.addEventListener("click", onLink, true);
    window.addEventListener("auxclick", onLink, true);
    // A beacon is a POST the page cannot take back. A harness that expects one answers it (mountBeaconStub);
    // any other is refused.
    const ownBeacon = Object.getOwnPropertyDescriptor(navigator, "sendBeacon");
    Object.defineProperty(navigator, "sendBeacon", {
      configurable: true,
      writable: true,
      value: (target: string | URL, data?: BodyInit | null) => {
        const url = new URL(String(target), window.location.href);
        if (beaconStubs.some((stub) => stub(url, data))) return true;
        block({ kind: "request", method: "POST", url: url.href });
        console.warn(`${REFUSED} POST ${url.pathname} (a beacon)`);
        return false;
      },
    });
    return () => {
      window.removeEventListener("submit", onSubmit);
      window.removeEventListener("click", onLink, true);
      window.removeEventListener("auxclick", onLink, true);
      if (ownBeacon) Object.defineProperty(navigator, "sendBeacon", ownBeacon);
      else delete (navigator as { sendBeacon?: unknown }).sendBeacon;
      unmountFetch();
    };
  }, [block]);

  return (
    <RecordRefusal value={block}>
      {children}
      <output data-testid="gallery-blocked" hidden>
        {JSON.stringify(blocked)}
      </output>
    </RecordRefusal>
  );
}
