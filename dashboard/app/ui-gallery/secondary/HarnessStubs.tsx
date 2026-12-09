"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

/**
 * The stubs of the secondary-surfaces harness, and what they record. The page (page.tsx) is a SERVER component that
 * composes the admin and analytics pages exactly as the real pages do; only the leaves that need state or a stubbed
 * action are client components, and they take their stubs from here, never as function props from the server (a
 * function cannot cross that boundary, and a harness that is one big client component hides every such mistake).
 *
 * Each stub records its name and arguments into [data-testid=posted]. `fail` makes every stub refuse (or throw, for
 * those that return nothing); `slow` holds each 700ms so a test can act while one is in flight. Nothing here can
 * reach a real backend.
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
  return (
    <StubsContext.Provider value={stubs}>
      {children}
      <div hidden data-testid="posted">{JSON.stringify(posted)}</div>
    </StubsContext.Provider>
  );
}
