import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/queries";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { TextField } from "@/components/ui/FormFields";
import { Alert, EntryFooterLinks, EntryShell } from "@/components/ui/SystemStates";
import { EntryErrorAlert, QueryPresenceGate } from "@/components/auth/AuthEntryQueryState";
import { safeAuthMessage } from "@/lib/safeError";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { VStack } from "@astryxdesign/core/VStack";

async function signIn(formData: FormData) {
  "use server";
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) redirect(`/login?error=${encodeURIComponent(safeAuthMessage("login", error))}`);

  // Choose the final destination here. Sending a profile-less account through
  // the home page first waits for its reads before the onboarding redirect,
  // delaying the client URL transition while Next streams the next route.
  const profile = await getProfile(data.user.id);
  if (!profile) redirect("/onboarding");
  redirect("/");
}

export default function LoginPage() {
  return (
    <EntryShell title="Sign in" footer={<EntryFooterLinks />}>
        <QueryPresenceGate param="deleted">
          <Alert tone="success">
            Your account and data have been permanently deleted.
          </Alert>
        </QueryPresenceGate>
        <form action={signIn}>
          <VStack gap={4}>
              <TextField label="Email" name="email" type="email" autoComplete="email" required placeholder="you@example.com" />
              <TextField label="Password" name="password" type="password" autoComplete="current-password" required placeholder="••••••••" />
            <EntryErrorAlert />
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
