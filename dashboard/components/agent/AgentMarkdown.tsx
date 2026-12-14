import { useLayoutEffect, useRef, type ReactNode } from "react";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Markdown, type MarkdownComponents } from "@astryxdesign/core/Markdown";
import { createMarkdownPlugin, type MarkdownExtensionNode } from "@astryxdesign/core/Markdown/plugins";
import "./agent-markdown.css";

// The assistant's text, drawn as markdown (headings, lists, bold, tables, code) so an
// answer reads cleanly instead of showing raw "-" and "**" marks (Andrew 2026-11-27). Astryx
// Markdown (the proof file's "Markdown" decision); react-markdown is no longer used here.
//
// The spec's control "No model-authored links or images" (05-redesign-spec.md, section 10)
// still holds, so this renderer can't become an exfiltration path:
// - raw HTML in prose is dropped by a parser-level syntax rule (`dropRawHtml`, below), never parsed or injected
//   (react-markdown's `skipHtml` did this before; Astryx Markdown would show the tags as text); code keeps its tags;
// - a link renders as its plain text with no href, so nothing is clickable or prefetched;
// - an image renders as nothing but its alt text, so no request is ever made for it;
// - bare URLs are not autolinked (Astryx's `autolink` is left off).
// Everything is built as React elements; there is no dangerouslySetInnerHTML.

// A fenced code block scrolls sideways inside its own box and never wraps (Task 10 fix round 1, a ruling: the old
// page scrolled it; a wrapped line broke inside identifiers). Astryx Markdown draws its own code block wrapped, so
// each fence is drawn here with Astryx CodeBlock, unwrapped: its viewport is the scroller, a group named by the
// language (below) that takes Tab while it overflows and draws the theme's focus ring, and Copy still
// returns the exact code. The wrapper keeps Markdown's spacing around a code block (agent-markdown.css).
//
// The scroller is named "Code, <language>" ("Code" alone without one; Task 10 fix round 2, B4). CodeBlock names it by
// the language word only and takes no prop for it, so the name is set on its viewport after each render.
function CodeFence({ code, language }: { code: string; language?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const lang = language?.trim();
  // A fence with no language reaches here as "plaintext": that is no language to name.
  const named = lang && lang !== "plaintext" ? lang : null;
  const name = named ? `Code, ${named}` : "Code";
  useLayoutEffect(() => {
    ref.current?.querySelector('[role="group"]')?.setAttribute("aria-label", name);
  });
  return (
    <div ref={ref} className="agent-markdown__code" data-part="code">
      <CodeBlock code={code} language={language === "diff" ? "plaintext" : language} isDiff={language === "diff"} isCollapsible isWrapped={false} />
    </div>
  );
}

const components: Partial<MarkdownComponents> = {
  code: CodeFence,
  link: ({ children }) => <span data-md-link-text>{children}</span>,
  image: ({ alt }) => (alt ? <span data-md-image-alt>{alt}</span> : null),
};

// Raw HTML is dropped by an inline syntax rule, which the parser consults only where a "<" stands in the SOURCE of
// prose: code spans, code blocks and link destinations are claimed by the parser first and never reach it, and a
// tag the author wrote encoded (&lt;div&gt;) has no "<" in the source, so it is decoded to text and shown as written
// (Task 10 fix round 2, A4; the old renderer showed it too). A text transform could not tell the two apart: it runs
// after character references are decoded. Astryx's parser makes no HTML node of its own, so a raw tag would
// otherwise be shown as written; this claims it and draws nothing. An element whose content goes with it (a script,
// a style, a frame) takes its content too, as far as the parser lets one rule see (within its paragraph). An
// autolink (<https://…>) or an email in angle brackets is not a tag and is left to the parser.
const RAW_HTML = /<(script|style|iframe|object|embed|noscript|template|textarea)\b[\s\S]*?<\/\1\s*>|<\/?(?![a-z][a-z0-9+.-]*:)[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>|<!--[\s\S]*?-->/iy;
/** The longest raw tag (or element with its content) one claim may take. */
const RAW_HTML_MAX = 4_096;

type DroppedHtml = MarkdownExtensionNode<"agent-drop-raw-html", "dropped", null, "inline">;

const dropRawHtml = createMarkdownPlugin<"agent-drop-raw-html", DroppedHtml>({
  name: "agent-drop-raw-html",
  apiVersion: 1,
  parseKey: "agent-drop-raw-html/1",
  syntax: {
    inline: [
      {
        startsWith: ["<"],
        maxSpan: RAW_HTML_MAX,
        tokenize: ({ source, offset, end }) => {
          RAW_HTML.lastIndex = offset;
          const match = RAW_HTML.exec(source.slice(0, end));
          if (!match) return { status: "no-match" };
          return { status: "match", end: offset + match[0].length, node: { type: "extension", plugin: "agent-drop-raw-html", name: "dropped", data: null, display: "inline" } };
        },
      },
    ],
  },
  renderers: { dropped: { render: () => null, toText: () => "" } },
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
