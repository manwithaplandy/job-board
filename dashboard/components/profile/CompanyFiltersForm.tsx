"use client";

import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { Grid } from "@astryxdesign/core/Grid";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { saveCompanyFilters } from "@/app/actions/profileSettings";
import type { SectionAction } from "./SectionFormShell";
import { COMPANY_SIZES, INDUSTRY_LABELS } from "@/lib/companyMeta";
// Canonical red-flag labels — the same map the companies surfaces render (extended via the
// schemas.py + llm.py + redFlags.ts enum checklist). Importing it here keeps the settings
// form and the companies page from showing one category under two different names.
import { RED_FLAG_LABELS } from "@/lib/redFlags";
import {
  EMPTY_EXCLUSIONS,
  EXCLUDABLE_INDUSTRIES,
  EXCLUDABLE_RED_FLAGS,
} from "@/lib/rolefit/companyExclusions";
import type { ProfileRow } from "@/lib/types";
import { Field } from "./Field";
import { FormSection } from "./FormSection";
import { SectionFormShell, useSectionValue } from "./SectionFormShell";

type Option = { value: string; label: string };

const SIZE_LABELS: Record<string, string> = { unknown: "Unknown" };
const sizeLabel = (v: string): string =>
  SIZE_LABELS[v] ?? `${v.replace("-", "–")} employees`;

// Industries add an explicit "Unknown" entry: the classifier can leave a company
// unclassified (industry NULL / 'unknown'), and the codec treats "unknown" as a valid
// exclusion value. Sizes already carry "unknown" as their last COMPANY_SIZES bucket.
// Red flags do NOT get a synthetic "unknown" — no such red-flag category exists
// ("unknown_unverified" already covers the unverified case), and rendering a value the
// codec would silently drop is worse than omitting it.
const INDUSTRY_OPTIONS: Option[] = [
  ...EXCLUDABLE_INDUSTRIES.map((v) => ({ value: v, label: INDUSTRY_LABELS[v] })),
  { value: "unknown", label: INDUSTRY_LABELS.unknown },
];
const SIZE_OPTIONS: Option[] = COMPANY_SIZES.map((v) => ({ value: v, label: sizeLabel(v) }));
const RED_FLAG_OPTIONS: Option[] = EXCLUDABLE_RED_FLAGS.map((v) => ({
  value: v,
  label: RED_FLAG_LABELS[v],
}));

/**
 * A group of checkboxes that each post under the group's `name` with their own value,
 * as native checkboxes do (FormData.getAll(name) is the ticked values). Astryx's
 * CheckboxInput can only post "on", so each box is given its option's value on the input.
 */
function CheckboxGroup({
  legend,
  name,
  options,
  selected,
}: {
  legend: string;
  name: string;
  options: Option[];
  selected: string[];
}) {
  const [ticked, setTicked] = useSectionValue(selected, (saved) => saved, name);
  const labelId = `${name}-legend`;
  const toggle = (value: string, checked: boolean) =>
    setTicked(checked ? [...ticked, value] : ticked.filter((v) => v !== value));
  return (
    <VStack gap={2} role="group" aria-labelledby={labelId}>
      <Text as="div" id={labelId} type="label" weight="bold">{legend}</Text>
      <Grid columns={{ minWidth: 200 }} columnGap={4} rowGap={2}>
        {options.map((option) => (
          <CheckboxInput
            key={option.value}
            ref={(input) => { if (input) input.value = option.value; }}
            htmlName={name}
            label={option.label}
            value={ticked.includes(option.value)}
            onChange={(checked) => toggle(option.value, checked)}
          />
        ))}
      </Grid>
    </VStack>
  );
}

export function CompanyFiltersForm({ profile, action = saveCompanyFilters }: { profile: ProfileRow; action?: SectionAction }) {
  const exclusions = profile.company_exclusions ?? EMPTY_EXCLUSIONS;
  return (
    <SectionFormShell action={action} submitLabel="Save company filters">
      <FormSection id="company-filters-heading" title="Company filters">
        <Text as="p" color="secondary">
          Excluded companies are removed from your board and never spend your review budget.
        </Text>
        <CheckboxGroup
          legend="Industries to exclude"
          name="exclude_industries"
          options={INDUSTRY_OPTIONS}
          selected={exclusions.industries}
        />
        <CheckboxGroup
          legend="Company sizes to exclude"
          name="exclude_sizes"
          options={SIZE_OPTIONS}
          selected={exclusions.sizes}
        />
        <CheckboxGroup
          legend="Red flags to exclude"
          name="exclude_red_flags"
          options={RED_FLAG_OPTIONS}
          selected={exclusions.redFlagCategories}
        />
        <Field
          id="exclude_countries"
          name="exclude_countries"
          label="Countries to exclude"
          description="Country codes to exclude, comma-separated — e.g. IN, unknown"
          defaultValue={exclusions.countries.join(", ")}
          placeholder="IN, US"
        />
      </FormSection>
    </SectionFormShell>
  );
}
