import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { getProfile, saveBoardFilters } from "@/lib/queries";
import { parseBoardFilters } from "@/lib/rolefit/boardFilters";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { TextField } from "@/components/ui/FormFields";
import { Alert, EntryFooterLinks, EntryShell } from "@/components/ui/SystemStates";
import { safeAuthMessage } from "@/lib/safeError";
import { FormLayout } from "@astryxdesign/core/FormLayout";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { VStack } from "@astryxdesign/core/VStack";

export const dynamic = "force-dynamic";

async function signIn(formData: FormData) {
  "use server";
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) redirect(`/login?error=${encodeURIComponent(safeAuthMessage("login", error))}`);

  // Adopt anonymous cookie filters into the account (best-effort, UPDATE-only).
  const store = await cookies();
  const raw = store.get("board_filters")?.value;
  if (raw && data.user) {
    try {
      await saveBoardFilters(data.user.id, parseBoardFilters(raw));
    } catch (e) {
      console.error("filter adoption failed", e);
    }
    store.delete("board_filters");
  }

  // Choose the final destination here. Sending a profile-less account through
  // the board first waits for its six queries before the onboarding redirect,
  // delaying the client URL transition while Next streams the next route.
  const profile = await getProfile(data.user.id);
  if (!profile) redirect("/onboarding");
  redirect("/");
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; deleted?: string }>;
}) {
  const { error, deleted } = await searchParams;
  return (
    <EntryShell title="Sign in" footer={<EntryFooterLinks />}>
        {deleted && (
          <Alert tone="success">
            Your account and data have been permanently deleted.
          </Alert>
        )}
        <form action={signIn}>
          <VStack gap={4}>
            <FormLayout defaultOptionality="required">
              <TextField label="Email" name="email" type="email" autoComplete="email" required placeholder="you@example.com" />
              <TextField label="Password" name="password" type="password" autoComplete="current-password" required placeholder="••••••••" />
            </FormLayout>
            {error && <Alert tone="danger">{error}</Alert>}
            <SubmitButton pendingLabel="Signing in…" isFullWidth>Sign in</SubmitButton>
          </VStack>
        </form>
        <HStack justify="between" align="center" gap={3} wrap="wrap">
          <Link href="/signup" isStandalone weight="semibold">Create account</Link>
          <Link href="/reset-password" isStandalone weight="semibold">Forgot password?</Link>
        </HStack>
    </EntryShell>
  );
}
