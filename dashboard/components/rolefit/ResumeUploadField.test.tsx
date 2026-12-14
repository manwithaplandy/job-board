// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ResumeUploadField } from "./ResumeUploadField";

const fetchMock = vi.fn();
beforeEach(() => { vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetAllMocks(); vi.restoreAllMocks(); });

const pdf = () => new File(["%PDF-1.4"], "cv.pdf", { type: "application/pdf" });
const fileInput = (container: HTMLElement) => container.querySelector<HTMLInputElement>('input[name="resume_pdf"]')!;
const status = (text: string | RegExp) => screen.findByText(text);
function pick(container: HTMLElement, file: File) {
  const input = fileInput(container);
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  fireEvent.change(input);
}

describe("ResumeUploadField without JavaScript", () => {
  // What the server sends: no effects have run, so only plain HTML can open the file chooser.
  const served = () => {
    const doc = new DOMParser().parseFromString(renderToStaticMarkup(<ResumeUploadField onExtracted={() => {}} />), "text/html");
    return doc.body;
  };

  test("serves a real file input named resume_pdf, reachable and labelled Upload PDF", () => {
    const body = served();
    const input = body.querySelector<HTMLInputElement>('input[name="resume_pdf"]')!;
    expect(input).toBeTruthy();
    expect(input.type).toBe("file");
    expect(input.accept).toBe("application/pdf");
    expect(input.hasAttribute("hidden")).toBe(false);
    expect(input.hasAttribute("disabled")).toBe(false);
    expect(input.getAttribute("aria-hidden")).toBeNull();
    expect(input.getAttribute("tabindex")).not.toBe("-1");
    expect(input.getAttribute("style") ?? "").not.toMatch(/display\s*:\s*none/);
    expect(input.closest("[hidden]")).toBeNull();
    // Labelled by an element whose text is "Upload PDF": clicking it opens the chooser.
    expect(input.id).not.toBe("");
    const labels = [...body.querySelectorAll(`label[for="${input.id}"]`)].map((label) => label.textContent?.trim());
    expect(labels).toContain("Upload PDF");
  });

  test("the label reaches the input by click, and the input takes keyboard focus", () => {
    const { container } = render(<ResumeUploadField onExtracted={() => {}} />);
    const input = fileInput(container);
    const clicked = vi.fn();
    input.addEventListener("click", clicked);
    fireEvent.click(screen.getByText("Upload PDF"));
    expect(clicked).toHaveBeenCalledTimes(1);
    // A focused file input opens its chooser on Space or Enter natively; it only has to be focusable.
    input.focus();
    expect(document.activeElement).toBe(input);
    expect(input.tabIndex).toBeGreaterThanOrEqual(0);
  });
});

describe("ResumeUploadField", () => {
  test("offers an Upload PDF control and a PDF-only file input posted as resume_pdf", () => {
    const { container } = render(<ResumeUploadField onExtracted={() => {}} />);
    expect(screen.getByText("Upload PDF")).toBeTruthy();
    expect(screen.getByText("No file chosen")).toBeTruthy();
    const input = fileInput(container);
    expect(input.type).toBe("file");
    expect(input.accept).toBe("application/pdf");
  });

  test("sends the file to the extract route and hands the markdown to the caller", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ markdown: "# Ada\nBackend" }) });
    const onExtracted = vi.fn();
    const { container } = render(<ResumeUploadField onExtracted={onExtracted} />);
    pick(container, pdf());
    await status("Extracted — review the text below, then Save.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/resume/extract");
    expect(init.method).toBe("POST");
    expect((init.body as FormData).get("file")).toBeInstanceOf(File);
    expect(onExtracted).toHaveBeenCalledWith("# Ada\nBackend");
    expect(screen.getByText("cv.pdf")).toBeTruthy();
  });

  test("says so, in the same words, when the route refuses or the reply is not markdown or the request fails", async () => {
    const message = "Couldn't read that file — paste your résumé text below instead.";
    const onExtracted = vi.fn();
    const { container } = render(<ResumeUploadField onExtracted={onExtracted} />);
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({}) });
    pick(container, pdf());
    await status(message);
    cleanup();

    const second = render(<ResumeUploadField onExtracted={onExtracted} />);
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ markdown: 3 }) });
    pick(second.container, pdf());
    await status(message);
    cleanup();

    const third = render(<ResumeUploadField onExtracted={onExtracted} />);
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    pick(third.container, pdf());
    await status(message);
    expect(onExtracted).not.toHaveBeenCalled();
  });

  test("an earlier response cannot replace a later file's text or status", async () => {
    const first = Promise.withResolvers<Response>();
    fetchMock.mockReturnValueOnce(first.promise).mockResolvedValueOnce(Response.json({ markdown: "Second" }));
    const onExtracted = vi.fn();
    const { container } = render(<ResumeUploadField onExtracted={onExtracted} />);
    pick(container, pdf());
    pick(container, new File(["%PDF"], "second.pdf", { type: "application/pdf" }));
    await status("Extracted — review the text below, then Save.");
    await act(async () => first.resolve(Response.json({ markdown: "First" })));
    expect(onExtracted.mock.calls).toEqual([["Second"]]);
    expect(screen.getByText("second.pdf")).toBeTruthy();
  });

  test("removing a PDF cancels extraction and ignores a late response", async () => {
    const pending = Promise.withResolvers<Response>();
    fetchMock.mockReturnValueOnce(pending.promise);
    const onExtracted = vi.fn();
    const { container } = render(<ResumeUploadField onExtracted={onExtracted} />);
    pick(container, pdf());
    fireEvent.click(screen.getByRole("button", { name: "Remove PDF" }));
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => pending.resolve(Response.json({ markdown: "Discarded text" })));
    expect(onExtracted).not.toHaveBeenCalled();
    expect(screen.getByText("No file chosen")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove PDF" })).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("");
  });

  test("also protects edits made while the file was being read", async () => {
    const pending = Promise.withResolvers<Response>();
    fetchMock.mockReturnValueOnce(pending.promise);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const onExtracted = vi.fn();
    const { container, rerender } = render(<ResumeUploadField onExtracted={onExtracted} />);
    pick(container, pdf());
    rerender(<ResumeUploadField hasUnsavedText onExtracted={onExtracted} />);
    pending.resolve(Response.json({ markdown: "From the PDF" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(onExtracted).not.toHaveBeenCalled();
  });

  test("shows Extracting… while the request is in flight", async () => {
    let finish!: (value: unknown) => void;
    fetchMock.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const { container } = render(<ResumeUploadField onExtracted={() => {}} />);
    pick(container, pdf());
    expect(await status("Extracting…")).toBeTruthy();
    finish({ ok: true, json: async () => ({ markdown: "x" }) });
    await status("Extracted — review the text below, then Save.");
  });

  test("asks before replacing unsaved text, and keeps the edits when declined", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ markdown: "new" }) });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const onExtracted = vi.fn();
    const { container } = render(<ResumeUploadField hasUnsavedText onExtracted={onExtracted} />);
    pick(container, pdf());
    await status("Extraction ready — your unsaved résumé edits were kept.");
    expect(confirm).toHaveBeenCalledWith("Replace your unsaved résumé edits with the extracted PDF text?");
    expect(onExtracted).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    pick(container, pdf());
    await waitFor(() => expect(onExtracted).toHaveBeenCalledWith("new"));
  });
});
