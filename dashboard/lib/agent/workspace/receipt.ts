// The one-line receipt shown in the chat after an accepted `edit_workspace` call (spec 10 S7.5).
// Written by the server from the stored labels and the change set, never from model prose. Pure:
// it imports ops.ts for a type only, and the text helpers from workspace/text.ts.
import { canonicalJson } from "@/lib/agent/canonicalJson";
import type { ChangeSet } from "@/lib/agent/workspace/ops";
import { safeText } from "@/lib/agent/workspace/text";
import type { WorkspaceElement, WorkspacePayload, WorkspaceTab } from "@/lib/agent/workspace/schema";

export interface Receipt {
  text: string;
  tabId: string | null;
  elementIds: string[];
}

type Doc = Omit<WorkspacePayload, "rev">;

/** Receipt text is at most this many characters. */
export const RECEIPT_MAX = 120;
/** Fixed receipt copy. */
export const RECEIPT_ADDED_TAB = "Added tab";
export const RECEIPT_ADDED_TABS = "Added tabs";
export const RECEIPT_REMOVED_TAB = "Removed tab";
export const RECEIPT_UPDATED = "Updated";
export const RECEIPT_ADDED_JOBS = "added";
export const RECEIPT_NO_CHANGES = "No changes";
export const receiptRemovedTabs = (n: number) => `Removed ${n} tabs`;
export const receiptUpdatedTabs = (n: number) => `Updated ${n} tabs`;
/** A label or company name is cut to this many characters (the tab label limit). */
const NAME_MAX = 40;

/** At most RECEIPT_MAX code points; a longer text is cut and ends with an ellipsis, never mid-pair. */
function capReceipt(text: string): string {
  const chars = Array.from(text);
  if (chars.length <= RECEIPT_MAX) return text;
  return `${chars.slice(0, RECEIPT_MAX - 1).join("").replace(/[\s,]+$/, "")}…`;
}

const same = (a: unknown, b: unknown) => JSON.stringify(canonicalJson(a)) === JSON.stringify(canonicalJson(b));

/**
 * The job ids that were added to the matrices of `after`, when that is the tab's only change:
 * same label, same tab state, same element ids in the same order, every element equal except
 * TradeoffMatrix elements whose jobIds grew by new ids with their other fields unchanged.
 * Null when anything else differs or no job was added.
 */
function jobsAddedOnly(before: WorkspaceTab, after: WorkspaceTab): string[] | null {
  if (before.label !== after.label || !same(before.state, after.state) || before.elements.length !== after.elements.length) return null;
  const added: string[] = [];
  for (let i = 0; i < after.elements.length; i++) {
    const b: WorkspaceElement = before.elements[i];
    const a: WorkspaceElement = after.elements[i];
    if (same(a, b)) continue;
    if (a.type !== "TradeoffMatrix" || b.type !== "TradeoffMatrix" || a.id !== b.id) return null;
    if (!same({ ...a, jobIds: [] }, { ...b, jobIds: [] })) return null;
    if (!b.jobIds.every((j) => a.jobIds.includes(j))) return null;
    added.push(...a.jobIds.filter((j) => !b.jobIds.includes(j)));
  }
  return added.length > 0 ? added : null;
}

function labelOf(doc: Doc, tabId: string): string {
  return safeText(doc.tabs.find((t) => t.id === tabId)?.label ?? tabId, NAME_MAX);
}

/**
 * Receipt text, first rule that matches: added tab(s); only removals; one changed tab (jobs added to
 * a matrix name their companies); several changed tabs. `tabId` is the tab to open, null when the
 * receipt names none (or several). Every label and company passes `safeText`.
 */
export function receiptFor(
  before: Doc | null,
  after: Doc,
  changes: ChangeSet,
  names: { jobs: Record<string, { company: string; title: string }> },
): Receipt {
  const elementIds = changes.elementIds.filter((id) => after.tabs.some((t) => t.elements.some((e) => e.id === id)));
  const done = (text: string, tabId: string | null): Receipt => ({ text: capReceipt(text), tabId, elementIds });
  const { addedTabIds, changedTabIds, removedTabLabels } = changes;

  if (addedTabIds.length === 1) return done(`${RECEIPT_ADDED_TAB} ${labelOf(after, addedTabIds[0])}`, addedTabIds[0]);
  if (addedTabIds.length > 1) {
    const labels = addedTabIds.map((id) => labelOf(after, id)).join(", ");
    return done(`${RECEIPT_ADDED_TABS} ${labels}`, addedTabIds[addedTabIds.length - 1]);
  }
  if (changedTabIds.length === 0) {
    if (removedTabLabels.length === 1) return done(`${RECEIPT_REMOVED_TAB} ${safeText(removedTabLabels[0], NAME_MAX)}`, null);
    if (removedTabLabels.length > 1) return done(receiptRemovedTabs(removedTabLabels.length), null);
    return done(RECEIPT_NO_CHANGES, null);
  }
  if (changedTabIds.length === 1) {
    const id = changedTabIds[0];
    const was = before?.tabs.find((t) => t.id === id);
    const now = after.tabs.find((t) => t.id === id);
    const jobs = was && now ? jobsAddedOnly(was, now) : null;
    const companies = (jobs ?? []).flatMap((j) => {
      const name = names.jobs[j]?.company;
      return name === undefined ? [] : [safeText(name, NAME_MAX)];
    });
    const unique = [...new Set(companies)].filter((c) => c !== "");
    if (jobs !== null && unique.length > 0) return done(`${labelOf(after, id)}: ${RECEIPT_ADDED_JOBS} ${unique.join(", ")}`, id);
    return done(`${RECEIPT_UPDATED} ${labelOf(after, id)}`, id);
  }
  return done(receiptUpdatedTabs(changedTabIds.length), null);
}
