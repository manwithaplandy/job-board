import { describe, expect, test } from "vitest";
import { V3_LIMITS, validateSurfaceV3 } from "./document";
import { CODE_KIT_FIXTURE_DOCUMENT } from "./galleryDocuments";
import { KIT_CSS, KIT_JS } from "./kit";

// The kit view (Astryx plan Task 12): a gallery document that draws what the kit defines and the other gallery views
// do not. The browser spec (tests/theme/agent.spec.ts) draws it in both modes and sweeps it inside the frame; these
// tests hold what can be read from the sources.
const html = CODE_KIT_FIXTURE_DOCUMENT.html;
const KIT_CLASSES = [...new Set([...KIT_CSS.matchAll(/([^{}]+)\{/g)].flatMap((m) => [...m[1].matchAll(/\.([A-Za-z_][\w-]*)/g)].map((x) => x[1])))].sort();
const docClasses = new Set([...html.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/)));
const jsText = KIT_JS;

describe("the kit view's document", () => {
  test("passes the variant 3 checks with room to spare", () => {
    const result = validateSurfaceV3(CODE_KIT_FIXTURE_DOCUMENT);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(new TextEncoder().encode(html).length).toBeLessThan(V3_LIMITS.maxBytes * 0.5);
  });

  test("makes no request and holds no link: it is gallery data", () => {
    expect(html).not.toMatch(/fetch|https?:|href=|action=/i);
  });

  test("every class of the kit's stylesheet is in the document, or is made by the kit's own script, or is named here", () => {
    expect(KIT_CLASSES.length, "the stylesheet was read").toBeGreaterThan(100);
    const absent = KIT_CLASSES.filter((c) => !docClasses.has(c));
    // What the kit's script makes (a control's parts, a chart's marks, the table's buttons) is drawn by the element or
    // the call the document makes; the browser spec looks for each in the frame. What is left is named, with the reason.
    const madeByTheKit = absent.filter((c) => jsText.includes(c));
    const neither = absent.filter((c) => !jsText.includes(c));
    expect(madeByTheKit.length, "classes the kit's script makes").toBeGreaterThan(20);
    // The tone classes are built by concatenation ("jb-tone-" + tone) in the kit's script, so a search for each name
    // cannot find them; the document draws each tone in a hand-drawn svg and the browser spec looks for it in the frame.
    expect(jsText).toContain('jb-tone-" + ');
    expect(neither.filter((c) => !c.startsWith("jb-tone-")), "classes in the stylesheet that nothing draws").toEqual([]);
  });

  test("draws every custom element and every chart kind the kit defines", () => {
    const elements = [...new Set([...jsText.matchAll(/(?:defineOnce|customElements\.define)\("(jb-[a-z-]+)"/g)].map((m) => m[1]))].sort();
    expect(elements).toEqual(["jb-button", "jb-field", "jb-segmented", "jb-select", "jb-slider", "jb-tabs", "jb-toggle"]);
    for (const name of elements) expect(html, name).toContain(`<${name}`);
    expect(html).toContain("<jb-tab ");
    const kinds = new Set([...jsText.matchAll(/spec\.viz === "([a-z]+)"/g)].map((m) => m[1]));
    for (const kind of [...kinds, "bar"]) expect(html, `viz ${kind}`).toContain(`viz: "${kind}"`);
    for (const call of ["host.table(", "host.ui.h(", "host.ui.icon("]) expect(html, call).toContain(call);
    expect(html).toContain("<textarea");
    expect(html).toContain("placeholder=");
  });

  // Fix round 1, C2: the kit draws a bare range input and a bare textarea itself, so the view holds one of each with
  // no look of its own (the browser spec sweeps them in both modes), and one of each that the view styles, to show
  // that what a view writes still wins.
  test("holds a bare range input and a bare textarea, and one of each that it styles itself", () => {
    const style = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
    const tags = (name: string) => [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, "g"))].map((m) => m[0]);
    const ranges = tags("input").filter((tag) => /type="range"/.test(tag));
    expect(ranges.filter((tag) => !/class=/.test(tag)).length, "bare range inputs").toBeGreaterThanOrEqual(1);
    expect(ranges.filter((tag) => /class="kit-own-range"/.test(tag)).length, "range inputs the view styles").toBe(1);
    const areas = tags("textarea");
    expect(areas.filter((tag) => !/class=/.test(tag)).length, "bare textareas").toBeGreaterThanOrEqual(1);
    expect(areas.filter((tag) => /class="kit-own-area"/.test(tag)).length, "textareas the view styles").toBe(1);
    // What the view says about every textarea and range is layout only; their look is the kit's.
    const general = [...style.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => /textarea|type="range"/.test(selector.replace(/\/\*[\s\S]*?\*\//g, "")));
    expect(general.length).toBeGreaterThan(0);
    for (const [, selector, body] of general) {
      const properties = body.split(";").map((d) => d.split(":")[0].trim()).filter(Boolean);
      expect(properties.filter((property) => !["width", "min-width", "resize", "display"].includes(property)), selector.trim()).toEqual([]);
    }
    expect(style).toMatch(/\.kit-own-area \{[^}]*border-color: var\(--accent\);/);
    expect(style).toMatch(/\.kit-own-range \{[^}]*height: var\(--target-size\);/);
  });

  test("its own CSS fits a 222px frame: no grid column asks for more than the frame has", () => {
    const style = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
    const columns = [...style.matchAll(/minmax\(([^)]*\)?[^)]*)\)/g)].map((m) => m[0]);
    expect(columns.length, "the document has an auto-fit grid").toBeGreaterThan(0);
    for (const column of columns) expect(column, "a column's minimum is zero or capped at the frame's width").toMatch(/^minmax\((?:0, 1fr\)|min\(\d+(?:\.\d+)?rem, 100%\))/);
    expect(style, "no fixed width over the frame's").not.toMatch(/(?:min-)?width:\s*\d{3,}px/);
  });
});
