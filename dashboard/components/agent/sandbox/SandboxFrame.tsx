"use client";

// The variant 3 host (plan Task 2.6, spec 10 "Variant 3 sandbox", decision D13). It shows
// the model's HTML in an iframe with sandbox="allow-scripts" and nothing else, no allow
// attribute, referrerpolicy="no-referrer", its srcdoc set from JavaScript before the frame
// is attached (so there is no about:blank load first), and it falls back to the variant 1
// payload (reportSurfaceFailure, then BlockList) on:
//   - no inited ack within 3,000 ms (no_handshake): the timer ends only on the kit's ack
//     of init over the port, not on ready (fix round 1, I2);
//   - a ping over the port, sent on every load event and about once a second after the
//     ack, with no pong within 2,500 ms (no_heartbeat): the document stopped answering,
//     because it navigated, hung, or was replaced (fix round 1, I2);
//   - an error message (frame_error);
//   - a second load event, which is the frame navigating itself (self_navigation);
//   - a navigating message from the kit (self_navigation, Task 2.7 CI run 2): the document
//     fired beforeunload or a navigate event to another document. WebKit never commits a
//     navigation whose response never finishes, so neither a second load nor a missed pong
//     would come. The message is ignored within FRAME_LIVENESS.hostLeavingGraceMs of this
//     page's own beforeunload or pagehide, because a page that unloads fires beforeunload
//     in its frames too;
//   - more than 10 action messages in a minute or 30 in all (action_rate_limit,
//     action_total_limit);
//   - more than 6 ask messages in a minute or 20 in all (ask_rate_limit, ask_total_limit;
//     PR 6, spec 08 S10.3). Every ask counts, one whose text normalises to nothing included.
// Every fallback removes the frame first, so nothing in it keeps running.
//
// The handshake (stricter than the plan, see kit.ts): the only window message accepted is
// the first ready, from this frame's window, with origin "null", parsed, carrying exactly
// one MessagePort. Init (the sandboxSnapshot of the gathered data, never the gathered
// data itself) goes back on that port, and every later message is read from it. Each
// message is parsed with parseFrameMessage and dropped if it does not parse.
//
// D13: an action message never runs anything by itself, since script in the frame can
// send one on load or in a loop. The server parses it with the closed enum and describes
// it from database values (describeFrameIntentAction); it becomes one chip under the
// frame, a newer request replacing it, and only the user's press of the chip calls
// onIntent with source "frame". The chip is keyed by its request number and ignores
// presses for CHIP_ARM_MS after it appears or changes, so a frame cannot swap a new
// request in under a press aimed at the old one (fix round 1, I3). It also ignores presses for
// CHIP_ARM_MS after the request region last moved (fix wave I1): the region sits under the
// iframe, and a view can change its own height to slide the chip or Send under a pointer aimed
// at something else, so a resize that changes the applied frame height re-arms both (arming.ts).
// Since the follow-up round the same goes for any other frame's resize or teardown on the page
// and for a host scroll with no user input just before it (the page clock in arming.ts); a
// keyboard activation (click detail 0) skips the move clocks, never the shown-at one.
// High-risk intents then still answer with the fixed
// ConfirmCard (the parent's handling of the outcome). The one exception is an open of a
// workspace page with nothing else, which may run without a press once per surface.
//
// PR 6 (spec 08 S10.2, layer 2): an ask message never sends anything either. Its text is
// normalised (normalizeAskText) and shown in full as a pending message in the same request
// region, in place of whatever request was pending (one per frame, keyed by request number,
// the same CHIP_ARM_MS arming). Only a press on its Send, drawn here on host chrome where the
// frame can neither read, cover nor click, hands the text to the page through
// ViewHostContext's ask.send; Send is disabled, with the reason as its description, when the
// view host gives a reason or has no ask sink. initialRequest is the gallery fixture's way to
// show one at mount.
//
// The frame owns no chrome of its own (spec 08 S5): the dashed border, the "Generated view"
// label and the title are ViewFrame's. It renders only the holder, and its chip region goes
// into the view frame's `[data-view-part="requests"]` element through ViewHostContext. With no view
// host (the frame rendered alone) the region stays inline after the holder.
//
// What jsdom cannot show (the sandbox, the CSP, navigation, real message ports between
// documents) is Task 2.7's real-browser suite.
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTheme } from "@astryxdesign/core/theme";
import type { ActionIntent } from "@/lib/agent/actions/intents";
import type { GatheredData } from "@/lib/agent/gathered";
import type { SurfacePayloadV1 } from "@/lib/agent/surfaces/v1/blocks";
import {
  V3_LIMITS,
  buildSandboxDocument,
  newSandboxNonce,
  sandboxSnapshot,
  type SurfacePayloadV3,
} from "@/lib/agent/surfaces/v3/document";
import { KIT_CSS, KIT_JS } from "@/lib/agent/surfaces/v3/kit";
import {
  FRAME_ACTION_LIMITS,
  FRAME_ASK_LIMITS,
  FRAME_LIVENESS,
  normalizeAskText,
  parseFrameMessage,
  type FrameAction,
  type FrameAsk,
  type FrameFailure,
} from "@/lib/agent/surfaces/v3/bridge";
import { describeFrameIntentAction, reportSurfaceFailure, type FrameChip } from "@/app/actions/agent";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { BlockList } from "../blocks/BlockList";
import type { BlockRows } from "../blocks/types";
import { ViewHostContext } from "../ViewHostContext";
import "./sandbox-layout.css";
import { CHIP_ARM_MS, nextFrameHeight, noteFrameMoved, pageMovedAtNow, pressCounts, watchPageScroll, watchRegionHeight } from "./arming";

