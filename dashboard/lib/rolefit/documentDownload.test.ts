// The shared PDF downloads for generated documents: the file name, and the plain text
// handed to downloadPdf as its fallback. downloadPdf itself (jsPDF, the browser save) is mocked.
import { beforeEach, expect, test, vi } from "vitest";

const m = vi.hoisted(() => ({ downloadPdf: vi.fn() }));
vi.mock("@/lib/rolefit/downloadPdf", () => ({ downloadPdf: m.downloadPdf }));

import { documentFilename, downloadCoverLetterPdf, downloadResumePdf } from "@/lib/rolefit/documentDownload";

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

beforeEach(() => {
  m.downloadPdf.mockReset().mockResolvedValue(undefined);
});

test("file names carry the document, company and title, without characters a file name cannot hold", () => {
  expect(documentFilename("resume", { company: "Acme", title: "Staff Engineer" })).toBe("Resume - Acme - Staff Engineer.pdf");
  expect(documentFilename("cover", { company: "A/B: Labs", title: 'Engineer "II" <Remote>?' })).toBe(
    "Cover Letter - A B  Labs - Engineer  II   Remote  .pdf",
  );
});

test("the résumé download falls back to the résumé's plain text", async () => {
  await downloadResumePdf({ company: "Acme", title: "Staff Engineer" }, RESUME);
  const [filename, render, fallback] = m.downloadPdf.mock.calls[0];
  expect(filename).toBe("Resume - Acme - Staff Engineer.pdf");
  expect(typeof render).toBe("function");
  expect(fallback).toContain("Ada Lovelace");
  expect(fallback).toContain("Wrote the first program.");
});

test("the cover letter download renders the given text, wrapped, and falls back to it", async () => {
  const text = "Dear Hiring Manager,\n\nI build engines.\n";
  await downloadCoverLetterPdf({ company: "Acme", title: "Staff Engineer" }, text);
  const [filename, render, fallback] = m.downloadPdf.mock.calls[0];
  expect(filename).toBe("Cover Letter - Acme - Staff Engineer.pdf");
  expect(fallback).toBe(text);
  const doc = {
    internal: { pageSize: { getWidth: () => 612 } },
    setFont: vi.fn(),
    setFontSize: vi.fn(),
    setTextColor: vi.fn(),
    splitTextToSize: vi.fn((line: string) => [line]),
    addPage: vi.fn(),
    text: vi.fn(),
  };
  render(doc);
  expect(doc.text.mock.calls.map(([line]) => line)).toEqual(["Dear Hiring Manager,", "I build engines."]);
  expect(doc.addPage).not.toHaveBeenCalled();
});
