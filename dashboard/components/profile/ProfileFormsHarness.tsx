"use client";

import { useState } from "react";
import { EMPTY_EXCLUSIONS } from "@/lib/rolefit/companyExclusions";
import type { ORModel } from "@/lib/openrouter";
import type { ProfileRow } from "@/lib/types";
import type { SectionSaveState } from "@/lib/profileSettingsState";
import { AdvancedAiForm } from "./AdvancedAiForm";
import { ApplicationDetailsForm } from "./ApplicationDetailsForm";
import { ApplicationPersonalizationForm } from "./ApplicationPersonalizationForm";
import { CompanyFiltersForm } from "./CompanyFiltersForm";
import { ProfileHub } from "./ProfileHub";
import { JobPreferencesForm } from "./JobPreferencesForm";
import "./profile-layout.css";

// The production settings forms with fixed data and a stubbed save action that writes what it
// received into the page, for tests/theme/profile-forms.spec.ts (a browser spec: a first edit
// thrown away by the shell's dirty tracking is invisible to jsdom).
export type ProfileFormName = "hub" | "details" | "personalization" | "job" | "filters" | "advanced";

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

/** `slow` holds each save for 700ms, so a test can act while one is in flight. */
export function ProfileFormsHarness({ form, slow = false }: { form: ProfileFormName; slow?: boolean }) {
  const [posted, setPosted] = useState<Array<Record<string, string[]>>>([]);
  const action = async (_previous: SectionSaveState, data: FormData): Promise<SectionSaveState> => {
    if (slow) await new Promise((done) => setTimeout(done, 700));
    const entries: Record<string, string[]> = {};
    for (const [key, value] of data.entries()) (entries[key] ??= []).push(typeof value === "string" ? value : value.name);
    setPosted((all) => [...all, entries]);
    return { status: "success", savedAt: "2026-07-10T12:00:00Z" };
  };
  return (
    <div className="profile-page">
      {form === "hub" && <ProfileHub readiness={{
        readyCount: 2, totalCore: 3, overall: "Finish setting up your profile",
        jobPreferences: { status: "Ready", summary: "2 locations" }, resume: { status: "Ready", summary: "Résumé updated" },
        applicationDetails: { status: "Needs attention", summary: "Name needed" }, personalization: { status: "Optional", summary: "Added" },
      }} />}
      {form === "details" && <ApplicationDetailsForm profile={profile} action={action} />}
      {form === "personalization" && <ApplicationPersonalizationForm profile={profile} action={action} />}
      {form === "job" && <JobPreferencesForm profile={profile} locations={[{ location: "London", count: 4 }, { location: "Paris", count: 2 }, { location: "Berlin", count: 1 }]} action={action} />}
      {form === "filters" && <CompanyFiltersForm profile={profile} action={action} />}
      {form === "advanced" && <AdvancedAiForm profile={profile} models={models} isPro action={action} />}
      <pre data-testid="posted" aria-label="What the save action received">{JSON.stringify(posted)}</pre>
    </div>
  );
}
