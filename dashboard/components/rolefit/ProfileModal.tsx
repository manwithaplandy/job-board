"use client";

import { useRef, useState, useTransition } from "react";
import { ArrowRight, Check, Upload } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Layout, LayoutContent } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { VStack } from "@astryxdesign/core/VStack";

export interface ProfileModalProps {
  open: boolean;
  isAuthed: boolean;
  hasProfile?: boolean;
  resumeText?: string;
  onClose: () => void;
  saveResume: (fd: FormData) => Promise<void>;
}

const CONFIRM_DISCARD = "You have unsaved changes. Close anyway?";
const UNREADABLE = "Couldn't read that file — paste your résumé text instead.";
const SAVE = "Save profile";
const SAVING = "Saving…";

/**
 * The board's résumé dialog (the header's Résumé / Set up profile action): an Astryx Dialog,
 * which moves focus in on open, holds it inside, closes on Escape or its Close button, returns
 * focus to the opener and locks the page's scroll. Signed out it asks the visitor to sign in;
 * signed in it is a form that posts `resume_text` (pasted, or extracted from an uploaded PDF)
 * and the PDF itself as `resume_pdf`. Closing with unsaved edits asks first.
 */
export function ProfileModal(props: ProfileModalProps) {
  // Mount gate: the form's state starts fresh on each open (the text from the saved résumé).
  if (!props.open) return null;
  return <ProfileDialog {...props} />;
}

