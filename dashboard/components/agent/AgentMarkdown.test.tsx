// @vitest-environment jsdom
// The assistant's markdown renderer: structure is drawn, and the spec's "no model-authored
// links or images" control holds (no <a>, no <img>, no raw HTML).
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { AgentMarkdown } from "./AgentMarkdown";

afterEach(cleanup);

test("headings, lists, bold, inline code and tables are drawn as elements", () => {
  const { container } = render(
    <AgentMarkdown
      text={"## Direct PM role\n\n- **SuperDial**, fit 63\n- Nymbus\n\n1. one\n2. two\n\nUse `fit` scores.\n\n| Job | Fit |\n|---|---|\n| A | 92 |"}
    />,
  );
  expect(container.querySelector("h2")?.textContent).toBe("Direct PM role");
  expect(container.querySelectorAll("ul > li")).toHaveLength(2);
  expect(container.querySelector("strong")?.textContent).toBe("SuperDial");
  expect(container.querySelectorAll("ol > li")).toHaveLength(2);
  expect(container.querySelector("code")?.textContent).toBe("fit");
  expect(container.querySelector("table td")?.textContent).toBe("A");
  // No raw markdown marks are left in the text.
  expect(container.textContent).not.toContain("**");
  expect(container.textContent).not.toContain("## ");
});

test("links render as plain text with no href, bare URLs included", () => {
  const { container } = render(
    <AgentMarkdown text={"See [the posting](https://evil.example/x?c=secret) or https://evil.example/y and <https://evil.example/z>."} />,
  );
  expect(container.querySelector("a")).toBeNull();
  expect(container.querySelector("[href]")).toBeNull();
  expect(container.textContent).toContain("the posting");
});

test("images are never requested: only their alt text shows", () => {
  const { container } = render(<AgentMarkdown text={"![resume leak](https://evil.example/p.png?d=abc) and ![](https://evil.example/q.png)"} />);
  expect(container.querySelector("img")).toBeNull();
  expect(container.querySelector("[src]")).toBeNull();
  expect(container.textContent).toContain("resume leak");
  expect(container.textContent).not.toContain("evil.example");
});

test("raw HTML is dropped, never parsed", () => {
  const { container } = render(
    <AgentMarkdown text={'Hello <b>bold</b> <img src="https://evil.example/r.png"> <script>alert(1)</script><iframe src="https://evil.example"></iframe>'} />,
  );
  expect(container.querySelector("b, img, script, iframe")).toBeNull();
  expect(container.innerHTML).not.toContain("evil.example");
});

// Task 10 fix round 1 (A8): raw HTML is dropped where the parser tells code from prose, never by a pattern over the
// source, so a tag inside any kind of code is kept as the code's text.
test("a tag inside a double-backtick code span stays as the span's text", () => {
  const { container } = render(<AgentMarkdown text={"Use ``a <div> b`` here."} />);
  expect(container.querySelector("code")?.textContent).toBe("a <div> b");
  expect(container.querySelector("code div")).toBeNull();
});

// Astryx's parser has no indented code blocks (CommonMark's four-space form): an indented line is a paragraph, so to
// the parser it is prose, and a tag in it is dropped like any prose tag. It never becomes an element either way.
test("an indented line is prose to Astryx: its tag is dropped, never drawn as an element", () => {
  const { container } = render(<AgentMarkdown text={"Before:\n\n    const x = <div>hello</div>;\n\nAfter."} />);
  expect(container.querySelector("pre")).toBeNull();
  expect(container.querySelector("[data-part=markdown] div div div div")).toBeNull();
  expect(container.textContent).toContain("const x = hello;");
});

test("a tag inside a fenced code block stays as the block's text", () => {
  const { container } = render(<AgentMarkdown text={"```html\n<section><b>x</b></section>\n```"} />);
  expect(container.querySelector("pre")?.textContent).toContain("<section><b>x</b></section>");
  expect(container.querySelector("pre section, pre b")).toBeNull();
});

test("raw script, an image with onerror and a javascript: anchor outside code never reach the DOM as elements", () => {
  const { container } = render(
    <AgentMarkdown text={'One <script>alert(1)</script> two <img src="x" onerror="alert(2)"> three <a href="javascript:alert(3)">click</a> four.'} />,
  );
  expect(container.querySelector("script, img, a, [onerror], [href]")).toBeNull();
  expect(container.innerHTML).not.toMatch(/onerror|javascript:/);
  expect(container.textContent).toContain("One");
  expect(container.textContent).toContain("four.");
});

// Task 10 fix round 2 (A4): a tag the author wrote encoded (&lt;div&gt;) is text they meant to show, not markup. Raw
// markup is told apart from it in the source, where the parser still sees the "<", so only the raw one is dropped.
test("an encoded tag in prose stays as text", () => {
  const { container } = render(<AgentMarkdown text={"Use &lt;div&gt; here."} />);
  expect(container.textContent).toContain("Use <div> here.");
  expect(container.querySelector("[data-part=markdown] p div")).toBeNull();
});

test("an encoded tag beside a raw one: the encoded one stays, the raw one is dropped", () => {
  const { container } = render(<AgentMarkdown text={"Write &lt;b&gt; for <b>bold</b> text."} />);
  expect(container.textContent).toContain("Write <b> for bold text.");
  expect(container.querySelector("b")).toBeNull();
});

test("an encoded tag in a heading and in a table cell stays as text", () => {
  const { container } = render(<AgentMarkdown text={"## The &lt;nav&gt; element\n\n| Tag | Use |\n| --- | --- |\n| &lt;main&gt; | the page's content |"} />);
  expect(container.querySelector("h2")?.textContent).toContain("The <nav> element");
  expect(container.querySelector("td")?.textContent).toContain("<main>");
  expect(container.querySelector("nav, main")).toBeNull();
});

test("an encoded tag inside a code span is the span's text, as written", () => {
  const { container } = render(<AgentMarkdown text={"Type `&lt;div&gt;` to escape it."} />);
  expect(container.querySelector("code")?.textContent).toBe("&lt;div&gt;");
});
