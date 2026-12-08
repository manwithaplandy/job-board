import type { Metadata } from "next";
import { VStack } from "@astryxdesign/core/VStack";
import { AccountSettings } from "@/components/profile/AccountSettings";
import { ProfilePage } from "@/components/profile/ProfilePage";
import { BackLink, PageHeader } from "@/components/ui/Navigation";

export const metadata: Metadata = { title: "Account & App · Rolefit" };

export default function AccountPage() {
  return (
    <ProfilePage width="form">
      <VStack gap={4} align="start">
        <BackLink href="/profile">Back to profile</BackLink>
        <PageHeader title="Account & App" description="Manage your subscription, device appearance, and account data." />
      </VStack>
      <AccountSettings />
    </ProfilePage>
  );
}
