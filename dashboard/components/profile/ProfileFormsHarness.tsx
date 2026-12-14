"use client";

import { useState } from "react";
import { OnboardingForm } from "@/components/OnboardingForm";
import { onboardingShell } from "@/components/onboardingShell";
import { EntryShell } from "@/components/ui/SystemStates";
import { hasErrors, validateOnboarding } from "@/lib/onboarding";
import { parsePreferredLocations } from "@/lib/preferredLocations";
import { useGalleryAnswers, useResumeExtractStandIn } from "@/app/ui-gallery/GallerySeal";
import { EMPTY_EXCLUSIONS } from "@/lib/rolefit/companyExclusions";
import type { ORModel } from "@/lib/openrouter";
import type { ProfileRow } from "@/lib/types";
import type { SectionSaveState } from "@/lib/profileSettingsState";
import { AdvancedAiForm } from "./AdvancedAiForm";
import { ApplicationDetailsForm } from "./ApplicationDetailsForm";
import { ApplicationPersonalizationForm } from "./ApplicationPersonalizationForm";
import { CompanyFiltersForm } from "./CompanyFiltersForm";
import { ProfileHub } from "./ProfileHub";
import { AccountSettings } from "./AccountSettings";
import { ResumeSettingsForm } from "./ResumeSettingsForm";
import { BillingOverview } from "@/components/billing/BillingOverview";
import type { DeleteAccountState } from "@/app/actions/account";
import { ENTITLEMENTS, PLAN_PRICE_USD } from "@/lib/entitlements";
import { JobPreferencesForm } from "./JobPreferencesForm";
import "./profile-layout.css";

// The production settings forms with fixed data and a stubbed save action that writes what it
// received into the page, for tests/theme/profile-forms.spec.ts (a browser spec: a first edit
// thrown away by the shell's dirty tracking is invisible to jsdom).
export type ProfileFormName = "onboarding" | "hub" | "account" | "resume" | "billing" | "details" | "personalization" | "job" | "filters" | "advanced";

const profile = {
  user_id: "u", resume_text: "Experienced engineer", resume_file_path: null, instructions: "", model_stage1: null,
  model_stage2: "anthropic/claude-haiku-4.5", preferred_locations: ["London"], model_resume: null,
  company_instructions: "Prefer developer tools", company_profile_version: null, model_company: null, board_filters: null,
  company_exclusions: { ...EMPTY_EXCLUSIONS, industries: ["fintech_finance"], countries: ["IN"] },
  full_name: "Ada Lovelace", email: "ada@example.com", phone: "+44 20 7946 0958", links: { github: "https://github.com/ada" },
  location: "London", work_authorized: true, needs_sponsorship: null,
  eeo_gender: null, eeo_race: null, eeo_veteran: null, eeo_disability: null,
  screening_answers: { notice_period: "Two weeks" }, model_cover: null, reasoning_effort_resume: "low", reasoning_effort_cover: null,
  resume_generation_instructions: "Keep it concise", cover_letter_generation_instructions: "Warm and direct",
  profile_version: "v", updated_at: "2026-07-10T12:00:00.000Z",
} as unknown as ProfileRow;

const models: ORModel[] = [
  { id: "anthropic/claude-haiku-4.5", name: "Claude Haiku 4.5", pricing: { prompt: "", completion: "" } },
  { id: "deepseek/deepseek-v4-flash", name: "DeepSeek V4 Flash", pricing: { prompt: "", completion: "" } },
  { id: "openai/gpt-5.5", name: "GPT-5.5", pricing: { prompt: "", completion: "" } },
];

