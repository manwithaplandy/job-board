import { ProfileFormsHarness, type ProfileFormName } from "@/components/profile/ProfileFormsHarness";

const FORMS: readonly string[] = ["onboarding", "hub", "account", "resume", "billing", "details", "personalization", "job", "filters", "advanced"];

export default async function ProfileFormsPage({ searchParams }: { searchParams: Promise<{ form?: string; slow?: string; fail?: string }> }) {
  const { form = "details", slow, fail } = await searchParams;
  return <ProfileFormsHarness form={FORMS.includes(form) ? (form as ProfileFormName) : "details"} slow={slow === "1"} fail={fail === "1"} />;
}
