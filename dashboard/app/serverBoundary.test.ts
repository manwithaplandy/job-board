import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, test } from "vitest";

// The server/client boundary of the pages Task 9 migrated (the admin consoles and the analytics page). A module with no
// "use client" that a server page imports runs on the server; if it uses a hook, creates a context or puts an event
// handler (or any function) on an element, the request fails ("Event handlers cannot be passed to Client Component
// props") although `next build` and every jsdom test pass. Task 9 fix round 2 shipped exactly that: `onFocus` on the
// `<nav>` of SectionLinks, rendered from the server component AdminNav, and all three admin pages returned an error page.
//
// This test walks the imports of each real page, stopping at every module that starts with "use client" (the boundary),
// and fails on any module inside the server part that does what only a client module may. The browser spec
// tests/theme/secondary.spec.ts loads the same pages from a server-rendered harness and asserts a 200.

const ROOT = resolve(__dirname, "..");
const PAGES = [
  "app/admin/tenants/page.tsx",
  "app/admin/invites/page.tsx",
  "app/admin/classification/page.tsx",
  "app/analytics/page.tsx",
  "app/ui-gallery/secondary/page.tsx",
  // Task 10: the agent page and its harness.
  "app/page.tsx",
  "app/ui-gallery/agent/page.tsx",
];

function isClient(file: ts.SourceFile) {
  for (const statement of file.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break;
    if (statement.expression.text === "use client") return true;
  }
  return false;
}

// Omit imports and re-exports that the TypeScript compiler erases. A bare side-effect import
// still runs the module, even though it contributes no bindings.
function runtimeModule(node: ts.Node): ts.Expression | undefined {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause;
    const names = clause?.namedBindings;
    if (clause?.isTypeOnly || (!clause?.name && names && ts.isNamedImports(names)
      && names.elements.length && names.elements.every((n) => n.isTypeOnly))) return;
    return node.moduleSpecifier;
  }
  if (ts.isExportDeclaration(node)) {
    const names = node.exportClause;
    if (node.isTypeOnly || (names && ts.isNamedExports(names) && names.elements.length
      && names.elements.every((n) => n.isTypeOnly))) return;
    return node.moduleSpecifier;
  }
  if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) return node.arguments[0];
}

const HOOK = /^(useState|useEffect|useLayoutEffect|useRef|useMemo|useCallback|useReducer|useContext|useId|useTransition|useOptimistic|useActionState|useRouter|usePathname|useSearchParams)$/;
type Issue = { file: string; line: number; reason: string };

