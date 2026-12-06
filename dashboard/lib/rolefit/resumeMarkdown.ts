// RUNTIME-PURE. The résumé as markdown, whichever way it reached the profile.
//
// profiles.resume_text is the one source of truth for the résumé. An uploaded file is
// converted to markdown when it is uploaded (fileToResumeMarkdown) and only that text is
// kept as the résumé; the file itself is archival. Pasted text is stored as the user typed
// it, which may be markdown or flat plain text. This function gives every reader the same
// format: markdown passes through, and flat text is lifted into markdown (the first line
// becomes the `#` name, section-keyword lines become `##` headings, bullet glyphs become
// `- `) without dropping or rewording any line.
import { isHeadingLine } from "@/lib/rolefit/parseProfile";

const MARKDOWN_HEADING_RE = /^#{1,6}\s/m;
// ● • ▪ ◦ ‣ · ⁃ ∙ at the start of a line, as parseProfile's BULLET_RE.
const BULLET_GLYPH_RE = /^[●•▪◦‣·⁃∙]\s*/;

function titleCase(line: string): string {
  return line.toLowerCase().replace(/(^|[\s/&-])([a-z])/g, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}

/** The résumé as markdown, or null when there is no résumé text (never an empty string). */
export function resumeTextToMarkdown(text: string | null | undefined): string | null {
  const trimmed = (text ?? "").replace(/\r\n?/g, "\n").trim();
  if (trimmed === "") return null;
  if (MARKDOWN_HEADING_RE.test(trimmed)) return `${trimmed}\n`;

  const out: string[] = [];
  let named = false;
  // Headings sit between blank lines; consecutive blank lines collapse to one.
  const blank = () => {
    if (out.length > 0 && out[out.length - 1] !== "") out.push("");
  };
  for (const raw of trimmed.split("\n")) {
    const line = raw.trim();
    if (line === "") {
      blank();
    } else if (isHeadingLine(line)) {
      blank();
      out.push(`## ${titleCase(line)}`, "");
      named = true;
    } else if (!named) {
      out.push(`# ${line}`, "");
      named = true;
    } else {
      const bullet = line.match(BULLET_GLYPH_RE);
      out.push(bullet ? `- ${line.slice(bullet[0].length)}` : line);
    }
  }
  return `${out.join("\n").trim()}\n`;
}
