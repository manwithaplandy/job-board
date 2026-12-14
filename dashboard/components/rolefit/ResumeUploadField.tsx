"use client";
import { useId, useLayoutEffect, useRef, useState } from "react";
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
// field, so it can be a controlled one. The real <input>
// stays a form field (name="resume_pdf") so the save action still archives it and the form's
// file dirty-check (name:size) is unchanged. It is visually hidden, not `hidden`, and its
// <label> is the themed pill (resume-upload.css), so with JavaScript off the label still opens
// the chooser and the form still posts the PDF.
interface ResumeUploadFieldProps {
  onExtracted: (markdown: string) => void;
  hasUnsavedText?: boolean;
}

const UNREADABLE = "Couldn't read that file — paste your résumé text below instead.";

export function ResumeUploadField({ onExtracted, hasUnsavedText = false }: ResumeUploadFieldProps) {
  const [status, setStatus] = useState<string>("");
  const [filename, setFilename] = useState<string>();
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const pending = useRef<AbortController | null>(null);
  const editor = useRef({ hasUnsavedText, onExtracted });
  // The user can keep typing while the PDF is being read.
  useLayoutEffect(() => {
    editor.current = { hasUnsavedText, onExtracted };
  }, [hasUnsavedText, onExtracted]);
  useLayoutEffect(() => () => pending.current?.abort(), []);

  function removeFile() {
    const input = inputRef.current;
    if (!input) return;
    input.value = "";
    selectFile(undefined);
    // Programmatic clearing doesn't tell the settings form to re-check dirtiness.
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
  }

  async function selectFile(file: File | undefined) {
    pending.current?.abort();
    setFilename(file?.name);
    if (!file) {
      setStatus("");
      return;
    }
    const request = new AbortController();
    pending.current = request;
    const { signal } = request;
    setStatus("Extracting…");
    const body = new FormData();
    body.append("file", file);
    try {
      const res = await fetch("/api/resume/extract", { method: "POST", body, signal });
      if (signal.aborted) return;
      if (!res.ok) {
        setStatus(UNREADABLE);
        return;
      }
      const { markdown } = (await res.json()) as { markdown: string };
      if (signal.aborted) return;
      if (typeof markdown !== "string") {
        setStatus(UNREADABLE);
        return;
      }
      if (editor.current.hasUnsavedText && !window.confirm("Replace your unsaved résumé edits with the extracted PDF text?")) {
        setStatus("Extraction ready — your unsaved résumé edits were kept.");
        return;
      }
      editor.current.onExtracted(markdown);
      setStatus("Extracted — review the text below, then Save.");
    } catch {
      if (!signal.aborted) setStatus(UNREADABLE);
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }

  return (
    <VStack gap={2}>
      <HStack gap={3} align="center" wrap="wrap">
        {/* The file posts from this input, visually hidden but focusable; the pill after it is its label. */}
        <input ref={inputRef} id={inputId} className="resume-upload__input" data-ui-contract-composite="resume PDF file input (visually hidden; the Upload PDF label is its pill)" type="file" name="resume_pdf" accept="application/pdf" onChange={(event) => selectFile(event.currentTarget.files?.[0])} />
        <label htmlFor={inputId} className="resume-upload__pill"><Icon icon={Upload} size="sm" />Upload PDF</label>
        <Text type="supporting" color="secondary" className="resume-upload__filename">{filename ?? "No file chosen"}</Text>
        {filename && <Button type="button" size="sm" variant="ghost" label="Remove PDF" onClick={removeFile} />}
      </HStack>
      <HStack role="status" aria-live="polite" minHeight={20} align="center">
        <Text type="supporting" color="secondary">{status}</Text>
      </HStack>
    </VStack>
  );
}
