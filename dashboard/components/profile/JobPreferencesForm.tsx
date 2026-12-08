"use client";

import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Text } from "@astryxdesign/core/Text";
import { saveJobPreferences } from "@/app/actions/profileSettings";
import type { SectionAction } from "./SectionFormShell";
import { LocationPicker } from "@/components/LocationPicker";
import type { ProfileRow } from "@/lib/types";
import { Field } from "./Field";
import { FormSection } from "./FormSection";
import { SectionFormShell, useSectionField } from "./SectionFormShell";

type LocationOption = { location: string; count: number };

function PreferredLocationsField({
  locations,
  defaultValue,
  onChange,
}: {
  locations: LocationOption[];
  defaultValue: string[];
  onChange: (locations: string[]) => void;
}) {
  const name = "preferred_locations";
  const id = "location-picker-preferred_locations";
  const { error } = useSectionField(name, id);
  return (
    <LocationPicker
      id={id}
      name={name}
      options={locations}
      defaultValue={defaultValue}
      error={error}
      onSelectionChange={onChange}
    />
  );
}

export function JobPreferencesForm({
  profile,
  locations, action = saveJobPreferences }: {
  profile: ProfileRow;
  locations: LocationOption[]; action?: SectionAction }) {
  const [preview, setPreview] = useState({
    locations: profile.preferred_locations,
    companyInstructions: profile.company_instructions ?? "",
  });
  const [pickerKey, setPickerKey] = useState(0);
  const previewFrom = (values: FormData) => ({
    locations: (() => { try { return JSON.parse(String(values.get("preferred_locations") ?? "[]")) as string[]; } catch { return []; } })(),
    companyInstructions: String(values.get("company_instructions") ?? ""),
  });
  return (
    <SectionFormShell
      action={action}
      submitLabel="Save preferences"
      onSaved={(values) => setPreview(previewFrom(values))}
      onReset={(values) => { setPreview(previewFrom(values)); setPickerKey((value) => value + 1); }}
    >
      <FormSection id="preferred-locations-heading" title="Where you want to work">
        <PreferredLocationsField key={pickerKey} locations={locations} defaultValue={preview.locations} onChange={(next) => setPreview((current) => ({ ...current, locations: next }))} />
      </FormSection>

      <FormSection id="looking-for-heading" title="What you're looking for">
        <Text as="p" color="secondary">Your must-haves and deal-breakers now live in What I&apos;m looking for, which every review uses.</Text>
        <div>
          <Button href="/looking-for" variant="secondary" label="Edit what you're looking for" />
        </div>
      </FormSection>

      <FormSection id="companies-heading" title="Companies and industries">
        <Field
          id="company_instructions"
          name="company_instructions"
          label="Companies and industries"
          description="Preferences about companies or industries — now applied while evaluating each job, not as a separate company screen."
          rows={5}
          defaultValue={profile.company_instructions ?? ""}
          onChange={(value) => setPreview((current) => ({ ...current, companyInstructions: value }))}
        />
      </FormSection>

      <FormSection id="rolefit-preview-heading" title="Rolefit will" variant="muted">
        <Text as="p" color="secondary">Rolefit will use your locations and written guidance when reviewing jobs.</Text>
        {preview.locations.length > 0 && (
          <Text as="p">Current locations: {preview.locations.join(", ")}</Text>
        )}
        {preview.companyInstructions && (
          <Text as="p">Current company guidance: {preview.companyInstructions}</Text>
        )}
      </FormSection>
    </SectionFormShell>
  );
}
