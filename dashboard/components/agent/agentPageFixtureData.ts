import type { UIMessage } from "ai";
import type { Variant } from "@/lib/agent/config";
import type { WorkspaceLoad } from "@/app/actions/agent";
import type { HostChain, HostSurface } from "@/lib/agent/surfaces/host";
import type { ReactiveSurfacePayload } from "@/lib/agent/surfaces/native/schema";
import type { SurfacePayloadV3 } from "@/lib/agent/surfaces/v3/document";
import { CODE_FIXTURE_DOCUMENT, CODE_KIT_FIXTURE_DOCUMENT } from "@/lib/agent/surfaces/v3/galleryDocuments";
import type { PresentToolOutput } from "@/lib/agent/tools/present";
import type { GatheredData } from "@/lib/agent/gathered";
import type { HostWorkspace } from "@/lib/agent/workspace/host";
import type { EditWorkspaceOutput } from "@/lib/agent/workspace/editOutput";
import type { WorkspacePayload } from "@/lib/agent/workspace/schema";
import { assembleStoredWorkspace, type StoredWorkspaceParts } from "@/lib/agent/workspace/assemble";
import { metricIndexOf, workspaceMetricSpecs } from "@/lib/agent/workspace/native";
import { RECEIPT_ADDED_TAB } from "@/lib/agent/workspace/receipt";
import type { BlockRows } from "./blocks/types";
import type { AgentChatFixture } from "./AgentChat";
import { APPROVAL_TITLE, ASK_PENDING_TEXT, CODE_CHART_STAGES, LONG_TAB_LABELS, LONG_TOKEN, type AgentHarnessState, type AgentPageFixtureState } from "./agentPageFixtureStates";
import { TREE_FIXTURE_PAYLOAD } from "./tree/agentTreeFixtureData";
import { LIVE_DOCUMENT, LIVE_DOCUMENT_VERSIONS } from "./workspace/liveDocumentFixture";
import type { ThreadSummary } from "./ThreadList";
import { FIXTURE_GATHERED, JOBS_FIXTURE_PAYLOAD, JOBS_FIXTURE_ROWS, PREP_FIXTURE_GATHERED, PREP_FIXTURE_ROWS } from "./blocks/agentBlocksFixtureData";
import { sandboxChain } from "./sandboxChain";
import { legacyTabId, projectLegacyWorkspace } from "@/lib/agent/workspace/legacy";
import { emptyMemoDoc } from "@/lib/workspaces/memoSchema";
import type { MemoDoc, MemoProposal } from "@/lib/workspaces/types";

// The gallery's agent page fixtures (ui-gallery/states/agent-page-*): the production agent
// page layout and chat with fixed threads, messages and a workspace, and no session or
// database. A workspace-* state's workspace is a stored WorkspacePayload (plan Task 3.9) built
// for the pane by the page's own path (assembleStoredWorkspace): its native elements drawn
// from fixed live data and rows, its views from fixed rows, and its replies' edit_workspace
// parts leaving receipts. Every other state's workspace is the projection of its fixed surface
// chains (spec 10 S6.3), as the page loads it for a thread with no stored workspace. They are in the committed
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
// The variant 3 (code) chart view of agent-page-code-chart.
const SURFACE_CODE_CHART = "00000000-0000-4000-8000-0000000000b5";
// The variant 3 (code) kit view of agent-page-code-kit (a harness-only state).
const SURFACE_CODE_KIT = "00000000-0000-4000-8000-0000000000bb";
const SURFACE_MATRIX = "00000000-0000-4000-8000-0000000000b6";
const SURFACE_FUNNEL = "00000000-0000-4000-8000-0000000000b8";
const SURFACE_VISUAL_PIVOT = "00000000-0000-4000-8000-0000000000b9";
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

/** A stored edit_workspace call, its output as the tool returns it: an accepted edit and its receipt (spec 10 S7.5, S9.1). */
const edit = (callId: string, rev: number, tabId: string, label: string, elementIds: string[]) => {
  const output: EditWorkspaceOutput = {
    outcome: "valid",
    surfaceId: "00000000-0000-4000-8000-0000000000e1",
    rev,
    receipt: { text: `${RECEIPT_ADDED_TAB} ${label}`, tabId, elementIds },
    index: "",
  };
  return { type: "tool-edit_workspace", toolCallId: callId, state: "output-available", input: {}, output } as UIMessage["parts"][number];
};

