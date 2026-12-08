"use client";
import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";

// Résumé upload as a review-before-commit INPUT METHOD: the file is POSTed to the
// authed /api/resume/extract route, converted to markdown, and handed to the caller
// (`onExtracted`) to put into its résumé field for the user to review before saving —
// resume_text is the source of truth, the uploaded file is archival. The caller owns that
// field, so it can be a controlled one: nothing here reaches into the DOM. The real <input>
// stays a form field (hidden, name="resume_pdf") so the save action still archives it and
// the form's file dirty-check (name:size) is unchanged; only the trigger is a styled Button.
interface ResumeUploadFieldProps {
  onExtracted: (markdown: string) => void;
  hasUnsavedText?: boolean;
}

const EMPTY = "No file chosen";
const UNREADABLE = "Couldn't read that file — paste your résumé text below instead.";

export function ResumeUploadField({ onExtracted, hasUnsavedText = false }: ResumeUploadFieldProps) {
  const [status, setStatus] = useState<string>("");
  const [filename, setFilename] = useState(EMPTY);
  const inputRef = useRef<HTMLInputElement>(null);

  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setFilename(file?.name ?? EMPTY);
    if (!file) return;
    setStatus("Extracting…");
    const body = new FormData();
    body.append("file", file);
    try {
      const res = await fetch("/api/resume/extract", { method: "POST", body });
      if (!res.ok) {
        setStatus(UNREADABLE);
        return;
      }
      const { markdown } = (await res.json()) as { markdown: string };
      if (typeof markdown !== "string") {
        setStatus(UNREADABLE);
        return;
      }
      if (hasUnsavedText && !window.confirm("Replace your unsaved résumé edits with the extracted PDF text?")) {
        setStatus("Extraction ready — your unsaved résumé edits were kept.");
        return;
      }
      onExtracted(markdown);
      setStatus("Extracted — review the text below, then Save.");
    } catch {
      setStatus(UNREADABLE);
    }
  }

  return (
    <VStack gap={2}>
      <HStack gap={3} align="center" wrap="wrap">
        {/* The file itself posts from this hidden input; the Button below opens its picker. */}
        <input ref={inputRef} data-ui-contract-composite="resume PDF file input (hidden; the Upload PDF button opens it)" type="file" name="resume_pdf" accept="application/pdf" hidden tabIndex={-1} aria-hidden="true" onChange={onChange} />
        <Button label="Upload PDF" variant="secondary" icon={<Icon icon={Upload} />} onClick={() => inputRef.current?.click()} />
        <Text type="supporting" color="secondary">{filename}</Text>
      </HStack>
      <HStack role="status" aria-live="polite" minHeight={20} align="center">
        <Text type="supporting" color="secondary">{status}</Text>
      </HStack>
    </VStack>
  );
}
