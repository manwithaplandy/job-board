"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { REFUSED, fetchBeforeHarness, harnessFetch, mountHarnessFetch, requestOf, type Blocked } from "./agent/AgentHarnessStubs";

/**
 * The seal every page under /ui-gallery stands on (layout.tsx). The gallery draws production components with
 * fixed data, for review and for the browser specs, and a signed-in visitor can open it: so nothing a gallery
 * page does may change anything. Each harness gives its components stand-ins for their server actions; this is
 * what holds when one was missed.
 *
 * - fetch: while a gallery page is mounted, every request through window.fetch that is not a GET or a HEAD is
 *   refused in the browser and recorded, never sent (a server action is a POST with a Next-Action header). A
 *   harness that answers some paths itself (the agent's three route handlers, ./agent/AgentHarnessStubs.tsx) sits
 *   on top of this, so its answers still reach the page.
 * - beacons: navigator.sendBeacon is refused and recorded the same way, unless a harness answers it itself.
 * - forms: a form that would post natively (the account menu's Sign out posts to /auth/signout) is stopped at
 *   the window and recorded. A form React submits (an action function, or an onSubmit that prevents the default)
 *   is already prevented by the time the event gets here and is left alone: what it calls goes through fetch.
 *
 * What was refused is in [data-testid=gallery-blocked] (JSON) and in the console ("The gallery refused POST …"),
 * so a spec can tell a control that reached the seal (a missing stub) from one its harness answered. tests/theme/gallery.spec.ts presses every control of every
 * gallery page and state and fails on either a request that left the page or a refusal recorded here.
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

/** A write a harness answers itself: the request, as its component made it. */
export type GalleryRequest = { url: URL; method: string; body: BodyInit | null | undefined };

/**
 * A harness's own answers to the writes its components make with fetch, while the harness is mounted: `answer`
 * returns the response for a same-origin request it stands in for (recording it for the spec), or null, and then the
 * request meets the seal like any other. For a component whose request is its own fetch call, not a prop the
 * harness could replace (the board's filter save, the billing buttons).
 */
export function useGalleryAnswers(answer: (request: GalleryRequest) => Response | Promise<Response> | null): void {
  const latest = useRef(answer);
  useLayoutEffect(() => {
    latest.current = answer;
  });
  useLayoutEffect(() => {
    const sealed = harnessFetch(fetchBeforeHarness(), null, () => {});
    return mountHarnessFetch(async (input, init) => {
      const { url, method } = requestOf(input, init);
      const own = url.origin === window.location.origin ? latest.current({ url, method, body: init?.body }) : null;
      return own ?? sealed(input, init);
    });
  }, []);
}

export function GallerySeal({ children }: { children: ReactNode }) {
  const [blocked, setBlocked] = useState<Blocked[]>([]);

  useLayoutEffect(() => {
    const block = (b: Blocked) => setBlocked((all) => [...all, b]);
    const unmountFetch = mountHarnessFetch(harnessFetch(fetchBeforeHarness(), null, block), true);
    const onSubmit = (event: SubmitEvent) => {
      const form = event.target;
      if (event.defaultPrevented || !(form instanceof HTMLFormElement)) return;
      const method = (event.submitter?.getAttribute("formmethod") ?? form.method).toUpperCase();
      if (method === "GET") return;
      event.preventDefault();
      const url = new URL(event.submitter?.getAttribute("formaction") ?? form.action, window.location.href);
      block({ kind: "request", method, url: url.href });
      console.warn(`${REFUSED} ${method} ${url.pathname} (a form)`);
    };
    window.addEventListener("submit", onSubmit);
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
      if (ownBeacon) Object.defineProperty(navigator, "sendBeacon", ownBeacon);
      else delete (navigator as { sendBeacon?: unknown }).sendBeacon;
      unmountFetch();
    };
  }, []);

  return (
    <>
      {children}
      <output data-testid="gallery-blocked" hidden>
        {JSON.stringify(blocked)}
      </output>
    </>
  );
}