/** The label of a variant 3 view; ViewFrame shows it in the view's header (spec 08 S5). */
export const GENERATED_VIEW_LABEL = "Generated view";
export const CHIP_PROMPT = "The view wants to:";
export const CHIP_REGION_LABEL = "Requests from the generated view";
/** A chip or Send ignores presses for this long after it appears, changes (I3) or moves (I1). */
export { CHIP_ARM_MS };
/** PR 6 (spec 08 S10.2): the caption over a view's pending ask, and its two buttons. */
export const ASK_CAPTION = "Ask from this view";
export const ASK_SEND_TEXT = "Send";
export const ASK_DISMISS_TEXT = "Dismiss";
/** Send's description when the view host has no ask sink (the frame rendered alone). */
export const ASK_UNAVAILABLE = "Sending is not available here.";

/** The one pending request of a frame: an action chip, or a view's ask (PR 6). */
export type PendingRequest = { kind: "action"; chip: FrameChip } | { kind: "ask"; n: number; text: string };

/** A stored variant 3 surface as the host shows it. */
export interface SandboxSurface {
  id: string;
  threadId: string;
  payload: SurfacePayloadV3;
  gathered: GatheredData;
  /** The stored variant 1 fallback (fallback_payload), shown on any failure. */
  fallback: SurfacePayloadV1;
  rows: BlockRows;
}

/** The two server calls the frame host makes. Production uses the server actions. */
export interface SandboxFrameServer {
  describe: typeof describeFrameIntentAction;
  report: typeof reportSurfaceFailure;
}

const SERVER_ACTIONS: SandboxFrameServer = { describe: describeFrameIntentAction, report: reportSurfaceFailure };

export interface SandboxFrameProps {
  surface: SandboxSurface;
  /** "frame" for a chip press or the one direct open; "host" for a press on the fallback's blocks. */
  onIntent: (surfaceId: string, intent: ActionIntent, source: "host" | "frame") => void;
  onFallback?: (reason: FrameFailure) => void;
  onPrepSettled?: (jobId: string) => void;
  /**
   * Test seam for the real-browser enforcement harness (plan Task 2.7,
   * app/ui-gallery/sandbox-harness), which has no database or session. Product code never
   * passes it and gets the server actions. It changes only where the describe and report
   * calls go: every check on the frame's messages, the chip arming and the limits stay.
   */
  server?: SandboxFrameServer;
  /**
   * Fixture seam (PR 6, the gallery's agent-page-ask-pending): a pending ask shown at mount,
   * normalised as a frame's would be and armed at once. Product code never passes it.
   */
  initialRequest?: { kind: "ask"; text: string };
}

