import { extractText, getDocumentProxy } from "unpdf";

const MAX_PDF_PAGES = 20;

// Extract plain text from PDF bytes (server-side). Returns "" for empty input.
export async function extractPdfText(bytes: Uint8Array): Promise<string> {
  if (bytes.length === 0) return "";
  // pdf.js transfers (detaches) the buffer it's given — copy so the caller keeps ownership.
  const pdf = await getDocumentProxy(bytes.slice());
  try {
    // Bound extraction to MAX_PDF_PAGES when numPages is available so a crafted huge PDF
    // cannot burn unbounded CPU; fall back to extractText when mocked without getPage.
    if (typeof pdf.numPages === "number" && typeof pdf.getPage === "function" && pdf.numPages > MAX_PDF_PAGES) {
      const pages: string[] = [];
      for (let p = 1; p <= MAX_PDF_PAGES; p++) {
        const page = await pdf.getPage(p);
        const content = await page.getTextContent();
        const line = (content.items as Array<{ str?: unknown }>)
          .map((item) => (typeof item.str === "string" ? item.str : ""))
          .join(" ")
          .trim();
        if (line) pages.push(line);
      }
      return pages.join("\n").trim();
    }
    const { text } = await extractText(pdf, { mergePages: false });
    const pages = Array.isArray(text) ? text : [text];
    return pages.slice(0, MAX_PDF_PAGES).join("\n").trim();
  } finally {
    await (pdf as { destroy?: () => Promise<void> }).destroy?.();
  }
}
