import { describe, expect, test } from "vitest";
import { KIT_CSS, KIT_JS } from "@/lib/agent/surfaces/v3/kit";
import {
  KIT_LITERAL_TOKENS,
  KIT_TOKENS,
  KIT_TOKEN_DERIVED,
  KIT_TOKEN_NAMES,
  KIT_TOKEN_SOURCES,
  withAlpha,
} from "@/lib/agent/surfaces/v3/kitTokens";
import { parseThemeTokens } from "@/lib/agent/surfaces/v3/themeTokens";
import { buildSandboxDocument, checkV3Static } from "@/lib/agent/surfaces/v3/document";
import { ASK_INVISIBLE_SOURCE, ASK_TEXT_MAX } from "@/lib/agent/surfaces/v3/bridge";
import { contrast } from "@/lib/theme/contrast";
import { palette } from "@/themes/sunny/palette";

/** The kit's own cap: it is not counted against the model's 60,000 bytes (spec 08 S9, spec 09 S5.3 utility CSS + ui runtime). */
const KIT_BYTES_BUDGET = 140_000;

/**
 * The 55 token names stored, model-written views were generated against (the task brief says 56; the list had 55
 * before this task). The kit's contract: a name never goes, only its value may change. A snapshot, not read from the module under test.
 */
const KIT_TOKEN_NAMES_BEFORE_THE_RESKIN = [
  "--font-size-small", "--font-size-caption", "--font-size-help", "--font-size-control", "--font-size-body",
  "--space-1", "--space-2", "--space-3", "--space-4", "--space-5", "--space-6", "--space-8",
  "--radius-badge", "--radius-control", "--radius-card", "--target-size", "--control-height",
  "--bg-page", "--bg-surface", "--bg-muted", "--border", "--border-strong",
  "--text-primary", "--text-secondary", "--text-muted",
  "--accent", "--accent-hover", "--accent-solid", "--accent-solid-hover", "--accent-bg", "--text-on-accent",
  "--success", "--success-bg", "--warning", "--warning-bg", "--danger", "--danger-bg",
  "--focus-ring", "--focus-halo",
  "--chart-stage", "--chart-good", "--chart-bad", "--chart-amber", "--chart-muted", "--chart-violet",
  "--accent-border", "--success-border", "--warning-border", "--danger-border",
  "--font-size-heading", "--elevation-card", "--shadow-popover", "--motion-fast", "--ease-standard",
  "--control-height-compact",
];

function varsUsed(text: string): string[] {
  return [...new Set([...text.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)].map((m) => m[1]))];
}

/** The kit's two token blocks, cut out of KIT_CSS, so what is left is the rules alone. */
function withoutTokenBlocks(css: string): string {
  return css.replace(/:root(?:\[data-theme="dark"\])? \{[^}]*\}/g, "");
}