/** An edit_workspace call whose input is still arriving: the tab it adds shows as pending once its label has. */
const editing = (callId: string, input: unknown) =>
  ({ type: "tool-edit_workspace", toolCallId: callId, state: "input-available", input }) as UIMessage["parts"][number];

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

// One edit added the matches tab (workspace-one, pane-workspace): its receipt stands where it was made.
const WORKSPACE_ONE: UIMessage[] = [
  ...CONVERSATION.slice(0, 3),
  assistant("a2", [
    lookup("c2", "search_jobs"),
    edit("c3", 1, "matches", "Two strong matches", ["matches-compare", "matches-note"]),
    { type: "text", text: "Here are the two closest matches side by side." },
  ]),
];

// The workspace updating (spec 10 S7.7, S11): the earlier reply made the matches tab, and the
// running reply's edit_workspace call is still arriving. The pane keeps the matches tab, shows the
// tab being added as pending once its label has arrived, and says "Updating…". Pending with no
// start time, like STEPS_WORKING, so it never reads as interrupted.
const WORKSPACE_UPDATING: UIMessage[] = [
  ...WORKSPACE_ONE,
  user("u3", "And how are my applications going?"),
  {
    id: "a3",
    role: "assistant",
    parts: [
      lookup("b1", "query_metrics"),
      { type: "text", text: "Here is where your applications are:" },
      editing("b2", { ops: [{ op: "add_tab", tabId: "applications", label: "How your applications are going", elements: [{ id: "applications-funnel", type: "FunnelDiagnostic" }] }] }),
    ],
    metadata: { status: "pending" },
  },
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

// A code view's tab (workspace-code, workspace-degraded): one edit added it.
const CODE_EDIT_REPLY: UIMessage[] = [
  ...CONVERSATION.slice(0, 3),
  assistant("a2", [
    lookup("c2", "search_jobs"),
    { type: "text", text: "Here are the two closest matches side by side." },
    edit("c3", 1, "tooling", "Two developer tooling matches", ["tooling-view"]),
  ]),
];

// Three tabs (spec 10 S10.1, S11): one reply with two edits between its paragraphs, then a later
// reply with a third. The newest tab is shown and the second is marked, as an agent change to a
// tab not shown leaves it.
const WORKSPACE_TABS: UIMessage[] = [
  ...CONVERSATION.slice(0, 3),
  assistant("a2", [
    lookup("c2", "search_jobs"),
    lookup("c3", "query_metrics"),
    { type: "text", text: "Two of your reviewed jobs fit developer tooling. Here they are side by side:" },
    edit("c4", 1, "matches", "Two strong matches", ["matches-compare", "matches-note"]),
    { type: "text", text: "Acme pays more and is remote, so it comes first. For context, here is how your applications are going:" },
    edit("c5", 2, "applications", "How your applications are going", ["applications-funnel"]),
    { type: "text", text: "Most of your applications are still at **applied**, so I would start the Acme prep this week." },
  ]),
  user("u3", "Which one should I focus on?"),
  assistant("a3", [
    { type: "text", text: "Acme. Here is what makes it the better fit, and the one gap to prepare for." },
    edit("c6", 3, "focus", "Acme in focus", ["focus-acme"]),
  ]),
];

// An old conversation (workspace-legacy): its first view was made by present before the workspace
// existed and stays a LegacyView tab; a later edit added a native tab beside it.
const WORKSPACE_LEGACY: UIMessage[] = [
  ...WITH_SURFACE,
  user("u3", "Can I weigh them against what matters to me?"),
  assistant("a3", [
    { type: "text", text: "Yes. Move the sliders to weigh pay, fit and remote work." },
    edit("c4", 1, "weigh", "Weigh the two", ["matches-compare"]),
  ]),
];

// The code view's document lives beside the kit it is written for: it uses the kit's own tokens
// (--space-*, --font-size-body), which exist only inside the sandbox frame.
export { CODE_FIXTURE_DOCUMENT } from "@/lib/agent/surfaces/v3/galleryDocuments";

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

const CODE_KIT_REPLY: UIMessage[] = [
  ...CONVERSATION.slice(0, 3),
  assistant("a2", [
    lookup("c2", "query_metrics"),
    { type: "text", text: "Here is everything the view kit can draw." },
    present("c3", SURFACE_CODE_KIT, 3),
  ]),
];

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

const CODE_KIT_CHAINS: HostChain[] = [
  sandboxChain({ id: SURFACE_CODE_KIT, threadId: THREAD, payload: CODE_KIT_FIXTURE_DOCUMENT, gathered: FIXTURE_GATHERED, fallback: JOBS_FIXTURE_PAYLOAD, rows: JOBS_FIXTURE_ROWS }),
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

const MESSAGES_OF: Partial<Record<AgentHarnessState, UIMessage[]>> = {
  "agent-page-failed": FAILED,
  "agent-page-steps-working": STEPS_WORKING,
  "agent-page-steps-done": STEPS_DONE,
  "agent-page-steps-open": STEPS_DONE,
  "agent-page-ask-pending": CODE_REPLY,
  "agent-page-code-chart": CODE_CHART_REPLY,
  "agent-page-code-kit": CODE_KIT_REPLY,
  "agent-page-tradeoff-matrix": MATRIX_REPLY,
  "agent-page-funnel-diagnostic": FUNNEL_REPLY,
  "agent-page-visual-pivot": VISUAL_PIVOT_REPLY,
  "agent-page-workspace-one": WORKSPACE_ONE,
  "agent-page-workspace-tabs": WORKSPACE_TABS,
  "agent-page-workspace-updating": WORKSPACE_UPDATING,
  "agent-page-workspace-degraded": CODE_EDIT_REPLY,
  "agent-page-workspace-code": CODE_EDIT_REPLY,
  "agent-page-pane-workspace": WORKSPACE_ONE,
  "agent-page-workspace-legacy": WORKSPACE_LEGACY,
  "agent-page-chat-cards": CHAT_CARDS,
};

const CHAINS_OF: Partial<Record<AgentHarnessState, HostChain[]>> = {
  "agent-page-steps-done": CHAINS,
  "agent-page-steps-open": CHAINS,
  "agent-page-ask-pending": CODE_CHAINS,
  "agent-page-code-chart": CODE_CHART_CHAINS,
  "agent-page-code-kit": CODE_KIT_CHAINS,
  "agent-page-tradeoff-matrix": MATRIX_CHAINS,
  "agent-page-funnel-diagnostic": FUNNEL_CHAINS,
  "agent-page-visual-pivot": VISUAL_PIVOT_CHAINS,
};

// ---------------------------------------------------------------------------
// Stored workspaces (plan Task 3.9): the workspace-* states
// ---------------------------------------------------------------------------

/** The stored head row of every workspace-* state. */
const WORKSPACE_HEAD = "00000000-0000-4000-8000-0000000000e1";
const [ACME, GLOBEX] = FIXTURE_JOB_IDS;
const STAGE_METRIC = PREP_FIXTURE_GATHERED.metrics[3].spec;
const RESPONSE_METRIC = PREP_FIXTURE_GATHERED.metrics[0].spec;

/** The two matches side by side, as the agent writes it: ids and its own words, no figures (spec 10 S8.5). */
const MATCHES_TAB = {
  id: "matches",
  label: "Two strong matches",
  elements: [
    { id: "matches-compare", type: "TradeoffMatrix", jobIds: [ACME, GLOBEX], showWeightSliders: true, verdict: "Acme first: remote, listed pay and fewer gaps." },
    { id: "matches-note", type: "Callout", tone: "info", text: "Globex is on-site in Austin, so weigh the move before you apply." },
  ],
} as const satisfies WorkspacePayload["tabs"][number];

const APPLICATIONS_TAB = {
  id: "applications",
  label: "How your applications are going",
  elements: [{ id: "applications-funnel", type: "FunnelDiagnostic", stageMetric: STAGE_METRIC, responseRateMetric: RESPONSE_METRIC, takeaway: "Most are still at applied; the quiet ones are worth a follow-up." }],
} as const satisfies WorkspacePayload["tabs"][number];

const FOCUS_TAB = {
  id: "focus",
  label: "Acme in focus",
  elements: [{ id: "focus-acme", type: "JobSpotlight", jobId: ACME, pitch: "Closest to your product work, and fully remote.", watchout: "Postgres at scale is the one gap to speak to." }],
} as const satisfies WorkspacePayload["tabs"][number];

const CODE_TAB = {
  id: "tooling",
  label: "Two developer tooling matches",
  elements: [{ id: "tooling-view", type: "CodeView", title: "Two developer tooling matches", surfaceId: SURFACE_CODE }],
} as const satisfies WorkspacePayload["tabs"][number];

const LEGACY_TAB_ID = legacyTabId(SURFACE);

/**
 * The stored payload of each workspace-* state. Exported so a unit test parses every one through
 * WorkspacePayloadSchema: a fixture can never drift from what storage accepts.
 */
export const AGENT_PAGE_FIXTURE_PAYLOADS = {
  "agent-page-workspace-one": { variant: 1, version: 3, rev: 1, focusTabId: "matches", tabs: [MATCHES_TAB] },
  "agent-page-pane-workspace": { variant: 1, version: 3, rev: 1, focusTabId: "matches", tabs: [MATCHES_TAB] },
  "agent-page-workspace-updating": { variant: 1, version: 3, rev: 1, focusTabId: "matches", tabs: [MATCHES_TAB] },
  "agent-page-workspace-tabs": { variant: 1, version: 3, rev: 3, focusTabId: "focus", tabs: [MATCHES_TAB, APPLICATIONS_TAB, FOCUS_TAB] },
  "agent-page-workspace-code": { variant: 1, version: 3, rev: 1, focusTabId: "tooling", tabs: [CODE_TAB] },
  // A code view whose row fell back: it shows its blocks fallback with the caption.
  "agent-page-workspace-degraded": { variant: 1, version: 3, rev: 1, focusTabId: "tooling", tabs: [CODE_TAB] },
  "agent-page-workspace-long-tabs": {
    variant: 1,
    version: 3,
    rev: 10,
    focusTabId: "set-10",
    tabs: LONG_TAB_LABELS.map((label, i): WorkspacePayload["tabs"][number] => {
      const id = `set-${String(i + 1).padStart(2, "0")}`;
      return { id, label, elements: [{ id: `${id}-compare`, type: "TradeoffMatrix", jobIds: [ACME, GLOBEX] }] };
    }),
  },
  // An old conversation's view kept as a LegacyView tab (spec 10 S6.3) beside the native tab a
  // later edit added; the legacy tab is the one shown.
  "agent-page-workspace-legacy": {
    variant: 1,
    version: 3,
    rev: 1,
    focusTabId: LEGACY_TAB_ID,
    tabs: [
      { id: LEGACY_TAB_ID, label: "Two strong matches", elements: [{ id: `${LEGACY_TAB_ID}-view`, type: "LegacyView", title: "Two strong matches", surfaceId: SURFACE }] },
      { id: "weigh", label: "Weigh the two", elements: [MATCHES_TAB.elements[0]] },
    ],
  },
} as const satisfies Partial<Record<AgentPageFixtureState, WorkspacePayload>>;

type StoredState = keyof typeof AGENT_PAGE_FIXTURE_PAYLOADS;

function isStoredState(state: AgentHarnessState): state is StoredState {
  return Object.hasOwn(AGENT_PAGE_FIXTURE_PAYLOADS, state);
}

/** The rows each state's view elements show, by row id. */
const VIEWS_OF: Partial<Record<StoredState, Record<string, HostSurface>>> = {
  "agent-page-workspace-code": { [SURFACE_CODE]: CODE_CHAINS[0].surface },
  "agent-page-workspace-degraded": {
    [SURFACE_CODE]: { ...FIXTURE_SURFACE, id: SURFACE_CODE, variant: 3, view: { kind: "blocks" }, outcome: "fallback" },
  },
  "agent-page-workspace-legacy": { [SURFACE]: FIXTURE_SURFACE },
};

/**
 * The native elements' live data, as the page's one live read returns it: the jobs, reviews and
 * applications of the fixture, and the metrics run for the workspace's own definitions, in
 * workspaceMetricSpecs order (the order a funnel's refs index).
 */
function liveData(payload: WorkspacePayload): GatheredData {
  const pool = PREP_FIXTURE_GATHERED.metrics;
  const index = metricIndexOf(pool.map((m) => m.spec));
  return { ...PREP_FIXTURE_GATHERED, metrics: workspaceMetricSpecs(payload).flatMap((spec) => pool[index(spec)] ?? []) };
}

/** The rows the native elements bind to: the memo, the Acme package, the catalog clock and the live read's lists. */
const LIVE_ROWS: BlockRows = { ...JOBS_FIXTURE_ROWS, ...PREP_FIXTURE_ROWS, missingJobs: [], metricErrors: [], staleEvidenceElements: [], shortlistStates: {} };

function storedWorkspace(state: StoredState): HostWorkspace {
  return assembleWorkspace(AGENT_PAGE_FIXTURE_PAYLOADS[state], VIEWS_OF[state] ?? {});
}

function assembleWorkspace(payload: WorkspacePayload, views: Record<string, HostSurface>, document?: StoredWorkspaceParts["document"]): HostWorkspace {
  return assembleStoredWorkspace({
    head: { id: WORKSPACE_HEAD, threadId: THREAD, createdAt: "2026-11-25T12:00:00.000Z", payload },
    view: (_type, surfaceId) => (Object.hasOwn(views, surfaceId) ? { surface: views[surfaceId] } : null),
    document,
    gathered: liveData(payload),
    rows: LIVE_ROWS,
    codeViewsEnabled: true,
  });
}

/** The workspace load a state's chat starts with: its stored workspace or its chains projected, and a memo for the memo card. */
export function agentPageFixtureWorkspace(state: AgentHarnessState): WorkspaceLoad {
  if (state === "agent-page-live-document") {
    const [current, earlier] = LIVE_DOCUMENT_VERSIONS;
    const { documentId, title, docRev, updatedBy, docKind } = LIVE_DOCUMENT;
    const element = { id: documentId, type: "LiveDocument", title, surfaceId: current.surfaceId, docRev, openCommentCount: 0, updatedBy, docKind } as const;
    const payload: WorkspacePayload = { variant: 1, version: 3, rev: 2, focusTabId: "resume", tabs: [{ id: "resume", label: title, elements: [element] }] };
    const workspace = assembleWorkspace(payload, {}, (id) => id === current.surfaceId ? { document: LIVE_DOCUMENT, earlierIds: [earlier.surfaceId] } : null);
    return { workspace, memo: null };
  }
  if (state === "agent-page-long") return { workspace: assembleWorkspace(LONG_PAYLOAD, LONG_VIEWS), memo: CHAT_CARDS_MEMO };
  return {
    workspace: isStoredState(state) ? storedWorkspace(state) : projectLegacyWorkspace(CHAINS_OF[state] ?? [], { codeViewsEnabled: true }),
    memo: state === "agent-page-chat-cards" ? CHAT_CARDS_MEMO : null,
  };
}

// The chat's gallery seam: a frozen working timer, one message's steps open, a view's ask
// pending, marked tabs, or the workspace pane shown first below 1100px (a state whose browser
// checks act on a view: below 1100px the pane off screen is inert).
const CHAT_FIXTURE_OF: Partial<Record<AgentHarnessState, AgentChatFixture>> = {
  "agent-page-steps-working": { working: { elapsedMs: 65_000 } },
  "agent-page-steps-open": { openStepsFor: "a2" },
  "agent-page-workspace-updating": { working: { elapsedMs: 12_000 } },
  // PR 6: the code view's ask, pending on host chrome (armed at once: a fixture has no arm wait).
  "agent-page-ask-pending": { askFor: { surfaceId: SURFACE_CODE, text: ASK_PENDING_TEXT }, pane: "workspace" },
  "agent-page-code-chart": { pane: "workspace" },
  "agent-page-code-kit": { pane: "workspace" },
  "agent-page-workspace-tabs": { markedTabIds: ["applications"] },
  "agent-page-workspace-legacy": { markedTabIds: ["weigh"] },
  "agent-page-pane-workspace": { pane: "workspace" },
  "agent-page-workspace-long-tabs": { pane: "workspace" },
};

/** The messages a state's chat starts with (exported for its test). */
export function agentPageFixtureMessages(state: AgentHarnessState): UIMessage[] {
  return HARNESS_MESSAGES[state] ?? MESSAGES_OF[state] ?? CONVERSATION;
}

// ---------------------------------------------------------------------------
// The harness-only states (app/ui-gallery/agent): agent-page-long, -streaming, -approval
// ---------------------------------------------------------------------------

const SURFACE_TREE = "00000000-0000-4000-8000-0000000000ba";
const APPROVAL_ID = "approval-fixture-1";
const APPROVAL_DESCRIPTOR = {
  title: APPROVAL_TITLE,
  lines: ["Senior Product Engineer at Acme Systems", "Writes a tailored résumé and cover letter draft."],
  proposed: ["Prepare the application package"],
  confirmLabel: "Start preparing",
  danger: false,
};

const WIDE_TABLE = [
  "| Company | Role | Fit | Pay | Location | Arrangement | Seniority | Reviewed | Stage | Next step |",
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  "| Acme Systems | Senior Product Engineer | 88 | $180k to $210k | Remote, United States | Remote | Senior | 2 days ago | Applied | Follow up on Friday |",
  "| Globex | Build Tools Lead | 81 | Not listed | Austin, Texas | On-site | Lead | 31 days ago | Shortlisted | Ask about relocation support |",
].join("\n");

const LONG_CODE = [
  "```ts",
  "export function rankMatches(jobs: Job[], weights: Weights): Job[] { return [...jobs].sort((a, b) => score(b, weights) - score(a, weights)).filter((job) => job.remote || !weights.remoteOnly).slice(0, 10); }",
  "```",
].join("\n");

// A tree (variant 2) view, shown as an old conversation's LegacyView tab.
const TREE_SURFACE: HostSurface = { ...FIXTURE_SURFACE, id: SURFACE_TREE, variant: 2, view: { kind: "tree", tree: TREE_FIXTURE_PAYLOAD } };

// The long state's workspace: every renderer family, one tab each.
const LONG_PAYLOAD: WorkspacePayload = {
  variant: 1,
  version: 3,
  rev: 6,
  focusTabId: "matches",
  tabs: [
    MATCHES_TAB,
    APPLICATIONS_TAB,
    FOCUS_TAB,
    { id: LEGACY_TAB_ID, label: "Blocks: two strong matches", elements: [{ id: `${LEGACY_TAB_ID}-view`, type: "LegacyView", title: "Two strong matches", surfaceId: SURFACE }] },
    { id: legacyTabId(SURFACE_TREE), label: "Tree: side by side", elements: [{ id: `${legacyTabId(SURFACE_TREE)}-view`, type: "LegacyView", title: "Side by side", surfaceId: SURFACE_TREE }] },
    CODE_TAB,
  ],
};
const LONG_VIEWS: Record<string, HostSurface> = { [SURFACE]: FIXTURE_SURFACE, [SURFACE_TREE]: TREE_SURFACE, [SURFACE_CODE]: CODE_CHAINS[0].surface };

const fromView = (id: string, text: string): UIMessage => ({ id: `view-${id}`, role: "user", parts: [{ type: "text", text }], metadata: done });

// Every message kind, oldest first: the user's words (one with a 300-character token), a message sent
// from a view, markdown with a heading, a list, a wide table and a long code block, a steps row done
// and one with a failed step, receipts for each tab, and the two chat cards last (the question card is live).
const LONG: UIMessage[] = [
  user("u1", LONG_TITLE),
  assistant("a1", [
    lookup("l1", "get_profile_summary"),
    { type: "text", text: "## Where you stand\n\nYou have eight years of backend and platform work:\n\n- Developer tooling\n- Data infrastructure\n- Solutions engineering" },
    edit("l2", 1, "matches", "Two strong matches", ["matches-compare", "matches-note"]),
  ]),
  user("u2", `Here is the token from my notes: ${LONG_TOKEN}`),
  assistant("a2", [
    lookup("l3", "search_jobs"),
    failedLookup("l4", "get_review"),
    { type: "text", text: `Here is everything side by side:\n\n${WIDE_TABLE}\n\nAnd the ranking I used:\n\n${LONG_CODE}\n\nThe token you sent: ${LONG_TOKEN}` },
    edit("l5", 2, "applications", "How your applications are going", ["applications-funnel"]),
    edit("l6", 3, "focus", "Acme in focus", ["focus-acme"]),
  ]),
  fromView("aaaaaaaaaaaaaaaa", "Compare the two developer tooling matches side by side."),
  assistant("a3", [
    { type: "text", text: "Here are the older views of the same two jobs, and the code view." },
    edit("l7", 4, LEGACY_TAB_ID, "Blocks: two strong matches", [`${LEGACY_TAB_ID}-view`]),
    edit("l8", 5, legacyTabId(SURFACE_TREE), "Tree: side by side", [`${legacyTabId(SURFACE_TREE)}-view`]),
    edit("l9", 6, "tooling", "Two developer tooling matches", ["tooling-view"]),
  ]),
  ...CHAT_CARDS.map((m) => ({ ...m, id: `long-${m.id}` })),
];

// A reply streaming in: the text so far and the working steps row (pending with no start time, so it
// never reads as interrupted).
const STREAMING: UIMessage[] = [
  ...CONVERSATION.slice(0, 3),
  { id: "a2", role: "assistant", parts: [lookup("t1", "search_jobs"), { type: "text", text: "Two of your reviewed jobs fit developer tooling well. The closest is" }], metadata: { status: "pending" } },
];

// A tool waiting on the user's approval: the reply's last part asks for it; the card is in the dock.
const APPROVAL: UIMessage[] = [
  ...CONVERSATION.slice(0, 3),
  assistant("a2", [
    { type: "text", text: "I can start preparing your Acme application. Approve it below." },
    {
      type: "tool-start_application_prep",
      toolCallId: "p1",
      state: "approval-requested",
      input: { jobId: "greenhouse:acme:1001" },
      approval: { id: APPROVAL_ID },
    } as UIMessage["parts"][number],
  ]),
];

const HARNESS_MESSAGES: Partial<Record<AgentHarnessState, UIMessage[]>> = {
  "agent-page-live-document": [
    user("u1", "Can I see my résumé before the last edit?"),
    assistant("a1", [
      lookup("c1", "read_live_document"),
      { type: "text", text: "Open History to compare your latest résumé with the first draft." },
    ]),
  ],
  "agent-page-long": LONG,
  "agent-page-streaming": STREAMING,
  "agent-page-approval": APPROVAL,
};

const HARNESS_CHAT_FIXTURE: Partial<Record<AgentHarnessState, AgentChatFixture>> = {
  "agent-page-live-document": { pane: "workspace" },
  "agent-page-streaming": { working: { elapsedMs: 4_000 } },
  "agent-page-approval": { approval: { id: APPROVAL_ID, descriptor: APPROVAL_DESCRIPTOR } },
};

/** Everything the agent page draws for a state, as plain data: the harness builds it on the server. */
export function agentPageProps(state: AgentHarnessState) {
  const open = state !== "agent-page-empty";
  return {
    open,
    threadId: THREAD,
    title: LONG_TITLE,
    threads: open ? THREADS : THREADS.slice(1),
    currentId: open ? THREAD : null,
    clock: CLOCK,
    messages: agentPageFixtureMessages(state),
    workspace: agentPageFixtureWorkspace(state),
    fixture: HARNESS_CHAT_FIXTURE[state] ?? CHAT_FIXTURE_OF[state],
    approvalsEnabled: state === "agent-page-approval",
  };
}
