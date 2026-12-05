"use client";

// The client half of the sandbox enforcement harness (plan Task 2.7). It renders the
// production SandboxFrame with one hard-coded hostile document per frame (fixtures.ts) and
// a stub in place of the two server actions, so the page needs no database and no session.
// The stub mirrors the real describe call's rule that a chip label never comes from the
// frame: it answers from a fixed table keyed by the action name and ignores the args.
//
// What the frames did is written into <output data-sandbox-log="..."> elements as JSON for
// tests/sandbox/sandbox.spec.ts to read: the intents the user's presses ran, the
// fallbacks with their reasons, the failure reports the stub received, and every load
// event of every iframe (a view must never reload its document, so a case can count them),
// and every ask the user sent from a view's pending
// message (PR 6): the view frame's ask sink is a fake that logs "ask-sent:<text>" and sends
// nothing anywhere.
//
// The frames sit in the agent page's workspace pane (WorkspacePane, spec 10 S10.1, S11), each a
// workspace element in its view frame (ViewFrame, spec 08 S5), so a chip lands in the frame's
// requests region as on the agent page, and the pane's tabs and Hide act on the frames as they do
// there. Each frame is the view frame's body (the pane's renderBody seam), so the stub server
// and the logged reasons stay the harness's own. All of a case's frames share one tab, except a
// case with `secondTab` (plan Task 3.9), whose workspace is a stored one built by the page's own
// path (assembleStoredWorkspace): a native element's tab first, then the frames as CodeView
// elements of that stored workspace. Hide hides the pane; the harness's own Show workspace button
// brings it back, as the agent page's does.
//
// The pane's reloads (refresh, the window regaining focus) read through useWorkspace's `load`
// seam, not the server action: the page has no session, and the action answers a signed-out
// caller with null. The stub answers with the case's own workspace, built again at the same rev,
// as a reload with nothing new does, and logs each read in <output data-sandbox-log="reloads">,
// so a case can show a reload ran and its frames did not load again.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ViewHost } from "@/components/agent/ViewHostContext";
import type { FrameChip, WorkspaceLoad } from "@/app/actions/agent";
import { FIXTURE_GATHERED } from "@/components/agent/blocks/AgentBlocksFixture";
import { SandboxFrame, type SandboxFrameServer, type SandboxSurface } from "@/components/agent/sandbox/SandboxFrame";
import { sandboxChain } from "@/components/agent/SurfaceHost";
import { useWorkspace } from "@/components/agent/workspace/useWorkspace";
import { SHOW_WORKSPACE, WorkspacePane } from "@/components/agent/workspace/WorkspacePane";
import { Button } from "@/components/ui/Button";
import { emptyGathered } from "@/lib/agent/gathered";
import type { ActionIntent } from "@/lib/agent/actions/intents";
import { fallbackSurface } from "@/lib/agent/surfaces/v1/fallback";
import type { HostWorkspace, HostWorkspaceElement, HostWorkspaceTab } from "@/lib/agent/workspace/host";
import { assembleStoredWorkspace } from "@/lib/agent/workspace/assemble";
import { parseWorkspacePayload } from "@/lib/agent/workspace/schema";
import {
  HARNESS_DESCRIBE_DELAY_MS,
  HARNESS_JOB_A,
  HARNESS_JOB_B,
  sandboxCase,
  type SandboxCaseName,
  type SandboxLane,
} from "./fixtures";

const THREAD_ID = "00000000-0000-4000-8000-00000000a001";
const SURFACE_IDS = ["00000000-0000-4000-8000-00000000b001", "00000000-0000-4000-8000-00000000b002"];
/** The stored head row of a `secondTab` case's workspace. */
const STORED_HEAD_ID = "00000000-0000-4000-8000-00000000c001";
export const HARNESS_FALLBACK_TEXT = "Harness fallback: the generated view was removed.";

const SHORTLIST_A: ActionIntent = { name: "shortlist.set", jobId: HARNESS_JOB_A, state: "shortlisted" };
const COMPARE_AB: ActionIntent = { name: "compare", jobIds: [HARNESS_JOB_A, HARNESS_JOB_B] };

