import type { Metadata } from "next";
import { VStack } from "@astryxdesign/core/VStack";
import { redirect } from "next/navigation";
import { CompanyFiltersForm } from "@/components/profile/CompanyFiltersForm";
import { JobPreferencesForm } from "@/components/profile/JobPreferencesForm";
import { ProfilePage } from "@/components/profile/ProfilePage";
import { BackLink, PageHeader } from "@/components/ui/Navigation";
import { requireUserId } from "@/lib/auth";
import { cachedWithFallback } from "@/lib/cachedWithFallback";
import { getDistinctLocations, getProfile } from "@/lib/queries";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Job Preferences · Rolefit" };

// Open-job locations are global catalog data (not per-user), so share one 10-minute cache
// entry across all viewers instead of keying by userId.
function readDistinctLocations(userId: string) {
  return cachedWithFallback(
    () => getDistinctLocations(userId),
    ["catalog-distinct-locations"],
    { revalidate: 600, tags: ["catalog-distinct-locations"] },
  )();
}

export default async function JobPreferencesPage() {
  const userId = await requireUserId();
  const [profile, locations] = await Promise.all([
    getProfile(userId),
    readDistinctLocations(userId),
  ]);
  if (!profile) redirect("/onboarding");

  return (
    <ProfilePage width="form">
      <VStack gap={4} align="start">
        <BackLink href="/profile">Back to profile</BackLink>
        <PageHeader title="Job Preferences" description="Choose where to search and describe what Rolefit should prioritize or avoid." />
      </VStack>
      <JobPreferencesForm profile={profile} locations={locations} />
      <CompanyFiltersForm profile={profile} />
    </ProfilePage>
  );
}
