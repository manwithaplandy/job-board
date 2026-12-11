"use client";

import { Suspense, useLayoutEffect, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { showEntryQueryPage } from "@/lib/entryQuery";
import { TextField } from "@/components/ui/FormFields";
import { Alert } from "@/components/ui/SystemStates";

/**
 * Each component below that reads the query calls this: once it is on the page, the page is drawn for its query and
 * may be painted (lib/entryQuery.ts hides an entry page whose query changes it until then). A layout effect, not a
 * passive one: the mark comes off in the commit that draws the content, so no frame is painted between the two.
 */
function useEntryQueryDrawn() {
  useLayoutEffect(showEntryQueryPage, []);
}

function QueryParamAlert({ param, tone, text }: { param: string; tone: "success" | "danger"; text?: string }) {
  const value = useSearchParams().get(param);
  useEntryQueryDrawn();
  if (!value) return null;
  return <Alert tone={tone}>{text ?? value}</Alert>;
}

function QueryPresenceGateInner({ param, children }: { param: string; children: ReactNode }) {
  useEntryQueryDrawn();
  return useSearchParams().get(param) ? <>{children}</> : null;
}

/** Shows `children` only when `?param=` is present without forcing the page dynamic. */
export function QueryPresenceGate({ param, children }: { param: string; children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <QueryPresenceGateInner param={param}>{children}</QueryPresenceGateInner>
    </Suspense>
  );
}

export function EntryErrorAlert() {
  return (
    <Suspense fallback={null}>
      <QueryParamAlert param="error" tone="danger" />
    </Suspense>
  );
}

function InviteCodeInput() {
  const code = useSearchParams().get("code") ?? "";
  useEntryQueryDrawn();
  return (
    <TextField
      key={code}
      label="Invite code"
      name="invite_code"
      required
      defaultValue={code}
      placeholder="Your invite code"
      description="Rolefit is in invite-only beta — an invite code is required."
    />
  );
}

/** Invite-code field pre-filled from `/signup?code=` on the client so `/signup` stays static. */
export function SignupInviteCodeField() {
  return (
    <Suspense
      fallback={
        <TextField
          label="Invite code"
          name="invite_code"
          required
          defaultValue=""
          placeholder="Your invite code"
          description="Rolefit is in invite-only beta — an invite code is required."
        />
      }
    >
      <InviteCodeInput />
    </Suspense>
  );
}

function SentSwitchInner({ sentView, children }: { sentView: ReactNode; children: ReactNode }) {
  const sent = useSearchParams().get("sent");
  useEntryQueryDrawn();
  return sent ? <>{sentView}</> : <>{children}</>;
}

/** Swaps in the `?sent=` confirmation view client-side so the default form renders statically. */
export function SentQuerySwitch({ sentView, children }: { sentView: ReactNode; children: ReactNode }) {
  return (
    <Suspense fallback={children}>
      <SentSwitchInner sentView={sentView}>{children}</SentSwitchInner>
    </Suspense>
  );
}
