"use client";

import type { UIMessage } from "ai";
import type { Variant } from "@/lib/agent/config";
import type { WorkspaceLoad } from "@/app/actions/agent";
import type { HostChain, HostSurface } from "@/lib/agent/surfaces/host";
import type { ReactiveSurfacePayload } from "@/lib/agent/surfaces/native/schema";
import type { SurfacePayloadV3 } from "@/lib/agent/surfaces/v3/document";
import type { PresentToolOutput } from "@/lib/agent/tools/present";
import { AppShell } from "@/components/shell/AppShell";
import { AppHeader } from "@/components/shell/AppHeader";
import { AgentChat, StartConversation, type AgentChatFixture } from "./AgentChat";
import { AgentPageView } from "./AgentPageView";
import { ASK_PENDING_TEXT, CODE_CHART_STAGES, LONG_TAB_LABELS, type AgentPageFixtureState } from "./agentPageFixtureStates";
import { TestDataBadge } from "./TestDataBadge";
import type { ThreadSummary } from "./ThreadList";
import { FIXTURE_GATHERED, JOBS_FIXTURE_PAYLOAD, JOBS_FIXTURE_ROWS, PREP_FIXTURE_GATHERED, PREP_FIXTURE_ROWS } from "./blocks/AgentBlocksFixture";
import { sandboxChain } from "./SurfaceHost";
import { legacyTabId, projectLegacyWorkspace } from "@/lib/agent/workspace/legacy";
import { emptyMemoDoc } from "@/lib/workspaces/memoSchema";
import type { MemoDoc, MemoProposal } from "@/lib/workspaces/types";

// The gallery's agent page fixtures (ui-gallery/states/agent-page-*): the production agent
// page layout and chat with fixed threads, messages and a workspace, and no session or
// database. A state's workspace is the projection of its fixed surface chains (spec 10 S6.3),
// as the page loads it for a thread with no stored workspace. They are in the committed
// visual-regression suite (tests/visual/routes.ts at 390 and 1440,
// tests/visual/agent-page-widths.spec.ts at 375, 768, 1024, 1280, 1440 and 2000 for the
// workspace, steps and chat card states), and
// scripts/agent-screens.ts renders them at every width locally. Nothing is sent on load;
// sending from a fixture calls /api/agent like the real page, which only the local script
// stubs (its failed-live state), never the committed suite.

const THREAD = "00000000-0000-4000-8000-0000000000a1";
const SURFACE = "00000000-0000-4000-8000-0000000000b1";
// The variant 3 (code) view of agent-page-workspace-code and agent-page-ask-pending.
const SURFACE_CODE = "00000000-0000-4000-8000-0000000000b3";
// The second tab of agent-page-workspace-tabs.
const SURFACE_SECOND = "00000000-0000-4000-8000-0000000000b4";
// The variant 3 (code) chart view of agent-page-code-chart.
const SURFACE_CODE_CHART = "00000000-0000-4000-8000-0000000000b5";
const SURFACE_MATRIX = "00000000-0000-4000-8000-0000000000b6";
const SURFACE_FUNNEL = "00000000-0000-4000-8000-0000000000b8";
const SURFACE_VISUAL_PIVOT = "00000000-0000-4000-8000-0000000000b9";
// The ten tabs of agent-page-workspace-long-tabs.
const SURFACE_LONG_TABS = LONG_TAB_LABELS.map((_, i) => `00000000-0000-4000-8000-0000000000c${i}`);
// The memo change agent-page-chat-cards proposes.
const PROPOSAL_ID = "00000000-0000-4000-8000-0000000000d1";
const CLOCK = { now: new Date("2026-10-12T00:00:00.000Z"), frozen: true };

const LONG_TITLE = "What are some jobs that would be interesting as a slight career pivot for me, given my platform background?";

const THREADS: ThreadSummary[] = [
  { id: THREAD, title: LONG_TITLE },
  { id: "00000000-0000-4000-8000-0000000000a2", title: "Compare Acme and Globex" },
  { id: "00000000-0000-4000-8000-0000000000a3", title: "Prep my Acme application" },
  { id: "00000000-0000-4000-8000-0000000000a4", title: "Which roles went stale this week?" },
  { id: "00000000-0000-4000-8000-0000000000a5", title: "New conversation" },
];

const done = { status: "complete" as const, createdAt: "2026-11-25T12:00:00.000Z" };

