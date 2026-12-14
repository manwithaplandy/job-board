import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { list, parse, type Rule } from "postcss";
import { VISUAL_ROUTES } from "@/tests/visual/routes";

export type UiContractCode =
  | "legacy-ui"
  | "raw-control"
  | "unicode-control-icon"
  | "inline-geometry"
  | "raw-theme-value"
  | "undersized-target"
  | "overflow-risk"
  | "missing-shared-shell"
  | "unapproved-svg-icon"
  | "unapproved-action"
  | "undocumented-compact-density";
export interface UiContractViolation {
  code: UiContractCode;
  file: string;
  line: number;
  detail: string;
}

const ROOT = path.resolve(process.cwd());

export const MIGRATED_ROOTS: string[] = ["app", "components", "themes"];
// Tokens retired with globals.css. Logo, status, fit tint and content tokens survive
// as Sunny theme locals and are deliberately absent.
export const LEGACY_TOKENS: string[] = [
  "--bg-page", "--bg-surface", "--bg-muted", "--border", "--border-strong",
  "--text-primary", "--text-secondary", "--text-muted",
  "--accent", "--accent-hover", "--accent-solid", "--accent-solid-hover", "--text-on-accent", "--accent-bg", "--accent-border",
  "--success", "--success-bg", "--success-border", "--warning", "--warning-bg", "--warning-border", "--danger", "--danger-bg", "--danger-border",
  "--focus-ring", "--focus-halo",
  "--space-1", "--space-2", "--space-3", "--space-4", "--space-5", "--space-6", "--space-8",
  "--radius-card", "--radius-control", "--radius-badge",
  "--control-height", "--control-height-compact", "--control-height-lg", "--target-size",
  "--chart-stage", "--chart-good", "--chart-bad", "--chart-amber", "--chart-muted", "--chart-violet",
  "--elevation-card",
  "--shadow-accent", "--shadow-accent-md", "--shadow-accent-sm", "--shadow-toast", "--shadow-toggle", "--shadow-popover", "--shadow-tooltip", "--shadow-menu", "--shadow-modal",
  "--font-size-small", "--font-size-caption", "--font-size-help", "--font-size-control", "--font-size-body", "--font-size-heading",
  "--motion-fast", "--ease-standard", "--overlay-backdrop", "--scrollbar-thumb", "--scrollbar-thumb-hover",
  "--toast-bg", "--toast-link", "--toast-muted", "--toast-danger-bg", "--toast-danger-link",
];
const LEGACY_TOKEN_SET = new Set(LEGACY_TOKENS);
const LEGACY_CLASS = /(?:^|[\s"'`{}])((?:rf-|app-shell|settings-)[A-Za-z0-9_-]*)/g;
const LEGACY_CSS_CLASS = /\.((?:rf-|app-shell|settings-)[A-Za-z0-9_-]*)/g;
const CSS_VAR = /var\(\s*(--[A-Za-z0-9_-]+)/g;
const LEGACY_PRIMITIVE = /(?:^@\/|\/)components\/ui\/(?:Button|Action|Chip|FormControls|Icon|Panel)$/;
const LEGACY_NAVIGATION = /(?:^@\/|\/)components\/ui\/Navigation$/;
const LEGACY_NAVIGATION_PRIMITIVES = new Set(["Tabs", "SegmentedControl", "TabList"]);

const COLOUR_SOURCES = new Set([
  "themes/sunny/palette.ts",
  "lib/rolefit/fit.ts",
  "lib/rolefit/resumePdf.ts",
  "lib/inviteEmail.ts",
]);
const COLOUR_LITERAL = /#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})\b|\b(?:rgba?|hsla?|oklch)\s*\(\s*[+-]?(?:\d|\.\d)/gi;
const PAINT = /^(?:color|background(?:-?color)?|border(?:-?color)?|fill|stroke)$/i;
const NAMED_COLOUR = /^(?:white|black|red|blue|green|gray|grey|orange|yellow|purple)$/i;
const CONTROL_ICON = /[←→▲▼△▽▾▿⌄⌃×✕✗✓✔⚠★☆]/g;
const COMPACT_ROOT = /^(?:app|components)\/(?:analytics|admin)\//;
const GEOMETRY_PROPERTIES = new Set([
  "width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight", "padding", "paddingInline",
  "paddingBlock", "margin", "marginTop", "marginRight", "marginBottom", "marginLeft", "gap",
  "rowGap", "columnGap", "borderRadius", "gridTemplateColumns",
]);
// Data-driven rows, plots and the proof page now annotate the affected node or
// subtree. No render function needs a blanket exemption.
export const GEOMETRY_SCOPES = new Set<string>();

const UPLOADS = new Map([
  ["components/rolefit/ResumeUploadField.tsx:ResumeUploadField", ["resume-upload__input", "resume-upload__pill"]],
  ["components/workspaces/DocumentsPage.tsx:DocumentsPage", ["resume-upload__input", "resume-upload__pill"]],
  ["components/agent/AttachButton.tsx:AttachButton", ["agent-attach__input", "agent-attach__face"]],
]);

// Resolve local values without evaluating source. Stop at a shadowing parameter,
// mutable binding or cycle, and never chase a value into another module.
function resolve(value: ts.Expression, seen = new Set<ts.Expression>()): ts.Expression {
  if (seen.has(value)) return value;
  seen.add(value);
  if (ts.isAsExpression(value) || ts.isSatisfiesExpression(value) || ts.isParenthesizedExpression(value)) {
    return resolve(value.expression, seen);
  }
  if (!ts.isIdentifier(value)) return value;
  const name = value.text;
  for (let scope: ts.Node = value.parent; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope) && scope.parameters.some((param) => param.name.getText() === name)) break;
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue;
    for (const stmt of scope.statements) {
      if (!ts.isVariableStatement(stmt)) continue;
      const list = stmt.declarationList;
      for (const decl of list.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === name) {
          return list.flags & ts.NodeFlags.Const && decl.initializer ? resolve(decl.initializer, seen) : value;
        }
      }
    }
  }
  return value;
}