function inspect(pages: string[], fixtures?: Record<string, string>) {
  const issues: Issue[] = [];
  const sources = new Map<string, ts.SourceFile>();
  const files = new Map<string, ts.SourceFile>();
  const roots = new Set(pages.map((page) => join(ROOT, page)));
  const queue = [...roots];
  function read(file: string) {
    const cached = sources.get(file);
    if (cached) return cached;
    const text = fixtures ? fixtures[relative(ROOT, file)] : existsSync(file) ? readFileSync(file, "utf8") : undefined;
    if (text === undefined) return;
    const parsed = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    sources.set(file, parsed);
    return parsed;
  }
  function target(from: string, spec: string) {
    const base = spec.startsWith("@/") ? join(ROOT, spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(from), spec) : null;
    if (!base) return;
    const stem = base.replace(/\.jsx?$/, "");
    const candidates = [".tsx", ".ts", ".jsx", ".js"];
    for (const file of [base, ...candidates.map((ext) => stem + ext), ...candidates.map((ext) => join(base, "index" + ext))]) {
      if (/\.[jt]sx?$/.test(file) && read(file)) return file;
    }
  }
  // Bind only the modules reached by the walk. Local symbol resolution keeps
  // a shadowed binding distinct, and follows aliases through re-exports.
  const options: ts.CompilerOptions = { noLib: true, types: [], allowJs: true, jsx: ts.JsxEmit.Preserve };
  let checker: ts.TypeChecker | undefined;
  function symbols() {
    checker ??= ts.createProgram([...sources.keys()], options, {
      ...ts.createCompilerHost(options),
      getSourceFile: (name) => sources.get(name),
      resolveModuleNames: (names, from) => names.map((name) => {
        if (!files.has(from)) return;
        const resolvedFileName = target(from, name);
        return resolvedFileName ? { resolvedFileName } : undefined;
      }),
    }).getTypeChecker();
    return checker;
  }
  function constant(declaration?: ts.Declaration) {
    return declaration && ts.isVariableDeclaration(declaration) && ts.isVariableDeclarationList(declaration.parent)
      && declaration.parent.flags & ts.NodeFlags.Const ? declaration.initializer : undefined;
  }
  // Only a known component in the server walk is safe to forward arbitrary data to.
  // A local variable may still name an intrinsic tag, a client import or either one.
  function serverComponent(expr: ts.Expression, seen = new Set<ts.Node>()): boolean {
    if (seen.has(expr)) return false;
    const path = new Set(seen).add(expr);
    if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)) return serverComponent(expr.expression, path);
    if (ts.isConditionalExpression(expr)) return serverComponent(expr.whenTrue, path) && serverComponent(expr.whenFalse, path);
    if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) return true;
    const symbol = symbols().getSymbolAtLocation(expr);
    if (!symbol) return false;
    const declaration = (symbol.flags & ts.SymbolFlags.Alias ? symbols().getAliasedSymbol(symbol) : symbol).valueDeclaration;
    if (!declaration || !files.has(declaration.getSourceFile().fileName)) return false;
    if (ts.isFunctionDeclaration(declaration)) return true;
    const value = constant(declaration);
    return !!value && serverComponent(value, path);
  }

  while (queue.length) {
    const path = queue.pop()!;
    if (files.has(path)) continue;
    const file = read(path);
    if (!file) throw new Error("Missing page " + path);
    if (!roots.has(path) && isClient(file)) continue;
    files.set(path, file);
    const follow = (node: ts.Node) => {
      const spec = runtimeModule(node);
      if (spec && !ts.isStringLiteralLike(spec)) report(spec, "computed import");
      if (spec && ts.isStringLiteralLike(spec)) {
        const next = target(path, spec.text);
        if (next && !isClient(read(next)!)) queue.push(next);
      }
      ts.forEachChild(node, follow);
    };
    follow(file);
  }

  // A const object can still gain properties. Resolve writes by symbol before
  // checking any spreads, including writes made later inside another function.
  const changed = new Set<ts.Symbol>();
  function markWritten(expr: ts.Expression) {
    if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr) || ts.isNonNullExpression(expr)) {
      markWritten(expr.expression);
      return;
    }
    if (!ts.isIdentifier(expr)) return;
    const symbol = symbols().getSymbolAtLocation(expr);
    if (!symbol || changed.has(symbol)) return;
    changed.add(symbol);
    const value = constant(symbol.valueDeclaration);
    if (value) markWritten(value);
  }
  function recordWrites(node: ts.Node) {
    const left = ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment ? node.left : undefined;
    const object = left && (ts.isPropertyAccessExpression(left) || ts.isElementAccessExpression(left)) ? left.expression :
      ts.isCallExpression(node) && node.expression.getText() === "Object.assign" ? node.arguments[0] : undefined;
    if (object) markWritten(object);
    ts.forEachChild(node, recordWrites);
  }
  for (const file of files.values()) recordWrites(file);

  function report(node: ts.Node, reason: string) {
    const file = node.getSourceFile();
    issues.push({ file: relative(ROOT, file.fileName), line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1, reason });
  }
  function prop(name: string, value: ts.Node | undefined, node: ts.Node) {
    if (/^on[A-Z]/.test(name)) report(node, "event handler");
    else if (value && (ts.isArrowFunction(value) || ts.isFunctionExpression(value) || ts.isMethodDeclaration(value))) report(node, "function prop");
  }
  function spread(expr: ts.Expression, boundary: boolean, seen = new Set<ts.Node>()): void {
    const unknown = () => { if (boundary) report(expr, "unresolved spread"); };
    if (seen.has(expr)) return unknown();
    const path = new Set(seen).add(expr);
    const check = (child: ts.Expression) => spread(child, boundary, path);
    if (ts.isIdentifier(expr)) {
      const symbol = symbols().getSymbolAtLocation(expr);
      const value = symbol && !changed.has(symbol) && constant(symbol.valueDeclaration);
      return value ? check(value) : unknown();
    }
    if (ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr) || ts.isParenthesizedExpression(expr) || ts.isNonNullExpression(expr)) return check(expr.expression);
    if (ts.isConditionalExpression(expr)) {
      check(expr.whenTrue);
      check(expr.whenFalse);
      return;
    }
    if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return check(expr.right);
    if (!ts.isObjectLiteralExpression(expr)) return unknown();
    for (const item of expr.properties) {
      if (ts.isSpreadAssignment(item)) { check(item.expression); continue; }
      const name = ts.isComputedPropertyName(item.name) ? item.name.expression : item.name;
      if (ts.isComputedPropertyName(item.name) && !ts.isStringLiteralLike(name)) { unknown(); continue; }
      prop(ts.isStringLiteralLike(name) ? name.text : name.getText(), ts.isPropertyAssignment(item) ? item.initializer : item, item);
    }
  }
  for (const file of files.values()) {
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const callee = ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression;
        if (ts.isIdentifier(callee)) {
          const imported = symbols().getSymbolAtLocation(callee)?.declarations?.find(ts.isImportSpecifier);
          const name = imported?.propertyName?.text ?? callee.text;
          if (HOOK.test(name)) report(node, "hook");
          if (name === "createContext") report(node, "context");
        }
      }
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        for (const attr of node.attributes.properties) {
          if (ts.isJsxSpreadAttribute(attr)) {
            const tag = node.tagName;
            const intrinsic = ts.isJsxNamespacedName(tag) || (ts.isIdentifier(tag) && /^[a-z]/.test(tag.text));
            spread(attr.expression, intrinsic || !serverComponent(tag));
          }
          else prop(attr.name.getText(), attr.initializer && ts.isJsxExpression(attr.initializer) ? attr.initializer.expression : undefined, attr);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return { issues, files: [...files.keys()].map((file) => relative(ROOT, file)) };
}