function user(id: string, text: string): UIMessage {
  return { id, role: "user", parts: [{ type: "text", text }], metadata: done };
}

function assistant(id: string, parts: UIMessage["parts"], status: "complete" | "failed" = "complete"): UIMessage {
  return { id, role: "assistant", parts, metadata: { ...done, status } };
}

const lookup = (callId: string, tool: string) =>
  ({ type: `tool-${tool}`, toolCallId: callId, state: "output-available", input: {}, output: {} }) as UIMessage["parts"][number];

// A stored present call, its output as the tool returns it: no payload (spec 08 S4.4).
const present = (callId: string, surfaceId: string = SURFACE, variant: Variant = 1) => {
  const output: PresentToolOutput = { surfaceId, variant, outcome: "valid" };
  return { type: "tool-present", toolCallId: callId, state: "output-available", input: {}, output } as UIMessage["parts"][number];
};

/** A present call whose input is still arriving: its view is being built. */
const building = (callId: string) =>
  ({ type: "tool-present", toolCallId: callId, state: "input-available", input: {} }) as UIMessage["parts"][number];

const CONVERSATION: UIMessage[] = [
  user("u1", LONG_TITLE),
  assistant("a1", [
    lookup("c1", "get_profile_summary"),
    { type: "text", text: "You have eight years of backend and platform work. Three directions build on that without starting over:\n\n1. Developer tooling: internal platforms, CI and build systems.\n2. Data infrastructure: pipelines and storage at scale.\n3. Solutions engineering: customer-facing, but still technical." },
  ]),
  user("u2", "Which of my reviewed jobs fit the first one?"),
  assistant("a2", [
    lookup("c2", "search_jobs"),
    {
      type: "text",
      text: "Two of your reviewed jobs fit developer tooling well.\n\n**Closest matches:**\n- **Acme Systems**, Platform Engineer (fit 88). Remote and lists pay.\n- **Globex**, Build Tools Lead (fit 81). On-site in Austin.\n\nThe Globex review is a month old, so treat its `on-site` note with some caution.",
    },
  ]),
];

const WITH_SURFACE: UIMessage[] = [
  ...CONVERSATION.slice(0, 3),
  assistant("a2", [
    lookup("c2", "search_jobs"),
    present("c3"),
    { type: "text", text: "Here are the two closest matches side by side." },
  ]),
];

const FAILED: UIMessage[] = [user("u1", LONG_TITLE), assistant("a1", [], "failed")];

const failedLookup = (callId: string, tool: string) =>
  ({ type: `tool-${tool}`, toolCallId: callId, state: "output-error", input: {}, errorText: "fixture" }) as UIMessage["parts"][number];

const running = (callId: string, tool: string) =>
  ({ type: `tool-${tool}`, toolCallId: callId, state: "input-available", input: {} }) as UIMessage["parts"][number];

// A turn in progress (spec 08 section 14.2): the reply has one search running. Its stored
// status is pending with no start time, so it never reads as interrupted.
const STEPS_WORKING: UIMessage[] = [
  ...CONVERSATION.slice(0, 3),
  { id: "a2", role: "assistant", parts: [running("s1", "search_jobs")], metadata: { status: "pending" } },
];

// Eight steps: five searches, one posting read, one view built and one review read that
// failed. The view is the fixture chain, so nothing is loaded from the server.
const STEPS_DONE: UIMessage[] = [
  ...CONVERSATION.slice(0, 3),
  assistant("a2", [
    ...["s1", "s2", "s3", "s4", "s5"].map((id) => lookup(id, "search_jobs")),
    lookup("s6", "get_job"),
    failedLookup("s7", "get_review"),
    present("s8"),
    { type: "text", text: "Here are the two closest matches side by side. One review could not be read, so its fit score is from the posting alone." },
  ]),
];

// The workspace updating (spec 10 S11): the earlier reply made the jobs view, and the running
// reply says what the next view is for while its present call is still arriving. The pane keeps
// the jobs tab and previews the new view under "Updating…". Pending with no start time, like
// STEPS_WORKING, so it never reads as interrupted.
const WORKSPACE_UPDATING: UIMessage[] = [
  ...WITH_SURFACE,
  user("u3", "And how are my applications going?"),
  {
    id: "a3",
    role: "assistant",
    parts: [
      lookup("b1", "query_metrics"),
      { type: "text", text: "Here is where your applications are:" },
      building("b2"),
    ],
    metadata: { status: "pending" },
  },
];