type Prop = ts.JsxAttribute | ts.PropertyAssignment | ts.ShorthandPropertyAssignment;
type Props = Map<string, (Prop | undefined)[]>;
const attributes = new WeakMap<ts.JsxOpeningLikeElement, Props>();

// The falsy left operand of && contributes no properties or nonempty value.
function alternatives(expr: ts.Expression): [ts.Expression, ts.Expression?] | undefined {
  if (ts.isConditionalExpression(expr)) return [expr.whenTrue, expr.whenFalse];
  if (!ts.isBinaryExpression(expr)) return;
  switch (expr.operatorToken.kind) {
    case ts.SyntaxKind.AmpersandAmpersandToken: return [expr.right];
    case ts.SyntaxKind.BarBarToken:
    case ts.SyntaxKind.QuestionQuestionToken: return [expr.left, expr.right];
  }
}

// JSX applies props left to right. Keep the possibilities for each key, not
// every combination of props. A branch with no assignment keeps the old value.
function attributesOf(node: ts.JsxOpeningLikeElement) {
  const cached = attributes.get(node);
  if (cached) return cached;
  const seen = new Set<ts.Expression>();
  function spread(value: ts.Expression, props: Props) {
    const expr = resolve(value);
    if (seen.has(expr)) return;
    seen.add(expr);
    const branches = alternatives(expr);
    if (ts.isObjectLiteralExpression(expr)) {
      add(expr.properties, props);
    } else if (branches) {
      const other = new Map(props);
      spread(branches[0], props);
      if (branches[1]) spread(branches[1], other);
      for (const key of new Set([...props.keys(), ...other.keys()])) {
        const options = [...(props.get(key) ?? [undefined]), ...(other.get(key) ?? [undefined])];
        props.set(key, [...new Set(options)]);
      }
    } else {
      // We cannot guarantee the shared menu cap after an unknown spread.
      props.delete("menuMaxHeight");
    }
    seen.delete(expr);
  }
  function add(list: ts.JsxAttributes["properties"] | ts.ObjectLiteralExpression["properties"], props: Props) {
    for (const prop of list) {
      if (ts.isJsxSpreadAttribute(prop) || ts.isSpreadAssignment(prop)) spread(prop.expression, props);
      else if (ts.isJsxAttribute(prop) || ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
        const key = ts.isComputedPropertyName(prop.name) ? resolve(prop.name.expression) : prop.name;
        if (!ts.isComputedPropertyName(prop.name) || ts.isStringLiteralLike(key)) {
          props.set(ts.isStringLiteralLike(key) ? key.text : key.getText(), [prop]);
        }
      }
    }
  }
  const props: Props = new Map();
  add(node.attributes.properties, props);
  attributes.set(node, props);
  return props;
}

