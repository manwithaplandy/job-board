import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "postcss";
import {
  auditFixtureFile, auditProductionUi, auditSource, GEOMETRY_SCOPES,
  LEGACY_TOKENS, MIGRATED_ROOTS, type UiContractCode,
} from "@/lib/uiContract";

const FIXTURE_BY_CODE: Record<UiContractCode, string> = {
  "legacy-ui": "legacy-ui.tsx",
  "raw-control": "raw-controls.tsx",
  "unicode-control-icon": "unicode-icons.tsx",
  "inline-geometry": "inline-geometry.tsx",
  "raw-theme-value": "theme-drift.css",
  "undersized-target": "undersized-target.css",
  "overflow-risk": "overflow.css",
  "missing-shared-shell": "missing-shell.tsx",
  "unapproved-svg-icon": "unapproved-svg.tsx",
  "unapproved-action": "unapproved-action.tsx",
  "undocumented-compact-density": "compact-density.tsx",
};

function codes(source: string, file = "components/Example.tsx") {
  return auditSource(file, source, false).map(({ code }) => code);
}

describe("Astryx source contracts", () => {
  test.each(Object.entries(FIXTURE_BY_CODE))("isolates the purpose-built %s fixture", (code, fixture) => {
    const violations = auditFixtureFile(`app/__fixtures__/ui-contract/${fixture}`);
    expect(violations.map((violation) => violation.code)).toEqual([code]);
  });

  test.each([
    '<button className="astryx-button">Save</button>',
    '<Field><input /></Field>',
    '<select data-ui-contract-composite="picker" />',
    '<div data-ui-contract-composite="editor"><textarea /></div>',
    '<a role={"button"} href="/save">Save</a>',
    '<input type={hidden ? "hidden" : "text"} name="value" value={value} />',
    '<input type="hidden" {...props} />',
    '<input type="file" data-ui-contract-composite="upload" />',
    '<button {...props} data-ui-contract-composite="local" />',
    '<select {...props} />',
    '<textarea {...props} />',
    '<input {...props} />',
    '<a {...{ role: "button" }} />',
    '<a role={isAction ? "button" : "link"} />',
    '<a {...(enabled && { role: "button" })} />',
    '<a {...(enabled && {role: "button"} || {})} />',
    '<a role={enabled && "button"} />',
    '<a {...(enabled ? { role: "link" } : { role: "button" })} />',
    '<a role="button" {...(enabled && { role: "link" })} />',
    'const props = { role: "button" } as const; const link = <a {...props} />',
  ])("rejects %s even inside components/ui", (control) => {
    expect(codes(control, "components/ui/New.tsx")).toEqual(["raw-control"]);
  });

  test("an obsolete class cannot exempt a control", () => {
    expect(codes('<button className="rf-control" />')).toEqual(["legacy-ui", "raw-control"]);
    expect(codes('<button className="rf-control-bypass" />')).toEqual(["legacy-ui", "raw-control"]);
  });

  test("an unconditional prop after either branch of a spread takes precedence", () => {
    expect(codes('<a {...(enabled && {role: "button"})} role="link" />')).toEqual([]);
    expect(codes('<a {...(props ?? {role: "button"})} role="link" />')).toEqual([]);
    expect(codes('<Table density="compact" {...(small ? {density: "regular"} : {density: "large"})} />')).toEqual([]);
  });

  test("a hidden form value is data transport", () => {
    expect(codes('<input type={"hidden"} name="minFit" value={accepted} />')).toEqual([]);
    expect(codes('<input type="hidden" name="minFit" value={accepted} {...other} />')).toEqual(["raw-control"]);
  });

  test.each([
    "components/rolefit/ResumeUploadField.tsx",
    "components/workspaces/DocumentsPage.tsx",
    "components/agent/AttachButton.tsx",
  ])("only the marked file input with a matching label is allowed in %s", (file) => {
    const source = readFileSync(file, "utf8");
    expect(codes(source, file)).toEqual([]);
    expect(codes(source.replace("htmlFor=", "data-unlinked="), file)).toEqual(["raw-control"]);
    expect(codes(source.replace('type="file"', 'type="text"'), file)).toEqual(["raw-control"]);
    expect(codes(source.replace(/<input\s/, '<input type="file" /> <input '), file)).toEqual(["raw-control"]);
    expect(codes(source.replace("data-ui-contract-composite=", "data-note="), file)).toEqual(["raw-control"]);
    expect(codes(source.replace("__input", "__other"), file)).toEqual(["raw-control"]);
    expect(codes(source, "components/UnexpectedUpload.tsx")).toEqual(["raw-control"]);
  });

  test.each([
    ["components/rolefit/resume-upload.css", ".resume-upload__input", ".resume-upload__pill"],
    ["components/agent/agent-layout.css", ".agent-attach__input", ".agent-attach__face"],
  ])("the native file input in %s stays visually hidden behind a full-size label", (file, input, label) => {
    const css = parse(readFileSync(file, "utf8"));
    const declarations = (selector: string) => {
      const values: Record<string, string> = {};
      css.walkRules(selector, (rule) => {
        rule.walkDecls(({ prop, value }) => { values[prop] = value; });
      });
      return values;
    };
    expect(declarations(input)).toMatchObject({
      position: "absolute", "inline-size": "1px", "block-size": "1px", "clip-path": "inset(50%)",
    });
    const face = declarations(label);
    expect(face["min-block-size"] ?? face["block-size"]).toBe("var(--size-element-md)");
  });

  test.each([
    '<a href="/" className="cta">Save</a>',
    '<EntryShell><a href="/" style={{ display: "flex" }}>Go</a></EntryShell>',
    'import Link from "next/link"; const go = <Link href="/" className={styles.primary} />',
    'import { default as Route } from "next/link"; const go = <Route href="/" onClick={navigate} />',
    'import NextLink from "next/link"; const go = <NextLink {...{ href: "/", className: "cta" }} />',
    'import NextLink from "next/link"; const go = <NextLink {...(active && { className: "cta" })} />',
    'import NextLink from "next/link"; const go = <NextLink {...(attrs ?? { className: "cta" })} />',
    'import NextLink from "next/link"; const go = <NextLink {...(active ? { onClick: navigate } : {})} />',
  ])("rejects an action bypass through %s", (source) => {
    expect(codes(source)).toEqual(["unapproved-action"]);
  });

  test("plain anchors and Astryx links are distinct from styled next/link actions", () => {
    expect(codes(`import { Link } from "@astryxdesign/core/Link";
      const row = <><a href="/terms">Terms</a><Link className="cta" href="/" /></>`)).toEqual([]);
  });

  test("the SVG exceptions only apply inside the marked visual or score ring", () => {
    expect(codes(`<>
      <svg data-fit-score-ring="review fit score" />
      <div data-ui-visual="data-viz"><svg /></div>
      <svg />
    </>`, "components/ui/Icon.tsx")).toEqual(["unapproved-svg-icon"]);
  });

  test("the funnel's prose arrow cannot excuse an unrelated icon", () => {
    expect(codes('<span>→</span>', "components/analytics/FunnelSection.tsx")).toEqual(["unicode-control-icon"]);
  });

  test("a comment cannot stand in for a protected page's AppShell", () => {
    expect(codes("// <AppShell>\nconst page = <main />", "app/companies/page.tsx")).toEqual(["missing-shared-shell"]);
  });

  test("geometry and colour checks each fire on a single element", () => {
    expect(codes('<div style={{ color: "hsl(1 2% 3%)", width: 500 }} />')).toEqual(["inline-geometry", "raw-theme-value"]);
  });

  test("at most twelve named render functions can allow unmarked geometry", () => {
    expect(GEOMETRY_SCOPES.size).toBeLessThanOrEqual(12);
    for (const scope of GEOMETRY_SCOPES) expect(scope).toMatch(/\.tsx:(?!module$)\w+$/);
  });

  test("type assertions do not hide a numeric style", () => {
    expect(codes('<div style={{ width: "120px" } as CSSProperties} />')).toEqual(["inline-geometry"]);
  });

  test.each([
    ["components/rolefit/JobDetail.tsx", "JobDetail"],
    ["components/rolefit/JobList.tsx", "VirtualJobList"],
    ["components/rolefit/RolefitBoard.tsx", "RolefitBoard"],
    ["components/analytics/Chart.tsx", "HBarCard"],
    ["components/LocationPicker.tsx", "LocationPicker"],
  ])("a new inline size in %s gets no function-wide exemption", (file, name) => {
    expect(codes(`function ${name}() { return <div style={{ width: "calc(100% + 40px)" }} /> }`, file)).toEqual(["inline-geometry"]);
  });

  test("geometry annotations are local to the node or marked sub-tree", () => {
    expect(codes('<div {...(small && { style: { height: 20 } })} />')).toEqual(["inline-geometry"]);
    expect(codes(`<>
      <div data-ui-contract-geometry="plot" style={{ width: 30 }} />
      <div data-ui-contract-geometry-scope="plot"><div style={{ height: 20 }} /></div>
      <div style={{ height: 20 }} />
    </>`)).toEqual(["inline-geometry"]);
  });

  test.each([
    "button { height: 1px }",
    ".cta { height: 30px }",
    'button.icon { min-height: 43px }',
    '[role="switch"] { height: 0 }',
    '[role = "button"] { height: 39px }',
    '.astryx-top-nav-item { height: 30px }',
    '.astryx-text-input { height: 36px }',
    '.astryx-number-input { height: 31px }',
    '.astryx-date-input { height: 24px }',
    '.astryx-file-input { height: 30px }',
    '.astryx-selectable-card { height: 24px }',
    '.astryx-slider-thumb { height: 24px }',
    'button { @media (width > 100px) { height: 24px } }',
    'button { &.small { height: 24px } }',
    '.astryx-number-input-stepper { height: 24px }',
    '.astryx-switch { height: 24px }',
    '.astryx-checkbox { height: 20px }',
    'button.astryx-tab-indicator { height: 18px }',
    '.wrapper, button { @media (width > 100px) { &.small { min-height: 24px } } }',
    'label[for] { min-height: 20px }',
    'span, input[type="text"] { height: 43.99px }',
    '.astryx-segmented-control-item { min-height: 30px }',
    '@media (pointer: coarse) { :where(button, a) { height: 24px } }',
    '@layer reset { .group > select:hover { height: 36px !important } }',
  ])("rejects a short interactive target in %s", (css) => {
    expect(codes(css, "components/nested/layout.css")).toEqual(["undersized-target"]);
  });

  test("the height check measures the control and leaves decorations and line height alone", () => {
    expect(codes(`
      button { height: 44px; line-height: 16px }
      button > svg, .cta::before { height: 16px }
      .legend-dot { height: 4px }
      .astryx-file-input-icon, .astryx-date-input-toggle-icon { height: 16px }
      .astryx-checkbox-indicator-check, .astryx-switch-thumb { height: 16px }
      .astryx-checkbox-indicator-dash, .astryx-selector-check { height: 16px }
      .astryx-selector-indicator-icon, .astryx-radio-indicator-dot { height: 16px }
      .astryx-tab-indicator { height: 2px }
      .astryx-slider-thumb::before, .astryx-selectable-card-content { height: 16px }
      button { @media (width > 100px) { & > svg { height: 24px } } }
      input { min-height: var(--size-element-md) }
    `, "app/globals.css")).toEqual([]);
  });

  test("only the adjacent fixed width gets the responsive override", () => {
    expect(auditSource("components/board.css", `
      .narrow { width: 390px }
      /* ui-contract-allow-overflow: full width on phones */
      .desktop { width: 500px }
      .overflow { min-width: 500px }
    `, false).map(({ code, line }) => [code, line])).toEqual([["overflow-risk", 5]]);
  });

  test("all violations are retained when several rules apply in CSS", () => {
    expect(codes(".cta:hover { height: 30px; color: blue } .container { min-width: 600px }", "components/layout.css"))
      .toEqual(["overflow-risk", "raw-theme-value", "undersized-target"]);
  });

  const compact = `import { SizeProvider as Sizes } from "@astryxdesign/core/SizeContext";
    const table = <Sizes value={"sm"}><Table density="compact" /></Sizes>;`;
  test.each(["app/admin", "app/analytics", "components/admin", "components/analytics"])("allows compact density in %s", (root) => {
    expect(codes(compact, `${root}/Page.tsx`)).toEqual([]);
  });
  test.each(["app/administrator", "app/ui-gallery/secondary", "components/agent", "components/analyticsExtra"])("rejects both forms of compact density in %s", (root) => {
    expect(codes(compact, `${root}/Page.tsx`)).toEqual(["undocumented-compact-density", "undocumented-compact-density"]);
  });
  test("regular density and small individual components are allowed", () => {
    expect(codes('<SizeProvider value="md"><Table density="regular" /><Icon size="sm" /></SizeProvider>')).toEqual([]);
  });
  test.each([
    '<Table density={small ? "compact" : "regular"} />',
    '<Table {...(small ? { density: "compact" } : {})} />',
    '<Table {...(attrs || { density: "compact" })} />',
    '<Table density={choice ?? "compact"} />',
    'const small = { density: "compact" }; const view = <Table {...{ ...enabled && small }} />',
    '<SizeProvider {...(dense ? { value: "md" } : { value: "sm" })} />',
    'const props = { density: "compact" }; const table = <Table {...props} />',
    'const size = "sm" as const; const app = <SizeProvider value={size} />',
  ])("can see compact density in %s", (source) => {
    expect(codes(source)).toEqual(["undocumented-compact-density"]);
  });

  const menu = 'import { DropdownMenu as Menu } from "@astryxdesign/core/DropdownMenu";';
  test.each(["", "menuMaxHeight={300}", "menuMaxHeight={MENU_MAX_HEIGHT}"])("a dropdown needs the shared cap, rejects %s without it", (prop) => {
    expect(codes(`${menu} const action = <Menu ${prop} />`)).toEqual(["overflow-risk"]);
  });
  test("a dropdown accepts the shared menu height with an aliased import", () => {
    const source = `${menu}
      import { MENU_MAX_HEIGHT as max } from "../ui/menuSize";
      const action = <Menu menuMaxHeight={max} />`;
    expect(codes(source, "components/rolefit/Example.tsx")).toEqual([]);
  });

  test("a later spread cannot silently override the menu height", () => {
    expect(codes(`${menu}
      import { MENU_MAX_HEIGHT } from "@/components/ui/menuSize";
      const action = <Menu menuMaxHeight={MENU_MAX_HEIGHT} {...{ menuMaxHeight: 300 }} />`))
      .toEqual(["overflow-risk"]);
  });

  test("an unresolvable spread belongs before the explicit menu height", () => {
    const imports = `${menu} import { MENU_MAX_HEIGHT } from "@/components/ui/menuSize";`;
    expect(codes(`${imports} const view = <Menu menuMaxHeight={MENU_MAX_HEIGHT} {...props} />`)).toEqual(["overflow-risk"]);
    expect(codes(`${imports} const view = <Menu {...props} menuMaxHeight={MENU_MAX_HEIGHT} />`)).toEqual([]);
    expect(codes(`${imports} const view = <Menu menuMaxHeight={MENU_MAX_HEIGHT} {...(small && { menuMaxHeight: 120 })} />`)).toEqual(["overflow-risk"]);
    expect(codes(`${imports} const view = <Menu menuMaxHeight={MENU_MAX_HEIGHT} {...(small && { size: "sm" })} />`)).toEqual([]);
  });

  test("the legacy system is forbidden in every source root", () => {
    expect(MIGRATED_ROOTS).toEqual(["app", "components", "themes"]);
    for (const root of MIGRATED_ROOTS) {
      expect(codes('<div className="rf-card" />', `${root}/new/X.tsx`)).toEqual(["legacy-ui"]);
      expect(codes('.rf-card {color: var(--text-primary)}', `${root}/new/layout.css`)).toEqual(["legacy-ui", "legacy-ui"]);
    }
  });

  test.each([
    ["a selector in a DOM query", 'document.querySelector(".rf-card > span")'],
    ["a selector passed to closest", 'node.closest(".settings-panel")'],
    ["a class in a local spread", 'const props = { className: "rf-button" }; const x = <div {...props} />'],
    ["a class in a local constant", 'const css = "rf-button"; const x = <div className={css} />'],
    ["an rf- class", `export const X = () => <div className="stack rf-card" />`],
    ["an app-shell class", `export const X = () => <div className={"app-shell__main"} />`],
    ["a settings- class", "export const X = () => <div className={`settings-card ${y}`} />"],
    ["a legacy token in a style", `export const X = () => <div style={{ background: "var(--bg-muted)" }} />`],
    ["a legacy token with a fallback", `export const X = () => <div style={{ color: "var(--text-secondary, red)" }} />`],
    ["the sonner toast", `import { toast } from "sonner";`],
    ["a dynamic import of an old primitive", 'const panel = import("@/components/ui/Panel")'],
    ["an old primitive", `import { Chip } from "@/components/ui/Chip";`],
    ["an old icon", `import { Icon } from "../../components/ui/Icon";`],
    ["Tabs from the old navigation", `import { Tabs, PageHeader } from "@/components/ui/Navigation";`],
    ["TabList from the old navigation", `import { TabList } from "@/components/ui/Navigation";`],
    ["SegmentedControl from the old navigation", `import { SegmentedControl as S } from "@/components/ui/Navigation";`],
  ])("reports %s under a migrated root", (_what, source) => {
    expect(auditSource("app/ui-gallery/theme-proof/x.tsx", source, false).map((v) => v.code)).toContain("legacy-ui");
  });

  // A migrated file inside components/ui reaches the old primitives by a sibling path.
  test.each([
    ["an old primitive by a sibling path", `import { Button } from "./Button";`],
    ["an old primitive by a parent path", `import { Card } from "../ui/Panel";`],
    ["TabList from the old navigation by a sibling path", `import { TabList } from "./Navigation";`],
  ])("reports %s from a migrated file in components/ui", (_what, source) => {
    expect(auditSource("components/ui/SubmitButton.tsx", source, false).map((v) => v.code)).toContain("legacy-ui");
  });

  test("does not report a surviving composite imported by a sibling path", () => {
    const source = `import { PageHeader } from "./Navigation"; import { useAppToast } from "./useAppToast";`;
    expect(auditSource("components/ui/SystemStates.tsx", source, false).map((v) => v.code)).not.toContain("legacy-ui");
  });

  test.each([
    ["an Astryx class", `export const X = () => <div className="astryx-card proof-rf-note" />`],
    ["an Astryx token", `export const X = () => <div style={{ color: "var(--color-text-primary)" }} />`],
    ["a theme-local token sharing a family name", `export const X = () => <div style={{ color: "var(--logo-3)", maxWidth: "var(--content-form)" }} />`],
    ["Astryx's own Tabs", `import { Tab, TabList } from "@astryxdesign/core/TabList";`],
    ["a surviving composite from the old navigation", `import { PageHeader } from "@/components/ui/Navigation";`],
    ["a surviving app composite", `import { EmptyState } from "@/components/ui/EmptyState";`],
  ])("does not report %s", (_what, source) => {
    expect(auditSource("app/ui-gallery/theme-proof/x.tsx", source, false).map((v) => v.code)).not.toContain("legacy-ui");
  });

  test("all 72 retired tokens are rejected, while local theme families survive", () => {
    expect(new Set(LEGACY_TOKENS).size).toBe(72);
    for (const token of LEGACY_TOKENS) {
      expect(codes(`.surface { color: var(${token}) }`, "app/globals.css")).toEqual(["legacy-ui"]);
    }
    for (const token of ["--logo-1", "--status-ok", "--fit-tint-l", "--content-form"]) {
      expect(codes(`.surface { color: var(${token}) }`, "app/globals.css")).toEqual([]);
    }
  });

  test("production UI satisfies every source contract", () => {
    expect(auditProductionUi()).toEqual([]);
  });
});
