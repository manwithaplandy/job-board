"use client";

import { Suspense, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { TextField } from "@/components/ui/FormControls";
import { Alert } from "@/components/ui/SystemStates";

function QueryParamAlert({ param, tone, text }: { param: string; tone: "success" | "danger"; text?: string }) {
  const value = useSearchParams().get(param);
  if (!value) return null;
  return <Alert tone={tone}>{text ?? value}</Alert>;
}

function QueryPresenceGateInner({ param, children }: { param: string; children: ReactNode }) {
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