function attr(node: ts.JsxOpeningLikeElement, name: string) {
  return attributesOf(node).get(name)?.every(Boolean);
}

function propValue(prop: Prop | undefined) {
  if (!prop) return;
  if (ts.isShorthandPropertyAssignment(prop)) return prop.name;
  const value = prop.initializer;
  return value && ts.isJsxExpression(value) ? value.expression : value;
}

function valuesOf(node: ts.JsxOpeningLikeElement, name: string) {
  return (attributesOf(node).get(name) ?? []).map(propValue);
}

// A contract exemption needs one definite value on all paths.
function valueOf(node: ts.JsxOpeningLikeElement, name: string) {
  const values = valuesOf(node, name);
  return values.every((value) => value?.getText() === values[0]?.getText()) ? values[0] : undefined;
}

function literal(node: ts.JsxOpeningLikeElement, name: string) {
  const value = valueOf(node, name);
  const resolved = value && resolve(value);
  return resolved && ts.isStringLiteralLike(resolved) ? resolved.text : undefined;
}

function mayEqual(value: ts.Expression | undefined, expected: string, seen = new Set<ts.Expression>()): boolean {
  if (!value) return false;
  const expr = resolve(value);
  const branches = alternatives(expr);
  if (branches) {
    if (seen.has(expr)) return false;
    seen.add(expr);
    return branches.some((branch) => mayEqual(branch, expected, seen));
  }
  return ts.isStringLiteralLike(expr) && expr.text === expected;
}

function inside(node: ts.Node, marker: string, value?: string) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isJsxElement(parent) && parent.openingElement !== node) {
      const ancestor = parent.openingElement;
      if (value ? literal(ancestor, marker) === value : literal(ancestor, marker)?.trim()) return true;
    }
  }
  return false;
}

function renderScope(node: ts.Node): string {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isFunctionDeclaration(parent) && parent.name) return parent.name.text;
    if (ts.isFunctionExpression(parent) || ts.isArrowFunction(parent)) {
      if (ts.isVariableDeclaration(parent.parent) && ts.isIdentifier(parent.parent.name)) return parent.parent.name.text;
      if (ts.isPropertyAssignment(parent.parent)) return parent.parent.name.getText();
    }
  }
  return "module";
}

// These three composites need a keyboard-reachable, visually hidden file input.
// Check the association with the visible, full-size label on the very next sibling.
// No tag, class or data attribute on its own waives the raw-control rule.
function allowedInput(node: ts.JsxOpeningLikeElement, scope: string): boolean {
  if (node.attributes.properties.some(ts.isJsxSpreadAttribute)) return false;
  const type = literal(node, "type");
  if (type === "hidden") return Boolean(attr(node, "name") && (attr(node, "value") || attr(node, "defaultValue")));
  const pair = UPLOADS.get(scope);
  if (type !== "file" || !pair || !literal(node, "data-ui-contract-composite") ||
      literal(node, "className") !== pair[0] || !ts.isJsxSelfClosingElement(node) ||
      !ts.isJsxElement(node.parent)) return false;
  const siblings = node.parent.children;
  const label = siblings.slice(siblings.indexOf(node) + 1).find((child) => !ts.isJsxText(child));
  const id = valueOf(node, "id")?.getText();
  return !!id && !!label && ts.isJsxElement(label) && label.openingElement.tagName.getText() === "label" &&
    literal(label.openingElement, "className") === pair[1] && valueOf(label.openingElement, "htmlFor")?.getText() === id;
}