describe("variant 3 kit tokens", () => {
  test("the kit's token names are exactly the 55 that stored views were written against", () => {
    expect(KIT_TOKEN_NAMES_BEFORE_THE_RESKIN).toHaveLength(55);
    expect([...KIT_TOKEN_NAMES].sort()).toEqual([...KIT_TOKEN_NAMES_BEFORE_THE_RESKIN].sort());
    expect(Object.keys(KIT_TOKENS.light).sort()).toEqual([...KIT_TOKEN_NAMES_BEFORE_THE_RESKIN].sort());
    expect(Object.keys(KIT_TOKENS.dark).sort()).toEqual([...KIT_TOKEN_NAMES_BEFORE_THE_RESKIN].sort());
  });

  test("every token name has exactly one origin: a palette source, a palette-derived value, or the marked literal block", () => {
    const origins = (n: string) => [n in KIT_TOKEN_SOURCES, n in KIT_TOKEN_DERIVED, n in KIT_LITERAL_TOKENS].filter(Boolean).length;
    for (const n of KIT_TOKEN_NAMES) expect({ token: n, origins: origins(n) }).toEqual({ token: n, origins: 1 });
    // And nothing in a table that is not a kit token.
    const names: readonly string[] = KIT_TOKEN_NAMES;
    for (const n of [...Object.keys(KIT_TOKEN_SOURCES), ...Object.keys(KIT_TOKEN_DERIVED), ...Object.keys(KIT_LITERAL_TOKENS)]) {
      expect({ token: n, listed: names.includes(n) }).toEqual({ token: n, listed: true });
    }
  });

  test("a sourced token's light value is palette[source][0] and its dark value palette[source][1]", () => {
    const entries = Object.entries(KIT_TOKEN_SOURCES);
    expect(entries.length).toBeGreaterThan(30);
    for (const [name, source] of entries) {
      const n = name as keyof typeof KIT_TOKENS.light;
      expect({ token: name, light: KIT_TOKENS.light[n] }).toEqual({ token: name, light: palette[source][0] });
      expect({ token: name, dark: KIT_TOKENS.dark[n] }).toEqual({ token: name, dark: palette[source][1] });
    }
  });

  test("the sources the plan names: --accent is the link colour, the primary fill is main on onMain, the surface is the frame's fill", () => {
    expect(KIT_TOKEN_SOURCES["--accent"]).toBe("link");
    expect(KIT_TOKEN_SOURCES["--accent-solid"]).toBe("main");
    expect(KIT_TOKEN_SOURCES["--accent-solid-hover"]).toBe("mainHover");
    expect(KIT_TOKEN_SOURCES["--text-on-accent"]).toBe("onMain");
    expect(KIT_TOKEN_SOURCES["--bg-surface"]).toBe("surface");
    expect(KIT_TOKEN_SOURCES["--focus-ring"]).toBe("focus");
    // The chart tokens are the categorical data colours, the same pairing the app's own charts use
    // (components/analytics/chartColors.ts).
    expect(KIT_TOKEN_SOURCES).toMatchObject({
      "--chart-stage": "data4", "--chart-good": "data2", "--chart-bad": "data5", "--chart-amber": "data3", "--chart-muted": "data6", "--chart-violet": "data1",
    });
    // The Aubergine surface, not the old blue-grey literal that the frame's dark fill used to be.
    expect(KIT_TOKENS.dark["--bg-surface"]).toBe(palette.surface[1]);
    expect(KIT_TOKENS.light["--bg-surface"]).toBe(palette.surface[0]);
  });

  /** A #rrggbb colour's channels, read here and not through the module under test. */
  const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(",");

  test("a derived token is exactly a palette colour at its alpha, light and dark; the literal block holds no colour", () => {
    const [halo, shadow] = [palette.focus, palette.onMain];
    expect(KIT_TOKENS.light["--focus-halo"]).toBe(`rgba(${channels(halo[0])},0.18)`);
    expect(KIT_TOKENS.dark["--focus-halo"]).toBe(`rgba(${channels(halo[1])},0.3)`);
    expect(KIT_TOKENS.light["--shadow-popover"]).toBe(`0 2px 4px rgba(${channels(shadow[0])},0.08), 0 8px 24px rgba(${channels(shadow[0])},0.16)`);
    expect(KIT_TOKENS.dark["--shadow-popover"]).toBe(`0 2px 4px rgba(${channels(shadow[1])},0.3), 0 8px 24px rgba(${channels(shadow[1])},0.42)`);
    expect(Object.keys(KIT_TOKEN_DERIVED).sort()).toEqual(["--focus-halo", "--shadow-popover"]);
    for (const [name, value] of Object.entries(KIT_LITERAL_TOKENS)) {
      expect({ token: name, colour: /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(/i.test(value) }).toEqual({ token: name, colour: false });
    }
  });

  test("the alpha derivation fails loudly on anything but #rrggbb", () => {
    expect(withAlpha("#6b3f86", 0.5)).toBe("rgba(107,63,134,0.5)");
    for (const bad of ["#abc", "#6b3f8680", "rgba(1,2,3,1)", "6b3f86", "#6b3f8g", "", "#6B3F86 "]) {
      expect(() => withAlpha(bad, 0.5), bad).toThrow(/#rrggbb/);
    }
    // A palette source the derivation reads is itself six-digit hex.
    for (const spec of Object.values(KIT_TOKEN_DERIVED)) for (const mode of [0, 1] as const) expect(palette[spec.source][mode]).toMatch(/^#[0-9a-f]{6}$/i);
  });

  test("KIT_CSS declares exactly these values, light and dark", () => {
    const kit = parseThemeTokens(KIT_CSS);
    expect(kit).not.toBeNull();
    for (const n of KIT_TOKEN_NAMES) {
      expect({ token: n, light: kit!.light[n] }).toEqual({ token: n, light: KIT_TOKENS.light[n] });
      expect({ token: n, dark: kit!.dark[n] }).toEqual({ token: n, dark: KIT_TOKENS.dark[n] });
    }
  });

  test("outside the two token blocks the kit's CSS holds no colour of its own, and the old frame fill is gone", () => {
    const rest = withoutTokenBlocks(KIT_CSS);
    expect(rest.length).toBeGreaterThan(5_000);
    expect(rest).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(/i);
    expect(KIT_CSS.toLowerCase()).not.toContain("#1a1f2a");
  });

  test("KIT_CSS defines every token the kit uses for light and dark", () => {
    const kit = parseThemeTokens(KIT_CSS);
    expect(kit).not.toBeNull();
    const used = varsUsed(KIT_CSS + KIT_JS);
    expect(used.length).toBeGreaterThan(10);
    for (const n of [...used, ...KIT_TOKEN_NAMES]) {
      expect({ token: n, light: n in kit!.light, dark: n in kit!.dark }).toEqual({ token: n, light: true, dark: true });
    }
  });

  // The floors the palette was chosen to meet, held for the pairs the kit draws (WCAG: 4.5 for text, 3 for a
  // control's boundary, a mark, or a focus ring).
  test("the kit's own pairs meet the contrast floors in both modes", () => {
    for (const [mode, t] of [["light", KIT_TOKENS.light], ["dark", KIT_TOKENS.dark]] as const) {
      const text: Array<[string, string, string]> = [
        ["--text-primary", "--bg-surface", "body text"], ["--text-secondary", "--bg-surface", "secondary text"],
        ["--text-muted", "--bg-surface", "muted text"], ["--text-secondary", "--bg-muted", "secondary on muted"],
        ["--text-primary", "--bg-muted", "primary on muted"], ["--accent", "--bg-surface", "link text"],
        ["--accent", "--accent-bg", "accent chip"], ["--success", "--success-bg", "success chip"],
        ["--warning", "--warning-bg", "warning chip"], ["--danger", "--danger-bg", "danger chip"],
        ["--text-secondary", "--bg-surface", "a placeholder on the field's fill"], ["--text-secondary", "--bg-muted", "a placeholder on a tint"],
        ["--text-primary", "--accent-bg", "a selected option's label"],
        ["--text-on-accent", "--accent-solid", "primary button"], ["--text-on-accent", "--accent-solid-hover", "primary button hovered"],
      ];
      for (const [fg, bg, what] of text) expect({ mode, what, ratio: contrast(t[fg as keyof typeof t], t[bg as keyof typeof t]) >= 4.5 }).toEqual({ mode, what, ratio: true });
      const marks: Array<[string, string, string]> = [
        ["--border-strong", "--bg-surface", "a field's boundary"], ["--focus-ring", "--bg-surface", "the focus ring"],
        ["--focus-ring", "--bg-muted", "the focus ring on a tint"], ["--focus-ring", "--accent-bg", "a selected option's border on its own fill"],
        ["--chart-stage", "--bg-surface", "a chart mark"], ["--chart-good", "--bg-surface", "a chart mark"], ["--chart-bad", "--bg-surface", "a chart mark"],
        ["--chart-amber", "--bg-surface", "a chart mark"], ["--chart-violet", "--bg-surface", "a chart mark"], ["--chart-muted", "--bg-surface", "a chart axis"],
      ];
      for (const [fg, bg, what] of marks) expect({ mode, what: `${what} ${fg}`, ratio: contrast(t[fg as keyof typeof t], t[bg as keyof typeof t]) >= 3 }).toEqual({ mode, what: `${what} ${fg}`, ratio: true });
    }
  });

  test("jb-button and jb-field get a 44px minimum target", () => {
    expect(KIT_TOKENS.light["--target-size"]).toBe("44px");
    expect(KIT_TOKENS.light["--control-height"]).toBe("44px");
    expect(KIT_CSS).toMatch(/jb-button \{[^}]*min-height: var\(--target-size\);[^}]*min-width: var\(--target-size\);/);
    expect(KIT_CSS).toMatch(/jb-field input \{[^}]*min-height: var\(--control-height\);/);
  });
});

// PR 5 Task 5.2 (spec 08 S9.3): layout and text helpers, all classes (the CSP refuses style="").
const S93_CLASSES = [
  "jb-stack", "jb-row", "jb-gap-1", "jb-gap-2", "jb-gap-3", "jb-gap-4", "jb-gap-5", "jb-gap-6",
  "jb-grid", "jb-cols-2", "jb-cols-3", "jb-split", "jb-toolbar", "jb-h1", "jb-h2", "jb-h3",
  "jb-stat", "jb-stat__value", "jb-stat__label", "jb-divider", "jb-scroll-x", "jb-table",
  "jb-timeline", "jb-timeline__item", "jb-meter", "jb-meter__fill", "jb-hidden",
  "jb-card", "jb-badge", "jb-muted", "jb-secondary", "jb-small", "jb-caption", "jb-success", "jb-warning", "jb-danger", "jb-accent", "jb-chart",
] as const;

/** The body of the one block that starts at `at` (the index of its opening brace), braces balanced. */
function blockAt(css: string, at: number): string {
  let depth = 0;
  for (let i = at; i < css.length; i++) {
    if (css[i] === "{") depth += 1;
    if (css[i] === "}" && --depth === 0) return css.slice(at + 1, i);
  }
  throw new Error("unbalanced block");
}

/** Every rule as [selectors, body], read from flat CSS (no nested blocks). */
function rules(css: string): Array<[string[], string]> {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].split(",").map((x) => x.trim()), m[2]]);
}

