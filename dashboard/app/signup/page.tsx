import { SubmitButton } from "@/components/ui/SubmitButton";
import { TextField } from "@/components/ui/FormFields";
import { Alert, EntryFooterLinks, EntryShell } from "@/components/ui/SystemStates";
import { EntryErrorAlert, SentQuerySwitch, SignupInviteCodeField } from "@/components/auth/AuthEntryQueryState";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { signUp } from "@/app/actions/signup";

export default function SignupPage() {
  return (
    <SentQuerySwitch
      sentView={
        <EntryShell title="Check your email">
          <Alert tone="success">
            We sent a confirmation link to your inbox. Click it to verify your
            account and finish setting up your board.
          </Alert>
          <Link href="/login" isStandalone weight="semibold">Back to sign in</Link>
        </EntryShell>
      }
    >
      <EntryShell title="Create account" footer={<EntryFooterLinks />}>
          <form action={signUp}>
            <VStack gap={4}>
                <TextField label="Email" name="email" type="email" autoComplete="email" required placeholder="you@example.com" />
                <TextField label="Password" name="password" type="password" autoComplete="new-password" required minLength={8} placeholder="••••••••" />
                <SignupInviteCodeField />
              <EntryErrorAlert />
              <Text as="p" data-consent="" type="supporting">
                By creating an account you agree to the{" "}
                <Link href="/terms" type="supporting">Terms of Service</Link> and{" "}
                <Link href="/privacy" type="supporting">Privacy Policy</Link>.
              </Text>
              <SubmitButton pendingLabel="Creating account…" isFullWidth>Create account</SubmitButton>
            </VStack>
          </form>
          <Text as="p" data-consent="" type="supporting" justify="center">
            Already have an account?{" "}
            <Link href="/login" type="supporting">Sign in</Link>
          </Text>
      </EntryShell>
    </SentQuerySwitch>
  );
}
