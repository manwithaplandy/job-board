import type { ReactNode } from "react";
import { Markdown, type MarkdownComponents } from "@astryxdesign/core/Markdown";

// The assistant's text, drawn as markdown (headings, lists, bold, tables, code) so an
// answer reads cleanly instead of showing raw "-" and "**" marks (Andrew 2026-11-27). Astryx
// Markdown (the proof file's "Markdown" decision); react-markdown is no longer used here.
//
// The spec's control "No model-authored links or images" (05-redesign-spec.md, section 10)
// still holds, so this renderer can't become an exfiltration path:
// - raw HTML in the text is dropped before parsing (`dropRawHtml`), never parsed or injected
//   (react-markdown's `skipHtml` did this before; Astryx Markdown would show the tags as text);
// - a link renders as its plain text with no href, so nothing is clickable or prefetched;
// - an image renders as nothing but its alt text, so no request is ever made for it;
// - bare URLs are not autolinked (Astryx's `autolink` is left off).
// Everything is built as React elements; there is no dangerouslySetInnerHTML.

const components: Partial<MarkdownComponents> = {
  link: ({ children }) => <span data-md-link-text>{children}</span>,
  image: ({ alt }) => (alt ? <span data-md-image-alt>{alt}</span> : null),
};

// Elements whose content goes with them (react-markdown dropped a whole HTML block), then any other
// tag. An autolink (<https://…>) or an email in angle brackets is not a tag and is kept.
const RAW_BLOCK = /<(script|style|iframe|object|embed|noscript|template|textarea)\b[\s\S]*?<\/\1\s*>/gi;
const RAW_TAG = /<\/?(?![a-z][a-z0-9+.-]*:)[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>|<!--[\s\S]*?-->/gi;
// Code keeps its text exactly: fenced blocks and inline code spans are left alone.
const CODE = /(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`)/g;

/** The text with raw HTML taken out, outside code. */
export function dropRawHtml(text: string): string {
  return text
    .split(CODE)
    .map((piece, i) => (i % 2 === 1 ? piece : piece.replace(RAW_BLOCK, "").replace(RAW_TAG, "")))
    .join("");
}

export function AgentMarkdown({ text }: { text: string }): ReactNode {
  return (
    <div className="agent-markdown" data-part="markdown">
      <Markdown components={components} contentWidth="72ch">
        {dropRawHtml(text)}
      </Markdown>
    </div>
  );
}