// A layout (variant 2) view whose tree could not be built: its row holds the blocks
// fallback with outcome fallback, so it shows blocks with the caption (spec 08 S11).
const VIEW_DEGRADED: UIMessage[] = [
  ...CONVERSATION.slice(0, 3),
  assistant("a2", [lookup("c2", "search_jobs"), { type: "text", text: "Here are the two closest matches side by side." }, present("c3", SURFACE, 2)]),
];

// A code (variant 3) view (spec 08 S14.2, agent-page-workspace-code): the same two jobs as
// the blocks view. Its document is static: no script, so it calls no action and makes no
// request; the kit's handshake still runs, as for any generated view.
const CODE_REPLY: UIMessage[] = [
  ...CONVERSATION.slice(0, 3),
  assistant("a2", [
    lookup("c2", "search_jobs"),
    { type: "text", text: "Here are the two closest matches side by side." },
    present("c3", SURFACE_CODE, 3),
  ]),
];

// Three tabs (spec 10 S10.1, S11): one reply with two views between its paragraphs, in stored
// order, then a later reply with a third. The newest tab is shown and the second is marked, as
// an agent change to a tab not shown leaves it.
const WORKSPACE_TABS: UIMessage[] = [
  ...CONVERSATION.slice(0, 3),
  assistant("a2", [
    lookup("c2", "search_jobs"),
    lookup("c3", "query_metrics"),
    { type: "text", text: "Two of your reviewed jobs fit developer tooling. Here they are side by side:" },
    present("c4"),
    { type: "text", text: "Acme pays more and is remote, so it comes first. For context, here is how your applications are going:" },
    present("c5", SURFACE_SECOND),
    { type: "text", text: "Most of your applications are still at **applied**, so I would start the Acme prep this week." },
  ]),
  user("u3", "Where do my applications stall?"),
  assistant("a3", [
    { type: "text", text: "Here is your funnel, with the applications that have gone quiet." },
    present("c6", SURFACE_FUNNEL),
  ]),
];

export const CODE_FIXTURE_DOCUMENT: SurfacePayloadV3 = {
  variant: 3,
  title: "Two developer tooling matches",
  html: `<style>
.cmp { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); }
.cmp h2 { margin: 0 0 var(--space-1); font-size: var(--font-size-body); overflow-wrap: anywhere; }
.cmp p { margin: var(--space-1) 0; }
</style>
<h1>Two developer tooling matches</h1>
<p class="jb-secondary">Acme lists pay and is remote; Globex is on-site in Austin.</p>
<div class="cmp">
<section class="jb-card"><h2>Senior Product Engineer</h2><p>Acme Systems</p><p><span class="jb-badge jb-success">Fit 84</span></p><p class="jb-muted jb-small">Remote</p></section>
<section class="jb-card"><h2>Staff Backend Engineer</h2><p>Globex</p><p><span class="jb-badge jb-accent">Fit 71</span></p><p class="jb-muted jb-small">Austin, TX, on-site</p></section>
</div>`,
};

// Polish wave, item A (agent-page-code-chart): a code view that draws the six application
// stages with the kit's bar chart, so the visual suites cover kit chart text at every width.
// The chart is drawn by the document's own script, at the top level (it needs no data), and
// redraws itself at the frame's width.
export const CODE_CHART_FIXTURE_DOCUMENT: SurfacePayloadV3 = {
  variant: 3,
  title: "Where your applications are",
  html: `<p class="jb-secondary">Most of your 32 applications are at applied.</p>
<div id="stages"></div>
<script>
host.chart(document.getElementById("stages"), { viz: "bar", title: "Applications by stage", format: "number", points: ${JSON.stringify(CODE_CHART_STAGES)} });
</script>`,
};

const CODE_CHART_REPLY: UIMessage[] = [
  ...CONVERSATION.slice(0, 3),
  assistant("a2", [
    lookup("c2", "query_metrics"),
    { type: "text", text: "Here is where your applications are." },
    present("c3", SURFACE_CODE_CHART, 3),
  ]),
];

// Built the way the sandbox harness builds a case (sandboxChain over a SandboxSurface),
// with the blocks view's payload as its stored fallback.
const CODE_CHAINS: HostChain[] = [
  sandboxChain({ id: SURFACE_CODE, threadId: THREAD, payload: CODE_FIXTURE_DOCUMENT, gathered: FIXTURE_GATHERED, fallback: JOBS_FIXTURE_PAYLOAD, rows: JOBS_FIXTURE_ROWS }),
];