/** The stub's fixed chips, by action name. Any other name gets no chip, as an unparsed intent would. */
const HARNESS_CHIPS: Record<string, FrameChip> = {
  "shortlist.set": { label: "Shortlist Senior Product Engineer at Acme Systems", intent: SHORTLIST_A, direct: false },
  compare: { label: "Compare Senior Product Engineer at Acme Systems with Staff Backend Engineer at Globex", intent: COMPARE_AB, direct: false },
};

// The pane's own callbacks: a frame's body is the harness's frame, which logs its own; the native
// Callout of a `secondTab` case's first tab calls nothing.
const NO_INTENT = () => {};
const NO_PREP = () => {};
const NO_REACTIVE_STATES = {};

/** The case's workspace: all its frames in one tab, as CodeView elements, that tab shown. */
function harnessWorkspace(surfaces: SandboxSurface[]): HostWorkspace {
  const frames: HostWorkspaceTab = {
    id: "frames",
    label: "Harness frames",
    elements: surfaces.map((s, i): HostWorkspaceElement => ({ id: `frame-${i + 1}`, kind: "stored", type: "CodeView", title: s.payload.title ?? "View", surface: sandboxChain(s).surface })),
  };
  return {
    surfaceId: null,
    rev: 0,
    focusTabId: frames.id,
    tabs: [frames],
    gathered: emptyGathered(),
    rows: {},
    codeViewsEnabled: true,
    tabOfSurface: {},
  };
}

/**
 * A `secondTab` case's workspace (plan Task 3.9): a stored workspace, its first tab a native
 * Callout drawn by the app, its second the frames as CodeView elements pointing at their rows,
 * that tab shown. Parsed, so it is a payload storage would accept.
 */
function storedHarnessWorkspace(surfaces: SandboxSurface[]): HostWorkspace {
  const payload = parseWorkspacePayload({
    variant: 1,
    version: 3,
    rev: 2,
    focusTabId: "frames",
    tabs: [
      { id: "notes", label: "Harness notes", elements: [{ id: "notes-1", type: "Callout", tone: "info", text: "A native element in the first tab of a stored workspace." }] },
      {
        id: "frames",
        label: "Harness frames",
        elements: surfaces.map((s, i) => ({ id: `frame-${i + 1}`, type: "CodeView", title: s.payload.title ?? "View", surfaceId: s.id })),
      },
    ],
  });
  if (payload === null) throw new Error("sandbox harness: the stored workspace does not parse");
  const rows = new Map(surfaces.map((s) => [s.id, sandboxChain(s).surface]));
  return assembleStoredWorkspace({
    head: { id: STORED_HEAD_ID, threadId: THREAD_ID, createdAt: "1970-01-01T00:00:00.000Z", payload },
    view: (type, surfaceId) => {
      const surface = rows.get(surfaceId);
      return type === "CodeView" && surface ? { surface } : null;
    },
    gathered: emptyGathered(),
    rows: {},
    codeViewsEnabled: true,
  });
}

interface LogEntry {
  surface: string;
  value: unknown;
}

