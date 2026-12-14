"use client";

import { Text } from "@astryxdesign/core/Text";
import { saveApplicationPersonalization } from "@/app/actions/profileSettings";
import type { SectionAction } from "./SectionFormShell";
import type { ProfileRow } from "@/lib/types";
import { Field } from "./Field";
import { FormSection } from "./FormSection";
import { SectionFormShell } from "./SectionFormShell";

export function ApplicationPersonalizationForm({ profile, action = saveApplicationPersonalization }: { profile: ProfileRow; action?: SectionAction }) {
  return (
    <SectionFormShell action={action} submitLabel="Save writing preferences">
      <FormSection id="writing-defaults-heading" title="Writing defaults">
        <Text as="p" color="secondary">
          These defaults apply to every generated document. Per-job instructions layer on top.
        </Text>
        <Field
          id="resume_generation_instructions"
          name="resume_generation_instructions"
          label="Résumé writing preferences"
          description="Describe the voice, emphasis, and formatting you prefer for tailored résumés."
          rows={6}
          defaultValue={profile.resume_generation_instructions ?? ""}
        />
        <Field
          id="cover_letter_generation_instructions"
          name="cover_letter_generation_instructions"
          label="Cover letter writing preferences"
          description="Describe the tone, structure, and details you prefer in cover letters."
          rows={6}
          defaultValue={profile.cover_letter_generation_instructions ?? ""}
        />
      </FormSection>
    </SectionFormShell>
  );
}