const CODE_CHART_CHAINS: HostChain[] = [
  sandboxChain({ id: SURFACE_CODE_CHART, threadId: THREAD, payload: CODE_CHART_FIXTURE_DOCUMENT, gathered: FIXTURE_GATHERED, fallback: JOBS_FIXTURE_PAYLOAD, rows: JOBS_FIXTURE_ROWS }),
];

const FIXTURE_SURFACE: HostSurface = {
  id: SURFACE,
  threadId: THREAD,
  supersedes: null,
  rerenderOf: null,
  createdAt: "2026-11-25T12:00:00.000Z",
  variant: 1,
  view: { kind: "blocks" },
  payload: JOBS_FIXTURE_PAYLOAD,
  gathered: FIXTURE_GATHERED,
  rows: JOBS_FIXTURE_ROWS,
  degraded: false,
  outcome: "valid",
};

const CHAINS: HostChain[] = [{ chainId: SURFACE, memberIds: [SURFACE], surface: FIXTURE_SURFACE }];

const SECOND_CHAIN: HostChain[] = [
  {
    chainId: SURFACE_SECOND,
    memberIds: [SURFACE_SECOND],
    surface: {
      ...FIXTURE_SURFACE,
      id: SURFACE_SECOND,
      createdAt: "2026-11-25T12:00:01.000Z",
      payload: {
        variant: 1,
        title: "How your applications are going",
        blocks: [
          { type: "StatRow", metricRefs: [0, 2] },
          { type: "MetricChart", metricRef: 3, viz: "bar", title: "Where your applications are" },
        ],
      },
      gathered: PREP_FIXTURE_GATHERED,
      rows: PREP_FIXTURE_ROWS,
    },
  },
];

const DEGRADED_CHAINS: HostChain[] = [{ chainId: SURFACE, memberIds: [SURFACE], surface: { ...FIXTURE_SURFACE, variant: 2, outcome: "fallback" } }];

const FIXTURE_JOB_IDS = Object.keys(FIXTURE_GATHERED.jobs);

function reactiveChain(id: string, reactive: ReactiveSurfacePayload, gathered = FIXTURE_GATHERED, rows = JOBS_FIXTURE_ROWS): HostChain[] {
  return [
    {
      chainId: id,
      memberIds: [id],
      surface: {
        ...FIXTURE_SURFACE,
        id,
        variant: 1,
        view: { kind: "reactive", reactive },
        payload: { variant: 1, title: reactive.title, blocks: [] },
        gathered,
        rows,
      },
    },
  ];
}

const MATRIX_CHAINS = reactiveChain(SURFACE_MATRIX, {
  variant: 1,
  version: 2,
  title: "Top matches tradeoff",
  sections: [{ type: "TradeoffMatrix", jobIds: FIXTURE_JOB_IDS.slice(0, 2) }],
});

const FUNNEL_CHAINS = reactiveChain(
  SURFACE_FUNNEL,
  {
    variant: 1,
    version: 2,
    title: "Search funnel diagnostic",
    sections: [{ type: "FunnelDiagnostic", stageMetricRef: 3, responseRateMetricRef: 0 }],
  },
  PREP_FIXTURE_GATHERED,
  PREP_FIXTURE_ROWS,
);

const VISUAL_PIVOT_CHAINS: HostChain[] = [
  {
    chainId: SURFACE_VISUAL_PIVOT,
    memberIds: [SURFACE_VISUAL_PIVOT],
    surface: {
      ...FIXTURE_SURFACE,
      id: SURFACE_VISUAL_PIVOT,
      variant: 3,
      view: {
        kind: "sandbox",
        document: {
          variant: 3,
          title: "Career pivot map",
          html: '<div class="stack gap-2"><p class="text-sm font-semibold">Platform to Developer Tooling</p><p class="text-xs text-muted">High skill overlap across distributed systems, API ergonomics, and developer workflows.</p></div>',
        },
      },
      hostActions: [{ label: "Open shortlist", intent: { name: "open", target: "shortlist" } }],
    },
  },
];

const TABS_CHAINS: HostChain[] = [...CHAINS, ...SECOND_CHAIN, ...FUNNEL_CHAINS];

