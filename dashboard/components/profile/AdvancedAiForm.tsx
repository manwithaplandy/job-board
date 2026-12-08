"use client";

import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { saveAdvancedAiSettings } from "@/app/actions/profileSettings";
import type { SectionAction } from "./SectionFormShell";
import { ModelPicker } from "@/components/ModelPicker";
import { ReasoningEffortSelect } from "@/components/ReasoningEffortSelect";
import { CURATED_MODELS, DEFAULT_MODEL_ID, type ORModel } from "@/lib/openrouter";
import { DEFAULT_COVER_MODEL } from "@/lib/rolefit/coverLetterClient";
import { DEFAULT_RESUME_MODEL } from "@/lib/rolefit/resumeClient";
import type { ProfileRow } from "@/lib/types";
import { FormSection } from "./FormSection";
import { SectionFormShell, useSectionField } from "./SectionFormShell";

function ModelField(props: React.ComponentProps<typeof ModelPicker>) {
  const id = `model-picker-${props.name}`;
  const { error } = useSectionField(props.name, id);
  return <ModelPicker {...props} id={id} error={error} />;
}

export function AdvancedAiForm({
  profile,
  models,
  isPro, action = saveAdvancedAiSettings }: {
  profile: ProfileRow;
  models: ORModel[];
  isPro: boolean; action?: SectionAction }) {
  return (
    <SectionFormShell action={action} submitLabel="Save AI settings">
      <FormSection id="review-models-heading" title="Job review">
        <VStack gap={1}>
          <Text as="p" weight="bold">Stage 1 — title and company check</Text>
          <Text as="p" color="secondary">Always uses the Rolefit default</Text>
        </VStack>
        <ModelField
          label="Stage 2 — full-description review model"
          name="model_stage2"
          models={models}
          curated={CURATED_MODELS}
          defaultValue={profile.model_stage2}
          placeholder={DEFAULT_MODEL_ID}
          hint={isPro ? "Choose the model used for detailed job review." : "Choose the review model — some models require the Pro plan."}
        />
        <ModelField
          label="Company review model"
          name="model_company"
          models={models}
          curated={CURATED_MODELS}
          defaultValue={profile.model_company}
          placeholder={DEFAULT_MODEL_ID}
          hint="Choose the model used to summarize company information."
        />
      </FormSection>

      <FormSection id="document-models-heading" title="Application documents">
        <ModelField label="Résumé model" name="model_resume" models={models}
          curated={CURATED_MODELS} defaultValue={profile.model_resume}
          placeholder={DEFAULT_RESUME_MODEL} />
        <ReasoningEffortSelect label="Résumé reasoning effort" name="reasoning_effort_resume"
          defaultValue={profile.reasoning_effort_resume} isPro={isPro} />
        <ModelField label="Cover letter model" name="model_cover" models={models}
          curated={CURATED_MODELS} defaultValue={profile.model_cover}
          placeholder={DEFAULT_COVER_MODEL} />
        <ReasoningEffortSelect label="Cover letter reasoning effort" name="reasoning_effort_cover"
          defaultValue={profile.reasoning_effort_cover} isPro={isPro} />
      </FormSection>
    </SectionFormShell>
  );
}
