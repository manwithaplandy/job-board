// @vitest-environment jsdom
// The documents page (plan Task 1.11). The server actions and fetch are mocked.
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { GeneratedDocuments } from "@/lib/workspaces/generatedDocuments";
import type { ResumeVersion } from "@/lib/workspaces/resumeVersions";
import type { DocumentMeta } from "@/lib/workspaces/types";

const actions = vi.hoisted(() => ({
  deleteDocumentAction: vi.fn(),
  useAsResumeAction: vi.fn(),
  restoreResumeVersionAction: vi.fn(),
  readGeneratedDocumentAction: vi.fn(),
  downloadResumePdf: vi.fn(),
  downloadCoverLetterPdf: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/app/actions/documents", () => ({
  deleteDocumentAction: actions.deleteDocumentAction,
  useAsResumeAction: actions.useAsResumeAction,
  restoreResumeVersionAction: actions.restoreResumeVersionAction,
  readGeneratedDocumentAction: actions.readGeneratedDocumentAction,
}));
vi.mock("@/lib/rolefit/documentDownload", () => ({
  downloadResumePdf: actions.downloadResumePdf,
  downloadCoverLetterPdf: actions.downloadCoverLetterPdf,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: actions.refresh }) }));

import { DocumentsPage } from "./DocumentsPage";

const DOC_OK = "44444444-4444-4444-8444-444444444444";
const DOC_EMPTY = "55555555-5555-4555-8555-555555555555";

function doc(id: string, filename: string, extraction: DocumentMeta["extraction"]): DocumentMeta {
  return { id, kind: "other", filename, mime: "application/pdf", bytes: 20480, extraction, createdAt: "2026-11-24T00:00:00.000Z" };
}
const versions: ResumeVersion[] = [
  { version: 2, source: "upload", documentId: DOC_OK, text: "Earlier résumé two", createdAt: "2026-11-22T00:00:00.000Z" },
  { version: 1, source: "restore", documentId: null, text: "Earlier résumé one", createdAt: "2026-11-20T00:00:00.000Z" },
];
function generated(jobId: string, over: Partial<GeneratedDocuments> = {}): GeneratedDocuments {
  return {
    job: { jobId, title: `Title ${jobId}`, company: "Acme", location: null, remote: true, url: `https://jobs.example.com/${jobId}`, firstSeenAt: "2026-11-01T00:00:00.000Z", ageDays: 3, closed: false },
    status: "prepared",
    resume: true,
    cover: true,
    outdated: false,
    preparedAt: "2026-11-23T00:00:00.000Z",
    ...over,
  };
}

const RESUME = {
  name: "Ada Lovelace",
  contact: "ada@example.com",
  headline: "Staff engineer",
  summary: "Builds engines.",
  skills: ["Analysis"],
  experience: [{ role: "Engineer", company: "Analytical Engines", dates: "1840-1843", bullets: ["Wrote the first program."] }],
  education: [],
  certifications: [],
};

const props = () => ({
  resume: { text: "Current résumé text", updatedAt: "2026-11-24T00:00:00.000Z" },
  versions,
  documents: [doc(DOC_OK, "cv.pdf", "ok"), doc(DOC_EMPTY, "scan.pdf", "empty")],
  generated: [generated("a"), generated("b", { outdated: true, cover: false })],
});

let now = 0; // never reset: the last press is remembered across tests
/** The native file input, labelled by the "Add a file" pill. */
const fileInput = () => screen.getByLabelText("Add a file") as HTMLInputElement;

// The server actions revalidate their own page (#89), so nothing calls router.refresh(): a test waits for the
// action and then for the transition around it to end.
async function settled(action: { mock: { calls: unknown[] } }) {
  await waitFor(() => expect(action.mock.calls.length).toBeGreaterThan(0));
  await act(async () => {});
}

