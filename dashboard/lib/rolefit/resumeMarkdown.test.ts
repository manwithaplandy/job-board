import { describe, expect, test } from "vitest";

import { resumeTextToMarkdown } from "@/lib/rolefit/resumeMarkdown";
import { parseProfileText } from "@/lib/rolefit/parseProfile";

describe("resumeTextToMarkdown", () => {
  test("no résumé (null, empty or whitespace) is null, never an empty string", () => {
    expect(resumeTextToMarkdown(null)).toBeNull();
    expect(resumeTextToMarkdown(undefined)).toBeNull();
    expect(resumeTextToMarkdown("")).toBeNull();
    expect(resumeTextToMarkdown("  \n\t\n ")).toBeNull();
  });

  test("an uploaded file's text (already markdown) passes through unchanged but trimmed", () => {
    const md = "# Jane Doe\n\njane@example.test\n\n## Experience\n\n### Acme\n\n#### Engineer · 2019 – Present\n\n- Built things\n";
    expect(resumeTextToMarkdown(`\n\n${md}\n\n`)).toBe(md);
  });

  test("pasted plain text becomes markdown: name heading, section headings, bullets", () => {
    const pasted = [
      "Jane Doe",
      "jane@example.test | 555-0100",
      "",
      "EXPERIENCE",
      "Senior Engineer",
      "Acme",
      "Jan 2019 - Present",
      "• Built the billing system",
      "● Led a team of four",
      "",
      "Education",
      "BS Computer Science",
    ].join("\r\n");
    expect(resumeTextToMarkdown(pasted)).toBe(
      [
        "# Jane Doe",
        "",
        "jane@example.test | 555-0100",
        "",
        "## Experience",
        "",
        "Senior Engineer",
        "Acme",
        "Jan 2019 - Present",
        "- Built the billing system",
        "- Led a team of four",
        "",
        "## Education",
        "",
        "BS Computer Science",
        "",
      ].join("\n"),
    );
  });

  test("lifting pasted text drops no line of content", () => {
    const pasted = "Jane Doe\nSKILLS\nTypeScript, Go\n▪ Kubernetes\nPROJECTS\nA side project with a 2023 launch";
    const md = resumeTextToMarkdown(pasted)!;
    for (const word of ["Jane Doe", "Skills", "TypeScript, Go", "Kubernetes", "Projects", "A side project with a 2023 launch"]) {
      expect(md).toContain(word);
    }
  });

  test("the lifted markdown parses to at least what the pasted text did", () => {
    const pasted = "Jane Doe\njane@example.test\nEXPERIENCE\nJan 2019 - Present\nSenior Engineer\nAcme\n- Built\nEDUCATION\nBS Computer Science";
    const before = parseProfileText(pasted);
    const after = parseProfileText(resumeTextToMarkdown(pasted));
    expect(after.name).toBe(before.name);
    expect(after.contact).toBe(before.contact);
    // The flat-text parser finds no education here; the markdown one does.
    expect(before.educationEntries).toEqual([]);
    expect(after.educationEntries).toEqual(["BS Computer Science"]);
  });
});
