import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/queries";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { TextField } from "@/components/ui/FormControls";
import { Alert, EntryShell } from "@/components/ui/SystemStates";
import { safeAuthMessage } from "@/lib/safeError";
import { SupportLink, supportEmail } from "@/components/SupportLink";

export const dynamic = "force-dynamic";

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

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; deleted?: string }>;
}) {
  const { error, deleted } = await searchParams;
  return (
    <EntryShell
      title="Sign in"
      footer={<><a href="/terms">Terms</a>{" · "}<a href="/privacy">Privacy</a>{supportEmail() && <>{" · "}<SupportLink label="Support" /></>}</>}
    >
        {deleted && (
          <Alert tone="success">
            Your account and data have been permanently deleted.
          </Alert>
        )}
        <form action={signIn} className="rf-entry-form">
          <TextField label="Email" name="email" type="email" autoComplete="email" required placeholder="you@example.com" />
          <TextField label="Password" name="password" type="password" autoComplete="current-password" required placeholder="••••••••" />
          {error && <Alert tone="danger">{error}</Alert>}
          <SubmitButton pendingLabel="Signing in…">Sign in</SubmitButton>
        </form>
        <div className="rf-entry-links">
          <a href="/signup" className="rf-entry-link rf-focusable">Create account</a>
          <a href="/reset-password" className="rf-entry-link rf-focusable">Forgot password?</a>
        </div>
    </EntryShell>
  );
}