function ProfileDialog({
  isAuthed,
  hasProfile = false,
  resumeText = "",
  onClose,
  saveResume,
}: ProfileModalProps) {
  const [profileTab, setProfileTab] = useState<"paste" | "upload">("paste");
  const [text, setText] = useState(resumeText);
  const [uploadName, setUploadName] = useState("");
  const [extractStatus, setExtractStatus] = useState<string>("");
  const [isPending, startTransition] = useTransition();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  // The (always-mounted) file input, so editing the pasted text can clear a
  // not-yet-saved file selection — otherwise a hidden Upload-tab pick would still
  // submit and silently override the text on save.
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleClose = () => {
    if (isDirty && !window.confirm(CONFIRM_DISCARD)) return;
    setSaveError(null);
    setIsDirty(false);
    onClose();
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaveError(null);
    const fd = new FormData(e.currentTarget);
    startTransition(async () => {
      try {
        await saveResume(fd);
        setIsDirty(false);
        onClose();
      } catch (err) {
        setSaveError((err as Error).message ?? "Save failed. Please try again.");
      }
    });
  };

  const onPickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setUploadName(file?.name ?? "");
    setIsDirty(true);
    if (!file) return;
    setExtractStatus("Extracting…");
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/resume/extract", { method: "POST", body });
      if (!res.ok) { setExtractStatus(UNREADABLE); return; }
      const { markdown } = (await res.json()) as { markdown: string };
      if (typeof markdown !== "string") { setExtractStatus(UNREADABLE); return; }
      // Fill the paste box for review. This sets the text directly, not through the
      // field's own change handler, so it does not clear the just-picked file (kept for archival).
      setText(markdown);
      setProfileTab("paste");
      setExtractStatus("Extracted — review the text, then Save.");
    } catch {
      setExtractStatus(UNREADABLE);
    }
  };

  const title = hasProfile ? "Résumé" : "Set up profile";
  const pasteActive = profileTab === "paste";

  return (
    <Dialog
      isOpen
      onOpenChange={(next) => { if (!next) handleClose(); }}
      purpose={isAuthed ? "form" : "info"}
      width={480}
    >
      {/* Astryx's dialog layout: the header stays put and the content region scrolls, so in a
          short viewport the dialog stays inside it and every control can be scrolled to. */}
      <Layout
        header={
          <DialogHeader
            title={title}
            subtitle="Used to tailor résumés. Saved to your account."
            onOpenChange={(next) => { if (!next) handleClose(); }}
          />
        }
        content={<LayoutContent>
        {!isAuthed ? (
          <VStack gap={4} hAlign="center" paddingBlock={6}>
            <Text color="secondary" justify="center">Sign in to save your résumé and get tailored matches.</Text>
            <Button href="/login" variant="primary" label="Sign in" endContent={<Icon icon={ArrowRight} />} />
          </VStack>
        ) : (
          <form onSubmit={handleSubmit}>
            <VStack gap={4}>
              <SegmentedControl label="Résumé source" value={profileTab} onChange={(value) => setProfileTab(value as "paste" | "upload")} layout="fill">
                <SegmentedControlItem value="paste" label="Paste text" />
                <SegmentedControlItem value="upload" label="Upload PDF" />
              </SegmentedControl>

              {/* Both panes stay mounted (a plain element hides the other one), so switching
                  to Upload never drops typed text and a picked file still posts. */}
              <div hidden={!pasteActive}>
                <VStack gap={2}>
                  <TextArea
                    label="Résumé text"
                    isLabelHidden
                    htmlName="resume_text"
                    value={text}
                    onChange={(value) => {
                      setText(value);
                      setIsDirty(true);
                      // Editing the text supersedes a not-yet-saved uploaded file:
                      // clear the (hidden) selection so it can't win on save.
                      if (uploadName) {
                        setUploadName("");
                        if (fileInputRef.current) fileInputRef.current.value = "";
                      }
                    }}
                    placeholder="Paste your résumé or a few lines about your experience, skills, and roles…"
                    rows={8}
                  />
                  <Text type="supporting" color="secondary">
                    Tip: start with your name on the first line. We&apos;ll detect skills automatically.
                  </Text>
                </VStack>
              </div>

              <div hidden={pasteActive}>
                <VStack gap={2}>
                  {/* A native file input (it posts the PDF), visually hidden; its label is the drop area. */}
                  <input
                    id="rf-file"
                    ref={fileInputRef}
                    type="file"
                    name="resume_pdf"
                    aria-label="Résumé PDF"
                    className="profile-upload__input"
                    data-ui-contract-composite="résumé PDF file input (visually hidden; the drop area is its label)"
                    accept=".pdf,application/pdf"
                    onChange={onPickFile}
                  />
                  <label htmlFor="rf-file" className="profile-upload__area">
                    <span className="profile-upload__icon" aria-hidden="true"><Icon icon={Upload} /></span>
                    <Text weight="bold" color="accent">Choose a PDF</Text>
                    <Text type="supporting" color="secondary">PDF — up to 5MB</Text>
                    {uploadName && (
                      <HStack gap={1} vAlign="center" className="profile-upload__name">
                        <Icon icon={Check} size="sm" />
                        <Text type="supporting" weight="bold" color="inherit">{uploadName}</Text>
                      </HStack>
                    )}
                  </label>
                  <div role="status" aria-live="polite">
                    <Text type="supporting" color="secondary">{extractStatus}</Text>
                  </div>
                </VStack>
              </div>

              <HStack gap={3} vAlign="center" wrap="wrap">
                <span className="profile-dialog__advanced">
                  <Link
                    href="/profile"
                    isStandalone
                    type="supporting"
                    onClick={(e: React.MouseEvent) => {
                      // Gate navigation behind the same dirty check as Cancel/Escape/backdrop.
                      if (isDirty && !window.confirm(CONFIRM_DISCARD)) e.preventDefault();
                    }}
                  >
                    <HStack as="span" gap={1} vAlign="center">Advanced settings <Icon icon={ArrowRight} size="sm" /></HStack>
                  </Link>
                </span>
                {saveError && (
                  <Text role="alert" type="supporting" weight="semibold" className="profile-dialog__error">{saveError}</Text>
                )}
                <Button variant="secondary" label="Cancel" onClick={handleClose} />
                <Button
                  type="submit"
                  variant="primary"
                  label={isPending ? SAVING : SAVE}
                  isLoading={isPending}
                  width={`${Math.max(SAVE.length, SAVING.length) + 8}ch`}
                />
              </HStack>
            </VStack>
          </form>
        )}
        </LayoutContent>}
      />
    </Dialog>
  );
}