function numericGeometry(style: ts.Expression) {
  const value = resolve(style);
  if (!ts.isObjectLiteralExpression(value)) return false;
  return value.properties.some((prop) => {
    if (!ts.isPropertyAssignment(prop) || !GEOMETRY_PROPERTIES.has(prop.name.getText().replace(/["']/g, ""))) return false;
    const size = prop.initializer;
    return ts.isNumericLiteral(size) || (ts.isStringLiteralLike(size) &&
      (/-?\d+(?:\.\d+)?(?:px|rem|em|%)?$/.test(size.text) || /\b(?:calc|min|max|clamp)\s*\(/.test(size.text)));
  });
}

function moduleName(file: string, written: string) {
  const name = written.startsWith(".") ? "@/" + path.posix.join(path.posix.dirname(file), written) : written;
  return name.replace(/\.[jt]sx?$/, "");
}

// Keep track of aliases such as NextLink, Menu and the local menu height import.
function importsOf(file: string, source: ts.SourceFile) {
  const nextLinks = new Set<string>();
  const astryx = new Map<string, string>();
  const menuHeights = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const from = moduleName(file, statement.moduleSpecifier.text);
    const clause = statement.importClause;
    if (!clause || clause.isTypeOnly) continue;
    if (from === "next/link" && clause.name) nextLinks.add(clause.name.text);
    const bindings = clause.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const binding of bindings.elements) {
      if (binding.isTypeOnly) continue;
      const local = binding.name.text;
      const name = (binding.propertyName ?? binding.name).text;
      if (from === "next/link" && name === "default") nextLinks.add(local);
      if (from === "@/components/ui/menuSize" && name === "MENU_MAX_HEIGHT") menuHeights.add(local);
      if (/^@astryxdesign\/core(?:\/|$)/.test(from)) astryx.set(local, name);
    }
  }
  return { nextLinks, astryx, menuHeights };
}

type Report = (code: UiContractCode, offset: number, detail: string) => void;

function checkColours(text: string, offset: number, property: string, report: Report) {
  for (const match of text.matchAll(COLOUR_LITERAL)) {
    report("raw-theme-value", offset + match.index, "Use a semantic Sunny theme token.");
  }
  if (PAINT.test(property) && NAMED_COLOUR.test(text)) {
    report("raw-theme-value", offset, "Use a semantic Sunny theme token.");
  }
}

function checkTokens(text: string, offset: number, report: Report) {
  for (const match of text.matchAll(CSS_VAR)) {
    if (LEGACY_TOKEN_SET.has(match[1])) report("legacy-ui", offset + match.index, match[1] + " is a retired token.");
  }
}

function checkImport(file: string, node: ts.ImportDeclaration | ts.ExportDeclaration | ts.CallExpression, report: Report) {
  const specifier = ts.isCallExpression(node) ? node.arguments[0] : node.moduleSpecifier;
  if (!specifier || !ts.isStringLiteralLike(specifier)) return;
  const from = moduleName(file, specifier.text);
  if (from === "sonner") report("legacy-ui", node.getStart(), "Use useAppToast() for toasts.");
  if (LEGACY_PRIMITIVE.test(from)) report("legacy-ui", node.getStart(), "Use an Astryx component in place of " + from);
  if (!ts.isCallExpression(node) && LEGACY_NAVIGATION.test(from)) {
    const clause = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
    if (!clause || !(ts.isNamedImports(clause) || ts.isNamedExports(clause))) return;
    for (const binding of clause.elements) {
      const name = (binding.propertyName ?? binding.name).text;
      if (LEGACY_NAVIGATION_PRIMITIVES.has(name)) report("legacy-ui", binding.getStart(), "Use the Astryx " + name);
    }
  }
}

function auditCode(file: string, source: string, fixture: boolean, report: Report) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const { nextLinks, astryx, menuHeights } = importsOf(file, tree);
  const tags = new Set<string>();
  const checkUi = fixture || MIGRATED_ROOTS.some((root) => file.startsWith(root + "/"));

  function checkElement(node: ts.JsxOpeningLikeElement) {
    const name = node.tagName.getText();
    const tag = astryx.get(name) ?? name.split(".").at(-1)!;
    tags.add(tag);
    const start = node.getStart();
    const roleButton = valuesOf(node, "role").some((role) => mayEqual(role, "button"));
    const rawInput = name === "input" && !allowedInput(node, file + ":" + renderScope(node));
    if (rawInput || ["button", "textarea", "select"].includes(name) || (name === "a" && roleButton)) {
      report("raw-control", start, "Use an Astryx control or a shared form composite.");
    } else if ((name === "a" || nextLinks.has(name)) &&
        (roleButton || ["className", "class", "style", "onClick"].some((key) => attributesOf(node).has(key)))) {
      report("unapproved-action", start, "Use Astryx Link or Button with href for navigation.");
    }

    if (name === "svg" && !attr(node, "data-fit-score-ring") && !inside(node, "data-ui-visual", "data-viz")) {
      report("unapproved-svg-icon", start, "Use Astryx Icon with a Lucide icon outside charts and fit rings.");
    }

    for (const classes of [...valuesOf(node, "className"), ...valuesOf(node, "class")]) {
      if (!classes) continue;
      const expression = resolve(classes);
      for (const match of expression.getText().matchAll(LEGACY_CLASS)) {
        report("legacy-ui", expression.getStart() + match.index, match[1] + " is a retired class.");
      }
    }

    const style = valuesOf(node, "style").find((value) => value && numericGeometry(value));
    if (style && !literal(node, "data-ui-contract-geometry")?.trim() &&
        !inside(node, "data-ui-contract-geometry-scope") && !GEOMETRY_SCOPES.has(file + ":" + renderScope(node))) {
      report("inline-geometry", style.getStart(), "Use Astryx layout or annotate the exact data-driven geometry.");
    }

    const compactProvider = tag === "SizeProvider" && valuesOf(node, "value").some((size) => mayEqual(size, "sm") || mayEqual(size, "compact"));
    if (!COMPACT_ROOT.test(file) && (compactProvider || valuesOf(node, "density").some((value) => mayEqual(value, "compact")))) {
      report("undocumented-compact-density", start, "Compact density is reserved for analytics and admin.");
    }

    if (tag === "DropdownMenu" && !menuHeights.has(valueOf(node, "menuMaxHeight")?.getText() ?? "")) {
      report("overflow-risk", start, "Pass menuMaxHeight={MENU_MAX_HEIGHT} from components/ui/menuSize for 44px rows.");
    }
  }

  function visit(node: ts.Node) {
    // Read the parser's literals instead of deleting comments with a regex. A URL
    // containing // must not hide the rest of that line, including JSX styles.
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) {
      const text = node.text;
      const start = node.getStart();
      if (!COLOUR_SOURCES.has(file)) {
        const property = ts.isPropertyAssignment(node.parent) || ts.isJsxAttribute(node.parent) ?
          node.parent.name.getText().replace(/["']/g, "") : "";
        checkColours(text, start, property, report);
      }
      if (checkUi) {
        checkTokens(text, start, report);
        for (const match of text.matchAll(LEGACY_CSS_CLASS)) {
          report("legacy-ui", start + match.index, "." + match[1] + " is a retired selector.");
        }
        const funnelTitle = file === "components/analytics/FunnelSection.tsx" &&
          ts.isJsxAttribute(node.parent) && node.parent.name.getText() === "title" &&
          text === "Jobs — Job Discovery → reviewer";
        if (!funnelTitle) {
          for (const match of text.matchAll(CONTROL_ICON)) {
            report("unicode-control-icon", start + match.index, "Use Astryx Icon for control glyphs.");
          }
        }
      }
    }
    if (checkUi) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) checkImport(file, node, report);
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) checkImport(file, node, report);
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) checkElement(node);
    ts.forEachChild(node, visit);
  }
  visit(tree);

  const route = VISUAL_ROUTES.find((entry) => entry.access === "authenticated" && entry.source === file);
  if ((route?.shell === "app" || (fixture && tags.has("main"))) && !tags.has("AppShell")) {
    report("missing-shared-shell", 0, "Protected pages must compose AppShell.");
  }
  if (route?.shell === "entry" && !tags.has("EntryShell")) {
    report("missing-shared-shell", 0, "Protected entry pages must compose EntryShell.");
  }
  if (route?.shell === "board" && !source.includes("BOARD_SHELL_COMPOSITE_EXCEPTION")) {
    report("missing-shared-shell", 0, "Document the board shell exception.");
  }
}

