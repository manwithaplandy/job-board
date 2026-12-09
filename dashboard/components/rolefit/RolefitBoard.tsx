"use client";
import { discoveryVisible } from "@/lib/jobLifecycleState";

import { jobPayloadNotice, currentJobDetail, parseJobDetailResponse } from "@/lib/jobPayloadNotice";
import { useState, useEffect, useMemo, useRef, useCallback, useTransition, useDeferredValue, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import type { ApplicationPackage, JobRow, JobReviewDetail, OperatorSignals } from "@/lib/types";
import { ReviewNowPanel } from "@/components/rolefit/ReviewNowPanel";
import type { TailoredResume } from "@/lib/rolefit/resumeSchema";
import type { TailoredCoverLetter } from "@/lib/rolefit/coverLetterSchema";
import type { BoardFilterState } from "@/lib/rolefit/filter";
import { parseBoardFilters } from "@/lib/rolefit/boardFilters";
import type { GreenhouseQuestions } from "@/lib/rolefit/greenhouseQuestions";
import { applyFilters, facetCounts, filterByView, mergeRejectedPool, sortJobs } from "@/lib/rolefit/filter";
import { isResumeStale } from "@/lib/resumeStale";
import type { CorrectionForm } from "@/lib/rolefit/correction";
import { formToCorrection } from "@/lib/rolefit/correction";
import { selectionAfterRemoval, stepSelection } from "@/lib/rolefit/selection";
import { tierGateNotice, type TierGateNotice } from "@/lib/rolefit/tierGate";
import { useGenerationTracker } from "@/components/generation/GenerationToastProvider";
import {
  OPEN_JOB_EVENT,
  parseGenerationJob,
  pendingKindsForJob,
  type GenerationJobView,
} from "@/lib/generationJobCodec";
import { UpsellNotice } from "./UpsellNotice";
import { Header } from "./Header";
import { FilterBar } from "./FilterBar";
import { JobList } from "./JobList";
import { JobDetail } from "./JobDetail";
import { ProfileModal } from "./ProfileModal";
import { composeResumeText, legacyCopy } from "./ResumePanel";
import { DetailErrorBoundary } from "./DetailErrorBoundary";
import { saveGenerationInstructions } from "@/app/actions/generationInstructions";
import { ArrowLeft } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { useAppToast, type DismissToast } from "@/components/ui/useAppToast";

// The lazy /api/jobs/[id] payload: the heavy review detail PLUS the opened job's Greenhouse
// question schema (authed-only; null for anon or a non-Greenhouse job). Questions moved off
// the eager board load onto this fetch — the client only ever reads the ONE open job's schema.
type JobDetailResponse = JobReviewDetail & { questions: GreenhouseQuestions | null } & ReturnType<typeof currentJobDetail>;

type DetailState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "done"; detail: JobDetailResponse };

// D7's /api/application/prepare reports each leg independently so a partial failure
// (e.g. cover letter timed out) still persists what succeeded and offers a per-leg retry.
type LegStatus = "ok" | "failed";
export interface PrepareLegStatus {
  resume: LegStatus;
  coverLetter: LegStatus;
  answers: LegStatus;
}

// Stable empty fallback so a provider-less render (isolated tests) doesn't churn memos.
const NO_PENDING: GenerationJobView[] = [];

export interface RolefitBoardProps {
  jobs: JobRow[];
  initialHistory?: JobRow[];
  discoveryTotal?: number;
  historyTotal?: number;
  discoveryPage?: number;
  historyPage?: number;
  nowIso: string;
  isAuthed: boolean;
  initialFilters: BoardFilterState;
  saveResume: (fd: FormData) => Promise<void>;
  rejectJob: (jobId: string) => Promise<void>;
  unrejectJob: (jobId: string, priorVerdict: string | null) => Promise<void>;
  markApplied: (jobId: string) => Promise<void>;
  unmarkApplied: (jobId: string) => Promise<void>;
  operator?: OperatorSignals;
  hasProfile: boolean;
  // The viewer's email for the account-menu trigger/label; null for the anon board.
  viewerEmail: string | null;
  // Forwarded to the header's account menu to reveal the Admin console link (admins only).
  isAdmin?: boolean;
  resumeText: string;
  // Live profiles.profile_version — a package whose stored profileVersion differs
  // was generated from an older résumé/instructions and is flagged stale. null for
  // anon or a profile-less viewer (never stale).
  currentProfileVersion: string | null;
  // Saved application packages (Phase 3) — the board seeds résumé/cover-letter +
  // Greenhouse Q/A state from these so reopening a role loads instead of regenerating.
  initialPackages: ApplicationPackage[];
  // The operator's server-loaded rejects (verdict='deny' + human_override). The default
  // board loads only approves, so these seed the Rejected view for cross-session recovery
  // of a mis-clicked reject. Empty on the anon path.
  initialRejected: JobRow[];
  // Public board can hydrate the anonymous viewer's existing saved client filters
  // from the cookie API; discovery navigation remains query-string controlled.
  hydrateFiltersFromApi?: boolean;
}

const NARROW_QUERY = "(max-width: 760px)";