/** `slow` holds each save for 700ms, so a test can act while one is in flight; `fail` makes every stubbed save fail. */
export function ProfileFormsHarness({ form, slow = false, fail = false }: { form: ProfileFormName; slow?: boolean; fail?: boolean }) {
  const [posted, setPosted] = useState<Array<Record<string, string[]>>>([]);
  const action = async (_previous: SectionSaveState, data: FormData): Promise<SectionSaveState> => {
    if (slow) await new Promise((done) => setTimeout(done, 700));
    const entries: Record<string, string[]> = {};
    for (const [key, value] of data.entries()) (entries[key] ??= []).push(typeof value === "string" ? value : value.name);
    setPosted((all) => [...all, entries]);
    if (fail) return { status: "error", message: "Changes were not saved. Please try again.", fieldErrors: {} };
    return { status: "success", savedAt: "2026-07-10T12:00:00Z" };
  };
  // The billing buttons post to the Stripe routes themselves and follow the URL that comes back. Here the two
  // routes are answered in the browser: the "Stripe page" is this page again (nothing is asked of Stripe), or the
  // routes' refusal with `fail`. Each call is recorded first, and `slow` holds the answer like a save's.
  useGalleryAnswers(({ url, method, body }) => {
    if (method !== "POST" || (url.pathname !== "/api/stripe/checkout" && url.pathname !== "/api/stripe/portal")) return null;
    const went = url.pathname.slice("/api/stripe/".length);
    setPosted((all) => [...all, { stripe: [went, typeof body === "string" ? body : ""] }]);
    return (async () => {
      if (slow) await new Promise((done) => setTimeout(done, 700));
      if (fail) return Response.json({ error: "Billing is not available right now. Please try again." }, { status: 500 });
      return Response.json({ url: `/ui-gallery/profile-forms?form=billing&went=${went}` });
    })();
  });
  // The résumé form's file field posts the chosen file to the extract route itself. Answered in the browser too:
  // what was sent is recorded (the form field, then the file's name, type and size) and fixed text comes back.
  useResumeExtractStandIn((fields) => setPosted((all) => [...all, { extract: fields.flat() }]), fail);
  // The account deletion stub records what it received and never deletes anything.
  const deleteAction = async (_previous: DeleteAccountState, data: FormData): Promise<DeleteAccountState> => {
    if (slow) await new Promise((done) => setTimeout(done, 700));
    setPosted((all) => [...all, { confirm: [String(data.get("confirm"))] }]);
    return fail ? { error: "Type DELETE (or your email) to confirm." } : null;
  };
  // An existing account cannot see this form without losing its profile. Use the same
  // validation as the real action, but only record the submitted fields in this tab.
  if (form === "onboarding") {
    return (
      <EntryShell {...onboardingShell}>
        <OnboardingForm
          locationOptions={[{ location: "London", count: 4 }, { location: "Remote", count: 2 }]}
          action={async (_, data) => {
            await action({ status: "idle" }, data);
            if (fail) return { errors: { form: "Changes were not saved. Please try again." } };
            const errors = validateOnboarding({
              invited: true, hasProfile: false,
              resumeText: String(data.get("resume_text") ?? ""),
              preferredLocations: parsePreferredLocations(String(data.get("preferred_locations") ?? "")),
            });
            return hasErrors(errors) ? { errors } : null;
          }}
        />
        <output hidden data-testid="posted">{JSON.stringify(posted)}</output>
      </EntryShell>
    );
  }
  return (
    <div className="profile-page">
      {form === "hub" && <ProfileHub readiness={{
        readyCount: 2, totalCore: 3, overall: "Finish setting up your profile",
        jobPreferences: { status: "Ready", summary: "2 locations" }, resume: { status: "Ready", summary: "Résumé updated" },
        applicationDetails: { status: "Needs attention", summary: "Name needed" }, personalization: { status: "Optional", summary: "Added" },
      }} />}
      {form === "account" && <AccountSettings
        deleteAction={deleteAction}
        exportHref={`data:application/json,${encodeURIComponent(JSON.stringify({ sample: true, profile: { name: "Ada Lovelace" } }))}`}
      />}
      {form === "resume" && <ResumeSettingsForm profile={profile} action={action} />}
      {form === "billing" && (
        <BillingOverview
          plan="standard"
          tierConfig={{ entitlements: ENTITLEMENTS, prices: PLAN_PRICE_USD }}
          sub={{ user_id: "u", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1", plan: "standard", status: "active", current_period_end: new Date("2026-08-01T00:00:00Z"), cancel_at_period_end: false }}
        />
      )}
      {form === "details" && <ApplicationDetailsForm profile={profile} action={action} />}
      {form === "personalization" && <ApplicationPersonalizationForm profile={profile} action={action} />}
      {form === "job" && <JobPreferencesForm profile={profile} locations={[{ location: "London", count: 4 }, { location: "Paris", count: 2 }, { location: "Berlin", count: 1 }]} action={action} />}
      {form === "filters" && <CompanyFiltersForm profile={profile} action={action} />}
      {form === "advanced" && <AdvancedAiForm profile={profile} models={models} isPro action={action} />}
      <pre data-testid="posted" aria-label="What the save action received">{JSON.stringify(posted)}</pre>
    </div>
  );
}
