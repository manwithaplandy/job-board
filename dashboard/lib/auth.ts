import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

// Per-request memoized JWT claim verification. Multiple server components in the same
// render (layout, page, SlimHeader, actions) share one cookies() + createClient() +
// WebCrypto ES256 getClaims() call instead of verifying the token 2-3 times per request.
const readUserClaims = cache(async (): Promise<{ id: string; email: string | null } | null> => {
  const supabase = await createClient();
  // getClaims() verifies the JWT locally (no GoTrue round-trip on warm
  // instances); the user id is the `sub` claim. See lib/supabase/middleware.ts
  // for the full rationale and tradeoff.
  const { data } = await supabase.auth.getClaims();
  const sub = data?.claims?.sub as string | undefined;
  if (!sub) return null;
  return { id: sub, email: (data?.claims?.email as string | undefined) ?? null };
});

export async function getUserId(): Promise<string | null> {
  return (await readUserClaims())?.id ?? null;
}

export async function requireUserId(): Promise<string> {
  const userId = await getUserId();
  if (!userId) redirect("/login");
  return userId;
}

// The viewer's id AND email from the locally-verified JWT claims, in one call.
// email is needed to check invite_redemptions (the server-side "invited" marker).
export async function getUserClaims(): Promise<{ id: string; email: string | null } | null> {
  return readUserClaims();
}
