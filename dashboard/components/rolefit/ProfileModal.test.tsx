// @vitest-environment jsdom
import { type ComponentProps } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ProfileModal } from "./ProfileModal";
import { stubNativeDialog } from "./nativeDialogStub";

stubNativeDialog();
afterEach(cleanup);
// The Paste / Upload switch is a segmented control (radios); the label's text is its name.
const choose = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));

// Minimal props for an authed, open modal. saveResume is a spy so we can inspect
// the FormData the form submits.
const renderModal = (over: Partial<ComponentProps<typeof ProfileModal>> = {}) => {
  // Param typed so mock.calls[0][0] is a FormData (matches ProfileModal's saveResume prop).
  const saveResume = vi.fn(async (_fd: FormData) => {});
  const utils = render(
    <ProfileModal
      open
      isAuthed
      hasProfile
      resumeText=""
      onClose={() => {}}
      saveResume={saveResume}
      {...over}
    />,
  );
  const textarea = () => utils.container.querySelector<HTMLTextAreaElement>('textarea[name="resume_text"]')!;
  const fileInput = () => utils.container.querySelector<HTMLInputElement>('input[name="resume_pdf"]')!;
  return { saveResume, textarea, fileInput, ...utils };
};

describe("ProfileModal (Fix 3: both tab inputs stay mounted)", () => {
  test("both the paste textarea and the upload file input are in the DOM regardless of active tab", () => {
    const { textarea, fileInput } = renderModal();
    // Paste is the default tab, yet the Upload file input is still mounted.
    expect(textarea()).not.toBeNull();
    expect(fileInput()).not.toBeNull();
  });

  test("typed text survives switching to the Upload tab and back", () => {
    const { textarea } = renderModal();
    fireEvent.change(textarea(), { target: { value: "MY NEW RÉSUMÉ" } });
    choose("Upload PDF");
    choose("Paste text");
    // The textarea was never unmounted, so its value is intact.
    expect(textarea().value).toBe("MY NEW RÉSUMÉ");
  });

  test("submitting carries the typed resume_text", async () => {
    const { textarea, saveResume } = renderModal();
    fireEvent.change(textarea(), { target: { value: "SUBMITTED TEXT" } });
    fireEvent.click(screen.getByRole("button", { name: /save profile/i }));
    await waitFor(() => expect(saveResume).toHaveBeenCalledTimes(1));
    const fd = saveResume.mock.calls[0][0];
    expect(fd.get("resume_text")).toBe("SUBMITTED TEXT");
  });
});

describe("ProfileModal (M1: editing text clears a not-yet-saved file)", () => {
  const pickFile = (input: HTMLInputElement) => {
    const file = new File(["dummy pdf bytes"], "resume.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });
    return file;
  };

  // NOTE ON COVERAGE: the fix does two things when text is edited after a file is
  // picked — (a) clears `uploadName` (the visible chip) and (b) resets the file
  // input's value so its bytes aren't submitted. Only (a) is observable in jsdom:
  // jsdom's FormData emits an empty File for a file input no matter what, and it
  // does not emulate `value="" clears .files`, so (b) — the byte-level drop — is
  // NOT unit-testable here and is verified by the live browser smoke instead. These
  // tests therefore guard (a), the user-visible supersede signal.

  test("choosing a file shows the filename chip", () => {
    const { fileInput } = renderModal();
    pickFile(fileInput());
    expect(screen.getByText(/resume\.pdf/)).not.toBeNull();
  });

  test("editing the text after picking a file removes the chip (text supersedes the file)", () => {
    const { textarea, fileInput } = renderModal();
    pickFile(fileInput());
    expect(screen.getByText(/resume\.pdf/)).not.toBeNull(); // chip present before editing

    fireEvent.change(textarea(), { target: { value: "typed after picking a file" } });

    // uploadName was cleared → the "✓ resume.pdf" chip is gone. If the fix's
    // setUploadName("") were removed, this assertion would fail.
    expect(screen.queryByText(/resume\.pdf/)).toBeNull();
  });

  test("the pick → edit-text → save path still submits the typed text", async () => {
    const { textarea, fileInput, saveResume } = renderModal();
    pickFile(fileInput());
    fireEvent.change(textarea(), { target: { value: "text wins" } });
    fireEvent.click(screen.getByRole("button", { name: /save profile/i }));
    await waitFor(() => expect(saveResume).toHaveBeenCalledTimes(1));
    // The typed text is submitted; whether the file's bytes are excluded is a
    // real-browser behavior (see coverage note above), smoke-verified separately.
    expect(saveResume.mock.calls[0][0].get("resume_text")).toBe("text wins");
  });
});

describe("résumé upload accessibility", () => {
  test("provides an explicitly named file control and live extraction status", () => {
    const { fileInput } = renderModal();
    expect(fileInput().getAttribute("aria-label")).toMatch(/résumé pdf/i);
    choose("Upload PDF");
    // Its own polite region (Astryx buttons carry their own status regions too).
    const status = screen.getAllByRole("status").find((node) => node.getAttribute("aria-live") === "polite" && node.closest("[hidden]") === null);
    expect(status).toBeTruthy();
  });
});

describe("ProfileModal is an Astryx dialog that posts the same form", () => {
  test("posts exactly resume_text and resume_pdf (a real file input), as before", async () => {
    const { textarea, fileInput, saveResume } = renderModal({ resumeText: "Saved résumé" });
    expect(textarea().value).toBe("Saved résumé");
    expect(fileInput().type).toBe("file");
    // The file input is labelled by the drop area, so it works without JavaScript too.
    expect(document.querySelector(`label[for="${fileInput().id}"]`)?.textContent).toContain("Choose a PDF");
    fireEvent.click(screen.getByRole("button", { name: /save profile/i }));
    await waitFor(() => expect(saveResume).toHaveBeenCalledTimes(1));
    expect([...saveResume.mock.calls[0][0].keys()].sort()).toEqual(["resume_pdf", "resume_text"]);
    expect(saveResume.mock.calls[0][0].get("resume_text")).toBe("Saved résumé");
  });

  test("is named by its title; Close closes it, and asks first when there are unsaved edits", () => {
    const onClose = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { textarea } = renderModal({ onClose });
    expect(screen.getByRole("dialog", { name: "Résumé" })).toBeTruthy();
    fireEvent.change(textarea(), { target: { value: "unsaved" } });
    fireEvent.click(screen.getByRole("button", { name: /close/i }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: /close/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
    confirm.mockRestore();
  });

  test("signed out, it asks the visitor to sign in", () => {
    renderModal({ isAuthed: false, hasProfile: false });
    expect(screen.getByRole("dialog", { name: "Set up profile" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Sign in/ }).getAttribute("href")).toBe("/login");
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
