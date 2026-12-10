import { Text } from "@astryxdesign/core/Text";
import { getUserClaims } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { getViewerPlan } from "@/lib/subscriptions";
import { getProfile } from "@/lib/queries";
import { catalogNow } from "@/lib/catalogClock";
import { JOB_ID_RE } from "@/lib/jobIdValidator";
import { approvalSecret } from "@/lib/agent/approvalSecret";
import { checkBudget, type BudgetState } from "@/lib/agent/budget";
import { loadAppSettings } from "@/lib/appSettings";
import { memoRows, type HostOptions } from "@/lib/agent/surfaces/host";
import { loadThreadWorkspace, type HostWorkspace } from "@/lib/agent/workspace/host";
import { getMemo } from "@/lib/workspaces/memo";
import type { WorkspaceLoad } from "@/app/actions/agent";
import { getThread, listThreads, loadMessages } from "@/lib/agent/threads";
import { DEFAULT_THREAD_TITLE } from "@/lib/agent/titles";
import { readActivity } from "@/lib/workspaces/activity";
import { AppShell } from "@/components/shell/AppShell";
import { AppHeader } from "@/components/shell/AppHeader";
import { AgentChat, CompareStarter, StartConversation } from "@/components/agent/AgentChat";
import { AgentNotice, type AgentBlockingNotice } from "@/components/agent/AgentNotice";
import { AgentPageView } from "@/components/agent/AgentPageView";
import { TestDataBadge } from "@/components/agent/TestDataBadge";
import PublicBoardPage from "@/app/board/page";

export const dynamic = "force-dynamic";
// The agent page's server actions run in this page's function. Approving an application
// prep (confirmIntentAction) starts its generation in `after()`, whose worst case needs
// the full 300s (the arithmetic is beside PREFILL_TIMEOUT_MS in lib/applicationPrep.ts).
// The generation routes that used to carry this limit went with the signed-in board.
export const maxDuration = 300;

// The home page. A signed-in user gets the agent page (plan Tasks 0.14, 1.20 and 3.6); a
// visitor with no session gets the public board, the same render as /board (the proxy
// rewrites a cookie-less GET / there, so this branch only serves a stale session cookie).
// Everything on the agent page is read as the signed-in user; a thread id in ?t= is only
// ever read together with that user's id, so another user's thread reads as not found.
// The plan, kill-switch and budget checks here only pick a notice: POST /api/agent
// enforces them again on every send. The render writes nothing (previews read the
// production database): the workspace, its rows and the activity panel are reads, and
// ?compare with no thread open, or the first Send on the empty page, starts one from the
// browser.

async function readBudget(userId: string): Promise<BudgetState> {
  try {
    return await checkBudget(userId);
  } catch {
    // A failed spend read fails closed, like the route.
    return { ok: false, reason: "agent_disabled" };
  }
}

/** The thread's workspace, or "failed" when the read threw (kept apart from a thread with none). */
async function readWorkspace(userId: string, threadId: string, options: HostOptions): Promise<HostWorkspace | null | "failed"> {
  try {
    return await loadThreadWorkspace(userId, threadId, options);
  } catch (e) {
    // The conversation still shows; the pane says the workspace could not be loaded, offers
    // Retry, and tries again once by itself.
    console.error("agent page: workspace read failed", e instanceof Error ? e.name : typeof e);
    return "failed";
  }
}

/**
 * The thread's workspace and the memo rows its elements bind to: what loadWorkspaceAction
 * returns, read here for the first render. A failed memo read leaves the memo out; a failed
 * workspace read is marked `failed`, so the pane can say so.
 */
async function readWorkspaceLoad(userId: string, threadId: string, options: HostOptions): Promise<WorkspaceLoad> {
  const [workspace, memo] = await Promise.all([
    readWorkspace(userId, threadId, options),
    getMemo(userId).then(memoRows, (e) => {
      console.error("agent page: memo read failed", e instanceof Error ? e.name : typeof e);
      return null;
    }),
  ]);
  return workspace === "failed" ? { workspace: null, memo, failed: true } : { workspace, memo };
}

/** ?compare=a,b: two different well-formed job ids, else null. */
function parseCompare(raw: string | string[] | undefined): readonly [string, string] | null {
  if (typeof raw !== "string") return null;
  const ids = raw.split(",");
  if (ids.length !== 2) return null;
  const [a, b] = ids.map((id) => id.trim());
  if (!JOB_ID_RE.test(a) || !JOB_ID_RE.test(b) || a.length > 300 || b.length > 300 || a === b) return null;
  return [a, b];
}

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const claims = await getUserClaims();
  if (!claims) return <PublicBoardPage searchParams={searchParams} />;
  const userId = claims.id;
  const sp = await searchParams;
  const requested = typeof sp.t === "string" ? sp.t : null;
  const compare = parseCompare(sp.compare);
  const admin = isAdmin(claims);

  const [plan, budget, threads, thread, profile, clock, activity, settings] = await Promise.all([
    getViewerPlan(userId, claims.email),
    readBudget(userId),
    listThreads(userId),
    requested ? getThread(userId, requested) : Promise.resolve(null),
    getProfile(userId).catch(() => null),
    catalogNow(),
    readActivity(userId),
    // loadAppSettings never throws.
    loadAppSettings(),
  ]);
  // A variant 3 surface mounts its frame only while the operator switch is on (R15).
  const variant3Enabled = settings.agentVariant3Enabled;
  const [messages, workspace] = thread
    ? await Promise.all([loadMessages(userId, thread.id), readWorkspaceLoad(userId, thread.id, { variant3Enabled })])
    : [[], { workspace: null, memo: null }];
  const notice: AgentBlockingNotice | null = !plan ? "no_plan" : budget.ok ? null : budget.reason;

  const content = thread ? (
    <AgentChat
      key={thread.id}
      threadId={thread.id}
      title={thread.title}
      initialMessages={messages}
      notice={notice}
      autoTitle={messages.length === 0 && thread.title === DEFAULT_THREAD_TITLE}
      workspace={workspace}
      approvalsEnabled={approvalSecret() !== null}
      compare={compare}
      hasProfile={profile !== null}
    />
  ) : compare && notice === null ? (
    <CompareStarter compare={compare} />
  ) : notice === null ? (
    // No conversation open: the empty state with the composer and the upload
    // target; the first Send starts the thread (PR I3b review I4).
    <StartConversation hasProfile={profile !== null} />
  ) : (
    <>
      <AgentNotice kind={notice} />
      <Text as="p" color="secondary">Start a new conversation, or pick one from the list.</Text>
    </>
  );

  return (
    <AppShell height="fill" className="agent-page-frame" header={<AppHeader current="agent" email={claims.email} isAdmin={admin} />}>
      <AgentPageView
        badge={<TestDataBadge admin={admin} clock={clock} />}
        threads={threads.map((t) => ({ id: t.id, title: t.title }))}
        currentId={thread?.id ?? null}
        notFound={Boolean(requested) && !thread}
        activity={activity}
      >
        {content}
      </AgentPageView>
    </AppShell>
  );
}
