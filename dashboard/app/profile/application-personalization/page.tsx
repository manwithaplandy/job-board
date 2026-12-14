import type { Metadata } from "next";
import { VStack } from "@astryxdesign/core/VStack";
import { redirect } from "next/navigation";
import { ApplicationPersonalizationForm } from "@/components/profile/ApplicationPersonalizationForm";
import { ProfilePage } from "@/components/profile/ProfilePage";
import { BackLink, PageHeader } from "@/components/ui/Navigation";
import { requireUserId } from "@/lib/auth";
import { getProfile } from "@/lib/queries";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Application Personalization · Rolefit" };

export default async function ApplicationPersonalizationPage() {
  const userId = await requireUserId();
  const profile = await getProfile(userId);
  if (!profile) redirect("/onboarding");

  return (
    <ProfilePage width="form">
      <VStack gap={4} align="start">
        <BackLink href="/profile">Back to profile</BackLink>
        <PageHeader title="Application Personalization" description="Set reusable writing preferences for your tailored application materials." />
      </VStack>
      <ApplicationPersonalizationForm profile={profile} />
    </ProfilePage>
  );
}