// Ten tabs (agent-page-workspace-long-tabs), each a jobs view whose title is at the 40-character
// label limit, so the tab list scrolls sideways. No message names them: an old thread's chains
// show as tabs whether or not their replies are loaded.
const LONG_TABS_CHAINS: HostChain[] = SURFACE_LONG_TABS.map((id, i) => ({
  chainId: id,
  memberIds: [id],
  surface: { ...FIXTURE_SURFACE, id, createdAt: `2026-11-25T12:0${i}:00.000Z`, payload: { ...JOBS_FIXTURE_PAYLOAD, title: LONG_TAB_LABELS[i] } },
}));

// The two cards that stay in the chat (spec 10 S9.2, agent-page-chat-cards): the agent's
// questions (ask_user) and a memo change it proposed (propose_memo_change). The reply is the
// last message, so the question card is live. The memo card draws its diff from the
// workspace load's memo rows; there is no workspace.
const MEMO_CURRENT: MemoDoc = {
  ...emptyMemoDoc(),
  role: "Senior backend or platform engineer.",
  compensation: "Market rate.",
  dealBreakers: "No relocation.",
};

const MEMO_PROPOSAL: MemoProposal = {
  id: PROPOSAL_ID,
  baseVersion: 3,
  proposedDoc: { ...MEMO_CURRENT, compensation: "At least $180k base salary.", dealBreakers: "No relocation. No on-call rotations." },
  rationale: "You skipped four jobs for pay and two for on-call duty this week.",
  status: "pending",
  source: "interactive",
  createdAt: "2026-11-25T12:00:00.000Z",
};

const CHAT_CARDS_MEMO: NonNullable<WorkspaceLoad["memo"]> = { current: MEMO_CURRENT, version: 3, proposals: { [PROPOSAL_ID]: MEMO_PROPOSAL } };

const CHAT_CARDS: UIMessage[] = [
  user("u1", "Help me sharpen what I am looking for."),
  assistant("a1", [
    { type: "text", text: "Two quick questions first, and one change to your memo from what you skipped this week." },
    {
      type: "tool-ask_user",
      toolCallId: "q1",
      state: "output-available",
      input: {
        questions: [
          { id: "where", label: "Where do you want to work?", kind: "text" },
          { id: "remote", label: "How do you feel about remote work?", kind: "choice", options: ["Remote only", "Hybrid is fine", "On-site is fine"] },
        ],
      },
      output: {},
    } as UIMessage["parts"][number],
    { type: "tool-propose_memo_change", toolCallId: "m1", state: "output-available", input: {}, output: { proposalId: PROPOSAL_ID } } as UIMessage["parts"][number],
  ]),
];

const MATRIX_REPLY: UIMessage[] = [
  user("u1", "Compare my top matches by pay, fit, and remote flexibility."),
  assistant("a1", [
    { type: "text", text: "Adjust the priority weights below to re-rank your top matches live." },
    { type: "tool-present", toolCallId: "m1", state: "output-available", input: {}, output: { surfaceId: SURFACE_MATRIX, variant: 1, outcome: "valid" } as PresentToolOutput } as never,
  ]),
];

const FUNNEL_REPLY: UIMessage[] = [
  user("u1", "How has my search funnel been performing lately?"),
  assistant("a1", [
    { type: "text", text: "Here is your funnel diagnostic with stale follow-up detection." },
    { type: "tool-present", toolCallId: "f1", state: "output-available", input: {}, output: { surfaceId: SURFACE_FUNNEL, variant: 1, outcome: "valid" } as PresentToolOutput } as never,
  ]),
];

const VISUAL_PIVOT_REPLY: UIMessage[] = [
  user("u1", "Map out a career pivot from platform engineering into developer tooling."),
  assistant("a1", [
    { type: "text", text: "Here is a visual map of your strongest pivot paths." },
    { type: "tool-present_visual", toolCallId: "vp1", state: "output-available", input: {}, output: { surfaceId: SURFACE_VISUAL_PIVOT, variant: 3, outcome: "valid" } as PresentToolOutput } as never,
  ]),
];