function interactiveSelector(rule: Rule, selector: string): boolean {
  // Only the subject of a selector sets the target's height. A button's icon
  // (button > svg) and its pseudo-elements may be much smaller than the target.
  const compact = selector.replace(/\[[^\]]*\]/g, (attribute) => attribute.replace(/\s/g, ""));
  const target = list.space(compact.replace(/([>+~])/g, " $1 ")).at(-1) ?? "";
  if (target.includes("::")) return false;
  // Indicator parts share the control's class prefix, but paint only its
  // decoration. Other classes, element names and roles still count.
  const subject = target.replace(/:(?:not|has)\([^()]*\)/g, "")
    .replace(/\.astryx-(?:tab-indicator|checkbox-indicator(?:-check|-dash)?|radio-indicator(?:-dot)?|switch-thumb|selector-(?:indicator-icon|check))(?![\w-])/g, "");
  if (subject.includes("&")) {
    let parent = rule.parent;
    while (parent?.type === "atrule") parent = parent.parent;
    if (parent?.type === "rule" && parent.selectors.some((part) => interactiveSelector(parent, part))) return true;
  }
  return /(?:^|[,(]\s*)(?:a|button|input|select|textarea|summary|label)(?:$|[\s.#[:),])/i.test(subject) ||
    /\[role\s*=\s*["']?(?:button|menuitem(?:radio|checkbox)?|link|tab|checkbox|switch|radio|option|combobox|slider)["']?\s*\]/i.test(subject) ||
    /:(?:hover|focus|active)\b/.test(subject) ||
    /\.astryx-(?:date-input(?:-toggle)?|number-input(?:-stepper)?|file-input|selectable-card|slider-thumb)(?![\w-])/.test(subject) ||
    /[.#_-](?:button|btn|cta|action|link|trigger|control|menu-item|nav-item|tab|checkbox|switch|radio|selector|text-input|text-area)(?:$|[.#:_),[-])/i.test(subject);
}

function auditCss(file: string, source: string, report: Report) {
  const root = parse(source, { from: file });
  root.walkDecls((decl) => {
    const start = decl.source!.start!.offset;
    checkColours(decl.value, start, decl.prop, report);
    checkTokens(decl.value, start, report);
  });
  root.walkRules((rule) => {
    const start = rule.source!.start!.offset;
    for (const match of rule.selector.matchAll(LEGACY_CSS_CLASS)) {
      report("legacy-ui", start + match.index, "." + match[1] + " is a retired class.");
    }

    // Nested @media and @container blocks still set this rule's size.
    // Child selectors own their declarations and are visited independently.
    const prev = rule.prev();
    const annotated = prev?.type === "comment" && prev.text.startsWith("ui-contract-allow-overflow:");
    rule.walkDecls((decl) => {
      let owner = decl.parent;
      while (owner?.type === "atrule") owner = owner.parent;
      if (owner !== rule) return;
      const value = /^(\d+(?:\.\d+)?|\.\d+)px$/i.exec(decl.value);
      const px = value ? Number(value[1]) : decl.value === "0" ? 0 : NaN;
      if (px < 44 && /^(?:min-)?(?:height|block-size)$/i.test(decl.prop) && rule.selectors.some((selector) => interactiveSelector(rule, selector))) {
        report("undersized-target", decl.source!.start!.offset, "Interactive targets need at least 44px of height.");
      }
      if (px > 390 && /^(?:min-)?width$/i.test(decl.prop) && !annotated) {
        report("overflow-risk", decl.source!.start!.offset, "A width above 390px requires a local responsive override annotation.");
      }
    });
  });
}

function compare(a: UiContractViolation, b: UiContractViolation) {
  return a.file.localeCompare(b.file) || a.line - b.line || a.code.localeCompare(b.code);
}

export function auditSource(file: string, source: string, fixture: boolean): UiContractViolation[] {
  const result: UiContractViolation[] = [];
  const report: Report = (code, offset, detail) => {
    result.push({ code, file, line: source.slice(0, offset).split("\n").length, detail });
  };
  if (file.endsWith(".css")) auditCss(file, source, report);
  else auditCode(file, source, fixture, report);
  return result.sort(compare);
}

export function auditFixtureFile(file: string): UiContractViolation[] {
  return auditSource(file, readFileSync(path.join(ROOT, file), "utf8"), true);
}

export function productionSourceFiles() {
  // The built theme is generated and checked by theme:check and builtStylesheet.test.ts.
  // lib is scanned for colour literals too, including the kit and email templates.
  return [...MIGRATED_ROOTS, "lib"].flatMap((dir) =>
    readdirSync(path.join(ROOT, dir), { recursive: true, encoding: "utf8" })
      .map((relative) => dir + "/" + relative.split(path.sep).join("/"))
      .filter((file) => /\.[jt]sx?$|\.css$/.test(file) && !/\.(?:test|spec|d)\.[jt]sx?$/.test(file) &&
        !file.startsWith("app/__fixtures__/") && !/^themes\/[^/]+\/built\//.test(file))
  );
}

export function auditProductionUi(): UiContractViolation[] {
  return productionSourceFiles()
    .flatMap((file) => auditSource(file, readFileSync(path.join(ROOT, file), "utf8"), false))
    .sort(compare);
}