interface Live {
  disposed: boolean;
  failed: boolean;
  loads: number;
  port: MessagePort | null;
  /** True once the kit has acknowledged init over the port. */
  inited: boolean;
  /** The last ping number sent, and the one still waiting for its pong (null when none). */
  pingSeq: number;
  awaitingPong: number | null;
  actionTimes: number[];
  actionTotal: number;
  openUsed: boolean;
  /** PR 6: the times of the ask messages in the last window, and how many in all. */
  askTimes: number[];
  askTotal: number;
  /** Bumped by every action and ask message, so only the newest request is shown. */
  requestSeq: number;
  /** The frame height last applied from a resize message, in px. */
  appliedHeight: number;
  /**
   * Fix wave I1: when a resize last changed the applied frame height, which moves the request
   * region under it. A press on the chip or Send counts only CHIP_ARM_MS after this too.
   */
  movedAt: number;
  /** The theme last sent to the frame (in init or a theme message); null before init. */
  sentTheme: "light" | "dark" | null;
  /** The frame element, where focus goes when the pending ask is dismissed or sent (B3). */
  frame: HTMLIFrameElement | null;
}

type RequestEntry = { id: string; seq: number; shownAt: number; request: PendingRequest };

function initialEntry(surfaceId: string, initial: SandboxFrameProps["initialRequest"]): RequestEntry | null {
  if (!initial || initial.kind !== "ask") return null;
  const text = normalizeAskText(initial.text);
  // Armed at once: shown as if it had appeared long ago.
  return text === null ? null : { id: surfaceId, seq: 0, shownAt: Number.NEGATIVE_INFINITY, request: { kind: "ask", n: 0, text } };
}

