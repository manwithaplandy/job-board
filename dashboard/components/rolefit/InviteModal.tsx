"use client";

import { createContext, use, useEffect, useState } from "react";
import { Check, X } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Divider } from "@astryxdesign/core/Divider";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Layout, LayoutContent } from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { VStack } from "@astryxdesign/core/VStack";
import { CopyButton } from "@/components/admin/CopyButton";
import { Alert } from "@/components/ui/SystemStates";
import {
  generateInviteCodeAction,
  getInviteStatusAction,
  sendInvitesAction,
  type SendResult,
} from "@/app/actions/userInvites";

/** The invite dialog's three server actions. The workspaces harness (/ui-gallery/workspaces)
 * provides stubs, so a browser spec can drive the dialog without a signed-in user with a plan. */
export interface InviteActions {
  getInviteStatusAction: typeof getInviteStatusAction;
  sendInvitesAction: typeof sendInvitesAction;
  generateInviteCodeAction: typeof generateInviteCodeAction;
}
export const InviteActionsContext = createContext<InviteActions>({ getInviteStatusAction, sendInvitesAction, generateInviteCodeAction });

export interface InviteModalProps {
  open: boolean;
  onClose: () => void;
}

type Status =
  | { state: "loading" }
  | { state: "error"; error: string }
  | { state: "ready"; remaining: number; granted: number; emailConfigured: boolean };

// Mount gate: the dialog content mounts fresh on each open, so every useState initial
// value IS the per-open reset (no synchronous setState-in-effect and no cascading
// renders), and unmounting on close tears every listener down. Public API unchanged.
// The dialog is Astryx's: focus moves in on open and is held inside, Escape, the Close
// button and a press on the backdrop close it, focus returns to the opener (the account
// menu's trigger), and the page behind does not scroll.
export function InviteModal({ open, onClose }: InviteModalProps) {
  if (!open) return null;
  return <InviteModalContent onClose={onClose} />;
}

const RESULT_COLOR = { sent: "var(--color-text-success)", failed: "var(--color-text-error)", skipped: "var(--color-text-secondary)" } as const;

