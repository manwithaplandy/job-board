import { Sparkles } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { GalleryPage } from "@/app/ui-gallery/GalleryPage";
import { TextField } from "./FormFields";
import { PageHeader } from "./Navigation";
import { Alert, EmptyState, ErrorState } from "./SystemStates";
import { VisualBoardState, type VisualBoardStateName } from "@/components/rolefit/VisualBoardState";
import { HBarCard } from "@/components/analytics/Chart";
import { AgentChat } from "@/components/agent/AgentChat";
import { AgentBlocksJobsFixture, AgentBlocksPrepFixture } from "@/components/agent/blocks/AgentBlocksFixture";
import { AgentTreeFixture } from "@/components/agent/tree/AgentTreeFixture";
import { AgentPageFixture } from "@/components/agent/AgentPageFixture";
import { isAgentPageFixtureState } from "@/components/agent/agentPageFixtureStates";
import { MemoDiffFixture } from "@/components/workspaces/MemoDiffFixture";
import { ShortlistBoard } from "@/components/workspaces/ShortlistBoard";
import type { ShortlistRow } from "@/lib/workspaces/types";

const AGENT_FIXTURE_THREAD = "00000000-0000-4000-8000-000000000000";

const WS_NO_FILTERS = { verdict: null, minFit: null, remote: false } as const;
const WS_AGENT_SKIPPED: ShortlistRow = {
  jobId: "greenhouse:acme:1001",
  state: "skipped",
  reasonCode: "red_flag",
  reasonText: "The posting asks for an unpaid trial week.",
  briefWhy: "Strong match on product engineering and the remote setup you asked for.",
  briefRisk: "Unpaid trial week before an offer.",
  setBy: "agent",
  updatedAt: "2026-11-20T00:00:00.000Z",
  fitScore: 84,
  job: {
    jobId: "greenhouse:acme:1001",
    title: "Senior Product Engineer",
    company: "Acme Systems",
    location: "Remote",
    remote: true,
    url: "https://example.com/jobs/1001",
    firstSeenAt: "2026-11-18T00:00:00.000Z",
    ageDays: 2,
    closed: false,
  },
};

const COPY: Record<string, { eyebrow: string; title: string; description: string }> = {
  "board-selected": { eyebrow: "Board · selected", title: "Senior Product Engineer", description: "Acme Systems · Remote · Selected job detail" },
  "board-filter-empty": { eyebrow: "Board · filtered", title: "No jobs match these filters", description: "Clear one or more filters to return to your reviewed queue." },
  "board-rejected": { eyebrow: "Board · rejected", title: "Job moved to Rejected", description: "The board keeps the decision visible and reversible." },
  "board-applied": { eyebrow: "Board · applied", title: "Application tracked", description: "Applied today · View the prepared application package." },
  "board-loading": { eyebrow: "Board · loading", title: "Loading reviewed jobs", description: "The workspace preserves its structure while results arrive." },
  "board-error-retry": { eyebrow: "Board · error", title: "The board could not load", description: "A specific recovery action remains available." },
  "board-generation": { eyebrow: "Board · generation", title: "Tailoring your résumé", description: "Generating grounded material for Senior Product Engineer…" },
  "board-application-package": { eyebrow: "Board · application", title: "Application package ready", description: "Résumé, cover letter, and screening answers are ready to review." },
  "long-content": { eyebrow: "Board · long content", title: "Long titles and labels", description: "A job card and job detail whose title, company and primary action are long: they wrap or truncate, never overflow or clip." },
  "companies-empty": { eyebrow: "Companies · empty", title: "No companies found", description: "Try a broader name or switch the review bucket." },
  "analytics-data-viz": { eyebrow: "Analytics · data", title: "Review throughput", description: "Seven-day reviewed and approved job volume." },
  "billing-current": { eyebrow: "Billing · current", title: "Standard plan", description: "Your current plan and next billing action." },
  "profile-error": { eyebrow: "Profile · error", title: "Application details", description: "Correct the highlighted field before saving." },
  "profile-disabled": { eyebrow: "Profile · disabled", title: "Advanced AI settings", description: "Higher reasoning levels are available on Pro." },
  "profile-destructive": { eyebrow: "Profile · destructive", title: "Delete account", description: "This action permanently removes account data after confirmation." },
  "admin-empty": { eyebrow: "Admin · empty", title: "No invite codes yet", description: "Generate an invite when a new teammate is ready." },
  "agent-empty": { eyebrow: "Agent · empty", title: "New conversation", description: "Ask about your reviewed jobs, companies and profile." },
  "agent-budget": { eyebrow: "Agent · budget", title: "Daily budget reached", description: "The composer stays disabled until the budget resets." },
  "agent-disabled": { eyebrow: "Agent · disabled", title: "Agent switched off", description: "The workspaces keep working while the agent is paused." },
  "agent-blocks-jobs": { eyebrow: "Agent · blocks", title: "Job blocks", description: "Variant 1 job, comparison, queue, memo, profile and intake blocks." },
  "agent-blocks-prep": { eyebrow: "Agent · blocks", title: "Prep and metric blocks", description: "Variant 1 prep checklist, evidence map, document preview, stat row, chart and stale list blocks." },
  "agent-tree-sample": { eyebrow: "Agent · tree", title: "Primitive tree", description: "Variant 2 layout, content, input and bound job nodes." },
  "workspaces-empty": { eyebrow: "Workspaces · empty", title: "Shortlist", description: "Nothing triaged yet; the agent and suggestions fill it." },
  "workspaces-agent-marker": { eyebrow: "Workspaces · agent", title: "Shortlist", description: "A row the agent skipped, with its reason and Undo." },
  "workspaces-memo-diff": { eyebrow: "Workspaces · memo", title: "What I'm looking for", description: "The agent's proposed memo change, waiting for Approve, Edit or Decline." },
  "system-states-focus": { eyebrow: "System · focus", title: "Keyboard interaction", description: "Focus, selected, disabled, and pressed treatments." },
  "system-states-destructive": { eyebrow: "System · destructive", title: "Destructive confirmation", description: "Danger actions are visually and semantically distinct." },
};