export function SandboxFrame({ surface, onIntent, onFallback, onPrepSettled, server, initialRequest }: SandboxFrameProps) {
  const holderRef = useRef<HTMLDivElement>(null);
  const viewHost = useContext(ViewHostContext);
  // Read by the port handler, which lives as long as the document: the host's onEscape
  // changes as its view expands and collapses, which must not remount the frame.
  const viewHostRef = useRef(viewHost);
  useLayoutEffect(() => {
    viewHostRef.current = viewHost;
  });
  const latest = useRef({ surface, onIntent, onFallback, server });
  // The page's resolved mode, light or dark, from the Astryx Theme: a forced choice, or in
  // System the OS preference. Read from a ref by the port handler, which sends it in init.
  const { mode } = useTheme();
  const modeRef = useRef(mode);
  useLayoutEffect(() => {
    modeRef.current = mode;
  });
  // Both are kept with the surface id they belong to, so a new surface starts clean.
  const [fallbackState, setFallbackState] = useState<{ id: string; payload: SurfacePayloadV1 } | null>(null);
  const [requestState, setRequestState] = useState<RequestEntry | null>(() => initialEntry(surface.id, initialRequest));
  // The mounted document's state, for Send's refusal path (PR 6 review, minor 9), which runs
  // outside the effect that owns it.
  const liveRef = useRef<Live | null>(null);
  const fallback = fallbackState?.id === surface.id ? fallbackState.payload : null;
  const entry = requestState?.id === surface.id ? requestState : null;
  const reasonId = useId();
  // Fix wave follow-up 2: this view's request region changing height (an ask or chip
  // appearing, being replaced or dismissed) moves every view below it, so it moves the page
  // clock. Stable, so the observer lives as long as the region element (inline or portaled).
  const requestsRef = useCallback((el: HTMLDivElement | null) => (el === null ? undefined : watchRegionHeight(el)), []);

  useEffect(() => {
    latest.current = { surface, onIntent, onFallback, server };
  });

  useEffect(() => {
    const holder = holderRef.current;
    if (!holder) return;
    const s = latest.current.surface;
    const live: Live = {
      disposed: false,
      failed: false,
      loads: 0,
      port: null,
      inited: false,
      pingSeq: 0,
      awaitingPong: null,
      actionTimes: [],
      actionTotal: 0,
      openUsed: false,
      askTimes: [],
      askTotal: 0,
      requestSeq: 0,
      appliedHeight: 0,
      movedAt: Number.NEGATIVE_INFINITY,
      sentTheme: null,
      frame: null,
    };
    liveRef.current = live;
    const iframe = document.createElement("iframe");
    let timer = 0;
    let pingTimer = 0;
    let pongTimer = 0;
    let cancelInit: (() => void) | undefined;
    // Both beforeunload and pagehide stay (PR #58 follow-up, Task 2.8): when this page
    // unloads, the frame's beforeunload (and so the kit's navigating) comes in this page's
    // prompt-to-unload step, which can be well before this page's own pagehide (the
    // browser may wait for the next page's response in between). With pagehide alone that
    // navigating would land outside the grace window and store a false self_navigation on
    // every navigation away. The listeners exist only while a frame is mounted.
    let hostLeavingAt = Number.NEGATIVE_INFINITY;
    const onHostLeaving = () => {
      hostLeavingAt = Date.now();
    };

    function teardown() {
      cancelInit?.();
      window.clearTimeout(timer);
      window.clearInterval(pingTimer);
      window.clearTimeout(pongTimer);
      window.removeEventListener("message", onWindowMessage);
      window.removeEventListener("beforeunload", onHostLeaving, true);
      window.removeEventListener("pagehide", onHostLeaving, true);
      iframe.removeEventListener("load", onLoad);
      if (live.port) {
        live.port.onmessage = null;
        live.port.close();
        live.port = null;
      }
      iframe.remove();
      // Fix wave follow-up: the frame leaving (for its fallback) moves every view below it.
      noteFrameMoved(Date.now());
    }

    function fail(reason: FrameFailure) {
      if (live.failed || live.disposed) return;
      live.failed = true;
      teardown();
      setRequestState(null);
      setFallbackState({ id: s.id, payload: s.fallback });
      latest.current.onFallback?.(reason);
      (latest.current.server ?? SERVER_ACTIONS).report(s.id, reason).then(
        (stored) => {
          if (stored && !live.disposed) {
            noteFrameMoved(Date.now());
            setFallbackState({ id: s.id, payload: stored });
          }
        },
        () => {},
      );
    }

    function onAction(msg: FrameAction) {
      const now = Date.now();
      live.actionTotal += 1;
      live.actionTimes = live.actionTimes.filter((t) => now - t < FRAME_ACTION_LIMITS.windowMs);
      live.actionTimes.push(now);
      if (live.actionTotal > FRAME_ACTION_LIMITS.total) return fail("action_total_limit");
      if (live.actionTimes.length > FRAME_ACTION_LIMITS.perMinute) return fail("action_rate_limit");
      const seq = ++live.requestSeq;
      (latest.current.server ?? SERVER_ACTIONS).describe(s.threadId, s.id, msg.name, msg.args).then(
        (described) => {
          if (live.disposed || live.failed || seq !== live.requestSeq) return;
          if (described !== null && described.direct && !live.openUsed) {
            live.openUsed = true;
            latest.current.onIntent(s.id, described.intent, "frame");
            return;
          }
          setRequestState(
            described === null ? null : { id: s.id, seq, shownAt: Date.now(), request: { kind: "action", chip: described } },
          );
        },
        () => {},
      );
    }

    /** PR 6 (spec 08 S10.2, S10.3): an ask becomes the pending request; it never sends anything. */
    function onAsk(msg: FrameAsk) {
      const now = Date.now();
      live.askTotal += 1;
      // Fix wave follow-up: every ask message the host took, on the holder, so the render smoke
      // can count asks a newer request replaced (the pending message alone would read 0).
      if (holder) holder.dataset.sandboxAsksReceived = String(live.askTotal);
      live.askTimes = live.askTimes.filter((t) => now - t < FRAME_ASK_LIMITS.windowMs);
      live.askTimes.push(now);
      if (live.askTotal > FRAME_ASK_LIMITS.total) return fail("ask_total_limit");
      if (live.askTimes.length > FRAME_ASK_LIMITS.perMinute) return fail("ask_rate_limit");
      const text = normalizeAskText(msg.text);
      if (text === null) return;
      const seq = ++live.requestSeq;
      setRequestState({ id: s.id, seq, shownAt: now, request: { kind: "ask", n: seq, text } });
    }

    /** One ping over the port; while one waits for its pong, no second deadline is set. */
    function ping() {
      if (live.failed || live.disposed || live.port === null || live.awaitingPong !== null) return;
      const n = ++live.pingSeq;
      live.awaitingPong = n;
      pongTimer = window.setTimeout(() => fail("no_heartbeat"), FRAME_LIVENESS.pongWithinMs);
      try {
        live.port.postMessage({ type: "ping", n });
      } catch {
        fail("no_heartbeat");
      }
    }

    function onPortMessage(e: MessageEvent) {
      if (live.failed || live.disposed) return;
      const msg = parseFrameMessage(e.data);
      if (msg === null) return;
      if (msg.type === "inited") {
        if (live.sentTheme === null || live.inited) return;
        live.inited = true;
        window.clearTimeout(timer);
        pingTimer = window.setInterval(ping, FRAME_LIVENESS.pingEveryMs);
      } else if (msg.type === "pong") {
        if (live.awaitingPong !== null && msg.n === live.awaitingPong) {
          live.awaitingPong = null;
          window.clearTimeout(pongTimer);
        }
      } else if (msg.type === "resize") {
        // Fix wave I1: a change of the applied height moves the request region, so it re-arms
        // a pending chip or Send. Recorded on every change: a press compares it with the
        // request's own shownAt, so a move from before the request appeared changes nothing.
        const next = nextFrameHeight(msg.height, live.appliedHeight, V3_LIMITS.maxHeightPx);
        if (next.changed) {
          live.appliedHeight = next.height;
          live.movedAt = Date.now();
          // Fix wave follow-up (a): it moves every other view's region below it too.
          noteFrameMoved(live.movedAt);
          iframe.style.height = `${next.height}px`;
        }
      } else if (msg.type === "error") {
        fail("frame_error");
      } else if (msg.type === "action") {
        onAction(msg);
      } else if (msg.type === "ask") {
        // Only once the kit is running, like escape: an ask before inited is ignored.
        if (live.inited) onAsk(msg);
      } else if (msg.type === "escape") {
        // A trusted Escape inside the frame (spec 08 S9.2), only once the kit is running: the
        // view host collapses when this is the expanded view and ignores it otherwise.
        if (live.inited) viewHostRef.current?.onEscape();
      } else if (msg.type === "navigating") {
        // This page is unloading itself, so its frames were told to unload too: not a failure.
        if (Date.now() - hostLeavingAt < FRAME_LIVENESS.hostLeavingGraceMs) return;
        fail("self_navigation");
      }
      // A ready on the port is ignored: the handshake is over.
    }

    function onWindowMessage(e: MessageEvent) {
      if (live.failed || live.disposed || live.port !== null) return;
      const frameWindow = iframe.contentWindow;
      if (frameWindow === null || e.source !== frameWindow || e.origin !== "null") return;
      const msg = parseFrameMessage(e.data);
      if (msg === null || msg.type !== "ready" || e.ports.length !== 1) return;
      let data: unknown;
      try {
        data = sandboxSnapshot(s.gathered);
      } catch {
        return fail("frame_error");
      }
      const port = e.ports[0];
      live.port = port;
      // The handshake timer keeps running until the kit acknowledges init (inited).
      window.removeEventListener("message", onWindowMessage);
      port.onmessage = onPortMessage;
      const sendInit = () => {
        cancelInit?.();
        if (live.port !== port || live.sentTheme !== null) return;
        live.sentTheme = modeRef.current;
        port.postMessage({ type: "init", data, theme: live.sentTheme });
      };
      // When a view moves into a hidden workspace tab, WebKit measures its new
      // frame while hidden. Changing height in onInit during that first observation
      // can raise a frame error. Give that layout a turn before running onInit.
      // Use the host's clock and flush if the page backgrounds and pauses rAF.
      if (iframe.closest("[hidden]") && document.visibilityState === "visible") {
        const frame = window.requestAnimationFrame(sendInit);
        document.addEventListener("visibilitychange", sendInit);
        cancelInit = () => {
          cancelInit = undefined;
          window.cancelAnimationFrame(frame);
          document.removeEventListener("visibilitychange", sendInit);
        };
      } else {
        sendInit();
      }
    }

    function onLoad() {
      live.loads += 1;
      if (live.loads > 1) return fail("self_navigation");
      ping();
    }

    let srcdoc: string;
    try {
      srcdoc = buildSandboxDocument({ html: s.payload.html, nonce: newSandboxNonce(), kitJs: KIT_JS, kitCss: KIT_CSS });
    } catch {
      fail("frame_error");
      return () => {
        live.disposed = true;
      };
    }
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("referrerpolicy", "no-referrer");
    iframe.setAttribute("title", s.payload.title);
    iframe.className = "sandbox-frame";
    iframe.setAttribute("data-sandbox-frame", "");
    live.frame = iframe;
    iframe.style.height = "0px";
    iframe.srcdoc = srcdoc;
    iframe.addEventListener("load", onLoad);
    window.addEventListener("message", onWindowMessage);
    window.addEventListener("beforeunload", onHostLeaving, true);
    window.addEventListener("pagehide", onHostLeaving, true);
    timer = window.setTimeout(() => {
      if (!live.inited) fail("no_handshake");
    }, V3_LIMITS.handshakeMs);
    // Fix wave follow-up (b): a host scroll with no user input just before it re-arms too.
    const stopScrollWatch = watchPageScroll(window);
    holder.appendChild(iframe);

    return () => {
      live.disposed = true;
      stopScrollWatch();
      teardown();
    };
  }, [surface.id]);

  // Review M8, Astryx plan Task 2: a change of the page's resolved mode (a new choice, or
  // the OS flipping under System) goes to the frame as a theme message on the port (the kit
  // applies it to its data-theme), never as a remount, which would start a new document and
  // spend the mount's action budget again. Only once init has gone out: the port keeps
  // order, so the kit has init before it.
  useEffect(() => {
    const live = liveRef.current;
    if (live === null || live.failed || live.disposed || live.port === null || live.sentTheme === null) return;
    if (live.sentTheme === mode) return;
    live.sentTheme = mode;
    try {
      live.port.postMessage({ type: "theme", theme: mode });
    } catch {
      // The ping that follows notices a dead port.
    }
  }, [mode]);

  // Fix round 1 (B3): a press on a pending request's button (the ask's Send or Dismiss, the action chip or its Dismiss)
  // removes the button that held focus. When that leaves focus on the body, it goes to the view that raised the request
  // (its frame); focus the page placed somewhere itself (a sent message's composer) is left alone. The press only marks
  // the wish, with the frame it is for; the move happens once the request is gone from the DOM. The wish belongs to that
  // one press: the next change of the request uses it up whatever the change was (a Send refused at once shows the ask
  // again in the same commit), so it never waits for a later, unrelated removal, and a frame that has been replaced or
  // removed since is not focused.
  const restoreFocus = useRef<HTMLIFrameElement | null>(null);
  const wishFocusBack = () => {
    restoreFocus.current = liveRef.current?.frame ?? null;
  };
  useLayoutEffect(() => {
    const frame = restoreFocus.current;
    restoreFocus.current = null;
    if (frame === null || entry !== null) return;
    if (!frame.isConnected || liveRef.current?.frame !== frame) return;
    const active = document.activeElement;
    if (active === null || active === document.body) frame.focus({ preventScroll: true });
  }, [entry]);

  if (fallback) {
    return (
      <div className="sandbox-fallback" data-sandbox-fallback="">
        <BlockList
          payload={fallback}
          gathered={surface.gathered}
          rows={surface.rows}
          surfaceKey={surface.id}
          onIntent={(intent) => onIntent(surface.id, intent, "host")}
          onPrepSettled={onPrepSettled}
        />
      </div>
    );
  }

  const pending = entry?.request ?? null;
  const askSink = viewHost?.ask ?? null;
  const askBlocked = askSink === null ? ASK_UNAVAILABLE : askSink.disabledReason;
  // Whether a press on the pending request counts (arming.ts): CHIP_ARM_MS since it was shown,
  // and, for a pointer press, since this frame or any frame resized or left, any request
  // region (this one included) changed height, or an unexplained scroll moved the page.
  // `detail` 0 is a keyboard activation, which skips the move clocks.
  const armedPress = (e: RequestEntry, detail: number) =>
    pressCounts({
      now: Date.now(),
      shownAt: e.shownAt,
      ownMovedAt: liveRef.current?.movedAt ?? Number.NEGATIVE_INFINITY,
      pageMovedAt: pageMovedAtNow(),
      keyboard: detail === 0,
    });

  const requests = (
    <div ref={requestsRef} className="sandbox-requests" data-sandbox-requests="" role="region" aria-label={CHIP_REGION_LABEL} aria-live="polite">
      {entry && pending?.kind === "action" && (
        <Card variant="muted" padding={3} key={entry.seq} className="sandbox-request" data-sandbox-request="">
          <HStack gap={2} wrap="wrap" align="center">
            <Text as="p" type="supporting" color="secondary" className="sandbox-request__prompt">
              {CHIP_PROMPT}
            </Text>
            <Button
              variant="secondary"
              size="sm"
              data-sandbox-chip=""
              label={pending.chip.label}
              onClick={(e) => {
                // A press within CHIP_ARM_MS of the chip appearing, changing or moving is ignored.
                if (!armedPress(entry, e.detail)) return;
                wishFocusBack();
                setRequestState(null);
                onIntent(surface.id, pending.chip.intent, "frame");
              }}
            />
            {pending.chip.proposed && pending.chip.proposed.length > 0 && (
              <ul className="sandbox-request__proposed">
                {pending.chip.proposed.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            )}
            <Button variant="ghost" size="sm" label="Dismiss" onClick={() => { wishFocusBack(); setRequestState(null); }} />
          </HStack>
        </Card>
      )}
      {entry && pending?.kind === "ask" && (
        <Card variant="muted" padding={3} key={entry.seq} className="sandbox-request" data-sandbox-request="" data-sandbox-ask="">
          <HStack gap={2} wrap="wrap" align="center">
            <Text as="p" type="supporting" color="secondary" className="sandbox-request__prompt">
              {ASK_CAPTION}
            </Text>
            <Text as="p" className="sandbox-ask__text" data-sandbox-ask-text="">
              {pending.text}
            </Text>
            <HStack gap={2} wrap="wrap">
              {/* One main-fill action per view: inside the chat the composer's Send is the main one, so the ask's own
                  Send is secondary (the same ruling as MemoDiffCard). */}
              <Button
                variant="secondary"
                size="sm"
                data-sandbox-ask-send=""
                label={ASK_SEND_TEXT}
                aria-label={`${ASK_SEND_TEXT}: ${pending.text}`}
                isDisabled={askBlocked !== null}
                aria-describedby={askBlocked !== null ? reasonId : undefined}
                onClick={(e) => {
                  // A press within CHIP_ARM_MS of the request appearing or changing is ignored,
                  // so a frame cannot swap the text in under a press aimed at the old one; and
                  // within CHIP_ARM_MS of the region moving (fix wave I1 and follow-up), so no
                  // frame can slide Send under a press aimed at something else.
                  if (!armedPress(entry, e.detail)) return;
                  const sink = viewHostRef.current?.ask ?? null;
                  if (sink === null || sink.disabledReason !== null) return;
                  wishFocusBack();
                  setRequestState(null);
                  // PR 6 review, minor 9: if the page's request is refused or fails before the
                  // server accepts it, the ask shows again here, armed afresh, so the user can
                  // retry or dismiss it. Not when the document is gone, has failed, or has
                  // asked or acted again since: a newer request wins.
                  const live = liveRef.current;
                  const seqAtSend = live?.requestSeq ?? 0;
                  const id = surface.id;
                  const text = pending.text;
                  sink.send(text, id, () => {
                    if (live !== null && (live.disposed || live.failed || live !== liveRef.current || live.requestSeq !== seqAtSend)) return;
                    const seq = live === null ? seqAtSend + 1 : ++live.requestSeq;
                    setRequestState((prev) => (prev === null || prev.id !== id ? { id, seq, shownAt: Date.now(), request: { kind: "ask", n: seq, text } } : prev));
                  });
                }}
              />
              <Button variant="ghost" size="sm" label={ASK_DISMISS_TEXT} aria-label={`${ASK_DISMISS_TEXT}: ${pending.text}`} onClick={() => { wishFocusBack(); setRequestState(null); }} />
            </HStack>
            {askBlocked !== null && (
              <Text as="p" type="supporting" color="secondary" id={reasonId} className="sandbox-ask__reason">
                {askBlocked}
              </Text>
            )}
          </HStack>
        </Card>
      )}
    </div>
  );
  return (
    <>
      <div ref={holderRef} className="sandbox-holder" data-sandbox-holder="" />
      {viewHost === null ? requests : viewHost.requestsEl === null ? null : createPortal(requests, viewHost.requestsEl)}
    </>
  );
}
