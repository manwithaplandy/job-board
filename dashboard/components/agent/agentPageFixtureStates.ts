// The gallery's agent page fixture states (AgentPageFixture). A plain module, so the
// server-side gallery route can check a state name; the fixture itself is a client module.

export const AGENT_PAGE_FIXTURE_STATES = [
  "agent-page-empty",
  "agent-page-conversation",
  "agent-page-failed",
  "agent-page-steps-working",
  "agent-page-steps-done",
  "agent-page-steps-open",
  "agent-page-ask-pending",
  "agent-page-code-chart",
  // Spec 09: Reactive Native composites, and present_visual with hostActions.
  "agent-page-tradeoff-matrix",
  "agent-page-funnel-diagnostic",
  "agent-page-visual-pivot",
  // Spec 10 (plan Task 1.9): the views in the workspace pane beside the chat.
  "agent-page-workspace-one",
  "agent-page-workspace-tabs",
  "agent-page-workspace-updating",
  "agent-page-workspace-degraded",
  "agent-page-workspace-code",
  "agent-page-pane-workspace",
  "agent-page-chat-cards",
  "agent-page-workspace-long-tabs",
  // Plan Task 3.9: an old conversation's view kept as a LegacyView tab beside a native tab.
  "agent-page-workspace-legacy",
] as const;

export type AgentPageFixtureState = (typeof AGENT_PAGE_FIXTURE_STATES)[number];

export function isAgentPageFixtureState(state: string): state is AgentPageFixtureState {
  return (AGENT_PAGE_FIXTURE_STATES as readonly string[]).includes(state);
}

/**
 * The agent harness's states (app/ui-gallery/agent, driven by tests/theme/agent.spec.ts): every gallery
 * state, and five only the harness draws (they are not in the visual-regression suite):
 * - agent-page-live-document: a résumé with inline code and a long earlier draft under History;
 * - agent-page-long: a long conversation with every message kind (the user's words, a message sent from
 *   a view, markdown with a 300-character token, a wide table and a long code block, steps done and
 *   failed, receipts, the question and memo cards) and a workspace holding every renderer family
 *   (native elements, a blocks view, a tree view and a code view);
 * - agent-page-streaming: a reply streaming in (its text so far, the working steps row);
 * - agent-page-approval: a tool waiting on the user's approval, its confirm card in the dock;
 * - agent-page-code-kit (Astryx plan Task 12): one code view that draws every component and class the kit defines
 *   that the other gallery views do not (lib/agent/surfaces/v3/galleryDocuments.ts, CODE_KIT_FIXTURE_DOCUMENT).
 */
export const AGENT_HARNESS_ONLY_STATES = ["agent-page-live-document", "agent-page-long", "agent-page-streaming", "agent-page-approval", "agent-page-code-kit"] as const;
export const AGENT_HARNESS_STATES = [...AGENT_PAGE_FIXTURE_STATES, ...AGENT_HARNESS_ONLY_STATES] as const;
export type AgentHarnessState = (typeof AGENT_HARNESS_STATES)[number];

export function isAgentHarnessState(state: string): state is AgentHarnessState {
  return (AGENT_HARNESS_STATES as readonly string[]).includes(state);
}

/** agent-page-long's unbroken token: 300 characters with no break opportunity. */
export const LONG_TOKEN = "Rolefit".repeat(43).slice(0, 300);

/** agent-page-approval's card, as describeApprovalAction builds it from the stored part. */
export const APPROVAL_TITLE = "Start preparing your Acme application?";

/**
 * agent-page-ask-pending (PR 6, spec 08 S10.2): what the code view asks, at the 280-character
 * cap. The second half has no space, so at 375 px the pending message has to wrap inside a
 * word (overflow-wrap: anywhere) and still show every character. Here, in the plain module,
 * so the browser specs can import it.
 */
const ASK_PENDING_WORDS =
  "Compare the two developer tooling matches side by side and tell me which one fits me better, what I would need to show and who to ask about ";
export const ASK_PENDING_TEXT = (ASK_PENDING_WORDS + "SeniorProductEngineerAtAcmeSystemsRemote".repeat(4)).slice(0, 280);

/**
 * agent-page-code-chart (polish wave, item A): the six application stages the code view's kit
 * bar chart draws. At 1000px the old chart scaled these labels to about 2.5 times the body
 * text, and at 500px "Applied" and "Interviewing" touched. Here, in the plain module, so the
 * browser specs can import it.
 */
export const CODE_CHART_STAGES = [
  { label: "Preparing", value: 3 },
  { label: "Ready", value: 5 },
  { label: "Applied", value: 12 },
  { label: "Interviewing", value: 4 },
  { label: "Offer", value: 1 },
  { label: "Closed", value: 7 },
] as const;

/**
 * agent-page-workspace-long-tabs (plan Task 1.9): ten tabs, each label at the 40-character limit
 * (WORKSPACE_LIMITS.labelMax), so the tab list must scroll sideways at 375 px without the page
 * scrolling. Here, in the plain module, so the browser specs can import it.
 */
export const LONG_TAB_LABELS = Array.from({ length: 10 }, (_, i) => `Remote platform roles to compare, set ${String(i + 1).padStart(2, "0")}`);