describe("variant 3 kit classes (S9.3)", () => {
  test("KIT_CSS defines every class in the S9.3 table", () => {
    const outside = KIT_CSS.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
    const selectors = rules(outside).flatMap(([sel]) => sel);
    for (const c of S93_CLASSES) {
      const found = selectors.some((sel) => new RegExp(`\\.${c}(?![\\w-])`).test(sel));
      expect({ class: c, defined: found }).toEqual({ class: c, defined: true });
    }
  });

  test("one @media (max-width: 520px) block sets one column for the layout classes", () => {
    const at = [...KIT_CSS.matchAll(/@media \(max-width: 520px\)\s*\{/g)];
    expect(at).toHaveLength(1);
    const body = blockAt(KIT_CSS, at[0].index! + at[0][0].length - 1);
    const inside = rules(body);
    const oneColumn = (cls: string) =>
      inside.some(([sel, decl]) =>
        sel.includes(`.${cls}`) && (/grid-template-columns:\s*(?:1fr|minmax\(0, 1fr\))\s*;/.test(decl) || /flex-direction:\s*column\s*;/.test(decl)),
      );
    for (const c of ["jb-row", "jb-cols-2", "jb-cols-3", "jb-split", "jb-grid"]) {
      expect({ class: c, oneColumn: oneColumn(c) }).toEqual({ class: c, oneColumn: true });
    }
  });

  test("the headings are 20, 18 and 16px at weight 700", () => {
    const all = rules(KIT_CSS.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, ""));
    for (const [cls, px] of [["jb-h1", 20], ["jb-h2", 18], ["jb-h3", 16]] as const) {
      const decl = all.filter(([sel]) => sel.includes(`.${cls}`)).map(([, body]) => body).join("");
      expect(decl, cls).toMatch(new RegExp(`font-size: ${px}px;`));
      expect(decl, cls).toMatch(/font-weight: 700;/);
    }
  });
});