function subscribeNarrow(onChange: () => void) {
  const mq = window.matchMedia(NARROW_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

function useIsNarrow() {
  // Read matchMedia through useSyncExternalStore. getServerSnapshot returns a stable
  // `false`, so the first client render matches the SSR HTML (the board is server-rendered);
  // reading the real value in the initializer would make mobile's hydration pass diverge
  // from the server render — a structural mismatch (the detail-pane branch differs) that
  // forces a full client re-render, reintroducing the very flash it aimed to avoid. The
  // real viewport value resolves right after hydration, and `change` events re-render —
  // all without a setState-in-effect that would cascade renders.
  return useSyncExternalStore(
    subscribeNarrow,
    () => window.matchMedia(NARROW_QUERY).matches, // client snapshot
    () => false, // server snapshot — SSR has no viewport
  );
}

// A blank 'prepared' package carrying no artifact — the client mirror of the row
// upsertInstructionDraft writes when you Save an instructions box on a job you've never
// generated for (draft columns filled in by the caller). Also the base for the one-click
// "Mark as applied" marker. Benign to hold in the packages map: panes are content-gated
// on resume/coverLetter and the applied set is status-gated, so a draft-only 'prepared'
// entry surfaces nowhere until it gains real content.
function emptyPreparedPackage(jobId: string, preparedAt: string): ApplicationPackage {
  return {
    jobId,
    status: "prepared",
    resume: null,
    coverLetter: null,
    prefilledAnswers: null,
    applyUrl: null,
    profileVersion: null,
    resumeInstructions: null,
    coverLetterInstructions: null,
    resumeInstructionsDraft: null,
    coverLetterInstructionsDraft: null,
    coverLetterEditedText: null,
    preparedAt,
    appliedAt: null,
  };
}

export function RolefitBoard({
  jobs,
  initialHistory = [],
  discoveryTotal, historyTotal, discoveryPage = 0, historyPage = 0,
  nowIso,
  isAuthed,
  initialFilters,
  saveResume,
  rejectJob,
  unrejectJob,
  markApplied,
  unmarkApplied,
  operator,
  hasProfile,
  viewerEmail,
  isAdmin,
  resumeText,
  currentProfileVersion,
  initialPackages,
  initialRejected,
  hydrateFiltersFromApi = false,
}: RolefitBoardProps) {
  const isNarrow = useIsNarrow();
  const router = useRouter();
  // Filter state — seeded from persisted filters (cookie/DB) resolved on the server.
  const [includeOlderLive, setIncludeOlderLive] = useState(initialFilters.includeOlderLive === true);
  const [search, setSearch] = useState(initialFilters.search);
  const deferredSearch = useDeferredValue(search);
  const [cats, setCats] = useState<string[]>(initialFilters.cats);
  const [locs, setLocs] = useState<string[]>(initialFilters.locs);
  const [sources, setSources] = useState<string[]>(initialFilters.sources);
  const [industries, setIndustries] = useState<string[]>(initialFilters.industries);
  const [sizes, setSizes] = useState<string[]>(initialFilters.sizes);
  const [countries, setCountries] = useState<string[]>(initialFilters.countries);
  const [remote, setRemote] = useState<BoardFilterState["remote"]>(initialFilters.remote);
  const [minFit, setMinFit] = useState(initialFilters.minFit);
  const [payMin, setPayMin] = useState(initialFilters.payMin);
  const [payMax, setPayMax] = useState<BoardFilterState["payMax"]>(initialFilters.payMax);
  const [payIncludeUndisclosed, setPayIncludeUndisclosed] = useState(initialFilters.payIncludeUndisclosed);
  const deferredPayMin = useDeferredValue(payMin);
  const deferredPayMax = useDeferredValue(payMax);
  const [sort, setSort] = useState<BoardFilterState["sort"]>(initialFilters.sort);

  // UI state
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [view, setView] = useState<"all" | "applied" | "rejected" | "history">("all");
  // True while the inline ReviewPanel correction editor is open with in-progress edits.
  // Lifted here (mirroring profileOpen) and fed to the keydown guard so the global j/k/
  // Arrow/Esc nav can't remount/unmount the detail pane — and silently discard the
  // unsaved correction — out from under the editor. ReviewPanel signals it.
  const [correctionEditing, setCorrectionEditing] = useState(false);

  // Manual-rejection state: hidden ids + the pending Undo toast. Seeded from the server's
  // rejected jobs (prior-session rejects) so the Rejected view survives a reload; live
  // rejects add to it and un-rejects remove from it.
  const [rejectedIds, setRejectedIds] = useState<Set<string>>(
    () => new Set(initialRejected.map((j) => j.id)),
  );
  // Ids of the server-loaded rejects (stable from the initial load). Used to resolve the
  // un-reject's prior verdict: a server reject was an approve before the reject (the board
  // only ever shows approves), so restore it to 'approve' rather than its stored 'deny'.
  const serverRejectedIds = useMemo(
    () => new Set(initialRejected.map((j) => j.id)),
    [initialRejected],
  );

  // Optimistic correction overlay (keyed by job id) — a saved reviewer correction is
  // applied on top of both the board row and the cached detail so the card + detail
  // pane reflect it immediately. `revalidatePath` alone can't reach this client state.
  const [corrections, setCorrections] = useState<Record<string, Partial<JobRow>>>({});

  // Live-population overlay (spec 2026-07-16): matches streamed in by ReviewNowPanel's
  // cursor poll while a review runs. Props win — an overlay entry is DELETED the moment a
  // props refresh delivers its id (prune-on-confirmation, below), so a later re-review that
  // flips the row to deny and drops it from props can't resurrect the stale approve copy.
  // A row that never lands in props (an accepted transient) lingers until unmount. Render-
  // time dedupe in `boardJobs` stays as the same-commit safety net.
  const [liveMatches, setLiveMatches] = useState<Record<string, JobRow>>({});
  // Prune-on-confirmation via React's adjust-state-during-render pattern (lint-safe, no
  // setState-in-effect, no flicker: the pruned entries render identically from props in the
  // SAME commit). When `jobs` changes, drop any overlay entry whose id now appears in props.
  const [prevJobs, setPrevJobs] = useState(jobs);
  if (jobs !== prevJobs) {
    setPrevJobs(jobs);
    const inProps = new Set(jobs.map((j) => j.id));
    if (Object.keys(liveMatches).some((id) => inProps.has(id))) {
      setLiveMatches((prev) =>
        Object.fromEntries(Object.entries(prev).filter(([id]) => !inProps.has(id))));
    }
  }
  // Ids that arrived within the last ~2.6s — drives the card's pop-in highlight.
  const [freshIds, setFreshIds] = useState<Set<string>>(new Set());
  const freshTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  useEffect(() => {
    const timers = freshTimersRef.current;
    return () => {
      for (const t of timers) clearTimeout(t);
    };
  }, []);
  const handleNewMatches = useCallback((rows: JobRow[]) => {
    setLiveMatches((prev) => {
      const next = { ...prev };
      for (const r of rows) next[r.id] = r;
      return next;
    });
    const ids = rows.map((r) => r.id);
    setFreshIds((prev) => new Set([...prev, ...ids]));
    const timer = setTimeout(() => {
      freshTimersRef.current.delete(timer);
      setFreshIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
    }, 2_600);
    freshTimersRef.current.add(timer);
  }, []);

  // The Rejected / Applied Undo toast (useAppToast). One at a time, as before: a newer action
  // takes the previous Undo down. `undoToastRef` remembers which job the live toast is for,
  // so a failed mark-applied can take down its own (now meaningless) Undo.
  const appToast = useAppToast();
  const undoToastRef = useRef<{ jobId: string; dismiss: DismissToast } | null>(null);
  const [, startReject] = useTransition();

  // Persisted application packages (keyed by job id), seeded from the server load.
  const [packages, setPackages] = useState<Record<string, ApplicationPackage>>(() => {
    const m: Record<string, ApplicationPackage> = {};
    for (const p of initialPackages) m[p.jobId] = p;
    return m;
  });
  const [, startApply] = useTransition();

  // Résumé generation state (keyed by job id) — seeded "done" for saved packages so a
  // reopened role shows the persisted résumé instead of regenerating it.
  const [gen, setGen] = useState<Record<string, string>>(() => {
    const m: Record<string, string> = {};
    for (const p of initialPackages) if (p.resume) m[p.jobId] = "done";
    return m;
  });
  const [genData, setGenData] = useState<Record<string, TailoredResume>>(() => {
    const m: Record<string, TailoredResume> = {};
    for (const p of initialPackages) if (p.resume) m[p.jobId] = p.resume;
    return m;
  });
  const [genError, setGenError] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Cover-letter generation state (keyed by job id) — mirrors the résumé state
  const [coverGen, setCoverGen] = useState<Record<string, string>>(() => {
    const m: Record<string, string> = {};
    for (const p of initialPackages) if (p.coverLetter) m[p.jobId] = "done";
    return m;
  });
  const [coverData, setCoverData] = useState<Record<string, TailoredCoverLetter>>(() => {
    const m: Record<string, TailoredCoverLetter> = {};
    for (const p of initialPackages) if (p.coverLetter) m[p.jobId] = p.coverLetter;
    return m;
  });
  const [coverError, setCoverError] = useState<Record<string, string>>({});

  // Human cover-letter edits (current/non-superseded only) — display + download override.
  const [coverEdited, setCoverEdited] = useState<Record<string, string>>(() => {
    const m: Record<string, string> = {};
    for (const p of initialPackages) if (p.coverLetterEditedText) m[p.jobId] = p.coverLetterEditedText;
    return m;
  });
  const handleCoverEditSaved = useCallback((jobId: string, text: string) => {
    setCoverEdited((m) => ({ ...m, [jobId]: text }));
  }, []);
  const handleCoverEditReset = useCallback((jobId: string) => {
    setCoverEdited((m) => {
      if (!(jobId in m)) return m;
      const { [jobId]: _gone, ...rest } = m;
      return rest;
    });
  }, []);

  // Per-job generation instructions. Box seeds from the saved DRAFT (persisted, survives
  // reload) and falls back to the generated-with value; typing rides the next generate.
  const seedInstr = (pick: (p: ApplicationPackage) => string | null): Record<string, string> => {
    const m: Record<string, string> = {};
    for (const p of initialPackages) {
      const v = pick(p);
      if (v != null) m[p.jobId] = v; // "" is a valid saved value — keep it
    }
    return m;
  };
  const [resumeInstructions, setResumeInstructions] = useState<Record<string, string>>(() =>
    seedInstr((p) => p.resumeInstructionsDraft ?? p.resumeInstructions),
  );
  const [coverInstructions, setCoverInstructions] = useState<Record<string, string>>(() =>
    seedInstr((p) => p.coverLetterInstructionsDraft ?? p.coverLetterInstructions),
  );
  // The persisted value the box would reload to — drives Save "dirty" and the ✓ Saved state.
  const [savedResumeInstructions, setSavedResumeInstructions] = useState<Record<string, string>>(() =>
    seedInstr((p) => p.resumeInstructionsDraft ?? p.resumeInstructions),
  );
  const [savedCoverInstructions, setSavedCoverInstructions] = useState<Record<string, string>>(() =>
    seedInstr((p) => p.coverLetterInstructionsDraft ?? p.coverLetterInstructions),
  );
  const handleResumeInstructionsChange = useCallback((jobId: string, v: string) => {
    setResumeInstructions((m) => ({ ...m, [jobId]: v }));
  }, []);
  const handleCoverInstructionsChange = useCallback((jobId: string, v: string) => {
    setCoverInstructions((m) => ({ ...m, [jobId]: v }));
  }, []);

  // Per-job accept-request lock: only the POST → 202 window (a few hundred ms).
  // Once the 202 lands, "generating" is owned by the GenerationToastProvider's
  // server-backed pending state, which survives navigation and reloads — the old
  // AbortController + single in-flight lock died with the blocking model
  // (background generations don't cancel, and different jobs can generate
  // concurrently). Per-leg prepare results land in prepareStatus so a partially-
  // failed prepare can retry just the failed legs.
  const [requestingId, setRequestingId] = useState<string | null>(null);
  const [prepareStatus, setPrepareStatus] = useState<Record<string, PrepareLegStatus>>({});


  // Tier-gate upsell notice (402 subscribe / 429 monthly allowance): shown in the same
  // bottom stack as the pills above, but styled as an invitation with a /billing CTA —
  // a gate rejection is not a failure, so it never routes through the error toast.
  const [upsell, setUpsell] = useState<TierGateNotice | null>(null);
  const upsellTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Refs
  const detailRef = useRef<HTMLDivElement>(null);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Cleanup timers on unmount
  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    if (upsellTimerRef.current) clearTimeout(upsellTimerRef.current);
  }, []);

  // Where stranded focus goes: the detail pane when it is on screen (above 760px, or with a
  // role open on a phone); otherwise, on a phone's list-only view, the card named by
  // `pendingCardFocusRef` (the next card after a card Reject) or the list itself.
  const pendingCardFocusRef = useRef<string | null>(null);
  const focusFallback = useCallback(() => {
    const next = pendingCardFocusRef.current;
    pendingCardFocusRef.current = null;
    if (detailRef.current) {
      detailRef.current.focus({ preventScroll: true });
      return;
    }
    const card = next ? document.querySelector<HTMLElement>(`[data-job-card][data-job-id="${CSS.escape(next)}"] input`) : null;
    (card ?? listScrollRef.current)?.focus({ preventScroll: true });
  }, []);
  // When an Undo toast goes, by its Undo, its close control or its timer, the control that
  // held focus in it unmounts and the browser drops focus to <body>; neither Astryx's toast nor
  // the focus-return effect above sees that (the effect runs while focus is still in the
  // toast). So wait until the toast is gone, and if focus fell to <body>, put it on the job's
  // card (back in the list after an Undo) or, failing that, `focusFallback`.
  const returnFocusAfterToast = useCallback((jobId: string) => {
    let tries = 0;
    const check = () => {
      const active = document.activeElement;
      if (active?.closest("[data-toast-id]") && tries++ < 60) {
        setTimeout(check, 50);
        return;
      }
      if (active != null && active !== document.body && !active.closest("[data-toast-id]")) return;
      const cardControl = document.querySelector<HTMLElement>(`[data-job-card][data-job-id="${CSS.escape(jobId)}"] input`);
      if (cardControl) cardControl.focus({ preventScroll: true });
      else focusFallback();
    };
    check();
  }, [focusFallback]);

  // Failed actions (mark-applied rollback, non-destructive re-prepare/regenerate failures)
  // are an error toast: announced assertively, up until dismissed.
  const showActionError = useCallback((msg: string) => {
    appToast.error(msg, undefined, { onHide: () => returnFocusAfterToast("") });
  }, [appToast, returnFocusAfterToast]);

  // Save the instruction draft independently of generating (the GenerationInstructions
  // Save button). Declared after showActionError so the deps array can reference it
  // (the brief placed these by handleCoverInstructionsChange, but that reads
  // showActionError before its declaration — a temporal-dead-zone error). On failure,
  // toast AND re-throw so the component's await throws and it skips its "✓ Saved".
  const handleSaveResumeInstructions = useCallback(async (jobId: string) => {
    const value = (resumeInstructions[jobId] ?? "").trim();
    try {
      await saveGenerationInstructions(jobId, { resumeInstructions: value });
      router.refresh();
      setSavedResumeInstructions((m) => ({ ...m, [jobId]: value }));
      // Mirror the saved draft into the packages row the server just wrote/created, so
      // un-apply's hasContent check sees it exactly as the SQL bareMarkerPredicate does.
      setPackages((p) => {
        const prior = p[jobId] ?? emptyPreparedPackage(jobId, new Date().toISOString());
        return { ...p, [jobId]: { ...prior, resumeInstructionsDraft: value } };
      });
    } catch (e) {
      showActionError(`Couldn't save instructions: ${(e as Error).message}`);
      throw e; // let GenerationInstructions skip its "✓ Saved" confirmation
    }
  }, [resumeInstructions, showActionError, router]);
  const handleSaveCoverInstructions = useCallback(async (jobId: string) => {
    const value = (coverInstructions[jobId] ?? "").trim();
    try {
      await saveGenerationInstructions(jobId, { coverLetterInstructions: value });
      router.refresh();
      setSavedCoverInstructions((m) => ({ ...m, [jobId]: value }));
      setPackages((p) => {
        const prior = p[jobId] ?? emptyPreparedPackage(jobId, new Date().toISOString());
        return { ...p, [jobId]: { ...prior, coverLetterInstructionsDraft: value } };
      });
    } catch (e) {
      showActionError(`Couldn't save instructions: ${(e as Error).message}`);
      throw e;
    }
  }, [coverInstructions, showActionError, router]);

  // Self-dismissing after 12s: the upsell carries a sentence or two plus a CTA
  // the user may want to click, so give it reading time before it self-dismisses.
  const showUpsell = useCallback((notice: TierGateNotice) => {
    setUpsell(notice);
    if (upsellTimerRef.current) clearTimeout(upsellTimerRef.current);
    upsellTimerRef.current = setTimeout(() => setUpsell(null), 12_000);
  }, []);

  // Shared focus-return: many actions unmount the control the user just activated — a card
  // Reject pill, a toast's Undo, the error banner's Dismiss, the detail action-row buttons — and
  // React then drops focus to <body>, so the next Tab restarts at the top of the page. Return
  // it to the (programmatically focusable) detail container, but ONLY when focus actually fell
  // to <body>, so we never steal it from an input / menu / toast the user is still using.
  // Called from the post-commit effects below (not the click handlers: at click time the
  // control still has focus, so the body-check hasn't tripped yet — only after React unmounts
  // it does focus land on <body>).
  // "Stranded" means the element that held focus has just been removed or hidden. Focus that
  // simply is not anywhere (a fresh load, or after a click on empty page) is left alone, so the
  // first Tab press reaches "Skip to content" instead of leaving the document.
  const lastFocusedRef = useRef<Element | null>(null);
  useEffect(() => {
    const note = (event: FocusEvent) => {
      lastFocusedRef.current = event.target instanceof Element ? event.target : null;
    };
    // Focus the user let go of is forgotten (Task 8 review follow-up): a blur to nowhere (a click on empty page) from an
    // element that is still on the page and still shown. Otherwise, when that element went later for a reason of its
    // own (the list scrolled it out, a refresh), focus the user never had would be "returned".
    // The check waits a frame: Chromium fires focusout synchronously while it removes the focused element, when the
    // element is still connected and still has a box, so judged at once a removal would look like a blur to nowhere.
    // A frame later a removed control is disconnected and a hidden one has no box: both stay remembered, and the
    // stranded case still returns focus. A blur to nowhere leaves the element on the page with `<body>` active.
    // A pointer press on something that takes no focus is the one blur that can be known at once: the browser blurs the
    // focused element as that press's own default action, before any timer runs. The element is forgotten there and
    // then, so its removal within the same frame (a refresh that lands right after the click, or a slow frame) is not
    // mistaken for stranded focus, which the one-frame check below would do (Astra's re-review; it also made the
    // spec fail under load). The mark lasts for that press only.
    let frame = 0;
    // Only the blur that is the press's own default action counts: a primary-button press that no handler cancelled, once
    // its dispatch is over (`eventPhase` is NONE again). A focusout that arrives while the press is still being
    // dispatched comes from a handler that removed the focused control, which is stranded focus, not a release.
    let releasing: Element | null = null;
    let releasePress: MouseEvent | null = null;
    let releaseTimer = 0;
    const press = (event: MouseEvent) => {
      const target = event.target;
      const takesFocus = target instanceof Element && target.closest("a[href], button, input, select, textarea, label, summary, [tabindex], [contenteditable]");
      releasing = takesFocus || event.button !== 0 ? null : lastFocusedRef.current;
      releasePress = releasing ? event : null;
      window.clearTimeout(releaseTimer);
      releaseTimer = window.setTimeout(() => { releasing = null; releasePress = null; }, 0);
    };
    const forget = (event: FocusEvent) => {
      if (event.relatedTarget !== null) return;
      const left = event.target;
      if (!(left instanceof Element)) return;
      if (releasing === left && releasePress && releasePress.eventPhase === Event.NONE && !releasePress.defaultPrevented) {
        releasing = null;
        releasePress = null;
        if (lastFocusedRef.current === left) lastFocusedRef.current = null;
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (lastFocusedRef.current !== left || document.activeElement !== document.body) return;
        if (left.isConnected && left.getClientRects().length > 0) lastFocusedRef.current = null;
      });
    };
    document.addEventListener("focusin", note);
    document.addEventListener("focusout", forget);
    document.addEventListener("mousedown", press, true);
    return () => {
      document.removeEventListener("focusin", note);
      document.removeEventListener("focusout", forget);
      document.removeEventListener("mousedown", press, true);
      cancelAnimationFrame(frame);
      window.clearTimeout(releaseTimer);
    };
  }, []);
  const returnFocusIfStranded = useCallback(() => {
    if (document.activeElement !== document.body) return;
    const lost = lastFocusedRef.current;
    if (!lost || (lost.isConnected && lost.getClientRects().length > 0)) return;
    lastFocusedRef.current = null;
    focusFallback();
  }, [focusFallback]);
  // Any control that removes or hides itself on press (Clear filters, Back to all roles, a filter chip's remove,
  // Dismiss, Reject, Undo...) strands focus, whether or not a state the effects below watch changed. Watch the page for
  // the removal itself (Task 8 fix round 4: a no-match Clear filters left focus on <body> once the fallback no longer
  // acted on every `<body>`). A toast's own controls are left to returnFocusAfterToast, which waits for the toast to go.
  useEffect(() => {
    let frame = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const lost = lastFocusedRef.current;
        if (lost?.closest("[data-toast-id]")) return;
        returnFocusIfStranded();
      });
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "disabled", "aria-hidden", "inert"] });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [returnFocusIfStranded]);

  const filterState: BoardFilterState = useMemo(
    () => ({ includeOlderLive, search: deferredSearch, cats, locs, sources, industries, sizes, countries, remote, minFit, payMin: deferredPayMin, payMax: deferredPayMax, payIncludeUndisclosed, sort }),
    [includeOlderLive, deferredSearch, cats, locs, sources, industries, sizes, countries, remote, minFit, deferredPayMin, deferredPayMax, payIncludeUndisclosed, sort],
  );

  // Persist filter changes (debounced) so they survive navigation/visits.
  // Skips the initial mount so the just-loaded initialFilters aren't re-saved.
  // Best-effort: failures are swallowed and never block filtering.
  const firstFilterSave = useRef(true);
  const lastSavedRef = useRef<string | null>(null);
  useEffect(() => {
    if (firstFilterSave.current) {
      firstFilterSave.current = false;
      return;
    }
    const serialized = JSON.stringify(filterState);
    if (serialized === lastSavedRef.current) return;
    const t = setTimeout(() => {
      lastSavedRef.current = serialized;
      void fetch("/api/board-filters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: serialized,
        keepalive: true,
      }).catch(() => {});
    }, 400);
    return () => clearTimeout(t);
  }, [filterState]);

  // Flush filter state on page unload via sendBeacon (no timer needed)
  useEffect(() => {
    const handlePageHide = () => {
      const serialized = JSON.stringify(filterState);
      if (serialized === lastSavedRef.current) return;
      navigator.sendBeacon("/api/board-filters", serialized);
    };
    window.addEventListener("pagehide", handlePageHide);
    return () => window.removeEventListener("pagehide", handlePageHide);
  }, [filterState]);

  // Pull the anonymous visitor's saved client filters without allowing a cookie
  // to activate older-live discovery. The server resolves that explicit URL choice.
  useEffect(() => {
    if (!hydrateFiltersFromApi) return;
    let cancelled = false;
    void fetch("/api/board-filters", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((raw: unknown) => {
        if (cancelled || raw == null) return;
        const f = parseBoardFilters(raw);
        lastSavedRef.current = JSON.stringify({
          search: f.search, cats: f.cats, locs: f.locs, sources: f.sources,
          industries: f.industries, sizes: f.sizes, countries: f.countries, remote: f.remote,
          minFit: f.minFit, payMin: f.payMin, payMax: f.payMax,
          payIncludeUndisclosed: f.payIncludeUndisclosed, sort: f.sort,
        });
        setSearch(f.search); setCats(f.cats); setLocs(f.locs); setSources(f.sources);
        setIndustries(f.industries); setSizes(f.sizes); setCountries(f.countries);
        setRemote(f.remote); setMinFit(f.minFit); setPayMin(f.payMin); setPayMax(f.payMax);
        setPayIncludeUndisclosed(f.payIncludeUndisclosed); setSort(f.sort);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [hydrateFiltersFromApi]);

  // Deep-linkable selection + view. Seed from the query string once on mount (read from
  // window rather than a useState initializer so SSR and the client agree), then mirror
  // selectedId + view back into the URL via replaceState (no navigation, no history spam).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const v = params.get("view");
    if (v === "applied" || v === "rejected" || (v === "history" && isAuthed)) setView(v);
    const job = params.get("job");
    if (job) setSelectedId(job);
  }, [isAuthed]);
  // The completion toast's "View" action (GenerationToastProvider): claim the event
  // (preventDefault) and select the job in place — unclaimed events make the provider
  // fall back to a /?job= router push, which the mount-time seed above resolves.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<{ jobId?: unknown }>).detail;
      const jobId = typeof detail?.jobId === "string" ? detail.jobId : null;
      if (!jobId) return;
      e.preventDefault();
      setSelectedId(jobId);
    };
    window.addEventListener(OPEN_JOB_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_JOB_EVENT, onOpen);
  }, []);
  const firstUrlMirror = useRef(true);
  useEffect(() => {
    // Skip the mount pass so it can't erase deep-linked params before the seed applies;
    // the seed's state change re-runs this with the resolved selection/view.
    if (firstUrlMirror.current) {
      firstUrlMirror.current = false;
      return;
    }
    const params = new URLSearchParams(window.location.search);
    if (selectedId) params.set("job", selectedId);
    else params.delete("job");
    if (view !== "all") params.set("view", view);
    else params.delete("view");
    const qs = params.toString();
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + (qs ? `?${qs}` : "") + window.location.hash,
    );
  }, [selectedId, view]);

  // The board's working list: server rows plus live-streamed arrivals not yet in props.
  const boardJobs = useMemo(() => {
    const ids = new Set(jobs.map((j) => j.id));
    const extras = Object.values(liveMatches).filter((m) => !ids.has(m.id));
    return extras.length ? [...jobs, ...extras] : jobs;
  }, [jobs, liveMatches]);

  const discoveryJobs = useMemo(() => boardJobs.filter(j =>
    (j.lifecycle && (j.lifecycle.feedEnabled || j.lifecycle.sourceEnabled)
      ? discoveryVisible(j.lifecycle,includeOlderLive,nowIso)
      : !j.closed_at && discoveryVisible(j.lifecycle,includeOlderLive,nowIso))), [boardJobs,includeOlderLive,nowIso]);
  // Display only the independently selected server page. Saved discovery rows
  // belong to their own history page; mutations explicitly refresh that page.
  const historyJobs = useMemo(() => initialHistory.map(j => ({...j,...corrections[j.id]})), [initialHistory,corrections]);
  const appliedSet = useMemo(
    () => new Set(Object.values(packages).filter(p => p.status === "applied").map(p => p.jobId)),
    [packages],
  );

  // Facet counts scan every job; memoize on `boardJobs` so they aren't recomputed on every
  // keystroke/render (FilterBar used to recompute them internally each render).
  const activePool = view === "history" || view === "applied" ? historyJobs : discoveryJobs;
  const facets = useMemo(() => facetCounts(activePool), [activePool]);

  // The Rejected view draws from the approve list plus the server rejects (the latter
  // aren't in `boardJobs`); every other view draws from `boardJobs` alone so server rejects
  // can't leak into "all"/"applied".
  const rejectedPool = useMemo(
    () => mergeRejectedPool(boardJobs, initialRejected),
    [boardJobs, initialRejected],
  );

  const visible = useMemo(
    () => filterByView(
      sortJobs(applyFilters(view === "rejected" ? rejectedPool : activePool, filterState), filterState.sort),
      view,
      rejectedIds,
      appliedSet,
    ),
    [activePool, rejectedPool, filterState, rejectedIds, appliedSet, view],
  );

  // Visible ids in render order — the input to selectionAfterRemoval so reject/apply can
  // auto-advance to the next card instead of dumping to the placeholder (#2).
  const visibleIds = useMemo(() => visible.map((j) => j.id), [visible]);

  // Board keyboard nav — navigation + search only, no action keys (#3). `/` focuses the
  // search input; j/↓ and k/↑ step the selection (which JobList scrolls into view via
  // scrollToId, #5); Esc clears it. Inert while typing or when the profile modal / a
  // filter menu is open. Declared after `visibleIds` so the deps read the current list.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement | null;
      // A job card is a SelectableCard: focus sits on its visually hidden checkbox. That is a
      // card, not a field, so the board's keys work from it as they did from the old card button.
      const onCard = el?.closest("[data-job-card]") != null && el.tagName === "INPUT";
      const typing =
        el != null && !onCard &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "SELECT" ||
          el.isContentEditable);
      // `/` focuses search — but stay inert while typing OR while the profile modal / a
      // filter menu is open, so it can't steal focus out of an aria-modal dialog. Ignore
      // modified presses (Cmd+/ / Ctrl+/ / Alt+/) so browser/OS shortcuts aren't hijacked.
      if (e.key === "/" && !typing && !profileOpen && !openMenu
          && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      // A menu, its trigger, a popover or dialog, a slider and a segmented control own their
      // own Arrow/Home/End/Escape keys. When the keystroke starts inside one, stay out of its
      // way — otherwise Arrow-to-open on a trigger ALSO fires board j/k nav on the same press,
      // because this handler's `openMenu` closure is still the stale pre-open `null` (the menu
      // opens on the state update this same event schedules). Read the DOM target, not state.
      if (el?.closest('[role="menu"], [aria-haspopup], [role="dialog"], dialog, [role="slider"], [role="radiogroup"]')) return;
      // Suppress while a modal / filter menu / inline-correction editor is open so their own
      // keys and focus win — and so nav/deselect can't remount the detail pane out from under
      // an unsaved correction.
      if (profileOpen || openMenu || correctionEditing) return;
      if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedId((id) => stepSelection(visibleIds, id, 1));
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedId((id) => stepSelection(visibleIds, id, -1));
      } else if (e.key === "Escape") {
        setSelectedId(null);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [visibleIds, profileOpen, openMenu, correctionEditing]);

  // The active view's pool size BEFORE search/facet filtering — same view partition as
  // `visible`, minus `applyFilters`. This is the "N of M" counter's denominator so the
  // Rejected/Applied views read against their own totals, not the all-jobs total (#13).
  const totalInView = useMemo(
    () => filterByView(view === "rejected" ? rejectedPool : activePool, view, rejectedIds, appliedSet).length,
    [activePool, rejectedPool, view, rejectedIds, appliedSet],
  );

  // Display-only overlay of `corrections` on top of the filtered/sorted/bucketed
  // `visible` rows — a corrected job keeps its current position until reload (same
  // tradeoff as rejectedIds); this only refreshes what the card renders.
  const visibleWithCorrections = useMemo(
    () => visible.map((j) => (corrections[j.id] ? { ...j, ...corrections[j.id] } : j)),
    [visible, corrections],
  );

  // Resolve selected job from the rejected pool (a superset of `jobs`) so opening a
  // server-sourced rejected job — which isn't in the approve list — still renders its
  // detail pane, and with it the un-reject action.
  const selectedJob = useMemo(
    () => rejectedPool.find((j) => j.id === selectedId) ?? historyJobs.find((j) => j.id === selectedId) ?? null,
    [rejectedPool, historyJobs, selectedId],
  );

  // Heavy, detail-only review fields (reasoning/about/requirements/benefits/
  // red_flags) are not in the list payload — fetch them on job-open and cache by
  // id. JobDetail renders them as they arrive (its sections are already guarded
  // for absent fields), so the lightweight detail view shows instantly.
  const [details, setDetails] = useState<Record<string, DetailState>>({});
  // Ids with an in-flight /api/jobs/[id] request. This — not the effect's cleanup — is
  // how we dedup: the previous version put `details` in the effect deps AND set the
  // loading state inside it, so writing "loading" re-ran the effect, whose cleanup set
  // `cancelled=true` and dropped the still-in-flight result (detail stuck on the skeleton
  // forever). The ref lets the effect depend on `selectedId` alone.
  const detailInFlightRef = useRef<Set<string>>(new Set());
  const loadDetail = useCallback((id: string) => {
    if (detailInFlightRef.current.has(id)) return;
    detailInFlightRef.current.add(id);
    setDetails((prev) => ({ ...prev, [id]: { status: "loading" } }));
    fetch(`/api/jobs/${id}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((raw: unknown) => {
        const detail=parseJobDetailResponse(raw);
        setDetails((prev) => ({ ...prev, [id]: { status: "done", detail } }));
      })
      .catch((e) => {
        console.error("job detail fetch failed", e);
        setDetails((prev) => ({ ...prev, [id]: { status: "error" } }));
      })
      .finally(() => {
        detailInFlightRef.current.delete(id);
      });
  }, []);
  useEffect(() => {
    // Fetch on open. `details` is read for the cache check but deliberately NOT a dep —
    // see detailInFlightRef above. Retry refetches by clearing the cache entry + ref and
    // calling loadDetail directly (removing `details` from deps means a cache-clear alone
    // no longer re-runs this effect).
    if (!selectedId || details[selectedId] != null || detailInFlightRef.current.has(selectedId)) return;
    loadDetail(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, loadDetail]);

  const selectedJobWithDetail = useMemo(() => {
    if (!selectedJob) return null;
    const ds = details[selectedJob.id];
    // `industry` is a two-provider field (see JobRowBase): the board list payload carries
    // the COMPANY industry (companies.industry), while the review's own per-job industry
    // only lands with the detail merge below. Until detail resolves, mask the company
    // industry to null so ReviewPanel's Edit-click seeding (initialForm reads job.industry)
    // shows "—" — the pre-classification default — instead of pre-seeding the company
    // industry and letting a save stamp it into review_corrections.industry as if it were
    // the reviewer's judgment.
    const d = ds?.status === "done" ? ds.detail : { industry: null };
    const c = corrections[selectedJob.id];
    return { ...selectedJob, ...(d ?? {}),
      ...(ds?.status === "done" && !ds.detail.descriptionIsSaved && ds.detail.currentDescription
        ? {description:ds.detail.currentDescription} : {}), ...(c ?? {}) };
  }, [selectedJob, details, corrections]);

  const selectedDetailState = selectedJob ? details[selectedJob.id] : undefined;
  const selectedDetail = selectedDetailState?.status === "done" ? selectedDetailState.detail : null;

  // The open job's Greenhouse question schema, sourced from the lazy detail fetch (was an
  // eager board-load prop). Null until detail resolves, so the questions panel appears once
  // detail loads — same UX, off the render path.
  const selectedQuestions = useMemo<GreenhouseQuestions | null>(() => {
    if (!selectedJob) return null;
    const ds = details[selectedJob.id];
    const pkg = packages[selectedJob.id];
    // Answers always stay beside the schema captured for that package. Unknown
    // legacy schema stays unknown; current questions have a separate display.
    if (pkg?.prefilledAnswers != null) return pkg.questionsSnapshot ?? null;
    return ds?.status === "done" ? ds.detail.currentQuestions ?? ds.detail.questions : null;
  }, [selectedJob, details, packages]);

  // Handlers
  const toggleCat = (cat: string) =>
    setCats((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat],
    );
  const toggleLoc = (loc: string) =>
    setLocs((prev) =>
      prev.includes(loc) ? prev.filter((l) => l !== loc) : [...prev, loc],
    );
  const toggleSource = (ats: string) =>
    setSources((prev) =>
      prev.includes(ats) ? prev.filter((s) => s !== ats) : [...prev, ats],
    );
  const toggleIndustry = (industry: string) =>
    setIndustries((prev) =>
      prev.includes(industry) ? prev.filter((s) => s !== industry) : [...prev, industry],
    );
  const toggleSize = (size: string) =>
    setSizes((prev) =>
      prev.includes(size) ? prev.filter((s) => s !== size) : [...prev, size],
    );
  const toggleCountry = (country: string) =>
    setCountries((prev) =>
      prev.includes(country) ? prev.filter((s) => s !== country) : [...prev, country],
    );
  // Astryx reports each menu opening and closing; closing one that is no longer open is a no-op.
  const handleMenuOpenChange = (name: string, isOpen: boolean) =>
    setOpenMenu((prev) => (isOpen ? name : prev === name ? null : prev));

  const clearFilters = () => {
    // The button that was pressed goes with the no-match state: focus moves to the search field, which stays.
    searchRef.current?.focus({ preventScroll: true });
    setSearch("");
    setCats([]);
    setLocs([]);
    setSources([]);
    setIndustries([]);
    setSizes([]);
    setCountries([]);
    setRemote("all");
    setMinFit(0);
    setPayMin(0);
    setPayMax(null);
    setPayIncludeUndisclosed(false);
  };

  // The pay dialog stays open while the user adjusts it (unlike the radio menus).
  const handleSetPayRange = (nextMin: number, nextMax: number | null) => {
    setPayMin(nextMin);
    setPayMax(nextMax);
  };
  const handleTogglePayUndisclosed = (next: boolean) => {
    setPayIncludeUndisclosed(next);
  };
  // Radio-style dropdown handlers close the menu on selection
  const handleSetMinFit = (v: number) => {
    setMinFit(v);
    setOpenMenu(null);
  };
  const handleSetSort = (s: BoardFilterState["sort"]) => {
    setSort(s);
    setOpenMenu(null);
  };

  const handleSelect = useCallback((id: string) => {
    setSelectedId(id);
  }, []);

  // Reset the detail pane (and, on the narrow single-pane layout, the window) to the top
  // whenever the selection changes. Keyed on the selection — not folded into handleSelect —
  // so keyboard nav (j/k/arrows) and the reject/apply auto-advance also open the next role
  // at the top, not at the previous role's scroll offset (e.g. after a bottom-of-pane "Mark
  // as applied" or a deep-scrolled reject). `isNarrow` is read but intentionally NOT a dep:
  // a viewport resize shouldn't scroll the pane — only a selection change should.
  useEffect(() => {
    if (detailRef.current) detailRef.current.scrollTop = 0;
    if (isNarrow && selectedId) window.scrollTo(0, 0);
    // Keyboard reject/mark-applied auto-advance remounts JobDetail (its DetailErrorBoundary
    // key changes) and unmounts the card Reject pill, so focus can silently drop to <body> and
    // the next Tab restarts at the top of the page. Return it to the detail container —
    // mirroring FilterBar's selection-close focus-return. No `selectedId &&` guard: marking
    // the LAST visible job applied auto-advances the selection to null, and on wide layouts
    // the pane still renders (the "Select a role" placeholder) so the container is focusable.
    returnFocusIfStranded();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // Companion to the effect above for the unmounts it can't see — actions that unmount the
  // focused control WITHOUT changing selectedId, so the [selectedId] effect never fires and
  // focus silently drops to <body> (the next Tab then restarts at the top of the page):
  //   • rejectedIds — the keyboard-reachable card Reject pill on a non-selected list card (revealed on
  //     :focus-within) or its toast's Undo; un-reject from the Rejected view.
  //   • packages    — un-apply from the detail action row / Applied chip (handleUnapply), and
  //     the apply toast's Undo (undoApply mutates only packages).
  //   • upsell      — the tier-gate pill's Dismiss (or its 12s timeout) unmounting that button.
  // (The Undo toast's own unmount is handled by returnFocusAfterToast, below: this effect runs
  // while focus is still on the toast's button, before it unmounts.) Watch all three; the helper's activeElement===body guard makes running on every such change
  // safe. Skip the initial mount so a fresh load isn't disturbed.
  const firstFocusReturnRun = useRef(true);
  useEffect(() => {
    if (firstFocusReturnRun.current) {
      firstFocusReturnRun.current = false;
      return;
    }
    returnFocusIfStranded();
  }, [rejectedIds, packages, upsell, returnFocusIfStranded]);

  // Show the one Undo toast (five seconds, as before), taking down the previous one.
  const showUndoToast = useCallback((jobId: string, body: string, undo: () => void) => {
    undoToastRef.current?.dismiss();
    const dismiss = appToast.info(body, {
      label: "Undo",
      onAction: () => {
        if (undoToastRef.current?.jobId === jobId) undoToastRef.current = null;
        undo();
        // The card is back in the list: take focus to it now, while the toast (and the Undo
        // button that had focus) animates out, so it never falls to <body>.
        // It may take a render or two to come back, so look for it for up to a second.
        let tries = 0;
        const focusRestored = () => {
          // Astryx may already have put focus back where it was before the toast (often the
          // next card); the restored card is the better place, but anything else the user has
          // moved to since is left alone.
          const active = document.activeElement;
          if (active != null && active !== document.body && !active.closest("[data-toast-id]") && !active.closest("[data-job-card]")) return;
          const restored = document.querySelector<HTMLElement>(`[data-job-card][data-job-id="${CSS.escape(jobId)}"] input`);
          if (restored) restored.focus({ preventScroll: true });
          else if (tries++ < 30) setTimeout(focusRestored, 30);
        };
        setTimeout(focusRestored, 0);
      },
    }, { durationMs: 5_000, onHide: () => returnFocusAfterToast(jobId) });
    undoToastRef.current = { jobId, dismiss };
  }, [appToast, returnFocusAfterToast]);
  const dismissUndoToastFor = useCallback((jobId: string) => {
    if (undoToastRef.current?.jobId !== jobId) return;
    undoToastRef.current.dismiss();
    undoToastRef.current = null;
  }, []);

  const undoReject = useCallback((jobId: string, priorVerdict: string | null) => {
    setRejectedIds((prev) => {
      const next = new Set(prev);
      next.delete(jobId);
      return next;
    });
    startReject(() => {
      void unrejectJob(jobId, priorVerdict).catch(() => {
        // Server still has the rejection — re-hide the card and say so.
        setRejectedIds((prev) => new Set(prev).add(jobId));
        showActionError("Couldn’t undo the rejection. Please try again.");
      });
    });
  }, [unrejectJob, showActionError]);

  const handleReject = useCallback(async (job: JobRow) => {
    const priorVerdict = job.verdict;
    setRejectedIds((prev) => new Set(prev).add(job.id));
    setSelectedId((prev) => (prev === job.id ? selectionAfterRemoval(visibleIds, job.id) : prev));
    showUndoToast(job.id, "Rejected", () => undoReject(job.id, priorVerdict));
    try {
      await rejectJob(job.id);
    } catch {
      setRejectedIds((prev) => {
        const next = new Set(prev);
        next.delete(job.id);
        return next;
      });
      dismissUndoToastFor(job.id);
      showActionError("Couldn't save rejection — try again.");
    }
  }, [rejectJob, showActionError, visibleIds, showUndoToast, dismissUndoToastFor, undoReject]);

  // The card Reject pill on a card (#14) hands back only the id; resolve the row from the rejected
  // pool (a superset of `jobs`) and route through handleReject so it shares the same
  // optimistic-update + Undo-toast + auto-advance path as the detail-pane reject.
  const handleRejectById = useCallback((id: string) => {
    const job = rejectedPool.find((j) => j.id === id);
    if (!job) return;
    // The card (and its focused Reject) is about to unmount: on a phone's list-only view
    // focus goes on to the next card (or the one before, or the list when it empties).
    pendingCardFocusRef.current = selectionAfterRemoval(visibleIds, id);
    void handleReject(job);
  }, [rejectedPool, handleReject, visibleIds]);

  const undoApply = useCallback((jobId: string, prior: ApplicationPackage | undefined) => {
    setPackages((p) => {
      const next = { ...p };
      if (prior) next[jobId] = prior;
      else delete next[jobId];
      return next;
    });
    startApply(() => {
      void unmarkApplied(jobId).then(() => router.refresh()).catch(() => {
        showActionError("Couldn’t undo. Please try again.");
      });
    });
  }, [unmarkApplied, showActionError, router]);

  // Un-reject from the card/detail (the Rejected view) after the Undo toast has expired.
  // Optimistically un-hides the job, then persists via unrejectJob; rolls back on failure.
  const handleUnreject = useCallback((job: JobRow) => {
    // A server-sourced reject carries its stored verdict='deny'; restore it to 'approve'
    // (its state before the reject — the board only ever surfaces approves). An in-session
    // reject's row is still the loaded approve, so its own verdict is the right restore.
    const priorVerdict = serverRejectedIds.has(job.id) ? "approve" : job.verdict;
    setRejectedIds((prev) => {
      const next = new Set(prev);
      next.delete(job.id);
      return next;
    });
    startReject(() => {
      void unrejectJob(job.id, priorVerdict).catch(() => {
        setRejectedIds((prev) => new Set(prev).add(job.id));
        showActionError("Couldn’t un-reject — try again.");
      });
    });
  }, [unrejectJob, showActionError, serverRejectedIds]);

  // Optimistically apply a saved reviewer correction to the board card + detail pane —
  // formToCorrection(form) already returns snake_case JobRow field names, so spreading
  // it plus note/corrected yields a valid Partial<JobRow>.
  const handleCorrected = useCallback((jobId: string, form: CorrectionForm) => {
    const row = formToCorrection(form);
    setCorrections((prev) => ({
      ...prev,
      [jobId]: { ...row, note: form.note, corrected: true },
    }));
    router.refresh();
  }, [router]);

  // Retry a failed detail fetch: clear the cache entry + in-flight guard, then refetch
  // directly (the effect no longer depends on `details`, so clearing it won't re-run it).
  const handleRetryDetail = useCallback(() => {
    if (!selectedId) return;
    const id = selectedId;
    detailInFlightRef.current.delete(id);
    setDetails((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    loadDetail(id);
  }, [selectedId, loadDetail]);

  // Async-generation tracker (GenerationToastProvider in the root layout). Null only
  // outside the provider (isolated tests) — every consumer degrades to local state.
  const tracker = useGenerationTracker();
  const trackerPending = tracker?.pending ?? NO_PENDING;

  // Server-backed "generating…": true while the provider reports a pending
  // generation for this job — correct across navigation, reload, and other tabs.
  const jobBusy = useCallback(
    (jobId: string): boolean => pendingKindsForJob(trackerPending, jobId).size > 0,
    [trackerPending],
  );

  // Busy overlay for the pane records: while a generation is pending server-side,
  // the affected pane shows "busy" no matter what the local record says (the local
  // record can't know about generations started before a reload or on another tab).
  // A pending 'prepare' busies both panes; 'resume'/'cover' busy their own.
  const genShown = useMemo(() => {
    let m = gen;
    for (const g of trackerPending) {
      if (g.kind === "cover") continue;
      if (m === gen) m = { ...gen };
      m[g.jobId] = "busy";
    }
    return m;
  }, [gen, trackerPending]);
  const coverShown = useMemo(() => {
    let m = coverGen;
    for (const g of trackerPending) {
      if (g.kind === "resume") continue;
      if (m === coverGen) m = { ...coverGen };
      m[g.jobId] = "busy";
    }
    return m;
  }, [coverGen, trackerPending]);

  // Begin an accept request (POST → 202). False if this job already has a request
  // in flight or a pending background generation — the buttons are disabled in
  // those cases, so this is just a guard.
  const beginRequest = useCallback((jobId: string): boolean => {
    if (requestingId === jobId || jobBusy(jobId)) return false;
    setRequestingId(jobId);
    return true;
  }, [requestingId, jobBusy]);

  const endRequest = useCallback((jobId: string) => {
    setRequestingId((prev) => (prev === jobId ? null : prev));
  }, []);

  // A shown résumé is stale when its package was generated from a different
  // profile_version than the live one. Regenerating (handleGenerate) writes the
  // fresh version into `packages`, which clears the flag. Rows with a null stored
  // version (pre-column) are treated as provenance-unknown and never flagged.
  const resumeStaleFor = useCallback(
    (jobId: string): boolean =>
      isResumeStale({
        hasResume: Boolean(genData[jobId]),
        packageProfileVersion: packages[jobId]?.profileVersion ?? null,
        currentProfileVersion,
      }),
    [packages, genData, currentProfileVersion],
  );

  // Résumé generation — async accept contract: /api/resume validates + charges the
  // slot synchronously (so 401/402/422/429 still land here), then 202s with a
  // pending generation_jobs row and finishes in the background. The provider polls
  // it; the settled-feed effect below lands the package or the failure.
  const handleGenerate = useCallback(async (job: JobRow) => {
    if (!beginRequest(job.id)) return;
    const hadResume = Boolean(genData[job.id]);
    setGen((g) => ({ ...g, [job.id]: "busy" }));
    try {
      const res = await fetch("/api/resume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: job.id, instructions: resumeInstructions[job.id]?.trim() || undefined }),
      });
      if (res.status === 202) {
        // Accepted: hand tracking to the provider (immediate pending + prompt poll).
        const body: unknown = await res.json().catch(() => null);
        const notice=jobPayloadNotice(body);
        if(notice) {
          setGen(g=>({...g,[job.id]:hadResume ? "done" : "idle"}));
          showActionError(notice);
          return;
        }
        const generation = parseGenerationJob((body as { generation?: unknown } | null)?.generation);
        if (generation && tracker) tracker.notifyStarted(generation);
        else tracker?.refresh();
        return;
      }
      const body = await res.json().catch(() => ({}));
      // Tier gate (402 subscribe / 429 monthly allowance): nothing was generated, so
      // the pane returns to its prior state and the upsell pill carries the message
      // + /billing CTA instead of the generic error path.
      const gate = tierGateNotice(res.status, body);
      if (gate) {
        showUpsell(gate);
        setGen((g) => ({ ...g, [job.id]: hadResume ? "done" : "idle" }));
        return;
      }
      throw new Error((body as { error?: string }).error ?? "failed");
    } catch (e) {
      setGen((g) => ({ ...g, [job.id]: "error" }));
      setGenError((m) => ({ ...m, [job.id]: (e as Error).message }));
    } finally {
      endRequest(job.id);
    }
  }, [beginRequest, endRequest, genData, resumeInstructions, showActionError, showUpsell, tracker]);

  // Cover-letter generation — mirrors handleGenerate against /api/cover-letter (D7).
  const handleGenerateCover = useCallback(async (job: JobRow) => {
    if (!beginRequest(job.id)) return;
    const hadCover = Boolean(coverData[job.id]);
    setCoverGen((g) => ({ ...g, [job.id]: "busy" }));
    try {
      const res = await fetch("/api/cover-letter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: job.id, instructions: coverInstructions[job.id]?.trim() || undefined }),
      });
      if (res.status === 202) {
        const body: unknown = await res.json().catch(() => null);
        const notice=jobPayloadNotice(body);
        if(notice) {
          setCoverGen(g=>({...g,[job.id]:hadCover ? "done" : "idle"}));
          showActionError(notice);
          return;
        }
        const generation = parseGenerationJob((body as { generation?: unknown } | null)?.generation);
        if (generation && tracker) tracker.notifyStarted(generation);
        else tracker?.refresh();
        return;
      }
      const body = await res.json().catch(() => ({}));
      // Tier gate: same treatment as handleGenerate — upsell pill, prior pane state.
      const gate = tierGateNotice(res.status, body);
      if (gate) {
        showUpsell(gate);
        setCoverGen((g) => ({ ...g, [job.id]: hadCover ? "done" : "idle" }));
        return;
      }
      throw new Error((body as { error?: string }).error ?? "failed");
    } catch (e) {
      setCoverGen((g) => ({ ...g, [job.id]: "error" }));
      setCoverError((m) => ({ ...m, [job.id]: (e as Error).message }));
    } finally {
      endRequest(job.id);
    }
  }, [beginRequest, endRequest, coverData, coverInstructions, showActionError, showUpsell, tracker]);

  // "Prefill application" — build + PERSIST the package server-side. Async accept
  // contract like handleGenerate: the route reserves BOTH kinds synchronously, 202s
  // with ONE kind='prepare' row, and the legs run in the background. The settled
  // feed lands the package (deriving per-leg pane states from its contents).
  const handlePrepare = useCallback(async (job: JobRow) => {
    if (!beginRequest(job.id)) return;
    // Snapshot whether we already have successful content to fall back to, so a failed
    // re-prepare doesn't blank out the still-valid résumé/cover the user can see.
    const hadResume = Boolean(genData[job.id]);
    const hadCover = Boolean(coverData[job.id]);
    setGen((g) => ({ ...g, [job.id]: "busy" }));
    setCoverGen((g) => ({ ...g, [job.id]: "busy" }));
    try {
      const res = await fetch("/api/application/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId: job.id,
          resumeInstructions: resumeInstructions[job.id]?.trim() || undefined,
          coverLetterInstructions: coverInstructions[job.id]?.trim() || undefined,
        }),
      });
      if (res.status === 202) {
        const body: unknown = await res.json().catch(() => null);
        const notice=jobPayloadNotice(body);
        if(notice) {
          setGen(g=>({...g,[job.id]:hadResume ? "done" : "idle"}));
          setCoverGen(g=>({...g,[job.id]:hadCover ? "done" : "idle"}));
          showActionError(notice);
          return;
        }
        const generation = parseGenerationJob((body as { generation?: unknown } | null)?.generation);
        if (generation && tracker) tracker.notifyStarted(generation);
        else tracker?.refresh();
        return;
      }
      const body = await res.json().catch(() => ({}));
      // Tier gate (reserves BOTH kinds, so either allowance can trip it): revert both
      // panes to their prior state and let the upsell pill carry the /billing CTA.
      const gate = tierGateNotice(res.status, body);
      if (gate) {
        showUpsell(gate);
        setGen((g) => ({ ...g, [job.id]: hadResume ? "done" : "idle" }));
        setCoverGen((g) => ({ ...g, [job.id]: hadCover ? "done" : "idle" }));
        return;
      }
      throw new Error((body as { error?: string }).error ?? "failed");
    } catch (e) {
      const msg = (e as Error).message;
      // Only fall to the full "error" state when there was nothing to preserve. When
      // prior content exists, keep it visible (state stays "done") and surface the
      // failure non-destructively via the toast instead of blanking the panels.
      setGen((g) => ({ ...g, [job.id]: hadResume ? "done" : "error" }));
      setCoverGen((g) => ({ ...g, [job.id]: hadCover ? "done" : "error" }));
      if (!hadResume) setGenError((m) => ({ ...m, [job.id]: msg }));
      if (!hadCover) setCoverError((m) => ({ ...m, [job.id]: msg }));
      if (hadResume || hadCover) showActionError(`Re-prefill failed: ${msg}`);
    } finally {
      endRequest(job.id);
    }
  }, [beginRequest, endRequest, genData, coverData, resumeInstructions, coverInstructions, showActionError, showUpsell, tracker]);

  // Land a settled generation's outcome in the panes. 'ready' reloads the persisted
  // package (the 202 carried no content); per-leg pane states derive from what the
  // package now holds — a prepare that failed one leg but kept prior content shows
  // "done" with the old artifact, matching the old hadResume/hadCover salvage.
  const applySettledReady = useCallback((g: GenerationJobView, pkg: ApplicationPackage) => {
    setPackages((p) => ({ ...p, [g.jobId]: pkg }));
    router.refresh();
    // A fresh artifact cleared the draft server-side (upsert lockstep): re-baseline the
    // saved value to the new generated-with so Save reads "not dirty" and the box reads
    // "applied". "" stays "".
    setSavedResumeInstructions((m) => ({ ...m, [g.jobId]: pkg.resumeInstructionsDraft ?? pkg.resumeInstructions ?? "" }));
    setSavedCoverInstructions((m) => ({ ...m, [g.jobId]: pkg.coverLetterInstructionsDraft ?? pkg.coverLetterInstructions ?? "" }));
    // A regenerate supersedes the edit server-side; mirror it here so the fresh letter
    // replaces the stale edit in the pane without a reload.
    setCoverEdited((m) => {
      if (pkg.coverLetterEditedText) return { ...m, [g.jobId]: pkg.coverLetterEditedText };
      if (m[g.jobId]) {
        const { [g.jobId]: _gone, ...rest } = m;
        return rest;
      }
      return m;
    });
    if (g.kind === "resume" || g.kind === "prepare") {
      if (pkg.resume) {
        setGenData((d) => ({ ...d, [g.jobId]: pkg.resume as TailoredResume }));
        setGen((s) => ({ ...s, [g.jobId]: "done" }));
        // A successful standalone résumé clears a prior prepare's failed résumé leg.
        if (g.kind === "resume") {
          setPrepareStatus((s) => (s[g.jobId] ? { ...s, [g.jobId]: { ...s[g.jobId], resume: "ok" } } : s));
        }
      } else {
        const had = Boolean(genData[g.jobId]);
        setGen((s) => ({ ...s, [g.jobId]: had ? "done" : "error" }));
        if (!had) setGenError((m) => ({ ...m, [g.jobId]: g.error ?? "Couldn’t generate the résumé." }));
      }
    }
    if (g.kind === "cover" || g.kind === "prepare") {
      if (pkg.coverLetter) {
        setCoverData((d) => ({ ...d, [g.jobId]: pkg.coverLetter as TailoredCoverLetter }));
        setCoverGen((s) => ({ ...s, [g.jobId]: "done" }));
        if (g.kind === "cover") {
          setPrepareStatus((s) => (s[g.jobId] ? { ...s, [g.jobId]: { ...s[g.jobId], coverLetter: "ok" } } : s));
        }
      } else {
        const had = Boolean(coverData[g.jobId]);
        setCoverGen((s) => ({ ...s, [g.jobId]: had ? "done" : "error" }));
        if (!had) setCoverError((m) => ({ ...m, [g.jobId]: g.error ?? "Couldn’t generate the cover letter." }));
      }
    }
    if (g.kind === "prepare") {
      setPrepareStatus((s) => ({
        ...s,
        [g.jobId]: {
          resume: pkg.resume ? "ok" : "failed",
          coverLetter: pkg.coverLetter ? "ok" : "failed",
          answers: "ok",
        },
      }));
    }
  }, [genData, coverData, router]);

  // 'failed' (nothing persisted): mirror the old blocking-model catch per kind,
  // with the row's user-safe message standing in for the thrown error.
  const applySettledFailure = useCallback((g: GenerationJobView) => {
    const msg = g.error ?? "Generation failed — try again.";
    if (g.kind === "resume") {
      setGen((s) => ({ ...s, [g.jobId]: "error" }));
      setGenError((m) => ({ ...m, [g.jobId]: msg }));
    } else if (g.kind === "cover") {
      setCoverGen((s) => ({ ...s, [g.jobId]: "error" }));
      setCoverError((m) => ({ ...m, [g.jobId]: msg }));
    } else {
      // prepare: keep prior visible content ("done"); error only with nothing to show.
      const hadResume = Boolean(genData[g.jobId]);
      const hadCover = Boolean(coverData[g.jobId]);
      setGen((s) => ({ ...s, [g.jobId]: hadResume ? "done" : "error" }));
      setCoverGen((s) => ({ ...s, [g.jobId]: hadCover ? "done" : "error" }));
      if (!hadResume) setGenError((m) => ({ ...m, [g.jobId]: msg }));
      if (!hadCover) setCoverError((m) => ({ ...m, [g.jobId]: msg }));
      if (hadResume || hadCover) showActionError(`Re-prefill failed: ${msg}`);
    }
  }, [genData, coverData, showActionError]);

  // Consume the provider's settled feed (pending→settled transitions this tab
  // watched). Keyed by seq so a re-render never re-applies a batch. A board that
  // was unmounted at settle time needs nothing here — its server-loaded packages
  // already carry the outcome.
  const settledFeed = tracker?.settledFeed ?? null;
  const settledSeqRef = useRef(0);
  useEffect(() => {
    if (!settledFeed || settledFeed.seq <= settledSeqRef.current) return;
    settledSeqRef.current = settledFeed.seq;
    for (const g of settledFeed.jobs) {
      if (g.status === "ready") {
        void fetch(`/api/application/package?jobId=${encodeURIComponent(g.jobId)}`)
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
          .then((body) => applySettledReady(g, (body as { package: ApplicationPackage }).package))
          .catch((e) => {
            console.error("settled package refresh failed", e);
            applySettledFailure({ ...g, status: "failed", error: "Couldn’t load the generated package — refresh the page." });
          });
      } else {
        applySettledFailure(g);
      }
    }
  }, [settledFeed, applySettledReady, applySettledFailure]);

  // "Mark as applied" — works with OR without a prepared package. Optimistically
  // flips/creates the package to status='applied' (hiding the job from the default
  // board via appliedSet), shows an Undo toast (mirrors reject), and persists via the
  // upsert action. On failure, roll the optimistic change back and surface an error.
  const handleMarkApplied = useCallback((job: JobRow) => {
    const prior = packages[job.id];
    const appliedAt = new Date().toISOString();
    const optimistic: ApplicationPackage = prior
      ? { ...prior, status: "applied", appliedAt: prior.appliedAt ?? appliedAt }
      : { ...emptyPreparedPackage(job.id, appliedAt), status: "applied", appliedAt };
    setPackages((p) => ({ ...p, [job.id]: optimistic }));
    setSelectedId((prev) => (prev === job.id ? selectionAfterRemoval(visibleIds, job.id) : prev));
    startApply(() => {
      void markApplied(job.id).then(() => router.refresh()).catch(() => {
        setPackages((p) => {
          const next = { ...p };
          if (prior) next[job.id] = prior;
          else delete next[job.id];
          return next;
        });
        // Take down the optimistic "Applied" Undo toast for this job — the mark didn't
        // persist, so its Undo would fire unmarkApplied on a never-applied job. Leave
        // any other job's toast intact. The error toast is the only signal.
        dismissUndoToastFor(job.id);
        showActionError("Couldn’t mark as applied. Please try again.");
      });
    });
    showUndoToast(job.id, "Applied", () => undoApply(job.id, prior));
  }, [packages, markApplied, showActionError, visibleIds, router, showUndoToast, dismissUndoToastFor, undoApply]);

  // Un-mark applied from the Applied view (no toast — immediate). Deletes a bare
  // marker; reverts a real prepared package to status='prepared'. Rolls back on error.
  // `hasContent` is the client twin of the SQL bareMarkerPredicate (lib/queries.ts) — it
  // mirrors that predicate's full column set (resume/cover/prefilled/apply_url + both
  // instruction drafts) so the optimistic map reaches the same keep-vs-delete decision the
  // server DELETE does. A saved instructions draft (even "") is content the server keeps,
  // so it must count here too, or the map would drop a row un-apply leaves behind.
  const handleUnapply = useCallback((job: JobRow) => {
    const prior = packages[job.id];
    const hasContent = Boolean(
      prior && (prior.resume || prior.coverLetter || prior.prefilledAnswers || prior.applyUrl != null
        || prior.resumeInstructionsDraft != null || prior.coverLetterInstructionsDraft != null),
    );
    setPackages((p) => {
      const next = { ...p };
      if (prior && hasContent) next[job.id] = { ...prior, status: "prepared", appliedAt: null };
      else delete next[job.id];
      return next;
    });
    startApply(() => {
      void unmarkApplied(job.id).then(() => router.refresh()).catch(() => {
        if (prior) setPackages((p) => ({ ...p, [job.id]: prior }));
        showActionError("Couldn’t undo. Please try again.");
      });
    });
  }, [packages, unmarkApplied, showActionError, router]);

  // Copy résumé text to clipboard
  const handleCopy = useCallback((job: JobRow, data: TailoredResume) => {
    const text = composeResumeText(data);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(() => legacyCopy(text));
      } else {
        legacyCopy(text);
      }
    } catch {
      legacyCopy(text);
    }
    setCopiedId(job.id);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopiedId((prev) => (prev === job.id ? null : prev));
    }, 1600);
  }, []);

  // BOARD_SHELL_COMPOSITE_EXCEPTION: the board must own a viewport-height flex and
  // overflow boundary around its virtualized list/detail panes. It adopts the shared
  // shell header directly rather than nesting AppShell's content wrapper; the shell
  // contract test keeps this intentional exception explicit. The frame's geometry (the
  // full-height column above 760px, the two panes, which one scrolls, the list's 400px)
  // lives in board-layout.css.
  const historical = view === "history" || view === "applied";
  const pageTotal = historical ? historyTotal : discoveryTotal;
  const pageNumber = historical ? historyPage : discoveryPage;
  const pageHref = (next: number) => {
    const params = new URLSearchParams();
    if (includeOlderLive) params.set("older", "1");
    if (historical) params.set("view", view);
    params.set(historical ? "historyPage" : "page", String(next));
    return `?${params}`;
  };
  return (
    <div className="board-frame" data-board-shell="" data-board-mode={isNarrow ? (selectedId ? "detail" : "list") : "split"}>
      {/* Landmarks as on every other page (Astryx's AppShell gives them there): the skip link,
          the header as the banner and everything after it as the one main landmark. */}
      <Link href="#board-main" className="board-skip-link" onClick={(event) => {
        event.preventDefault();
        document.getElementById("board-main")?.focus();
      }}>Skip to content</Link>
      <header className="board-banner">
      <Header
        search={search}
        onSearch={setSearch}
        searchRef={searchRef}
        isAuthed={isAuthed}
        hasProfile={hasProfile}
        operator={operator}
        viewerEmail={viewerEmail}
        isAdmin={isAdmin}
        isNarrow={isNarrow}
        // The header CTA is authed-only now (anon gets Sign in / Sign up anchors),
        // so this only ever opens the modal. (JobDetail's onOpenProfile below was
        // already modal-only.)
        onOpenProfile={() => setProfileOpen(true)}
      />
      </header>
      <main id="board-main" tabIndex={-1} className="board-main">
      <HStack gap={4} vAlign="center" wrap="wrap" className="board-lifecycle">
        <CheckboxInput
          label="Include older live jobs"
          value={includeOlderLive}
          onChange={(enabled) => {
            setIncludeOlderLive(enabled);
            const url = new URL(window.location.href);
            if (enabled) url.searchParams.set("older", "1"); else url.searchParams.delete("older");
            url.searchParams.delete("page"); router.push(url.pathname + url.search);
          }}
        />
        {isAuthed && (
          <Button
            variant="ghost"
            label="History"
            aria-pressed={view === "history"}
            onClick={() => setView(view === "history" ? "all" : "history")}
          />
        )}
        {pageTotal !== undefined && (
          <HStack gap={2} vAlign="center" wrap="wrap">
            <Text type="supporting" color="secondary">
              {pageTotal} {historical ? "saved jobs" : "discovery jobs"} · Page {pageNumber + 1}
            </Text>
            {pageNumber > 0 && <Link href={pageHref(pageNumber - 1)} isStandalone type="supporting">Previous page</Link>}
            {(pageNumber + 1) * 500 < pageTotal && <Link href={pageHref(pageNumber + 1)} isStandalone type="supporting">Next page</Link>}
          </HStack>
        )}
      </HStack>
      <FilterBar
        totalInView={totalInView}
        facets={facets}
        cats={cats}
        locs={locs}
        sources={sources}
        industries={industries}
        sizes={sizes}
        countries={countries}
        remote={remote}
        minFit={minFit}
        payMin={payMin}
        payMax={payMax}
        payIncludeUndisclosed={payIncludeUndisclosed}
        sort={sort}
        openMenu={openMenu}
        visibleCount={visible.length}
        view={view === "history" ? "all" : view}
        appliedCount={historyJobs.filter(j => appliedSet.has(j.id)).length}
        rejectedCount={rejectedIds.size}
        onToggleView={setView}
        onMenuOpenChange={handleMenuOpenChange}
        onToggleCat={toggleCat}
        onToggleLoc={toggleLoc}
        onToggleSource={toggleSource}
        onToggleIndustry={toggleIndustry}
        onToggleSize={toggleSize}
        onToggleCountry={toggleCountry}
        onSetRemote={setRemote}
        onSetMinFit={handleSetMinFit}
        onSetPayRange={handleSetPayRange}
        onTogglePayUndisclosed={handleTogglePayUndisclosed}
        onSetSort={handleSetSort}
      />

      {/* First-run / in-progress: mounted while there are unreviewed roles so the panel
          can keep a compact progress strip visible WHILE a review runs, even after the
          first matches land (T6). It self-hides when idle on a populated board, shows the
          full "being built" CTA on an empty board, and refreshes the board when a request
          settles. Benign pending state → neutral status card, not a warning banner. */}
      {isAuthed && (operator?.unreviewed ?? 0) > 0 && (
        <ReviewNowPanel
          firstRun={boardJobs.length === 0}
          onSettled={() => router.refresh()}
          onNewMatches={handleNewMatches}
        />
      )}

      {/* Split pane — left: job list; right: detail */}
      <div className="board-workspace">
        {/* List pane */}
        {(!isNarrow || !selectedId) && (
          <div
            ref={listScrollRef}
            // Programmatically focusable (not in the Tab order): stranded focus lands here on a
            // phone's list-only view when there is no card to take it.
            tabIndex={-1}
            className="board-list-pane"
          >
            <JobList
              nowIso={nowIso}
              jobs={visibleWithCorrections}
              selectedId={selectedId}
              onSelect={handleSelect}
              onClearFilters={clearFilters}
              view={view}
              onBackToAll={() => setView("all")}
              hasUnfilteredJobs={boardJobs.length > 0}
              viewPoolCount={totalInView}
              freshIds={freshIds}
              scrollParentRef={isNarrow ? undefined : listScrollRef}
              scrollToId={selectedId}
              // The card reject is a triage affordance — only the "all" view is the
              // triage queue. Withholding it in Applied/Rejected prevents rejecting an
              // already-applied job (leaving it applied+rejected) or re-rejecting a
              // rejected one; those views carry their own detail-pane actions instead.
              // Authed-only: for anon visitors rejectJob's requireUserId redirects to
              // /login mid-toast, so the control must not render at all (the
              // detail-pane Reject is already isAuthed-gated).
              onReject={isAuthed && view === "all" ? handleRejectById : undefined}
            />
          </div>
        )}

        {/* Detail pane */}
        {(!isNarrow || selectedId) && (
          <div
            ref={detailRef}
            // Programmatically focusable (not in the Tab order) so the selection-change
            // effect can return focus here after an auto-advance remount (see above).
            tabIndex={-1}
            className="board-detail-pane"
          >
            {selectedJobWithDetail ? (
              <>
                {isNarrow && (
                  <div className="board-detail-pane__back">
                    <Button
                      variant="secondary"
                      label="Back"
                      icon={<Icon icon={ArrowLeft} />}
                      onClick={() => setSelectedId(null)}
                    />
                  </div>
                )}
                <DetailErrorBoundary key={selectedJobWithDetail.id}>
                  <JobDetail
                    job={selectedJobWithDetail}
                    nowIso={nowIso}
                    isAuthed={isAuthed}
                    gen={genShown}
                    genData={genData}
                    genError={genError}
                    onGenerate={handleGenerate}
                    onCopy={handleCopy}
                    copiedId={copiedId}
                    coverGen={coverShown}
                    coverData={coverData}
                    coverError={coverError}
                    onGenerateCover={handleGenerateCover}
                    resumeInstructions={resumeInstructions}
                    coverInstructions={coverInstructions}
                    onResumeInstructionsChange={handleResumeInstructionsChange}
                    onCoverInstructionsChange={handleCoverInstructionsChange}
                    savedResumeInstructions={savedResumeInstructions}
                    savedCoverInstructions={savedCoverInstructions}
                    onSaveResumeInstructions={handleSaveResumeInstructions}
                    onSaveCoverInstructions={handleSaveCoverInstructions}
                    coverEdited={coverEdited}
                    onCoverEditSaved={handleCoverEditSaved}
                    onCoverEditReset={handleCoverEditReset}
                    onPrepare={handlePrepare}
                    generating={requestingId === selectedJobWithDetail.id || jobBusy(selectedJobWithDetail.id)}
                    prepareStatus={prepareStatus[selectedJobWithDetail.id] ?? null}
                    greenhouseQuestions={selectedQuestions}
                    currentDescription={selectedDetail?.currentDescription ?? null}
                    currentQuestions={selectedDetail?.currentQuestions ?? null}
                    descriptionIsSaved={selectedDetail?.descriptionIsSaved ?? false}
                    pkg={packages[selectedJobWithDetail.id]}
                    resumeStale={resumeStaleFor(selectedJobWithDetail.id)}
                    onMarkApplied={handleMarkApplied}
                    onOpenProfile={() => setProfileOpen(true)}
                    onReject={handleReject}
                    onUnapply={handleUnapply}
                    isRejected={rejectedIds.has(selectedJobWithDetail.id)}
                    onUnreject={handleUnreject}
                    onCorrected={handleCorrected}
                    onCorrectionEditingChange={setCorrectionEditing}
                    detailState={details[selectedJobWithDetail.id]}
                    onRetryDetail={handleRetryDetail}
                  />
                </DetailErrorBoundary>
              </>
            ) : (
              <div className="board-detail-pane__placeholder">
                <Text weight="semibold" color="secondary">Select a role</Text>
              </div>
            )}
          </div>
        )}
      </div>
      </main>

      {/* The upsell's live region is ALWAYS mounted (empty when idle) so a screen reader
          observes it before its content changes — a region added to the DOM together with its
          content is not reliably announced. Only the notice inside toggles. The Undo and error
          messages are Astryx toasts (useAppToast), announced by its own regions. */}
      <div className="board-floating" role="status">
        {upsell ? <UpsellNotice notice={upsell} onDismiss={() => setUpsell(null)} /> : null}
      </div>
      <ProfileModal
        open={profileOpen}
        isAuthed={isAuthed}
        hasProfile={hasProfile}
        resumeText={resumeText}
        onClose={() => setProfileOpen(false)}
        saveResume={saveResume}
      />
    </div>
  );
}