const MESSAGES_OF: Partial<Record<AgentPageFixtureState, UIMessage[]>> = {
  "agent-page-failed": FAILED,
  "agent-page-steps-working": STEPS_WORKING,
  "agent-page-steps-done": STEPS_DONE,
  "agent-page-steps-open": STEPS_DONE,
  "agent-page-ask-pending": CODE_REPLY,
  "agent-page-code-chart": CODE_CHART_REPLY,
  "agent-page-tradeoff-matrix": MATRIX_REPLY,
  "agent-page-funnel-diagnostic": FUNNEL_REPLY,
  "agent-page-visual-pivot": VISUAL_PIVOT_REPLY,
  "agent-page-workspace-one": WITH_SURFACE,
  "agent-page-workspace-tabs": WORKSPACE_TABS,
  "agent-page-workspace-updating": WORKSPACE_UPDATING,
  "agent-page-workspace-degraded": VIEW_DEGRADED,
  "agent-page-workspace-code": CODE_REPLY,
  "agent-page-pane-workspace": WITH_SURFACE,
  "agent-page-chat-cards": CHAT_CARDS,
};

const CHAINS_OF: Partial<Record<AgentPageFixtureState, HostChain[]>> = {
  "agent-page-steps-done": CHAINS,
  "agent-page-steps-open": CHAINS,
  "agent-page-ask-pending": CODE_CHAINS,
  "agent-page-code-chart": CODE_CHART_CHAINS,
  "agent-page-tradeoff-matrix": MATRIX_CHAINS,
  "agent-page-funnel-diagnostic": FUNNEL_CHAINS,
  "agent-page-visual-pivot": VISUAL_PIVOT_CHAINS,
  "agent-page-workspace-one": CHAINS,
  "agent-page-workspace-tabs": TABS_CHAINS,
  "agent-page-workspace-updating": CHAINS,
  "agent-page-workspace-degraded": DEGRADED_CHAINS,
  "agent-page-workspace-code": CODE_CHAINS,
  "agent-page-pane-workspace": CHAINS,
  "agent-page-workspace-long-tabs": LONG_TABS_CHAINS,
};

/** The workspace load a state's chat starts with: its chains projected, and a memo for the memo card. */
export function agentPageFixtureWorkspace(state: AgentPageFixtureState): WorkspaceLoad {
  return {
    workspace: projectLegacyWorkspace(CHAINS_OF[state] ?? [], { codeViewsEnabled: true }),
    memo: state === "agent-page-chat-cards" ? CHAT_CARDS_MEMO : null,
  };
}

// The chat's gallery seam: a frozen working timer, one message's steps open, a view's ask
// pending, marked tabs, or the workspace pane shown first below 1100px (a state whose browser
// checks act on a view: below 1100px the pane off screen is inert).
const CHAT_FIXTURE_OF: Partial<Record<AgentPageFixtureState, AgentChatFixture>> = {
  "agent-page-steps-working": { working: { elapsedMs: 65_000 } },
  "agent-page-steps-open": { openStepsFor: "a2" },
  "agent-page-workspace-updating": { working: { elapsedMs: 12_000 } },
  // PR 6: the code view's ask, pending on host chrome (armed at once: a fixture has no arm wait).
  "agent-page-ask-pending": { askFor: { surfaceId: SURFACE_CODE, text: ASK_PENDING_TEXT }, pane: "workspace" },
  "agent-page-code-chart": { pane: "workspace" },
  "agent-page-workspace-tabs": { markedTabIds: [legacyTabId(SURFACE_SECOND)] },
  "agent-page-pane-workspace": { pane: "workspace" },
  "agent-page-workspace-long-tabs": { pane: "workspace" },
};

/** The messages a state's chat starts with (exported for its test). */
export function agentPageFixtureMessages(state: AgentPageFixtureState): UIMessage[] {
  return MESSAGES_OF[state] ?? CONVERSATION;
}

export function AgentPageFixture({ state }: { state: AgentPageFixtureState }) {
  const open = state !== "agent-page-empty";
  const messages = agentPageFixtureMessages(state);
  return (
    <AppShell className="app-shell--agent" header={<AppHeader current="agent" email="sam@example.com" isAdmin />}>
      <AgentPageView
        badge={<TestDataBadge admin clock={CLOCK} />}
        threads={open ? THREADS : THREADS.slice(1)}
        currentId={open ? THREAD : null}
        notFound={false}
        activity={[]}
      >
        {open ? (
          <AgentChat
            threadId={THREAD}
            title={LONG_TITLE}
            initialMessages={messages}
            notice={null}
            workspace={agentPageFixtureWorkspace(state)}
            hasProfile
            fixture={CHAT_FIXTURE_OF[state]}
          />
        ) : (
          <StartConversation hasProfile />
        )}
      </AgentPageView>
    </AppShell>
  );
}
