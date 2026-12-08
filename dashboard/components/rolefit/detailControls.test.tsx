// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ArmedButton } from "./detailControls";
import { CopyTextButton, ResumePanel, type ResumePanelProps } from "./ResumePanel";
import type { JobRow } from "@/lib/types";

afterEach(cleanup);

describe("ArmedButton", () => {
  test("separate presses act; a double press's second press does not, on the same button or the one that replaced it", () => {
    let now = 10_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<ArmedButton label="Mark as applied" onClick={first} />);
    fireEvent.click(screen.getByRole("button"), { detail: 1 });
    expect(first).toHaveBeenCalledTimes(1);
    // The pressed control is replaced in the same spot; the second tap 150ms later is ignored.
    rerender(<ArmedButton key="undo" label="Undo" onClick={second} />);
    now += 150;
    fireEvent.click(screen.getByRole("button", { name: "Undo" }), { detail: 1 });
    expect(second).not.toHaveBeenCalled();
    // A click the browser counts as a double click is ignored whenever it comes.
    now += 1_000;
    fireEvent.click(screen.getByRole("button", { name: "Undo" }), { detail: 2 });
    expect(second).not.toHaveBeenCalled();
    // A separate press, or a key press (detail 0), acts.
    now += 1_000;
    fireEvent.click(screen.getByRole("button", { name: "Undo" }), { detail: 0 });
    expect(second).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });
});

describe("CopyTextButton", () => {
  test("its name is the words it shows, and Copied! is announced outside it", () => {
    const { rerender } = render(<CopyTextButton label="Copy text" onClick={() => {}} />);
    const button = screen.getByRole("button", { name: "Copy text" });
    // (Every Astryx Button carries its own, empty, status region; ours sits beside the button.)
    rerender(<CopyTextButton label="Copied!" onClick={() => {}} />);
    expect(screen.getByRole("button", { name: "Copied!" })).toBe(button);
    expect(screen.getAllByRole("status").some((el) => el.textContent === "Copied!" && !button.contains(el))).toBe(true);
  });
});

describe("ResumePanel — Cancel during a generation", () => {
  const job = { id: "job-1", company_name: "Acme", title: "Eng" } as unknown as JobRow;
  const props: ResumePanelProps = {
    job, isAuthed: true, state: "busy", data: undefined, onGenerate: () => {}, onRegenerate: () => {}, onCopy: () => {},
    copyLabel: "Copy text", usingSample: false, onOpenProfile: () => {}, instructions: "", onInstructionsChange: () => {},
    onSaveInstructions: async () => {}, instructionsDirty: false, instructionsApplied: "none", generating: true,
  };

  test("a Generate that never goes busy (a plan gate) leaves nothing armed: a later Retry does not take focus", async () => {
    const idle = { ...props, state: undefined, generating: false };
    const { rerender } = render(<ResumePanel {...idle} onGenerate={() => {}} />);
    const generate = screen.getByRole("button", { name: "Generate résumé" });
    generate.focus();
    fireEvent.click(generate);
    // Later, unrelated: the panel shows a failure with its Retry.
    await new Promise((r) => setTimeout(r, 20));
    rerender(<ResumePanel {...idle} state="error" error="Upstream failed" onGenerate={() => {}} />);
    expect(document.activeElement).not.toBe(screen.getByRole("button", { name: "Retry" }));
  });

  test("puts focus on the Generate button that replaces it, never on <body>", () => {
    const { rerender } = render(<ResumePanel {...props} onCancelGeneration={() => rerender(<ResumePanel {...props} state={undefined} generating={false} />)} />);
    const cancel = screen.getByRole("button", { name: "Cancel" });
    cancel.focus();
    fireEvent.click(cancel);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Generate résumé" }));
  });
});
