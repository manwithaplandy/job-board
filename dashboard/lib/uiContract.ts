import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { VISUAL_ROUTES } from "@/tests/visual/routes";

export type UiContractCode = "legacy-ui" | "raw-control" | "unicode-control-icon" | "inline-geometry" | "raw-theme-value" | "undersized-target" | "overflow-risk" | "missing-shared-shell" | "unapproved-svg-icon" | "unapproved-action" | "undocumented-compact-density";
export interface UiContractViolation { code: UiContractCode; file: string; line: number; detail: string }

const ROOT = path.resolve(process.cwd());

// The migration ratchet (Astryx plan, Task 2). A directory listed here has moved to Astryx:
// it may not use the old UI layer again. Surface tasks add their directories; the old
// layer is deleted once every directory is listed.
export const MIGRATED_ROOTS: string[] = [
  "themes", "app/ui-gallery/theme-proof",
  // Task 3: the shell, toasts and shared composites. components/ui/Navigation.tsx is not
  // listed: its old Tabs, SegmentedControl and TabList stay until Task 13.
  "components/shell", "components/generation", "components/ui/SystemStates.tsx", "components/ui/SubmitButton.tsx",
  "components/ui/useAppToast.ts", "components/ui/menuSize.ts", "components/SupportLink.tsx",
  // Task 4: the entry and reading pages.
  "app/login", "app/signup", "app/reset-password", "app/onboarding", "app/privacy", "app/terms", "app/feedback",
  "components/feedback", "components/OnboardingForm.tsx", "components/LocationPicker.tsx", "components/ui/FormFields.tsx",
  // Task 5: the profile section, the account and billing pages and the two model-setting pickers.
  "app/profile", "components/profile", "components/account", "components/billing", "app/billing",
  "components/ModelPicker.tsx", "components/ReasoningEffortSelect.tsx",
  // Task 6: the board's list side; Task 7: the detail side, and with it the whole of components/rolefit
  // (which already held AccountMenu, from Task 6 fix round 1, and ResumeUploadField, from Task 4).
  "app/board", "app/page.tsx", "app/ui-gallery/board", "components/rolefit",
  // Task 6, fix round 1: the copy button in the board's invite dialog (also on /admin/invites).
  "components/admin/CopyButton.tsx",
  // Task 6, fix round 2: the range slider shared by the pay filter and the theme proof page.
  "components/ui/RangeSlider.tsx", "components/ui/range-slider.css",
  // Task 8: the four workspace pages and the companies page, and the harness that drives them.
  "components/workspaces", "components/companies", "app/shortlist", "app/applications", "app/documents", "app/looking-for", "app/companies",
  "app/ui-gallery/workspaces",
  // Task 9: analytics and admin (CopyButton, listed above, is part of components/admin), and the harness that drives them.
  "components/analytics", "components/admin", "app/analytics", "app/admin", "app/ui-gallery/secondary",
  // Task 10: the agent page, its chat and the generated-UI renderers (blocks, native, tree, workspace); Task 11: the
  // sandbox kit's host (components/agent/sandbox), so the whole of components/agent is migrated.
  "app/agent", "components/agent", "app/ui-gallery/agent",
  // Task 12: every gallery and harness page under app/ui-gallery, and the renderer of their visual states.
  "app/ui-gallery", "components/ui/VisualStateFixture.tsx",
];
// Paths under a migrated root that a later task migrates; the legacy-ui rule skips them until then.
export const MIGRATED_EXCEPT: string[] = [];
// The old design tokens: every custom property the old :root block in app/globals.css
// declares, except the app-only families kept as theme-local tokens of the same names
// (--logo-*, --status-*, --fit-tint-*, --content-*). app/ui-contract.test.ts holds the two
// in step.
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
// The ui-contract fixtures each break one rule on purpose, so the production walk skips them.
const RATCHET_SKIP = "app/__fixtures__/ui-contract/";
const SOURCE_ROOTS = ["app", "components"];
const CONTROL_ICON = /[←→▲▼△▽▾▿⌄⌃×✕✗✓✔⚠★☆]/g;
const RAW_THEME = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla)\s*\(|\b(?:color|background(?:-color)?|border(?:-color)?|fill|stroke)\s*:\s*(?:["'`])?(?:white|black|red|blue|green|gray|grey|orange|yellow|purple)(?:["'`])?/gi;
const GEOMETRY_PROPERTIES = new Set(["width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight", "padding", "paddingInline", "paddingBlock", "margin", "marginTop", "marginRight", "marginBottom", "marginLeft", "gap", "rowGap", "columnGap", "borderRadius", "gridTemplateColumns"]);
const COMPOSITE_CLASSES = ["rf-control", "rf-board-filter-trigger", "rf-board-filter-option", "rf-job-card__button", "rf-profile-tab", "rf-toast-action", "rf-account-trigger", "rf-header-search"];
const ACTION_CLASSES = ["rf-button", "rf-back-link", "rf-entry-link", "rf-reading-content", "rf-secondary-link", "rf-tabs__item", "rf-support-link"];
// Component-scoped legacy geometry exceptions. Unlike the former file allowlist,
// these apply only inside the named render function; unrelated/new components in
// the same file are audited. Each is an established board/data-viz composite whose
// numeric geometry is data-driven or pending migration to shared CSS.
const GEOMETRY_SCOPES = new Set([
  "app/admin/invites/page.tsx:AdminInvitesPage", "app/admin/invites/page.tsx:Row", "app/admin/tenants/page.tsx:AdminTenantsPage", "app/admin/tenants/page.tsx:Row",
  "components/LocationPicker.tsx:LocationPicker", "components/LocationPicker.tsx:module",
  "components/analytics/BreakdownsSection.tsx:Group", "components/analytics/Chart.tsx:HBarCard", "components/analytics/Chart.tsx:LegendList", "components/analytics/Chart.tsx:StateCard", "components/analytics/Chart.tsx:module", "components/analytics/FunnelSection.tsx:FunnelSection", "components/analytics/FunnelSection.tsx:Panel", "components/analytics/FunnelSection.tsx:Row", "components/analytics/HealthCards.tsx:Card", "components/analytics/HealthCards.tsx:HealthCards", "components/analytics/HealthCards.tsx:StatGrid", "components/analytics/HealthCards.tsx:module", "components/analytics/InfoTip.tsx:InfoTip", "components/analytics/KpiStrip.tsx:Delta", "components/analytics/PipelineDashboard.tsx:SectionHeading", "components/analytics/TrendCharts.tsx:TrendCharts",
  "components/companies/CompanyList.tsx:CompanyList", "components/rolefit/AccountMenu.tsx:AccountMenu", "components/rolefit/ApplicationPanel.tsx:ApplicationPanel", "components/rolefit/ApplicationPanel.tsx:module", "components/rolefit/CoverLetterEditor.tsx:CoverLetterEditor", "components/rolefit/FilterBar.tsx:module", "components/rolefit/GenerationInstructions.tsx:GenerationInstructions", "components/rolefit/JobDetail.tsx:JobDetail", "components/rolefit/JobDetail.tsx:module", "components/rolefit/JobList.tsx:module", "components/rolefit/ProfileModal.tsx:ProfileModal", "components/rolefit/ResumePanel.tsx:ResumePanel", "components/rolefit/ResumePanel.tsx:module", "components/rolefit/ResumeScorePanel.tsx:ResumeScorePanel", "components/rolefit/ResumeScorePanel.tsx:module", "components/rolefit/ResumeUploadField.tsx:ResumeUploadField", "components/rolefit/ReviewNowPanel.tsx:ReviewNowPanel", "components/rolefit/ReviewPanel.tsx:ReviewPanel", "components/rolefit/ReviewPanel.tsx:module", "components/rolefit/ReviewPanel.tsx:num", "components/rolefit/ReviewPanel.tsx:sel", "components/rolefit/UpsellNotice.tsx:UpsellNotice",
  "components/analytics/Chart.tsx:SimpleTableCard", "components/rolefit/FilterBar.tsx:FilterBar", "components/rolefit/FilterBar.tsx:FilterMenu", "components/rolefit/JobList.tsx:VirtualJobList", "components/rolefit/ResumeScorePanel.tsx:scale",
]);

function lineOf(source: string, index: number): number { return source.slice(0, index).split("\n").length; }
function stripComments(source: string): string { return source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).split("\n").map((line) => line.replace(/\/\/.*$/, (comment) => " ".repeat(comment.length))).join("\n"); }
function walk(directory: string, out: string[] = []): string[] { for (const name of readdirSync(directory)) { const absolute = path.join(directory, name); if (statSync(absolute).isDirectory()) { if (name !== "node_modules" && name !== ".next") walk(absolute, out); } else if (/\.(tsx?|css)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(absolute); } return out; }
function violation(code: UiContractCode, file: string, source: string, index: number, detail: string): UiContractViolation { return { code, file, line: lineOf(source, index), detail }; }
function attr(node: ts.JsxOpeningLikeElement, name: string): ts.JsxAttribute | undefined { return node.attributes.properties.find((property): property is ts.JsxAttribute => ts.isJsxAttribute(property) && property.name.getText() === name); }
function attrText(node: ts.JsxOpeningLikeElement, name: string, sourceFile: ts.SourceFile): string { return attr(node, name)?.initializer?.getText(sourceFile) ?? ""; }
function jsxAncestors(node: ts.Node): ts.JsxOpeningLikeElement[] { const result: ts.JsxOpeningLikeElement[] = []; let current: ts.Node | undefined = node.parent; while (current) { if (ts.isJsxElement(current)) result.push(current.openingElement); else if (ts.isJsxSelfClosingElement(current)) result.push(current); current = current.parent; } return result; }
function withinMarker(node: ts.Node, marker: string): boolean { return jsxAncestors(node).some((ancestor) => Boolean(attr(ancestor, marker))); }
function includesClass(node: ts.JsxOpeningLikeElement, sourceFile: ts.SourceFile, classes: string[]): boolean {
  const value = attrText(node, "className", sourceFile);
  return classes.some((className) => new RegExp(`(?:^|[^A-Za-z0-9_-])${className.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^A-Za-z0-9_-])`).test(value));
}
function isNumericGeometry(style: ts.JsxAttribute, sourceFile: ts.SourceFile): boolean {
  const expression = style.initializer && ts.isJsxExpression(style.initializer) ? style.initializer.expression : undefined;
  if (!expression || !ts.isObjectLiteralExpression(expression)) return false;
  return expression.properties.some((property) => {
    if (!ts.isPropertyAssignment(property)) return false;
    const name = property.name.getText(sourceFile).replace(/["']/g, "");
    if (!GEOMETRY_PROPERTIES.has(name)) return false;
    const value = property.initializer;
    return ts.isNumericLiteral(value) || (ts.isStringLiteral(value) && (/-?\d+(?:\.\d+)?(?:px|rem|em|%)?$/.test(value.text) || /\b(?:calc|min|max|clamp)\s*\(/.test(value.text)));
  });
}
function renderScope(node: ts.Node, sourceFile: ts.SourceFile): string {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (ts.isFunctionDeclaration(current) && current.name) return current.name.text;
    if (ts.isFunctionExpression(current) || ts.isArrowFunction(current)) {
      if (ts.isVariableDeclaration(current.parent) && ts.isIdentifier(current.parent.name)) return current.parent.name.text;
      if (ts.isPropertyAssignment(current.parent)) return current.parent.name.getText(sourceFile);
    }
    current = current.parent;
  }
  return "module";
}

const underPath = (file: string, root: string) => file === root || file.startsWith(`${root}/`);
function underMigratedRoot(file: string): boolean { return MIGRATED_ROOTS.some((root) => underPath(file, root)) && !MIGRATED_EXCEPT.some((root) => underPath(file, root)); }

/** The ratchet: the old UI layer (classes, tokens, primitives, sonner) under a migrated root. */
function auditLegacyUi(file: string, source: string): UiContractViolation[] {
  const result: UiContractViolation[] = [];
  const clean = stripComments(source);
  const legacy = (index: number, detail: string) => result.push(violation("legacy-ui", file, clean, index, detail));
  for (const match of clean.matchAll(CSS_VAR)) if (LEGACY_TOKEN_SET.has(match[1])) legacy(match.index, `${match[1]} is an old token; use its Astryx token (see the token table in the Astryx plan).`);
  if (file.endsWith(".css")) {
    for (const match of clean.matchAll(LEGACY_CSS_CLASS)) legacy(match.index, `.${match[1]} is an old class; use Astryx components.`);
    return result;
  }
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      // A relative path is resolved against the importing file, so a sibling import inside
      // components/ui ("./Button") is caught like the alias.
      const written = node.moduleSpecifier.text;
      const from = written.startsWith(".") ? `@/${path.posix.normalize(path.posix.join(path.posix.dirname(file), written))}` : written;
      const start = node.getStart(sourceFile);
      if (from === "sonner") legacy(start, "sonner is the old toast; use useAppToast().");
      else if (LEGACY_PRIMITIVE.test(from)) legacy(start, `${from} is an old primitive; use its Astryx component.`);
      else if (LEGACY_NAVIGATION.test(from)) {
        const clause = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
        const names = clause && (ts.isNamedImports(clause) || ts.isNamedExports(clause)) ? clause.elements.map((element) => (element.propertyName ?? element.name).text) : [];
        for (const name of names.filter((n) => LEGACY_NAVIGATION_PRIMITIVES.has(n))) legacy(start, `${name} from ${from} is an old primitive; use Astryx's.`);
      }
    }
    if (ts.isJsxAttribute(node) && ["className", "class"].includes(node.name.getText(sourceFile)) && node.initializer) {
      const text = node.initializer.getText(sourceFile);
      for (const match of text.matchAll(LEGACY_CLASS)) legacy(node.initializer.getStart(sourceFile) + match.index, `${match[1]} is an old class; use Astryx components.`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return result;
}

function auditTsx(file: string, source: string, fixture: boolean): UiContractViolation[] {
  const result: UiContractViolation[] = [];
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const uiPrimitive = file.startsWith("components/ui/");
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(sourceFile);
      const start = node.getStart(sourceFile);
      const hidden = tag === "input" && /hidden/.test(attrText(node, "type", sourceFile));
      const fieldChild = jsxAncestors(node).some((ancestor) => ancestor.tagName.getText(sourceFile) === "Field");
      const shellChild = jsxAncestors(node).some((ancestor) => ["EntryShell", "ReadingShell"].includes(ancestor.tagName.getText(sourceFile)));
      const composite = Boolean(attr(node, "data-ui-contract-composite")) || withinMarker(node, "data-ui-contract-composite") || includesClass(node, sourceFile, COMPOSITE_CLASSES) || (fieldChild && ["input", "select", "textarea"].includes(tag));
      if (!uiPrimitive && ["button", "input", "select", "textarea"].includes(tag) && !hidden && !composite) result.push(violation("raw-control", file, source, start, "Use a shared primitive or a locally marked semantic composite wrapper with a reason."));
      const style = attr(node, "style");
      if (style && isNumericGeometry(style, sourceFile) && !GEOMETRY_SCOPES.has(`${file}:${renderScope(node, sourceFile)}`) && !attr(node, "data-ui-contract-geometry") && !withinMarker(node, "data-ui-contract-geometry-scope")) result.push(violation("inline-geometry", file, source, style.getStart(sourceFile), "Move geometry to shared CSS or mark the exact node, or the smallest data-driven composite scope, with a reason."));
      if (tag === "svg" && file !== "components/ui/Icon.tsx" && !attr(node, "data-fit-score-ring") && !withinMarker(node, "data-ui-visual")) result.push(violation("unapproved-svg-icon", file, source, start, "Use Icon, data-fit-score-ring on the exact score SVG, or a data-ui-visual data-viz wrapper."));
      if (tag === "a" && !uiPrimitive && !shellChild && !includesClass(node, sourceFile, ACTION_CLASSES) && !composite && attrText(node, "role", sourceFile) !== '"menuitem"') result.push(violation("unapproved-action", file, source, start, "Use ButtonLink/BackLink or a marked semantic navigation composite."));
      const className = attrText(node, "className", sourceFile);
      if (/compact-(?:table|density)/.test(className) && !/rf-secondary-density--compact/.test(className)) result.push(violation("undocumented-compact-density", file, source, start, "Use rf-secondary-density--compact."));
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  const clean = stripComments(source);
  if (file !== "components/analytics/FunnelSection.tsx") for (const match of clean.matchAll(CONTROL_ICON)) result.push(violation("unicode-control-icon", file, clean, match.index, "Use Icon for control glyphs."));
  if (file !== "app/globals.css" && file !== "app/layout.tsx" && !file.startsWith("components/theme/")) for (const match of clean.matchAll(RAW_THEME)) result.push(violation("raw-theme-value", file, clean, match.index, "Use a semantic theme token."));
  if (fixture && /<main\b/.test(clean) && !/<AppShell\b/.test(clean)) result.push(violation("missing-shared-shell", file, clean, clean.indexOf("<main"), "Protected routes must declare their shell contract."));
  return result;
}

function auditCss(file: string, source: string): UiContractViolation[] {
  const result: UiContractViolation[] = [];
  const clean = stripComments(source);
  if (file !== "app/globals.css" && !file.startsWith("components/theme/")) for (const match of clean.matchAll(RAW_THEME)) result.push(violation("raw-theme-value", file, clean, match.index, "Use a semantic theme token."));
  for (const block of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = block[1].trim(); const body = block[2]; const start = block.index;
    const interactive = /(^|[\s,>+~])(?:a|button|input|select|textarea)(?:[\s.#[:>+~]|$)|\[role\s*=\s*["']?(?:button|menuitem|tab|radio|option)/i.test(selector) || /:(?:hover|focus|active)/.test(selector) || /(?:^|[.#_-])(?:button|btn|cta|action|link|trigger|control)(?:$|[.#:_-])/i.test(selector);
    if (interactive && /(?:min-height|height|min-width|width)\s*:\s*(?:[0-3]\d|4[0-3])px/.test(body) && !/(?:icon|spinner|indicator|sr-only)/.test(selector)) result.push(violation("undersized-target", file, clean, start, "Interactive selectors with explicit dimensions must preserve a 44px target."));
    const selectorIndex = source.indexOf(selector, start);
    if (/(?:^|;)\s*(?:width|min-width)\s*:\s*(?:3(?:9[1-9]|[1-9]\d)|[4-9]\d\d|\d{4,})px/.test(body) && !source.slice(Math.max(0, selectorIndex - 180), selectorIndex).includes("ui-contract-allow-overflow")) result.push(violation("overflow-risk", file, clean, start, "Fixed route width above 390px requires a local responsive override annotation."));
  }
  return result;
}

/**
 * Every rule for one file. The ratchet (legacy-ui) applies under a migrated root, and
 * always to a fixture, so its fixture can sit with the others outside every migrated root.
 */
export function auditSource(file: string, source: string, fixture: boolean): UiContractViolation[] {
  const result = file.endsWith(".css") ? auditCss(file, source) : auditTsx(file, source, fixture);
  if (fixture || underMigratedRoot(file)) result.push(...auditLegacyUi(file, source));
  return result.sort((a, b) => a.line - b.line || a.code.localeCompare(b.code));
}
export function auditFixtureFile(relativeFile: string): UiContractViolation[] { return auditSource(relativeFile, readFileSync(path.join(ROOT, relativeFile), "utf8"), true); }
export function auditProductionUi(): UiContractViolation[] {
  const files = SOURCE_ROOTS.flatMap((directory) => walk(path.join(ROOT, directory))).filter((absolute) => !absolute.includes(`${path.sep}__fixtures__${path.sep}`));
  const result = files.flatMap((absolute) => { const file = path.relative(ROOT, absolute); return auditSource(file, readFileSync(absolute, "utf8"), false); });
  // Migrated roots outside app/ and components/ (themes/) get the ratchet alone.
  const ratchetOnly = MIGRATED_ROOTS.filter((root) => !SOURCE_ROOTS.some((source) => root === source || root.startsWith(`${source}/`)));
  for (const absolute of ratchetOnly.flatMap((directory) => walk(path.join(ROOT, directory)))) {
    const file = path.relative(ROOT, absolute);
    if (!file.startsWith(RATCHET_SKIP)) result.push(...auditLegacyUi(file, readFileSync(absolute, "utf8")));
  }
  for (const route of VISUAL_ROUTES.filter((entry) => entry.access === "authenticated" && entry.source)) {
    const source = readFileSync(path.join(ROOT, route.source!), "utf8");
    if (route.shell === "app" && !source.includes("<AppShell")) result.push({ code: "missing-shared-shell", file: route.source!, line: 1, detail: `${route.id} must compose AppShell.` });
    if (route.shell === "board" && !source.includes("BOARD_SHELL_COMPOSITE_EXCEPTION")) result.push({ code: "missing-shared-shell", file: route.source!, line: 1, detail: `${route.id} must document the board shell exception.` });
    if (route.shell === "entry" && !source.includes("<EntryShell")) result.push({ code: "missing-shared-shell", file: route.source!, line: 1, detail: `${route.id} must compose EntryShell.` });
  }
  return result.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.code.localeCompare(b.code));
}
