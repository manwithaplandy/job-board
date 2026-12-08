import type { Metadata } from "next";
import { VStack } from "@astryxdesign/core/VStack";
import { redirect } from "next/navigation";
import { AdvancedAiForm } from "@/components/profile/AdvancedAiForm";
import { ProfilePage } from "@/components/profile/ProfilePage";
import { BackLink, PageHeader } from "@/components/ui/Navigation";
import { getUserClaims, requireUserId } from "@/lib/auth";
import { getStructuredModels } from "@/lib/openrouter";
import { getProfile } from "@/lib/queries";
import { getViewerPlan } from "@/lib/subscriptions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Advanced AI Settings · Rolefit" };

export default async function AdvancedPage() {
  const userId = await requireUserId();
  const claims = await getUserClaims();
  const [profile, models, plan] = await Promise.all([
    getProfile(userId),
    getStructuredModels(),
    getViewerPlan(userId, claims?.email ?? null),
  ]);
  if (!profile) redirect("/onboarding");

  return (
    <ProfilePage width="form">
      <VStack gap={4} align="start">
        <BackLink href="/profile">Back to profile</BackLink>
        <PageHeader title="Advanced AI Settings" description="Choose the technical settings Rolefit uses for review and document generation." />
      </VStack>
      <AdvancedAiForm profile={profile} models={models} isPro={plan === "pro"} />
    </ProfilePage>
  );
}