beforeEach(() => {
  // A press within 400ms of another on a confirmation's buttons is taken for a double tap (ArmedButton).
  vi.spyOn(performance, "now").mockImplementation(() => (now += 1000));
  for (const fn of [actions.deleteDocumentAction, actions.useAsResumeAction, actions.restoreResumeVersionAction]) {
    fn.mockReset().mockResolvedValue({ ok: true });
  }
  actions.readGeneratedDocumentAction.mockReset().mockResolvedValue({ ok: true, document: { resume: RESUME, coverText: "Dear Hiring Manager,\n\nHello.\n" } });
  actions.downloadResumePdf.mockReset().mockResolvedValue(undefined);
  actions.downloadCoverLetterPdf.mockReset().mockResolvedValue(undefined);
  actions.refresh.mockReset();
  vi.unstubAllGlobals();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("an upload with extraction 'empty' says the file had no readable text and cannot be used as the résumé", () => {
  render(<DocumentsPage {...props()} />);
  const empty = screen.getByRole("article", { name: "scan.pdf" });
  expect(empty.textContent).toContain("No readable text");
  expect(empty.textContent).toContain("cannot be used as your résumé");
  expect(within(empty).queryByRole("button", { name: "Use as résumé" })).toBeNull();
  const ok = screen.getByRole("article", { name: "cv.pdf" });
  expect(ok.textContent).toContain("Text read");
  expect(within(ok).getByRole("button", { name: "Use as résumé" })).toBeTruthy();
});

test("Use as résumé asks for confirmation before calling the action", async () => {
  render(<DocumentsPage {...props()} />);
  const ok = screen.getByRole("article", { name: "cv.pdf" });
  fireEvent.click(within(ok).getByRole("button", { name: "Use as résumé" }));
  expect(actions.useAsResumeAction).not.toHaveBeenCalled();
  expect(ok.textContent).toContain("Replace your résumé with the text from cv.pdf?");
  fireEvent.click(within(ok).getByRole("button", { name: "Cancel" }));
  expect(actions.useAsResumeAction).not.toHaveBeenCalled();
  fireEvent.click(within(ok).getByRole("button", { name: "Use as résumé" }));
  fireEvent.click(within(ok).getByRole("button", { name: "Replace résumé" }));
  await waitFor(() => expect(actions.useAsResumeAction).toHaveBeenCalledWith(DOC_OK));
  // useAsResumeAction already revalidates /documents; no redundant client router.refresh().
  expect(actions.refresh).not.toHaveBeenCalled();
});

test("a refused replacement shows its message", async () => {
  actions.useAsResumeAction.mockResolvedValueOnce({ ok: false, message: "Résumé text is too long (max 50,000 characters)." });
  render(<DocumentsPage {...props()} />);
  const ok = screen.getByRole("article", { name: "cv.pdf" });
  fireEvent.click(within(ok).getByRole("button", { name: "Use as résumé" }));
  fireEvent.click(within(ok).getByRole("button", { name: "Replace résumé" }));
  expect(await screen.findByText("Résumé text is too long (max 50,000 characters).")).toBeTruthy();
  expect(actions.refresh).not.toHaveBeenCalled();
});

test("earlier résumé versions offer Restore after a confirmation", async () => {
  render(<DocumentsPage {...props()} />);
  const list = screen.getByRole("list", { name: "Earlier résumés" });
  const items = within(list).getAllByRole("listitem");
  expect(items).toHaveLength(2);
  expect(items[0].textContent).toContain("Replaced when you used an upload");
  fireEvent.click(within(items[1]).getByRole("button", { name: "Restore" }));
  fireEvent.click(within(items[1]).getByRole("button", { name: "Restore this version" }));
  await waitFor(() => expect(actions.restoreResumeVersionAction).toHaveBeenCalledWith(1));
});

test("Delete asks first, then calls the action", async () => {
  render(<DocumentsPage {...props()} />);
  const empty = screen.getByRole("article", { name: "scan.pdf" });
  fireEvent.click(within(empty).getByRole("button", { name: "Delete" }));
  expect(actions.deleteDocumentAction).not.toHaveBeenCalled();
  fireEvent.click(within(empty).getByRole("button", { name: "Delete permanently" }));
  await waitFor(() => expect(actions.deleteDocumentAction).toHaveBeenCalledWith(DOC_EMPTY));
});

test("a generated document whose job URL is not http(s) shows the title without a link", () => {
  const bad = generated("c");
  render(<DocumentsPage {...props()} generated={[{ ...bad, job: { ...bad.job, url: "javascript:alert(1)" } }]} />);
  const list = screen.getByRole("list", { name: "Generated documents" });
  expect(within(list).queryByRole("link", { name: "Title c" })).toBeNull();
  expect(within(list).getByText("Title c")).toBeTruthy();
});

test("generated documents link to their job and show Outdated when the profile changed", () => {
  render(<DocumentsPage {...props()} />);
  const list = screen.getByRole("list", { name: "Generated documents" });
  const rows = within(list).getAllByRole("listitem");
  const link = within(rows[1]).getByRole("link", { name: "Title b" });
  expect(link.getAttribute("href")).toBe("https://jobs.example.com/b");
  expect(rows[1].textContent).toContain("Outdated");
  expect(rows[1].textContent).toContain("Résumé");
  expect(rows[1].textContent).not.toContain("Cover letter");
  expect(rows[0].textContent).not.toContain("Outdated");
  expect(rows[0].textContent).toContain("Cover letter");
});

test("View résumé reads the job's documents once, shows the text, and downloads and copies it", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  render(<DocumentsPage {...props()} />);
  const row = within(screen.getByRole("list", { name: "Generated documents" })).getAllByRole("listitem")[0];
  expect(actions.readGeneratedDocumentAction).not.toHaveBeenCalled();
  fireEvent.click(within(row).getByRole("button", { name: "View résumé" }));
  await waitFor(() => expect(row.textContent).toContain("Wrote the first program."));
  expect(actions.readGeneratedDocumentAction).toHaveBeenCalledWith("a");
  expect(within(row).getByRole("button", { name: "Hide résumé" }).getAttribute("aria-expanded")).toBe("true");

  fireEvent.click(within(row).getByRole("button", { name: "Download PDF" }));
  await waitFor(() => expect(actions.downloadResumePdf).toHaveBeenCalledTimes(1));
  expect(actions.downloadResumePdf.mock.calls[0][0]).toMatchObject({ company: "Acme", title: "Title a" });
  expect(actions.downloadResumePdf.mock.calls[0][1]).toEqual(RESUME);
  fireEvent.click(within(row).getByRole("button", { name: "Copy" }));
  await waitFor(() => expect(within(row).getByRole("button", { name: "Copied" })).toBeTruthy());
  expect(writeText.mock.calls[0][0]).toContain("Ada Lovelace");

  // The cover letter comes from the same read.
  fireEvent.click(within(row).getByRole("button", { name: "View cover letter" }));
  await waitFor(() => expect(row.textContent).toContain("Dear Hiring Manager,"));
  expect(row.textContent).not.toContain("Wrote the first program.");
  expect(actions.readGeneratedDocumentAction).toHaveBeenCalledTimes(1);
  fireEvent.click(within(row).getByRole("button", { name: "Download PDF" }));
  await waitFor(() => expect(actions.downloadCoverLetterPdf).toHaveBeenCalledTimes(1));
  expect(actions.downloadCoverLetterPdf.mock.calls[0][1]).toBe("Dear Hiring Manager,\n\nHello.\n");
  fireEvent.click(within(row).getByRole("button", { name: "Hide cover letter" }));
  expect(row.textContent).not.toContain("Dear Hiring Manager,");
});

test("a job with only a résumé offers no cover letter, and a failed read says so without controls", async () => {
  actions.readGeneratedDocumentAction.mockResolvedValue({ ok: false, message: "That document is no longer available." });
  render(<DocumentsPage {...props()} />);
  const row = within(screen.getByRole("list", { name: "Generated documents" })).getAllByRole("listitem")[1];
  expect(within(row).queryByRole("button", { name: "View cover letter" })).toBeNull();
  fireEvent.click(within(row).getByRole("button", { name: "View résumé" }));
  await waitFor(() => expect(row.textContent).toContain("That document is no longer available."));
  expect(within(row).queryByRole("button", { name: "Download PDF" })).toBeNull();
});

test("a document that does not parse reads as unreadable, with no download", async () => {
  actions.readGeneratedDocumentAction.mockResolvedValue({ ok: true, document: { resume: null, coverText: null } });
  render(<DocumentsPage {...props()} />);
  const row = within(screen.getByRole("list", { name: "Generated documents" })).getAllByRole("listitem")[0];
  fireEvent.click(within(row).getByRole("button", { name: "View résumé" }));
  await waitFor(() => expect(row.textContent).toContain("This résumé could not be read."));
  expect(within(row).queryByRole("button", { name: "Download PDF" })).toBeNull();
});

test("uploading posts the chosen file to the upload route and refreshes", async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ document: doc("x", "notes.md", "ok") }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  render(<DocumentsPage {...props()} />);
  const input = fileInput();
  const file = new File(["hello"], "notes.md", { type: "text/markdown" });
  fireEvent.change(input, { target: { files: [file] } });
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/agent/upload");
  expect((init.body as FormData).get("file")).toBe(file);
  await waitFor(() => expect(actions.refresh).toHaveBeenCalled());
});