export function VisualStateFixture({ state }: { state: string }) {
  // The whole agent page with fixed data, for the agent page screenshots
  // (scripts/agent-screens.ts). Not in the visual-regression inventory.
  if (isAgentPageFixtureState(state)) return <AgentPageFixture state={state} />;
  const copy = COPY[state];
  if (!copy) return <ErrorState title="Unknown visual state" description={state} />;
  if (state.startsWith("board-") || state === "long-content") {
    const story = (state === "long-content" ? state : state.slice("board-".length)) as VisualBoardStateName;
    return <GalleryPage data-visual-state={state}><PageHeader eyebrow={copy.eyebrow} title={copy.title} description={copy.description} /><VisualBoardState state={story} /></GalleryPage>;
  }
  const content = (() => {
    // The production chat, with no messages and the page's notice for each state.
    if (state === "agent-empty") return <AgentChat threadId={AGENT_FIXTURE_THREAD} initialMessages={[]} notice={null} />;
    if (state === "agent-budget") return <AgentChat threadId={AGENT_FIXTURE_THREAD} initialMessages={[]} notice="daily_ceiling" />;
    if (state === "agent-disabled") return <AgentChat threadId={AGENT_FIXTURE_THREAD} initialMessages={[]} notice="agent_disabled" />;
    // The production variant 1 blocks with fixed gathered data.
    if (state === "agent-blocks-jobs") return <AgentBlocksJobsFixture />;
    if (state === "agent-blocks-prep") return <AgentBlocksPrepFixture />;
    // The production variant 2 tree renderer with fixed gathered data.
    if (state === "agent-tree-sample") return <AgentTreeFixture />;
    // The production shortlist board with fixed rows.
    if (state === "workspaces-empty") return <ShortlistBoard rows={[]} markers={{}} browse={[]} filters={WS_NO_FILTERS} browseError={false} />;
    if (state === "workspaces-agent-marker") return <ShortlistBoard rows={[WS_AGENT_SKIPPED]} markers={{ [WS_AGENT_SKIPPED.jobId]: 1 }} browse={[]} filters={WS_NO_FILTERS} browseError={false} skippedOpen />;
    // The production memo confirm card with a fixed proposal.
    if (state === "workspaces-memo-diff") return <MemoDiffFixture />;
    if (state === "companies-empty" || state === "admin-empty") return <EmptyState title={copy.title} description={copy.description} action={<Button variant="secondary" label="Clear filters" />} />;
    if (state === "profile-error") return <><Alert tone="danger" title="1 field needs attention">Review the inline message below.</Alert><TextField name="email" label="Email" status={{ type: "error", message: "Enter a valid email address." }} defaultValue="invalid" /><Button variant="primary" label="Save changes" /></>;
    if (state === "profile-disabled") return <><TextField name="model" label="Reasoning level" defaultValue="High · Pro" isDisabled isReadOnly /><Button variant="primary" label="Save changes" isDisabled /></>;
    if (state === "profile-destructive" || state === "system-states-destructive") return <Alert tone="danger" title={copy.title} action={<Button variant="destructive" label="Delete permanently" />}>{copy.description}</Alert>;
    if (state === "analytics-data-viz") return <HBarCard title="Review throughput" subtitle="Seven-day reviewed and approved volume" data={[{ label: "Mon", count: 18 }, { label: "Tue", count: 29 }, { label: "Wed", count: 24 }, { label: "Thu", count: 34 }, { label: "Fri", count: 31 }]} />;
    if (state === "billing-current") return <><HStack gap={3} vAlign="center" wrap="wrap"><Badge variant="success" label="Current plan" /><Badge label="Renews monthly" /></HStack><Button variant="secondary" label="Manage billing" /></>;
    // Focus, selected and disabled side by side: the first button is held in its keyboard-focus state.
    if (state === "system-states-focus") return <HStack gap={3} vAlign="center" wrap="wrap"><Button variant="primary" className="gallery-force-focus" label="Focused" /><Button variant="secondary" aria-pressed="true" label="Selected" /><Button variant="primary" label="Disabled" isDisabled /></HStack>;
    return <><HStack gap={3} vAlign="center" wrap="wrap"><Badge variant="success" label="Ready" /><Badge variant="highlight" label="92% fit" /></HStack><Card padding={6}><VStack gap={4}><Heading level={2}>{copy.title}</Heading><Text as="p" color="secondary">{copy.description}</Text><HStack gap={3} vAlign="center" wrap="wrap"><Button variant="primary" label="Primary action" icon={<Icon icon={Sparkles} />} /><Button variant="secondary" label="Secondary action" /></HStack></VStack></Card></>;
  })();
  return <GalleryPage data-visual-state={state}><PageHeader eyebrow={copy.eyebrow} title={copy.title} description={copy.description} /><Card padding={6} className="visual-state-surface"><VStack gap={5}>{content}</VStack></Card></GalleryPage>;
}
