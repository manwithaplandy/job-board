"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { InviteActionsContext, type InviteActions } from "@/components/rolefit/InviteModal";

/**
 * The stubs of the secondary-surfaces harness, and what they record. The page (page.tsx) is a SERVER component that
 * composes the admin and analytics pages exactly as the real pages do; only the leaves that need state or a stubbed
 * action are client components, and they take their stubs from here, never as function props from the server (a
 * function cannot cross that boundary, and a harness that is one big client component hides every such mistake).
 *
 * Each stub records its name and arguments into [data-testid=posted]. `fail` makes every stub refuse (or throw, for
 * those that return nothing); `slow` holds each 700ms so a test can act while one is in flight. The account menu's
 * Invite dialog talks to stand-ins too. Nothing here can reach a real backend.
 */
type Posted = { name: string; args: unknown[] };
type Stubs = {
  /** An action that returns { ok } (or the error text). */
  result: (name: string) => (input: unknown) => Promise<{ ok: true } | { ok: false; error: string }>;
  createInvite: (input: unknown) => Promise<{ ok: true; code: string } | { ok: false; error: string }>;
  launch: (input: unknown) => Promise<{ ok: boolean; error?: string }>;
  /** Records the call, then throws under `fail`. */
  record: (name: string, args: unknown[]) => Promise<void>;
  fail: boolean;
};

const StubsContext = createContext<Stubs | null>(null);

export function useStubs(): Stubs {
  const stubs = useContext(StubsContext);
  if (!stubs) throw new Error("useStubs outside a HarnessStubs");
  return stubs;
}

export function HarnessStubs({ fail, slow, children }: { fail: boolean; slow: boolean; children: ReactNode }) {
  const [posted, setPosted] = useState<Posted[]>([]);
  const record = useCallback(async (name: string, args: unknown[]) => {
    setPosted((all) => [...all, { name, args }]);
    if (slow) await new Promise((done) => setTimeout(done, 700));
    if (fail) throw new Error(`${name} failed`);
  }, [fail, slow]);
  const stubs = useMemo<Stubs>(() => {
    const note = async (name: string, args: unknown[]) => {
      setPosted((all) => [...all, { name, args }]);
      if (slow) await new Promise((done) => setTimeout(done, 700));
    };
    return {
      fail,
      record,
      result: (name) => async (input) => {
        await note(name, [input]);
        return fail ? { ok: false as const, error: `${name} was refused.` } : { ok: true as const };
      },
      createInvite: async (input) => {
        await note("createInvite", [input]);
        return fail ? { ok: false as const, error: "createInvite was refused." } : { ok: true as const, code: "RF-HARN-0001" };
      },
      launch: async (input) => {
        await note("launchClassificationJob", [input]);
        return fail ? { ok: false, error: "launchClassificationJob was refused." } : { ok: true };
      },
    };
  }, [fail, slow, record]);
  // The header's account menu opens the Invite dialog, which reads the invite status and can send invites or make
  // a code: three server actions in the app. Here they answer for a user with a plan (3 of 5 invites left) and
  // record what was sent.
  const invites = useMemo<InviteActions>(() => {
    const note = (name: string, args: unknown[]) => setPosted((all) => [...all, { name, args }]);
    return {
      getInviteStatusAction: async () => ({ ok: true, remaining: 3, granted: 5, emailConfigured: true }),
      sendInvitesAction: async (emails: string) => {
        note("sendInvites", [emails]);
        const list = emails.split(/[\s,;]+/).filter(Boolean);
        return { ok: true, remaining: 3 - list.length, results: list.map((email) => ({ email, status: "sent" as const, detail: "invite sent" })) };
      },
      generateInviteCodeAction: async () => {
        note("generateInviteCode", []);
        return { ok: true, code: "RF-TEST-0001", link: "https://rolefit.app/signup?code=RF-TEST-0001", remaining: 2 };
      },
    };
  }, []);
  return (
    <StubsContext.Provider value={stubs}>
      <InviteActionsContext value={invites}>{children}</InviteActionsContext>
      <div hidden data-testid="posted">{JSON.stringify(posted)}</div>
    </StubsContext.Provider>
  );
}
