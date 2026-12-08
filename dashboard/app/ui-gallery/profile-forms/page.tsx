import { ProfileFormsHarness, type ProfileFormName } from "@/components/profile/ProfileFormsHarness";

const FORMS: readonly string[] = ["hub", "details", "personalization", "job", "filters", "advanced"];

export default async function ProfileFormsPage({ searchParams }: { searchParams: Promise<{ form?: string; slow?: string }> }) {
  const { form = "details", slow } = await searchParams;
  return <ProfileFormsHarness form={FORMS.includes(form) ? (form as ProfileFormName) : "details"} slow={slow === "1"} />;
}
