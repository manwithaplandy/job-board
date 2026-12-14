"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { saveResumeSettings } from "@/app/actions/profileSettings";
import type { ProfileRow } from "@/lib/types";
import { ResumeUploadField } from "@/components/rolefit/ResumeUploadField";
import { FormSection } from "./FormSection";
import { SectionFormShell, type SectionAction } from "./SectionFormShell";

export function ResumeSettingsForm({ profile, action = saveResumeSettings }: { profile: ProfileRow; action?: SectionAction }) {
  const initialText = profile.resume_text ?? "";
  const [resumeText, setResumeText] = useState(initialText);
  const [savedResumeText, setSavedResumeText] = useState(initialText);
  const [reviewing, setReviewing] = useState(false);
  const [uploadKey, setUploadKey] = useState(0);
  const archiveName = profile.resume_file_path?.split("/").filter(Boolean).at(-1);

  return (
    <SectionFormShell
      action={action}
      submitLabel="Save résumé"
      onReset={(values) => {
        const restored = values.get("resume_text");
        if (typeof restored === "string") setResumeText(restored);
        setUploadKey((value) => value + 1);
      }}
      onSaved={(values) => {
        const saved = values.get("resume_text");
        if (typeof saved === "string") setSavedResumeText(saved);
        setUploadKey((value) => value + 1);
      }}
    >
      <FormSection id="resume-summary-heading" title="Reviewed résumé text powers matching">
        <Text as="p" color="secondary">Rolefit uses the reviewed text below for matching and application writing. The PDF is kept only as an archive.</Text>
        <MetadataList label={{ position: "start", width: 160 }}>
          <MetadataListItem label="Archived PDF">{archiveName ?? "No PDF archived"}</MetadataListItem>
          <MetadataListItem label="Last updated"><time dateTime={profile.updated_at}>{new Date(profile.updated_at).toLocaleDateString()}</time></MetadataListItem>
        </MetadataList>
      </FormSection>

      <FormSection id="resume-upload-heading" title="Upload or replace PDF archive">
        <ResumeUploadField
          key={uploadKey}
          hasUnsavedText={resumeText !== savedResumeText}
          onExtracted={(markdown) => setResumeText(markdown)}
        />
      </FormSection>

      <FormSection id="resume-review-heading" title="Experience source">
        <div>
          <Button
            type="button"
            variant="secondary"
            label={reviewing ? "Hide reviewed text" : "Review extracted text"}
            endContent={<Icon icon={reviewing ? ChevronUp : ChevronDown} size="sm" />}
            aria-expanded={reviewing}
            aria-controls="resume-review-editor"
            onClick={() => setReviewing((value) => !value)}
          />
        </div>
        {reviewing ? (
          <div id="resume-review-editor">
            <TextArea id="resume_text" htmlName="resume_text" label="Reviewed résumé text" value={resumeText} onChange={setResumeText} rows={16} />
          </div>
        ) : (
          <input type="hidden" name="resume_text" value={resumeText} />
        )}
      </FormSection>
    </SectionFormShell>
  );
}
