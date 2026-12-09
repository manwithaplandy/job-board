"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@astryxdesign/core/Button";
import { TextArea } from "@astryxdesign/core/TextArea";
import { VStack } from "@astryxdesign/core/VStack";
import { resolveProposalAction, restoreMemoAction, saveMemoAction, type MemoActionResult } from "@/app/actions/memo";
import { Announce, useFocusReplacement } from "@/components/rolefit/detailControls";
import { Alert } from "@/components/ui/SystemStates";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { MemoDiffCard } from "@/components/workspaces/MemoDiffCard";
import { MemoVersions } from "@/components/workspaces/MemoVersions";
import { useWorkspaceActions } from "@/components/workspaces/WorkspaceActions";
import { RowActions, SectionTitle } from "@/components/workspaces/WorkspaceParts";
import { useRestoreFocus } from "@/components/workspaces/useRestoreFocus";
import { COMPILED_MEMO_MAX, compiledMemoOverflow } from "@/lib/workspaces/memoCompile";
import { MEMO_SECTION_MAX, MEMO_SECTIONS } from "@/lib/workspaces/memoSchema";
import type { MemoDoc, MemoProposal, MemoVersion } from "@/lib/workspaces/types";

/** What the page reads (getMemo's shape; null when the user has no memo and no old instructions). */
export type MemoEditorRead = {
  version: number;
  doc: MemoDoc;
  pending: MemoProposal[];
  legacyTruncated?: true;
  legacyLength?: number;
};

const SECTION_HINTS: Partial<Record<keyof MemoDoc, string>> = {
  role: "The kind of role and level you want.",
  locations: "Anything about place or arrangement the location list does not say.",
  dealBreakers: "What rules a job out.",
};

function sameDoc(a: MemoDoc, b: MemoDoc): boolean {
  return MEMO_SECTIONS.every(({ key }) => a[key] === b[key]);
}

/**
 * "What I'm looking for" (plan Task 1.8): the agent's pending proposals as fixed
 * confirm cards, the seven-section memo editor, and its version history. Every change
 * is the user's: a proposal changes nothing until Approve, Edit loads its text into the
 * editor to approve with edits, and Restore saves an old version as a new one.
 */