describe("variant 3 kit script", () => {
  test("KIT_JS contains no URL and no reference to parent other than postMessage", () => {
    for (const text of [KIT_JS, KIT_CSS]) {
      expect(text).not.toMatch(/https?:/i);
      expect(text).not.toContain("//");
      expect(text).not.toMatch(/url\s*\(/i);
      expect(text).not.toMatch(/@import/i);
    }
    const parents = [...KIT_JS.matchAll(/\bparent\b/g)];
    expect(parents.length).toBe(1);
    for (const m of parents) expect(KIT_JS.slice(m.index!, m.index! + 30)).toMatch(/^parent\.postMessage\(/);
    for (const name of ["top", "opener", "frameElement", "location", "domain", "cookie", "localStorage", "sessionStorage", "indexedDB", "eval", "Function"]) {
      expect({ name, found: new RegExp(`\\b${name}\\b`).test(KIT_JS) }).toEqual({ name, found: false });
    }
  });

  test("the kit itself passes the variant 3 static checks and the document builder", () => {
    // Spec 08 S9: the kit is injected by the host and does not count toward
    // V3_LIMITS.maxBytes, so the model's byte cap is the one rule not applied to it (PR 5;
    // the kit's own budget is the next test). Every other rule is.
    const errors = checkV3Static(`<style>${KIT_CSS}</style><script>${KIT_JS}</script>`);
    expect(errors.filter((e) => !/^html: \d+ bytes is over the \d+ byte cap$/.test(e))).toEqual([]);
    expect(() => buildSandboxDocument({ html: "<p>x</p>", nonce: "AAAAAAAAAAAAAAAAAAAAAAAA", kitJs: KIT_JS, kitCss: KIT_CSS })).not.toThrow();
  });

  test("KIT_CSS defines token-backed utility classes and KIT_JS exposes frozen window.ui (spec 09 S5.3)", () => {
    expect(KIT_CSS).toContain("background: transparent;");
    for (const cls of [".flex", ".grid", ".rounded-xl", ".pill-success", ".tabular-nums", ".sm-cols-2"]) {
      expect(KIT_CSS).toContain(cls);
    }
    expect(KIT_JS).toContain('Object.defineProperty(window, "ui"');
    expect(KIT_JS).toContain("uiMount");
    expect(KIT_JS).toContain("uiIcon");
  });

  test("the kit stays within its own size budget (PR 5)", () => {
    const bytes = new TextEncoder().encode(KIT_CSS + KIT_JS).length;
    expect(bytes).toBeLessThan(KIT_BYTES_BUDGET);
  });

  test("the ready message is posted before any script of the document can run", () => {
    // The kit runs as the first script; the post is at its top level, not in a listener.
    const at = KIT_JS.indexOf("parent.postMessage(");
    expect(at).toBeGreaterThan(0);
    expect(KIT_JS.slice(0, at)).not.toMatch(/addEventListener\("(?:DOMContentLoaded|load)"/);
  });

  test("removing both CSP metas is the kit's first statement (fix round 1, I1)", () => {
    const strict = KIT_JS.indexOf('"use strict";');
    const removal = KIT_JS.indexOf("document.querySelectorAll('meta[http-equiv=\"Content-Security-Policy\"]')");
    expect(strict).toBeGreaterThan(0);
    expect(removal).toBeGreaterThan(strict);
    // Between them: comments and the opening of the removal's own function, nothing else.
    const between = KIT_JS.slice(strict + '"use strict";'.length, removal).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(between).toMatch(/^\s*\(function \(\) \{\s*var metas = $/);
    // And it comes before everything else the kit does.
    for (const later of ["trustedTypes", "Document.prototype", "var state", "new MessageChannel", "parent.postMessage("]) {
      expect({ later, after: KIT_JS.indexOf(later) > removal }).toEqual({ later, after: true });
    }
  });

  test("the kit is the first script of the built document, right after both CSP metas", () => {
    const doc = buildSandboxDocument({ html: "<script>a()</script>", nonce: "AAAAAAAAAAAAAAAAAAAAAAAA", kitJs: KIT_JS, kitCss: KIT_CSS });
    const firstScript = doc.indexOf("<script");
    // The script opens with its hash salt comment, then the kit.
    expect(doc.slice(firstScript)).toMatch(/^<script nonce="[^"]+">\/\*[A-Za-z0-9+/=]+\*\/\(function \(\) \{\n {2}"use strict";/);
    const metas = [...doc.matchAll(/<meta http-equiv="Content-Security-Policy"/g)].map((m) => m.index!);
    expect(metas).toHaveLength(2);
    for (const at of metas) expect(at).toBeLessThan(firstScript);
  });

  test("the second CSP requires Trusted Types and allows only the kit's default policy", () => {
    const doc = buildSandboxDocument({ html: "<p>x</p>", nonce: "AAAAAAAAAAAAAAAAAAAAAAAA", kitJs: KIT_JS, kitCss: KIT_CSS });
    const policies = [...doc.matchAll(/http-equiv="Content-Security-Policy" content="([^"]*)"/g)].map((m) => m[1]);
    expect(policies[1]).toMatch(/; require-trusted-types-for 'script'; trusted-types default$/);
    expect(KIT_JS).toContain('createPolicy("default"');
  });

  test("the kit acknowledges init and answers pings over the port (fix round 1, I2)", () => {
    expect(KIT_JS).toContain('post({ type: "inited" });');
    expect(KIT_JS).toContain('post({ type: "pong", n:');
  });

  test("the link guard, the observer and the leaving listeners are set up before ready is posted (Task 2.7, CI run 2)", () => {
    const ready = KIT_JS.indexOf("parent.postMessage(");
    for (const setup of [
      'window.addEventListener("click", guardLink, true);',
      'window.addEventListener("auxclick", guardLink, true);',
      "watch(watcher, document, WATCH);",
      'window.addEventListener("beforeunload", leaving, true);',
      'navigationApi.addEventListener("navigate",',
    ]) {
      const at = KIT_JS.indexOf(setup);
      expect({ setup, found: at > 0, beforeReady: at < ready }).toEqual({ setup, found: true, beforeReady: true });
    }
    expect(KIT_JS).toContain('post({ type: "navigating" });');
    expect(KIT_JS).not.toMatch(/addEventListener\("pagehide"/);
  });

  test("KIT_JS parses as a script", () => {
    expect(() => new Function(KIT_JS)).not.toThrow();
  });

  test("host.action only posts a message; it reports ready, resize and error", () => {
    expect(KIT_JS).toMatch(/action: function \(name, args\) \{\s*post\(\{ type: "action"/);
    // ready carries the port, and is the only message to the parent window.
    expect(KIT_JS).toContain('parent.postMessage({ type: "ready" }, "*", [channel.port2])');
    // Task 2.7, CI run 2: through MessagePort.prototype.postMessage as it was when the kit ran.
    expect(KIT_JS).toContain("var portSend = uncurry(MessagePort.prototype.postMessage);");
    expect(KIT_JS).toContain("function post(msg) {\n    try { portSend(port, msg); }");
    expect(KIT_JS).toContain('post({ type: "resize", height: h })');
    expect(KIT_JS).toContain('window.addEventListener("error"');
    expect(KIT_JS).toContain('window.addEventListener("unhandledrejection"');
  });
  test("host.ask posts only an ask, behind activation read through natives taken before model code (PR 6, S10.2)", () => {
    const code = KIT_JS.replace(/\/\*[\s\S]*?\*\//g, "");
    // navigator.userActivation is read once, when the kit starts, and its isActive getter is
    // taken from the object's own prototype then; a value put on the object is never read.
    expect([...code.matchAll(/userActivation/g)]).toHaveLength(1);
    expect(code).toContain('activeOf = getterOf(Object.getPrototypeOf(found), "isActive");');
    expect(code).not.toMatch(/\.isActive\b/);
    expect(code).toMatch(/function ask\(text\) \{\s*if \(!userActive\(\)\) return false;/);
    expect(code).toContain('post({ type: "ask", text: s });');
    // PR 6 review, minor 6: the host's own character class, a refusal that posts nothing, and
    // the code-point cap.
    expect(code).toContain(`askInvisible = new RegExp(${JSON.stringify(ASK_INVISIBLE_SOURCE)}, "gu");`);
    expect(code).toMatch(/try \{ s = askText\(textOf\(text\)\); \} catch \(err\) \{ return false; \}\s*if \(s === null\) return false;/);
    expect(code).toContain(`var ASK_TEXT_MAX = ${ASK_TEXT_MAX};`);
    // Fix round 2: the kit's own flag is always required (isActive too, where it exists), set by
    // trusted activation-triggering input in the capture phase on the window.
    expect(code).toContain('var ARM_EVENTS = ["keydown", "keyup", "mousedown", "pointerdown", "pointerup", "touchend"];');
    expect(code).toContain("window.addEventListener(ARM_EVENTS[ae], armOnTrusted, true);");
    expect(code).toContain("if (e.isTrusted !== true) return;");
    expect(code).toMatch(/function userActive\(\) \{\s*if \(!armed\) return false;\s*if \(activation !== null\) \{\s*try \{ return activeOf\(activation\) === true; \}/);
    // Installed whether or not navigator.userActivation exists.
    expect(code).not.toMatch(/if \(activation === null\) \{\s*var armOnTrusted/);
    // All of it is set up before the host object exists, and so before any model code.
    const hostAt = code.indexOf("var host = {");
    for (const setup of ["var activeOf = null;", "var ARM_EVENTS", "function userActive()", "function ask(text)"]) {
      expect({ setup, before: code.indexOf(setup) > 0 && code.indexOf(setup) < hostAt }).toEqual({ setup, before: true });
    }
    expect(code).toMatch(/var host = \{[\s\S]*?ask: ask,/);
  });
});

// Task 11 (the Sunny side reskin): the shapes. Controls are fully rounded pills at 44px, the card has 18px corners and
// no shadow, the primary button is the palette's main on onMain. Only values and shapes changed: every class name in
// the S9.3 table above is still defined.
describe("variant 3 kit shapes (Task 11)", () => {
  const all = rules(KIT_CSS.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, ""));
  /** The declarations of every rule whose selector list names `selector` exactly. */
  const bodyOf = (selector: string) => all.filter(([sel]) => sel.includes(selector)).map(([, body]) => body).join(" ");

  const PILL_CONTROLS = [
    "jb-button", "jb-field input", ".jb-select__button", ".jb-toggle__switch", ".jb-segmented__group", ".jb-segmented__option",
    ".jb-tabs__tab", ".jb-chart-pick", ".jb-table__more",
  ];
  test("every control is fully rounded", () => {
    for (const selector of PILL_CONTROLS) {
      expect({ selector, radius: /border-radius: var\(--radius-badge\);/.test(bodyOf(selector)) }).toEqual({ selector, radius: true });
    }
    expect(KIT_TOKENS.light["--radius-badge"]).toBe("999px");
  });

  test("every control is at least 44px tall", () => {
    for (const selector of ["jb-button", ".jb-select__button", ".jb-select__option", ".jb-toggle__switch", ".jb-segmented__option", ".jb-tabs__tab", ".jb-chart-pick", ".jb-table__more"]) {
      expect({ selector, tall: /min-height: var\(--target-size\);/.test(bodyOf(selector)) }).toEqual({ selector, tall: true });
    }
    expect(bodyOf("jb-field input")).toMatch(/min-height: var\(--control-height\);/);
  });

  test("a badge is a pill, and it is a label, not a target: it needs no 44px minimum and keeps one line's height", () => {
    const badge = bodyOf(".jb-badge");
    expect(badge).toMatch(/border-radius: var\(--radius-badge\);/);
    expect(badge).not.toMatch(/min-height:\s*var\(--target-size\)/);
    expect(badge).not.toMatch(/white-space:\s*nowrap/);
  });

  test("a card has 18px corners and is flat", () => {
    expect(KIT_TOKENS.light["--radius-card"]).toBe("18px");
    expect(KIT_TOKENS.dark["--radius-card"]).toBe("18px");
    for (const selector of [".jb-card", ".card", ".card-muted"]) {
      const body = bodyOf(selector);
      expect({ selector, radius: /border-radius: var\(--radius-card\);/.test(body), flat: !/box-shadow/.test(body) }).toEqual({ selector, radius: true, flat: true });
    }
    expect(KIT_TOKENS.light["--elevation-card"]).toBe("none");
  });

  test("the primary button is the main fill with its on-colour; hover is the deeper main", () => {
    const base = all.find(([sel]) => sel.length === 1 && sel[0] === "jb-button")![1];
    expect(base).toMatch(/background: var\(--accent-solid\);/);
    expect(base).toMatch(/color: var\(--text-on-accent\);/);
    expect(bodyOf("jb-button:hover")).toMatch(/background: var\(--accent-solid-hover\);/);
    expect(bodyOf('jb-button[variant="secondary"]')).toMatch(/background: var\(--bg-surface\);/);
  });

  test("selected, checked and progress states take the interaction colour, never the marigold fill", () => {
    for (const selector of [".jb-slider__input", '.jb-toggle__switch[aria-checked="true"] .jb-toggle__track', ".jb-meter__fill", ".jb-timeline__item::before"]) {
      const body = bodyOf(selector);
      expect({ selector, interaction: /var\(--focus-ring\)/.test(body), marigold: /var\(--accent-solid/.test(body) }).toEqual({ selector, interaction: true, marigold: false });
    }
  });

  test("the focus ring is the outline alone, as Astryx draws it: no halo", () => {
    expect(KIT_CSS).toMatch(/outline: 2px solid var\(--focus-ring\);/);
    expect(withoutTokenBlocks(KIT_CSS)).not.toContain("--focus-halo");
  });

  test("the font stack is still the system fonts (the frame's CSP has font-src 'none')", () => {
    expect(KIT_CSS).toContain('font-family: system-ui, -apple-system, "Segoe UI", sans-serif;');
  });

  test("a selected segmented option and tab carry a 2px border in the interaction colour; every one reserves the same 2px", () => {
    for (const selector of [".jb-segmented__option", ".jb-tabs__tab"]) {
      const base = all.find(([sel]) => sel.length === 1 && sel[0] === selector)![1];
      expect({ selector, reserved: /border: 2px solid transparent;/.test(base) }).toEqual({ selector, reserved: true });
    }
    expect(bodyOf('.jb-segmented__option[aria-checked="true"]')).toMatch(/border-color: var\(--focus-ring\);/);
    expect(bodyOf('.jb-tabs__tab[aria-selected="true"]')).toMatch(/border-color: var\(--focus-ring\);/);
    // The selection moves nothing: a weight change would change a label's width, so the mark is the border alone.
    for (const selector of ['.jb-segmented__option[aria-checked="true"]', '.jb-tabs__tab[aria-selected="true"]']) expect(bodyOf(selector)).not.toMatch(/font-weight/);
    // The old bottom-only border (a curved arc under a pill) is gone.
    expect(bodyOf(".jb-tabs__tab")).not.toMatch(/border-bottom/);
    // The border is told from the group's fill and from the surface by 3:1 or more, in both modes.
    for (const t of [KIT_TOKENS.light, KIT_TOKENS.dark]) {
      for (const fill of ["--bg-muted", "--bg-surface", "--accent-bg"] as const) expect(contrast(t["--focus-ring"], t[fill]), fill).toBeGreaterThanOrEqual(3);
    }
  });

  test("under forced colours the switch keeps an edge and a thumb, and the selected tab and option are told by system colours", () => {
    const at = KIT_CSS.indexOf("@media (forced-colors: active)");
    expect(at).toBeGreaterThan(0);
    const block = blockAt(KIT_CSS, KIT_CSS.indexOf("{", at));
    const inside = rules(block);
    const of = (sel: string) => inside.filter(([s]) => s.includes(sel)).map(([, b]) => b).join(" ");
    expect(of(".jb-toggle__track")).toMatch(/border: 2px solid ButtonText;/);
    expect(of(".jb-toggle__thumb")).toMatch(/background: ButtonText;/);
    expect(of('.jb-toggle__switch[aria-checked="true"] .jb-toggle__track')).toMatch(/background: Highlight;/);
    expect(of('.jb-toggle__switch[aria-checked="true"] .jb-toggle__thumb')).toMatch(/background: HighlightText;/);
    for (const sel of ['.jb-segmented__option[aria-checked="true"]', '.jb-tabs__tab[aria-selected="true"]']) {
      expect(of(sel)).toMatch(/background: Highlight;/);
      expect(of(sel)).toMatch(/color: HighlightText;/);
    }
    // Those two opt out of forced colours, which would leave their focus outline in a palette colour on the user's
    // canvas: under forced colours the outline is the user's text colour.
    for (const sel of ['.jb-segmented__option[aria-checked="true"]:focus-visible', '.jb-tabs__tab[aria-selected="true"]:focus-visible']) {
      expect(of(sel)).toMatch(/outline-color: CanvasText;/);
    }
  });

  test("a placeholder is the kit's secondary text colour at full opacity, so it is not the browser's grey", () => {
    const body = bodyOf("jb-field input::placeholder");
    expect(body).toMatch(/color: var\(--text-secondary\);/);
    expect(body).toMatch(/opacity: 1;/);
    expect(bodyOf("textarea::placeholder")).toMatch(/color: var\(--text-secondary\);/);
  });
});


// Task M fix round 1, C2. A view may hold a range input and a textarea it wrote itself, and jb-slider's own input is
// a native range: all drew in the browser's look (in dark the range's track was the browser's grey, rgb(59, 59, 59),
// 1.4:1 on the surface; a textarea's focus ring was the browser's blue `outline: auto`). The kit draws them from its
// tokens, in rules that weigh nothing (:where), so whatever a view wrote for its own element still wins.
describe("variant 3 kit: a bare range input and a bare textarea (fix round 1, C2)", () => {
  const all = rules(KIT_CSS.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, ""));
  const exactly = (selector: string) => all.filter(([sel]) => sel.includes(selector)).map(([, body]) => body).join(" ");
  const RANGE = ':where(input[type="range"])';
  const AREA = ":where(textarea)";

  test("the range's track is the kit's control boundary and its thumb the interaction colour, in both engines' parts", () => {
    expect(exactly(RANGE)).toMatch(/-webkit-appearance: none;/);
    expect(exactly(RANGE)).toMatch(/(?:^|[\s;])appearance: none;/);
    expect(exactly(RANGE)).toMatch(/background: transparent;/);
    for (const track of ["::-webkit-slider-runnable-track", "::-moz-range-track"]) {
      const body = exactly(RANGE + track);
      expect({ track, fill: /background: var\(--border-strong\);/.test(body), round: /border-radius: var\(--radius-badge\);/.test(body), height: /height: var\(--space-1\);/.test(body) }).toEqual({ track, fill: true, round: true, height: true });
    }
    for (const thumb of ["::-webkit-slider-thumb", "::-moz-range-thumb"]) {
      const body = exactly(RANGE + thumb);
      expect({ thumb, fill: /background: var\(--focus-ring\);/.test(body), round: /border-radius: var\(--radius-badge\);/.test(body), size: /width: var\(--space-4\);/.test(body) && /height: var\(--space-4\);/.test(body), flat: /border: 0;/.test(body) }).toEqual({ thumb, fill: true, round: true, size: true, flat: true });
    }
    // WebKit and Blink do not centre a thumb taller than its track; Gecko does.
    expect(exactly(RANGE + "::-webkit-slider-thumb")).toMatch(/margin-top: calc\(\(var\(--space-1\) - var\(--space-4\)\) \/ 2\);/);
    // One engine's part in a selector list makes the other engine drop the whole rule: each has a rule of its own.
    for (const [sel] of all) expect(sel.some((one) => one.includes("::-webkit-")) && sel.some((one) => one.includes("::-moz-")), sel.join(", ")).toBe(false);
  });

  test("a track and a thumb can be seen on the surface: 3:1 in both modes", () => {
    for (const [mode, i] of [["light", 0], ["dark", 1]] as const) {
      expect(contrast(palette[KIT_TOKEN_SOURCES["--border-strong"]][i], palette.surface[i]), `${mode} track`).toBeGreaterThanOrEqual(3);
      expect(contrast(palette[KIT_TOKEN_SOURCES["--focus-ring"]][i], palette.surface[i]), `${mode} thumb`).toBeGreaterThanOrEqual(3);
    }
  });

  test("a bare textarea has the kit's type, fill, border, padding and corners", () => {
    const body = exactly(AREA);
    for (const declaration of [
      "font: inherit;", "font-size: var(--font-size-control);", "line-height: 1.5;", "padding: var(--space-2) var(--space-3);",
      "border: 1px solid var(--border-strong);", "border-radius: var(--radius-control);", "background: var(--bg-surface);", "color: var(--text-primary);",
    ]) {
      expect(body, declaration).toContain(declaration);
    }
  });

  test("both take the kit's focus ring, not the browser's", () => {
    for (const selector of [':where(input[type="range"]:focus-visible)', ":where(textarea:focus-visible)"]) {
      expect(exactly(selector), selector).toMatch(/outline: 2px solid var\(--focus-ring\);\s*outline-offset: 2px;/);
    }
  });

  test("the element and its states have zero specificity, including disabled and focus-visible", () => {
    const named = all.flatMap(([sel]) => sel).filter((one) => /textarea|type="range"|slider-thumb|slider-runnable-track|range-thumb|range-track/.test(one));
    // The placeholder rule (Task 11) is the kit's earlier rule, left as it was.
    const added = named.filter((one) => one !== "textarea::placeholder");
    expect(added.length).toBeGreaterThanOrEqual(9);
    for (const one of added) expect(one, one).toMatch(/^:where\((?:textarea|input\[type="range"\])(?::disabled|:focus-visible)?\)(?:::-[a-z-]+)?$/);
  });

  test("jb-slider's own input keeps its 44px target and takes the same track and thumb", () => {
    const own = exactly(".jb-slider__input");
    expect(own).toMatch(/min-height: var\(--target-size\);/);
    // Nothing in its class rule puts the browser's look back.
    expect(own).not.toMatch(/appearance:\s*auto/);
  });
});
