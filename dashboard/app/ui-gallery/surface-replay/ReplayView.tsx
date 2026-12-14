"use client";

// The client half of the replay page (plan Task 2.11): one surface through the renderer the
// host would pick (BlockList, TreeRenderer or SandboxFrame), with presses and fallbacks
// written to <output data-replay-log="..."> for the render smoke to read. Nothing a press
// asks for runs: intents are only logged, and the frame's stub describes no chip. Every
// view sits in the page's view frame (ViewFrame, spec 08 S5, plan D9) as in the agent page's
// workspace (spec 08 S15.2 layer 4).
import { useMemo, useState, type ReactNode } from "react";
import { GalleryIntro, GalleryPage, GalleryStack } from "../GalleryPage";
import { BlockList } from "@/components/agent/blocks/BlockList";
import { TreeRenderer } from "@/components/agent/tree/TreeRenderer";
import { SandboxFrame, type SandboxFrameServer, type SandboxSurface } from "@/components/agent/sandbox/SandboxFrame";
import { sandboxChain } from "@/components/agent/SurfaceHost";
import { ViewFrame } from "@/components/agent/ViewFrame";
import type { ActionIntent } from "@/lib/agent/actions/intents";
import type { GatheredData } from "@/lib/agent/gathered";
import type { HostSurface, SurfaceView } from "@/lib/agent/surfaces/host";
import type { SurfacePayloadV1 } from "@/lib/agent/surfaces/v1/blocks";

export function ReplayView({
  name,
  variant,
  surfaceId,
  threadId,
  title,
  view,
  payload,
  gathered,
  degraded,
}: {
  name: string;
  variant: 1 | 2 | 3;
  surfaceId: string;
  threadId: string;
  title: string;
  view: SurfaceView;
  payload: SurfacePayloadV1;
  gathered: GatheredData;
  degraded: boolean;
}) {
  const [intents, setIntents] = useState<unknown[]>([]);
  const [fallbacks, setFallbacks] = useState<unknown[]>([]);
  const log = (intent: ActionIntent) => setIntents((l) => [...l, intent]);
  const server = useMemo<SandboxFrameServer>(
    () => ({
      describe: async () => null,
      report: async () => null,
    }),
    [],
  );
  const sandbox: SandboxSurface | null =
    view.kind === "sandbox" ? { id: surfaceId, threadId, payload: view.document, gathered, fallback: payload, rows: {} } : null;
  const surface: HostSurface = sandbox
    ? sandboxChain(sandbox).surface
    : { id: surfaceId, threadId, supersedes: null, rerenderOf: null, createdAt: "1970-01-01T00:00:00.000Z", variant, view, payload, gathered, rows: {}, degraded, outcome: "valid" };

  return (
    <GalleryPage
      data-surface-replay={name}
      data-replay-variant={variant}
      data-replay-view={view.kind}
      data-replay-degraded={degraded ? "yes" : "no"}
    >
      <GalleryIntro title={title} />
      <GalleryStack data-replay-surface>
        <ReplayFrame surface={surface} onIntent={log}>
          {view.kind === "tree" ? (
            <TreeRenderer payload={view.tree} gathered={gathered} onIntent={log} />
          ) : sandbox ? (
            <SandboxFrame surface={sandbox} server={server} onIntent={(_id, intent) => log(intent)} onFallback={(reason) => setFallbacks((l) => [...l, reason])} />
          ) : (
            <BlockList payload={payload} gathered={gathered} surfaceKey={surfaceId} onIntent={log} />
          )}
        </ReplayFrame>
      </GalleryStack>
      <output data-replay-log="intents" hidden>
        {JSON.stringify(intents)}
      </output>
      <output data-replay-log="fallbacks" hidden>
        {JSON.stringify(fallbacks)}
      </output>
    </GalleryPage>
  );
}

const NO_PREP = () => {};

/** The view frame around the replayed renderer, through its body seam: the stub server and the logged reasons stay the replay's. */
function ReplayFrame({ surface, onIntent, children }: { surface: HostSurface; onIntent: (intent: ActionIntent) => void; children: ReactNode }) {
  return (
    <ViewFrame surface={surface} onIntent={(_id, intent) => onIntent(intent)} onPrepSettled={NO_PREP}>
      {children}
    </ViewFrame>
  );
}
