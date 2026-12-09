// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AttachButton } from "./AttachButton";

// A keyboard user's focus is never dropped by the attach control (Astryx plan Task 10): the file input stays
// focusable while it uploads (aria-disabled, not the native disabled, which drops focus to the page), it is cleared
// in place rather than remounted after an upload, and Remove hands focus back to it.

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const input = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[type="file"]')!;
const file = () => new File(["%PDF-1.4"], "resume.pdf", { type: "application/pdf" });

describe("AttachButton keeps focus", () => {
  test("while uploading the input stays enabled and focused, says it is off, and refuses a second press", async () => {
    let answer: (r: Response) => void = () => {};
    const fetchMock = vi.fn(() => new Promise<Response>((done) => { answer = done; }));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<AttachButton attached={[]} onAttach={() => {}} onRemove={() => {}} />);
    const el = input(container);
    el.focus();
    fireEvent.change(el, { target: { files: [file()] } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(input(container)).toBe(el);
    expect(el.disabled).toBe(false);
    expect(el.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(el);
    // A press while off opens nothing.
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    el.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    await act(async () => answer(Response.json({ document: { id: "00000000-0000-4000-8000-000000000001", filename: "resume.pdf" } })));
    // The same input, cleared, still focused.
    expect(input(container)).toBe(el);
    expect(el.value).toBe("");
    expect(el.hasAttribute("aria-disabled")).toBe(false);
    expect(document.activeElement).toBe(el);
  });

  test("Remove takes its file off and hands focus to the attach input", () => {
    const onRemove = vi.fn();
    const { container } = render(<AttachButton attached={[{ id: "d1", filename: "resume.pdf" }]} onAttach={() => {}} onRemove={onRemove} />);
    const remove = screen.getByRole("button", { name: "Remove resume.pdf" });
    remove.focus();
    fireEvent.click(remove);
    expect(onRemove).toHaveBeenCalledWith("d1");
    expect(document.activeElement).toBe(input(container));
  });
});