export function SandboxHarness({ caseName, lane }: { caseName: SandboxCaseName; lane: SandboxLane }) {
  const c = sandboxCase(caseName);
  const [intents, setIntents] = useState<LogEntry[]>([]);
  const [fallbacks, setFallbacks] = useState<LogEntry[]>([]);
  const [reports, setReports] = useState<LogEntry[]>([]);
  const [loads, setLoads] = useState<LogEntry[]>([]);
  const [asks, setAsks] = useState<LogEntry[]>([]);
  const [reloads, setReloads] = useState<LogEntry[]>([]);
  // The page's send(text) stands here as a log line: what Send would have sent, and from which view.
  const ask = useMemo<NonNullable<ViewHost["ask"]>>(
    () => ({ send: (text, surfaceId) => setAsks((l) => [...l, { surface: surfaceId, value: `ask-sent:${text}` }]), disabledReason: null }),
    [],
  );
  // load does not bubble, but a capture listener on an ancestor sees each iframe's. A layout
  // effect, so it is listening before SandboxFrame's passive effect appends the iframe.
  const stackRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const stack = stackRef.current;
    if (!stack) return;
    const onLoad = (e: Event) => {
      if (!(e.target instanceof HTMLIFrameElement)) return;
      const surface = e.target.closest<HTMLElement>("[data-sandbox-surface]")?.dataset.sandboxSurface ?? "unknown";
      setLoads((l) => [...l, { surface, value: "load" }]);
    };
    stack.addEventListener("load", onLoad, true);
    return () => stack.removeEventListener("load", onLoad, true);
  }, []);

  const surfaces = useMemo<SandboxSurface[]>(
    () =>
      c.frames.map((frame, i) => ({
        id: SURFACE_IDS[i],
        threadId: THREAD_ID,
        payload: { variant: 3, title: `Harness ${frame.tag}`, html: frame.html },
        gathered: FIXTURE_GATHERED,
        fallback: fallbackSurface(FIXTURE_GATHERED, HARNESS_FALLBACK_TEXT),
        rows: {},
      })),
    [c],
  );

  // The case is fixed for the page's life, so every read gives the same workspace at the same rev.
  const buildWorkspace = useCallback(
    (): HostWorkspace => (c.secondTab === true ? storedHarnessWorkspace(surfaces) : harnessWorkspace(surfaces)),
    [c, surfaces],
  );
  const load = useCallback(
    async (threadId: string): Promise<WorkspaceLoad | null> => {
      setReloads((l) => [...l, { surface: threadId, value: "reload" }]);
      return { workspace: buildWorkspace(), memo: null };
    },
    [buildWorkspace],
  );
  const ws = useWorkspace({ threadId: THREAD_ID, initial: { workspace: buildWorkspace(), memo: null }, load });

  const server = useMemo<SandboxFrameServer>(
    () => ({
      describe: async (_threadId, _surfaceId, name) => {
        await new Promise((resolve) => setTimeout(resolve, HARNESS_DESCRIBE_DELAY_MS));
        return typeof name === "string" && Object.prototype.hasOwnProperty.call(HARNESS_CHIPS, name) ? HARNESS_CHIPS[name] : null;
      },
      report: async (surfaceId, reason) => {
        setReports((r) => [...r, { surface: surfaceId, value: reason }]);
        return null;
      },
    }),
    [],
  );

  return (
    <main className="rf-gallery" data-sandbox-harness={c.name} data-sandbox-lane={lane}>
      <div className="rf-gallery__intro">
        <h1>
          Sandbox harness: {c.name} ({lane})
        </h1>
        <p>{c.title}</p>
      </div>
      <div ref={stackRef} className="rf-gallery__stack">
        {ws.hidden && (
          <Button variant="outline" size="sm" onClick={() => ws.setHidden(false)}>
            {SHOW_WORKSPACE}
          </Button>
        )}
        <WorkspacePane
          state={ws}
          building={null}
          onIntent={NO_INTENT}
          onPrepSettled={NO_PREP}
          onFallback={NO_INTENT}
          onSteer={NO_INTENT}
          ask={ask}
          reactiveStates={NO_REACTIVE_STATES}
          onReactiveStateChange={NO_INTENT}
          renderBody={(element) => {
            if (element.kind !== "stored") return undefined;
            const s = surfaces.find((x) => x.id === element.surface.id);
            if (!s) return undefined;
            return (
              <div data-sandbox-surface={s.id}>
                <SandboxFrame
                  surface={s}
                  server={server}
                  onIntent={(surfaceId, intent, source) => setIntents((l) => [...l, { surface: surfaceId, value: { intent, source } }])}
                  onFallback={(reason) => setFallbacks((l) => [...l, { surface: s.id, value: reason }])}
                />
              </div>
            );
          }}
        />
      </div>
      <output data-sandbox-log="intents">{JSON.stringify(intents)}</output>
      <output data-sandbox-log="fallbacks">{JSON.stringify(fallbacks)}</output>
      <output data-sandbox-log="reports">{JSON.stringify(reports)}</output>
      <output data-sandbox-log="loads">{JSON.stringify(loads)}</output>
      <output data-sandbox-log="asks">{JSON.stringify(asks)}</output>
      <output data-sandbox-log="reloads">{JSON.stringify(reloads)}</output>
    </main>
  );
}
