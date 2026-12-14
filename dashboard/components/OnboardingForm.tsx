"use client";

import { useActionState, useState } from "react";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { VStack } from "@astryxdesign/core/VStack";
import { LocationPicker } from "@/components/LocationPicker";
import { ResumeUploadField } from "@/components/rolefit/ResumeUploadField";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { TextAreaField } from "@/components/ui/FormFields";
import { FormActions } from "@/components/ui/Navigation";
import { Alert } from "@/components/ui/SystemStates";
import type { OnboardingState } from "@/app/actions/onboarding";

type LocationOption = { location: string; count: number };

export function OnboardingForm({
  action,
  locationOptions,
}: {
  action: (prev: OnboardingState, formData: FormData) => Promise<OnboardingState>;
  locationOptions: LocationOption[];
}) {
  const [state, formAction] = useActionState(action, null);
  const errors = state?.errors ?? {};
  // Astryx's TextArea is controlled, so an extracted PDF is handed to it through state.
  const [resumeText, setResumeText] = useState("");

  // Success navigates away. While we're here, keep the actual PDF for retries:
  // React resets uncontrolled inputs even when the action returns validation errors.
  return (
    <form action={formAction} onReset={(event) => event.preventDefault()}>
      <VStack gap={6}>
        <VStack gap={2}>
          <Text as="div" type="label" weight="bold">Résumé</Text>
          <Text as="div" type="supporting">
            Upload a PDF (it extracts into the box below for you to review) or paste your résumé text.
          </Text>
          <ResumeUploadField onExtracted={setResumeText} hasUnsavedText={resumeText !== ""} />
          <TextArea
            label="Résumé text"
            htmlName="resume_text"
            rows={12}
            value={resumeText}
            onChange={setResumeText}
            status={errors.resume ? { type: "error", message: errors.resume } : undefined}
          />
        </VStack>

        <VStack gap={2}>
          {/* The LocationPicker renders the single visible label ("Locations to include …");
              the cost-bounding rationale sits below it as helper text. */}
          <LocationPicker name="preferred_locations" options={locationOptions} defaultValue={[]} />
          <Text as="div" type="supporting">
            Your board only reviews jobs in these locations — add &quot;Remote&quot; to include
            remote roles. This is required — it keeps your board focused and your review costs bounded.
          </Text>
          {errors.locations && <Alert tone="danger">{errors.locations}</Alert>}
        </VStack>

        <TextAreaField
          label="Instructions (optional)"
          description="What to focus on or avoid — guides the AI review."
          name="instructions"
          rows={4}
          placeholder="e.g. focus on backend/infra; avoid pure-frontend roles"
        />

        {errors.form && <Alert tone="danger">{errors.form}</Alert>}

        <FormActions><SubmitButton pendingLabel="Setting up…">Build my board</SubmitButton></FormActions>
      </VStack>
    </form>
  );
}
