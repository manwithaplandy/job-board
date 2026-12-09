import type { ReactNode } from "react";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Markdown, type MarkdownComponents } from "@astryxdesign/core/Markdown";
import { createMarkdownPlugin, createMarkdownTextTransform } from "@astryxdesign/core/Markdown/plugins";
import "./agent-markdown.css";

// The assistant's text, drawn as markdown (headings, lists, bold, tables, code) so an
// answer reads cleanly instead of showing raw "-" and "**" marks (Andrew 2026-11-27). Astryx
// Markdown (the proof file's "Markdown" decision); react-markdown is no longer used here.
//
// The spec's control "No model-authored links or images" (05-redesign-spec.md, section 10)
// still holds, so this renderer can't become an exfiltration path:
// - raw HTML in prose is dropped by a parser-level transform (`dropRawHtml`, below), never parsed or injected
//   (react-markdown's `skipHtml` did this before; Astryx Markdown would show the tags as text); code keeps its tags;
// - a link renders as its plain text with no href, so nothing is clickable or prefetched;
// - an image renders as nothing but its alt text, so no request is ever made for it;
// - bare URLs are not autolinked (Astryx's `autolink` is left off).
// Everything is built as React elements; there is no dangerouslySetInnerHTML.

// A fenced code block scrolls sideways inside its own box and never wraps (Task 10 fix round 1, a ruling: the old
// page scrolled it; a wrapped line broke inside identifiers). Astryx Markdown draws its own code block wrapped, so
// each fence is drawn here with Astryx CodeBlock, unwrapped: its viewport is the scroller, a group named by the
// language ("Code" without one) that takes Tab while it overflows and draws the theme's focus ring, and Copy still
// returns the exact code. The wrapper keeps Markdown's spacing around a code block (agent-markdown.css).
function CodeFence({ code, language }: { code: string; language?: string }) {
  return (
    <div className="agent-markdown__code" data-part="code">
      <CodeBlock code={code} language={language === "diff" ? "plaintext" : language} isDiff={language === "diff"} isCollapsible isWrapped={false} />
    </div>
  );
}

const components: Partial<MarkdownComponents> = {
  code: CodeFence,
  link: ({ children }) => <span data-md-link-text>{children}</span>,
  image: ({ alt }) => (alt ? <span data-md-image-alt>{alt}</span> : null),
};

// Raw HTML is dropped where the parser has already told code from prose: Astryx's text transform runs only over
// eligible prose text (headings, paragraphs, emphasis, table cells) and never over code spans, code blocks, links,
// images or math, so a tag inside any kind of code stays as the code's text. Astryx's parser makes no HTML node:
// a tag in prose arrives as text and would be shown as written; this takes it out, and an element whose content
// goes with it (a script, a style, a frame) takes its content too. An autolink (<https://…>) or an email in angle
// brackets is not a tag and is kept.
const RAW_HTML =
  /<(script|style|iframe|object|embed|noscript|template|textarea)\b[\s\S]*?<\/\1\s*>|<\/?(?![a-z][a-z0-9+.-]*:)[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>|<!--[\s\S]*?-->/gi;

const dropRawHtml = createMarkdownPlugin({
  name: "agent-drop-raw-html",
  apiVersion: 1,
  transform: createMarkdownTextTransform({
    pattern: RAW_HTML,
    replace: () => [],
  }),
});
const PLUGINS = [dropRawHtml] as const;

export function AgentMarkdown({ text }: { text: string }): ReactNode {
  return (
    <div className="agent-markdown" data-part="markdown">
      <Markdown components={components} plugins={PLUGINS} contentWidth="72ch">
        {text}
      </Markdown>
    </div>
  );
}
