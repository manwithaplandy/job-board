// A tab's reactive state on the client (spec 10 S11 "User state wins"; plan Task 3.5). The stored
// `tab.state` is where it starts; the keys the user changed by hand are kept apart and drawn over
// it, so a later edit keeps them, unless that edit set the same key (set_tab_state), seen as the
// stored state changing for that key between the version before and the version after. Weights
// count one by one. Pure.
import type { ReactiveSurfaceState, ReactiveWeights } from "@/lib/agent/surfaces/native/schema";

type Key = Exclude<keyof ReactiveSurfaceState, "weights">;
const KEYS: readonly Key[] = ["remoteOnly", "hideFlagged", "activeStage", "activePrepTab"];
const WEIGHTS: ReadonlyArray<keyof ReactiveWeights> = ["fit", "remote", "pay", "requirements"];

/** What the tab shows: the stored state with the user's keys over it. */
export function effectiveTabState(stored: ReactiveSurfaceState | undefined, user: ReactiveSurfaceState | undefined): ReactiveSurfaceState {
  const next: ReactiveSurfaceState = { ...stored, ...user };
  if (stored?.weights || user?.weights) next.weights = { ...stored?.weights, ...user?.weights };
  return next;
}

/** The user's keys after a change by hand: those whose value differs from what the tab showed are added. */
export function recordUserChange(shown: ReactiveSurfaceState, user: ReactiveSurfaceState | undefined, patch: Partial<ReactiveSurfaceState>): ReactiveSurfaceState {
  const next: ReactiveSurfaceState = { ...user, ...(user?.weights ? { weights: { ...user.weights } } : {}) };
  const set = <K extends Key>(key: K) => {
    if (key in patch && patch[key] !== shown[key]) next[key] = patch[key];
  };
  for (const key of KEYS) set(key);
  if (patch.weights) {
    for (const w of WEIGHTS) {
      const value = patch.weights[w];
      if (value !== undefined && value !== shown.weights?.[w]) next.weights = { ...next.weights, [w]: value };
    }
  }
  return next;
}

/**
 * The user's keys once a new version arrived: every key whose stored value changed between
 * `before` and `after` is dropped, so the agent's value shows. Returns `user` itself when nothing
 * is dropped.
 */
export function dropAgentSetKeys(
  user: ReactiveSurfaceState | undefined,
  before: ReactiveSurfaceState | undefined,
  after: ReactiveSurfaceState | undefined,
): ReactiveSurfaceState | undefined {
  if (!user) return user;
  let next: ReactiveSurfaceState | null = null;
  const edit = () => (next ??= { ...user, ...(user.weights ? { weights: { ...user.weights } } : {}) });
  for (const key of KEYS) {
    if (key in user && before?.[key] !== after?.[key]) delete edit()[key];
  }
  for (const w of WEIGHTS) {
    if (user.weights?.[w] !== undefined && before?.weights?.[w] !== after?.weights?.[w]) {
      const n = edit();
      if (n.weights) delete n.weights[w];
    }
  }
  if (next === null) return user;
  const result: ReactiveSurfaceState = next;
  if (result.weights && Object.keys(result.weights).length === 0) delete result.weights;
  return result;
}