test("a refused upload shows the reason", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "type_mismatch" }), { status: 415 })));
  render(<DocumentsPage {...props()} />);
  fireEvent.change(fileInput(), { target: { files: [new File(["x"], "a.jpg", { type: "image/jpeg" })] } });
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));
  expect(await screen.findByText("That file's contents do not match its type.")).toBeTruthy();
});

test("app/documents/page.tsx imports no mutation helper", () => {
  const source = readFileSync("app/documents/page.tsx", "utf8");
  const imports = [...source.matchAll(/^import[^;]*?from\s+"([^"]+)"/gms)].map((m) => m[0]);
  for (const line of imports) {
    expect(line).not.toMatch(/deleteDocument|createDocument|setResumeFromDocument|restoreResumeVersion|withUserMutation|@\/app\/actions\//);
  }
});

test("a confirmation opens with focus on its Cancel, and Cancel puts focus back on the button that asked", async () => {
  render(<DocumentsPage {...props()} />);
  const ok = screen.getByRole("article", { name: "cv.pdf" });
  within(ok).getByRole("button", { name: "Delete" }).focus();
  fireEvent.click(within(ok).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(document.activeElement).toBe(within(ok).getByRole("button", { name: "Cancel" })));
  fireEvent.click(within(ok).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(document.activeElement).toBe(within(ok).getByRole("button", { name: "Delete" })));
  expect(actions.deleteDocumentAction).not.toHaveBeenCalled();
});

test("a double press on Delete permanently deletes once", async () => {
  render(<DocumentsPage {...props()} />);
  const empty = screen.getByRole("article", { name: "scan.pdf" });
  fireEvent.click(within(empty).getByRole("button", { name: "Delete" }));
  // Both presses on the confirmation read the same instant: the second is a double tap's second tap.
  vi.spyOn(performance, "now").mockReturnValue((now += 1e6));
  const confirm = within(empty).getByRole("button", { name: "Delete permanently" });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await settled(actions.deleteDocumentAction);
  expect(actions.deleteDocumentAction).toHaveBeenCalledTimes(1);
  // deleteDocumentAction already revalidates /documents; no redundant client router.refresh().
  expect(actions.refresh).not.toHaveBeenCalled();
  expect(actions.deleteDocumentAction).toHaveBeenCalledWith(DOC_EMPTY);
});

test("a failed delete says so in an alert and closes the confirmation", async () => {
  actions.deleteDocumentAction.mockRejectedValue(new Error("nope"));
  render(<DocumentsPage {...props()} />);
  const empty = screen.getByRole("article", { name: "scan.pdf" });
  fireEvent.click(within(empty).getByRole("button", { name: "Delete" }));
  fireEvent.click(within(empty).getByRole("button", { name: "Delete permanently" }));
  await waitFor(() => expect(screen.getAllByRole("alert").some((a) => a.textContent === "That change could not be saved. Try again.")).toBe(true));
  expect(actions.refresh).not.toHaveBeenCalled();
  expect(within(empty).getByRole("button", { name: "Delete" })).toBeTruthy();
});

test("a success message is announced in a status region", async () => {
  render(<DocumentsPage {...props()} />);
  const ok = screen.getByRole("article", { name: "cv.pdf" });
  fireEvent.click(within(ok).getByRole("button", { name: "Use as résumé" }));
  fireEvent.click(within(ok).getByRole("button", { name: "Replace résumé" }));
  await waitFor(() => expect(screen.getAllByRole("status").some((r) => r.textContent === "cv.pdf is now your résumé.")).toBe(true));
});

test("Upload is unavailable until a file is chosen, and the résumé text opens on demand", () => {
  render(<DocumentsPage {...props()} />);
  expect(screen.getByRole("button", { name: "Upload" }).getAttribute("aria-disabled")).toBe("true");
  expect(screen.queryByText("Current résumé text")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show résumé text" }));
  expect(screen.getByText("Current résumé text")).toBeTruthy();
});

test("the generated documents list names each job's résumé and cover letter in words", () => {
  render(<DocumentsPage {...props()} />);
  const rows = within(screen.getByRole("list", { name: "Generated documents" })).getAllByRole("listitem");
  expect(rows).toHaveLength(2);
  expect(rows[0].textContent).toContain("Résumé");
  expect(rows[0].textContent).toContain("Cover letter");
});