export function MemoEditor({ memo, versions }: { memo: MemoEditorRead; versions: MemoVersion[] }) {
  const router = useRouter();
  const actions = useWorkspaceActions();
  const saveMemo = actions.saveMemo ?? saveMemoAction;
  const resolveProposal = actions.resolveProposal ?? resolveProposalAction;
  const restoreMemo = actions.restoreMemo ?? restoreMemoAction;
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<MemoDoc>(memo.doc);
  const [editing, setEditing] = useState<MemoProposal | null>(null);
  // A success shows at the top of the page; a failure beside the control that failed (`from`: a proposal, Save, or a Restore).
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string; from: string } | null>(null);
  const inFlight = useRef(false);
  // The proposal buttons go when a proposal is resolved, and Cancel edit goes when the edit ends:
  // focus goes to the next proposal or the first field, and to Save, rather than to <body>.
  const rememberFocus = useRestoreFocus(memo);
  const { arm: armSave, takeFocus: saveTakesFocus } = useFocusReplacement();
  // When a refresh brings a newer version (an approval or save elsewhere), an editor the
  // user has not touched follows it; unsaved edits are kept for the user to decide.
  const [seen, setSeen] = useState<{ version: number; doc: MemoDoc }>({ version: memo.version, doc: memo.doc });
  if (memo.version !== seen.version) {
    setSeen({ version: memo.version, doc: memo.doc });
    if (!editing && sameDoc(draft, seen.doc)) setDraft(memo.doc);
  }

  const base = editing ? editing.proposedDoc : memo.doc;
  // One main fill on the page: Approve on the first proposal that can still be approved while one waits,
  // "Approve with edits" while one is being edited, and Save otherwise.
  const lead = editing ? null : (memo.pending.find((p) => p.baseVersion === memo.version)?.id ?? null);
  const failure = message?.tone === "danger" ? message : null;
  const overflow = compiledMemoOverflow(draft);
  const dirty = !sameDoc(draft, memo.doc);

  const run = (from: string, work: () => Promise<MemoActionResult>, done: (version: number) => string, after?: () => void) => {
    // One change at a time: a second press while one is in flight does nothing.
    if (inFlight.current) return;
    inFlight.current = true;
    // Cleared where the press happens, not inside the transition (which commits its updates together with its end):
    // the old alert goes at once and a failure inserts a new one, which is announced again.
    setMessage(null);
    startTransition(async () => {
      try {
        const out = await work();
        if (!out.ok) {
          setMessage({ tone: "danger", text: out.message, from });
          return;
        }
        after?.();
        setMessage({ tone: "success", text: done(out.version), from });
        router.refresh();
      } catch {
        setMessage({ tone: "danger", text: "That change could not be saved. Try again.", from });
      } finally {
        inFlight.current = false;
      }
    });
  };

  // A resolved proposal's card goes: focus to the next proposal's first button, else the first field.
  const afterProposal = () => rememberFocus(null, "[data-workspace-proposal] button, [data-workspace-first-field]");
  const approve = (p: MemoProposal) => {
    afterProposal();
    run(`proposal:${p.id}`, () => resolveProposal(p.id, "approve"), (v) => `Approved. Your memo is now version ${v}.`, () => setDraft(p.proposedDoc));
  };
  const decline = (p: MemoProposal) => {
    afterProposal();
    run(`proposal:${p.id}`, () => resolveProposal(p.id, "decline"), () => "Declined. Your memo did not change.", () => {
      if (editing?.id === p.id) {
        setEditing(null);
        setDraft(memo.doc);
      }
    });
  };
  const startEdit = (p: MemoProposal) => {
    setMessage(null);
    setEditing(p);
    setDraft(p.proposedDoc);
  };
  const cancelEdit = () => {
    armSave();
    setEditing(null);
    setDraft(memo.doc);
  };
  const approveEdited = (p: MemoProposal) => {
    afterProposal();
    // Armed right before the state change that swaps "Approve with edits" for Save.
    run("save", () => resolveProposal(p.id, "approve", draft), (v) => `Approved with your edits. Your memo is now version ${v}.`, () => {
      armSave();
      setEditing(null);
    });
  };
  const save = () => run("save", () => saveMemo(draft), (v) => `Saved as version ${v}.`);
  const restore = (version: number) =>
    run(`restore:${version}`, () => restoreMemo(version), (v) => `Restored version ${version} as version ${v}.`, () => {
      const found = versions.find((x) => x.version === version);
      if (found) setDraft(found.doc);
      setEditing(null);
    });

  return (
    <VStack gap={6} data-workspace-board>
      {message?.tone === "success" && <Alert tone="success">{message.text}</Alert>}
      {memo.pending.length > 0 && (
        <VStack as="section" gap={3} aria-labelledby="ws-memo-proposals">
          <SectionTitle id="ws-memo-proposals" count={memo.pending.length}>Proposed changes</SectionTitle>
          <VStack gap={3}>
            {memo.pending.map((p) => (
              <MemoDiffCard
                key={p.id}
                proposal={p}
                current={memo.doc}
                outdated={p.baseVersion !== memo.version}
                emphasis={p.id === lead ? "main" : "normal"}
                failure={failure?.from === `proposal:${p.id}` ? failure.text : null}
                pending={pending}
                onApprove={() => approve(p)}
                onEdit={() => startEdit(p)}
                onDecline={() => decline(p)}
              />
            ))}
          </VStack>
        </VStack>
      )}
      <VStack as="section" gap={3} aria-labelledby="ws-memo-editor">
        <SectionTitle id="ws-memo-editor" count={memo.version > 0 ? `Version ${memo.version}` : "Not saved yet"}>
          Your memo
        </SectionTitle>
        {memo.legacyTruncated && memo.legacyLength !== undefined && (
          <Alert tone="warning">
            Your earlier instructions were {memo.legacyLength.toLocaleString("en-US")} characters, more than &quot;Anything
            else&quot; holds, so only the first {MEMO_SECTION_MAX.toLocaleString("en-US")} are shown. Your first save keeps
            the full old text in the history.
          </Alert>
        )}
        {editing && (
          <Alert tone="info">
            You are editing the agent&apos;s proposal. Approving saves your edited text as a new version.
          </Alert>
        )}
        <div className="workspace-memo-grid">
          {MEMO_SECTIONS.map(({ key, label }, index) => (
            <TextArea
              key={key}
              label={label}
              description={SECTION_HINTS[key]}
              rows={3}
              htmlMaxLength={MEMO_SECTION_MAX}
              value={draft[key]}
              isDisabled={pending}
              onChange={(value) => setDraft((d) => ({ ...d, [key]: value }))}
              data-workspace-first-field={index === 0 ? "" : undefined}
            />
          ))}
        </div>
        {overflow > 0 && (
          <Alert tone="danger">
            This memo is {overflow.toLocaleString("en-US")} characters too long once its sections are put together (the
            limit is {COMPILED_MEMO_MAX.toLocaleString("en-US")}). Shorten a section to save it.
          </Alert>
        )}
        <RowActions>
          {editing ? (
            <>
              <Button variant="primary" label="Approve with edits" isDisabled={pending || overflow > 0} onClick={() => approveEdited(editing)} />
              <Button variant="ghost" label="Cancel edit" isDisabled={pending} onClick={cancelEdit} />
            </>
          ) : (
            <>
              <Button
                ref={saveTakesFocus}
                variant={lead ? "secondary" : "primary"}
                label="Save"
                isDisabled={pending || overflow > 0 || !dirty}
                isLoading={pending}
                onClick={save}
              />
              <Button variant="ghost" label="Discard changes" isDisabled={pending || sameDoc(draft, base)} onClick={() => setDraft(base)} />
            </>
          )}
          <Announce>{pending ? "Saving" : ""}</Announce>
        </RowActions>
        {failure?.from === "save" && <InlineAlert>{failure.text}</InlineAlert>}
      </VStack>
      <VStack as="section" gap={3} aria-labelledby="ws-memo-versions">
        <SectionTitle id="ws-memo-versions">Versions</SectionTitle>
        <MemoVersions
          versions={versions}
          currentVersion={memo.version}
          pending={pending}
          onRestore={restore}
          failure={failure?.from.startsWith("restore:") ? { version: Number(failure.from.slice(8)), text: failure.text } : null}
        />
      </VStack>
    </VStack>
  );
}