describe("the server part of the dashboard", () => {
  const result = inspect(PAGES);
  test("has no client-only behaviour", () => expect(result.issues).toEqual([]));
  test("walks every entry point and stops at actual client modules", () => {
    expect(result.files).toEqual(expect.arrayContaining([...PAGES, "components/admin/AdminPage.tsx", "components/admin/AdminNav.tsx", "components/shell/AppShell.tsx"]));
    expect(result.files).not.toContain("components/ui/SectionLinks.tsx");
    expect(result.files).not.toContain("components/agent/AgentNotice.tsx");
  });
});

const fixture = (page: string, files: Record<string, string> = {}) =>
  inspect(["app/page.tsx"], { "app/page.tsx": page, ...files }).issues.map((i) => i.reason);

describe("server boundary controls", () => {
  const unsafe = "export const Nav = () => <nav onFocus={() => null} />;";
  test.each([
    'import "./child";',
    'export { Nav } from "./child";',
    'const load = () => import("./child");',
    'import { Nav } from "./child";',
  ])("follows the runtime dependency in %s", (source) => {
    expect(fixture(source, { "app/child.tsx": unsafe })).toEqual(["event handler"]);
  });

  test("ignores type-only dependencies and text that only mentions imports", () => {
    const code = `import type { Nav } from "./child";
      import { type Props } from "./child";
      export type { Nav } from "./child";
      // import "./child";
      const example = 'import("./child")';`;
    expect(fixture(code, { "app/child.tsx": unsafe })).toEqual([]);
  });

  test("a computed import cannot silently truncate the walk", () => {
    expect(fixture('const lazy = (id) => import("./" + id);')).toEqual(["computed import"]);
  });

  test("follows TypeScript modules imported with their emitted JS suffix", () => {
    expect(fixture('import "./child.js";', { "app/child.tsx": unsafe })).toEqual(["event handler"]);
    expect(fixture('import "./child.js";', { "app/child.js": "React.useEffect(fn);" })).toEqual(["hook"]);
  });

  test("a renamed hook and context factory still run in the calling module", () => {
    expect(fixture('import { useEffect as effect, createContext as create } from "react"; effect(() => {}); create(null);'))
      .toEqual(["hook", "context"]);
  });

  test("only a directive prologue establishes a client boundary", () => {
    for (const prefix of ['/* start */ const value = 0; /* later */ "use client";', '/* start */ const value = 0; /* "use client" */']) {
      expect(fixture('import "./child";', { "app/child.tsx": prefix + unsafe })).toEqual(["event handler"]);
    }
    expect(fixture('import "./child";', { "app/child.tsx": '/* docs */ "use strict"; "use client";' + unsafe })).toEqual([]);
  });

  test.each([
    ["const handlers = { onFocus: focus };", "handlers"],
    ["const hidden = { onClick() {} }; const props = { ...hidden };", "props"],
    ["const onClick = () => {}; const props = { onClick } as const;", "props"],
    ["const props = { ['onClick']: focus } satisfies Props;", "props"],
    ["const props = { onFocus: focus };", "enabled ? props : {}"],
  ])("resolves handlers in a local spread: %s", (setup, expression) => {
    expect(fixture(setup + " const view = <nav {..." + expression + "} />;")).toEqual(["event handler"]);
  });

  test("checks unresolved spreads at intrinsic and client boundaries and accepts data", () => {
    const code = `import { Link } from "./client";
      const props = { title: "Good", hidden: false };
      export function Nav(fromCaller) {
        return <><nav {...props}/><nav {...fromCaller}/><Link {...fromCaller}/></>;
      }`;
    expect(fixture(code, { "app/client.tsx": '"use client"; export const Link = () => null;' }))
      .toEqual(["unresolved spread", "unresolved spread"]);
  });

  test("resolves local bindings in their own scope and refuses cycles", () => {
    const code = `const props = { onClick: click };
      function A() { const props = { title: "A" }; return <span {...props}/>; }
      function B() { return <button {...props}/>; }
      function C() { const a = b; const b = a; return <nav {...a}/>; }`;
    expect(fixture(code)).toEqual(["event handler", "unresolved spread"]);
  });

  test("data can be passed through to another local server component", () => {
    expect(fixture('import Header from "./header"; export const App = props => <Header {...props}/>;',
      { "app/header.tsx": 'export default function Header({title}) { return <h1>{title}</h1>; }' })).toEqual([]);
  });

  test("an alias cannot turn an intrinsic or client boundary into a server component", () => {
    const code = `import { Link } from "./client";
      const Item = Link, Tag = "nav" as const;
      const Local = ({title}) => <h1>{title}</h1>;
      const Heading = Local, Mixed = enabled ? Local : Item;
      export const View = props => <><Heading {...props}/><Tag {...props}/><Item {...props}/><Mixed {...props}/></>;`;
    expect(fixture(code, { "app/client.tsx": '"use client"; export const Link = () => null;' }))
      .toEqual(["unresolved spread", "unresolved spread", "unresolved spread"]);
  });

  test("the initializer of a mutable binding cannot prove a spread is safe", () => {
    expect(fixture('let props = {}; if (enabled) props = { onFocus: fn }; const view = <nav {...props}/>;'))
      .toEqual(["unresolved spread"]);
    expect(fixture('const props = {}; props.onFocus = fn; const view = <nav {...props}/>;')).toEqual(["unresolved spread"]);
    expect(fixture('const props = {}; const edit = props; edit.onClick = fn; const view = <nav {...props}/>;')).toEqual(["unresolved spread"]);
    expect(fixture('const props = {}; (props as Props).onClick = fn; const view = <nav {...props}/>;')).toEqual(["unresolved spread"]);
    expect(fixture('const props = {}; Object.assign(props, handlers); const view = <nav {...props}/>;')).toEqual(["unresolved spread"]);
  });

  test("a barrel exporting a client component does not turn it into a server component", () => {
    expect(fixture('import { Link as Item } from "./barrel"; export const App = props => <Item {...props}/>;', {
      "app/barrel.ts": 'export { Link } from "./client";',
      "app/client.tsx": '"use client"; export const Link = () => null;',
    })).toEqual(["unresolved spread"]);
  });

  test("a missing client callback need not cross the server boundary", () => {
    const notice = '"use client"; export function AgentNotice({onRetry}) { return onRetry && <button onClick={onRetry}/>; }';
    const render = 'import { AgentNotice } from "./notice"; export const App = () => <AgentNotice kind="no_plan"';
    expect(fixture(render + '/>', { "app/notice.tsx": notice })).toEqual([]);
    expect(fixture(render + ' onRetry={() => null}/>', { "app/notice.tsx": notice })).toEqual(["event handler"]);
  });

  test("retains the hook, context and function-prop checks", () => {
    expect(fixture('const a = React.useEffect(() => {}); const b = createContext(null); const c = <Widget render={() => null} />;'))
      .toEqual(["hook", "context", "function prop"]);
  });
});
