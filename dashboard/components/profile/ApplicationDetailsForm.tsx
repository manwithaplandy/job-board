"use client";

import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Card } from "@astryxdesign/core/Card";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { saveApplicationDetails } from "@/app/actions/profileSettings";
import type { ProfileRow } from "@/lib/types";
import { Field, TriStateField } from "./Field";
import { FormSection } from "./FormSection";
import { SectionFormShell } from "./SectionFormShell";

export function ApplicationDetailsForm({ profile }: { profile: ProfileRow }) {
  return (
    <SectionFormShell action={saveApplicationDetails} submitLabel="Save details">
      <FormSection id="contact-heading" title="Contact information">
        <div className="profile-grid">
          <Field id="full_name" name="full_name" label="Full name" required defaultValue={profile.full_name ?? ""} autoComplete="name" />
          <Field id="location" name="location" label="Home location" defaultValue={profile.location ?? ""} autoComplete="address-level2" />
          <Field id="email" name="email" type="email" label="Email" required defaultValue={profile.email ?? ""} autoComplete="email" />
          <Field id="phone" name="phone" type="tel" label="Phone" defaultValue={profile.phone ?? ""} autoComplete="tel" />
        </div>
      </FormSection>

      <FormSection id="links-heading" title="Links">
        <div className="profile-grid">
          <Field id="link_linkedin" name="link_linkedin" type="url" label="LinkedIn" defaultValue={profile.links.linkedin ?? ""} />
          <Field id="link_github" name="link_github" type="url" label="GitHub" defaultValue={profile.links.github ?? ""} />
          <Field id="link_portfolio" name="link_portfolio" type="url" label="Portfolio" defaultValue={profile.links.portfolio ?? ""} />
        </div>
      </FormSection>

      <FormSection id="eligibility-heading" title="Work eligibility">
        <div className="profile-grid">
          <TriStateField id="work_authorized" name="work_authorized" label="Authorized to work?" defaultValue={profile.work_authorized} />
          <TriStateField id="needs_sponsorship" name="needs_sponsorship" label="Need sponsorship?" defaultValue={profile.needs_sponsorship} />
        </div>
      </FormSection>

      <FormSection id="screening-heading" title="Common screening answers">
        <div className="profile-grid">
          <Field id="screen_notice_period" name="screen_notice_period" label="Notice period" defaultValue={profile.screening_answers.notice_period ?? ""} />
          <Field id="screen_salary_expectation" name="screen_salary_expectation" label="Salary expectation" defaultValue={profile.screening_answers.salary_expectation ?? ""} />
          <Field id="screen_relocation" name="screen_relocation" label="Relocation" defaultValue={profile.screening_answers.relocation ?? ""} />
        </div>
      </FormSection>

      {/* Collapsed, the fields stay in the form (the content is hidden, not removed), so a
          save still posts all four and never clears an answer the user cannot see. */}
      <Card>
        <Collapsible defaultIsOpen={false} trigger={<Text as="span" type="large" weight="semibold">Voluntary demographic information</Text>}>
          <VStack gap={4} paddingBlockStart={4}>
            <Text as="p" color="secondary">These answers are optional and are not used to rank jobs.</Text>
            <div className="profile-grid">
              <Field id="eeo_gender" name="eeo_gender" label="Gender" defaultValue={profile.eeo_gender ?? ""} />
              <Field id="eeo_race" name="eeo_race" label="Race or ethnicity" defaultValue={profile.eeo_race ?? ""} />
              <Field id="eeo_veteran" name="eeo_veteran" label="Veteran status" defaultValue={profile.eeo_veteran ?? ""} />
              <Field id="eeo_disability" name="eeo_disability" label="Disability status" defaultValue={profile.eeo_disability ?? ""} />
            </div>
          </VStack>
        </Collapsible>
      </Card>
    </SectionFormShell>
  );
}