function InviteModalContent({ onClose }: { onClose: () => void }) {
  const { getInviteStatusAction, sendInvitesAction, generateInviteCodeAction } = use(InviteActionsContext);
  const [status, setStatus] = useState<Status>({ state: "loading" });
  const [emails, setEmails] = useState("");
  const [busy, setBusy] = useState<"send" | "generate" | null>(null);
  const [results, setResults] = useState<SendResult[] | null>(null);
  const [minted, setMinted] = useState<{ code: string; link: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // On mount (= each open): fetch the allowance.
  useEffect(() => {
    let cancelled = false;
    getInviteStatusAction().then((r) => {
      if (cancelled) return;
      setStatus(r.ok
        ? { state: "ready", remaining: r.remaining, granted: r.granted, emailConfigured: r.emailConfigured }
        : { state: "error", error: r.error });
    });
    return () => { cancelled = true; };
  }, [getInviteStatusAction]);

  const ready = status.state === "ready" ? status : null;
  const remaining = ready?.remaining ?? 0;
  const zero = ready !== null && remaining === 0;
  // Client-side count guard (spec: "Send disabled when … count > remaining"). The
  // action re-enforces via the atomic spend — this is UX, not the control.
  const addressCount = emails.split(/[\s,;]+/).filter(Boolean).length;
  const overRemaining = addressCount > remaining;

  const doSend = async () => {
    setBusy("send");
    setActionError(null);
    setResults(null);
    try {
      const r = await sendInvitesAction(emails);
      if (!r.ok) {
        setActionError(r.error);
      } else {
        setResults(r.results);
        setEmails("");
        if (ready) setStatus({ ...ready, remaining: r.remaining });
      }
    } catch {
      setActionError("Something went wrong. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  const doGenerate = async () => {
    setBusy("generate");
    setActionError(null);
    try {
      const r = await generateInviteCodeAction();
      if (!r.ok) {
        setActionError(r.error);
      } else {
        setMinted({ code: r.code, link: r.link });
        if (ready) setStatus({ ...ready, remaining: r.remaining });
      }
    } catch {
      setActionError("Something went wrong. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  const sendDisabled = zero || !ready?.emailConfigured || busy !== null || emails.trim() === "" || overRemaining;

  return (
    <Dialog isOpen onOpenChange={(next) => { if (!next) onClose(); }} width={440}>
      {/* Astryx's dialog layout: the header stays put and the content region scrolls. */}
      <Layout
        header={<DialogHeader title="Invite someone to Rolefit" onOpenChange={(next) => { if (!next) onClose(); }} />}
        content={<LayoutContent><VStack gap={4}>

        {status.state === "loading" && <Text color="secondary">Loading…</Text>}
        {status.state === "error" && <Alert tone="danger">{status.error}</Alert>}

        {ready && (
          <>
            <Text type="supporting" weight="semibold" color="secondary">
              {remaining} of {ready.granted} invites left
            </Text>
            {zero && <Text weight="semibold">You&apos;ve used all your invites.</Text>}

            <VStack gap={3}>
              <TextArea
                label="Email addresses"
                value={emails}
                onChange={setEmails}
                isDisabled={zero || !ready.emailConfigured || busy !== null}
                rows={3}
                placeholder="friend@example.com, colleague@example.com"
              />
              <HStack gap={3} vAlign="center" wrap="wrap">
                <Button
                  variant="primary"
                  label={busy === "send" ? "Sending…" : "Send invites"}
                  onClick={doSend}
                  isDisabled={sendDisabled}
                  width={`${"Send invites".length + 8}ch`}
                />
                <Text type="supporting" color={overRemaining ? undefined : "secondary"} className={overRemaining ? "invite-dialog__warn" : undefined}>
                  {overRemaining
                    ? `You can send ${remaining} more.`
                    : "Each address spends one invite; codes expire in 30 days."}
                </Text>
              </HStack>
              {!ready.emailConfigured && (
                <Text type="supporting" color="secondary">
                  Email sending isn&apos;t configured yet — generate a code below and share it yourself.
                </Text>
              )}
              {results && (
                <ul className="invite-dialog__results">
                  {results.map((r) => (
                    <li key={r.email}>
                      <HStack gap={2} vAlign="center" wrap="wrap">
                        <Text type="supporting" weight="semibold">{r.email}</Text>
                        <HStack gap={1} vAlign="center" style={{ color: RESULT_COLOR[r.status] }}>
                          {r.status === "sent" ? <Icon icon={Check} size="sm" /> : r.status === "failed" ? <Icon icon={X} size="sm" /> : <Text type="supporting" color="inherit">—</Text>}
                          <Text type="supporting" color="inherit">{r.detail}</Text>
                        </HStack>
                      </HStack>
                    </li>
                  ))}
                </ul>
              )}
            </VStack>

            <Divider />

            <VStack gap={3} hAlign="start">
              <Text type="supporting" weight="bold" color="secondary">Or share a code yourself</Text>
              <Button
                variant="secondary"
                label={busy === "generate" ? "Generating…" : "Generate code"}
                onClick={doGenerate}
                isDisabled={zero || busy !== null}
                width={`${"Generate code".length + 8}ch`}
              />
              {minted && (
                <VStack gap={2} className="invite-dialog__minted">
                  <HStack gap={3} vAlign="center">
                    <Text type="code" weight="bold">{minted.code}</Text>
                    <CopyButton text={minted.code} />
                  </HStack>
                  <HStack gap={3} vAlign="center">
                    <Text type="supporting" color="secondary" maxLines={1}>{minted.link}</Text>
                    <CopyButton text={minted.link} />
                  </HStack>
                  <Text type="supporting" color="secondary">Single-use · expires in 30 days</Text>
                </VStack>
              )}
            </VStack>
          </>
        )}

        {actionError && <Alert tone="danger">{actionError}</Alert>}
      </VStack></LayoutContent>}
      />
    </Dialog>
  );
}
