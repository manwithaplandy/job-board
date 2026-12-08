// Browser downloads of a generated résumé or cover letter as a PDF, shared by the agent's
// document blocks and the documents page so the file name and layout have one definition.
// Client-only at call time (downloadPdf lazy-loads jsPDF and saves through the browser).
import { downloadPdf } from "@/lib/rolefit/downloadPdf";
import { renderResumePdf } from "@/lib/rolefit/resumePdf";
import { composeResumeText } from "@/lib/rolefit/resumeText";
import type { TailoredResume } from "@/lib/rolefit/resumeSchema";

/** The job a document was written for, as the file name needs it. */
export interface DocumentJob {
  company: string;
  title: string;
}

const fileSafe = (s: string) => s.replace(/[\\/:*?"<>|]/g, " ");

/** "Resume - Acme - Staff Engineer.pdf", with the characters a file name cannot hold replaced. */
export function documentFilename(kind: "resume" | "cover", job: DocumentJob): string {
  return fileSafe(`${kind === "resume" ? "Resume" : "Cover Letter"} - ${job.company} - ${job.title}.pdf`);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- jsPDF is lazy-loaded untyped (lib/rolefit/downloadPdf.ts)
function renderLetterPdf(doc: any, text: string) {
  const width: number = doc.internal.pageSize.getWidth();
  const margin = 56;
  let y = 72;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.setTextColor(31, 36, 48);
  for (const line of text.split("\n")) {
    if (line.trim() === "") {
      y += 10;
      continue;
    }
    for (const wrapped of doc.splitTextToSize(line, width - 2 * margin) as string[]) {
      if (y > 720) {
        doc.addPage();
        y = 72;
      }
      doc.text(wrapped, margin, y);
      y += 16;
    }
  }
}

/** Saves the tailored résumé as a PDF (a .txt of the same text when jsPDF cannot load). */
export function downloadResumePdf(job: DocumentJob, resume: TailoredResume): Promise<void> {
  return downloadPdf(documentFilename("resume", job), (doc) => renderResumePdf(doc, resume), composeResumeText(resume));
}

/** Saves the cover letter, as the user will send it, as a PDF (a .txt when jsPDF cannot load). */
export function downloadCoverLetterPdf(job: DocumentJob, text: string): Promise<void> {
  return downloadPdf(documentFilename("cover", job), (doc) => renderLetterPdf(doc, text), text);
}
