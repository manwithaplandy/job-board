import { Card } from "@astryxdesign/core/Card";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { PageHeader } from "@/components/ui/Navigation";
import type { ProfileReadiness } from "@/lib/profileReadiness";
import { ProfilePage } from "./ProfilePage";
import { SettingsSectionCard } from "./SettingsSectionCard";

interface ProfileHubProps {
  readiness: ProfileReadiness;
}

export function ProfileHub({ readiness }: ProfileHubProps) {
  return (
    <ProfilePage width="standard">
      <PageHeader
        title="Profile"
        description="Your profile controls job matching and prepares reusable application information."
      />
      <Card variant="muted">
        <HStack className="profile-readiness" role="status" aria-label="Profile readiness" justify="between" align="center" gap={4} wrap="wrap">
          <Text as="p" weight="bold">{readiness.overall}</Text>
          <Text as="p" color="secondary">{readiness.readyCount} of {readiness.totalCore} core sections ready</Text>
        </HStack>
      </Card>

      <div className="profile-grid">
        <SettingsSectionCard
          title="Job Preferences"
          status={readiness.jobPreferences.status}
          summary={readiness.jobPreferences.summary}
          explanation="Rolefit uses these preferences to find and prioritize matching jobs."
          href="/profile/job-preferences"
          actionLabel="Review preferences"
        />
        <SettingsSectionCard
          title="Résumé & Experience"
          status={readiness.resume.status}
          summary={readiness.resume.summary}
          explanation="Your résumé supports job matching and tailored application materials."
          href="/profile/resume"
          actionLabel="Review résumé"
        />
        <SettingsSectionCard
          title="Application Details"
          status={readiness.applicationDetails.status}
          summary={readiness.applicationDetails.summary}
          explanation="Saved details make application preparation faster and more consistent."
          href="/profile/application-details"
          actionLabel="Review details"
        />
        <SettingsSectionCard
          title="Application Personalization"
          status={readiness.personalization.status}
          summary={readiness.personalization.summary}
          explanation="Writing preferences guide generated résumés and cover letters."
          href="/profile/application-personalization"
          actionLabel="Review personalization"
        />
      </div>

      <HStack as="nav" aria-label="Secondary settings" gap={4} wrap="wrap">
        <Link href="/profile/account#appearance" isStandalone>Appearance</Link>
        <Link href="/billing" isStandalone>Plan &amp; billing</Link>
        <Link href="/profile/advanced" isStandalone>Advanced AI settings</Link>
        <Link href="/profile/account" isStandalone>Account</Link>
      </HStack>
    </ProfilePage>
  );
}
