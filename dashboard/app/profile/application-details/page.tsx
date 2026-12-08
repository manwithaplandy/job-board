import type { Metadata } from "next";
import { VStack } from "@astryxdesign/core/VStack";
import { redirect } from "next/navigation";
import { ApplicationDetailsForm } from "@/components/profile/ApplicationDetailsForm";
import { ProfilePage } from "@/components/profile/ProfilePage";
import { BackLink, PageHeader } from "@/components/ui/Navigation";
import { requireUserId } from "@/lib/auth";
import { getProfile } from "@/lib/queries";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Application Details · Rolefit" };

export default async function ApplicationDetailsPage() {
  const userId = await requireUserId();
  const profile = await getProfile(userId);
  if (!profile) redirect("/onboarding");

  return (
    <ProfilePage width="form">
      <VStack gap={4} align="start">
        <BackLink href="/profile">Back to profile</BackLink>
        <PageHeader title="Application Details" description="Keep the contact details and common answers used in your applications up to date." />
      </VStack>
      <ApplicationDetailsForm profile={profile} />
    </ProfilePage>
  );
}
