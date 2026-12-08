import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { auditFixtureFile, auditProductionUi, auditSource, LEGACY_TOKENS, type UiContractCode } from "@/lib/uiContract";

// The app-only families the Astryx plan keeps, as theme-local tokens of the same names.
const KEPT_AS_LOCAL_TOKENS = [/^--logo-(\d+|disc|centre)$/, /^--status-[a-z-]+$/, /^--fit-tint-[a-z-]+$/, /^--content-[a-z-]+$/];

// Each fixture breaks one rule once. legacy-ui's fixture breaks it three ways (below).
const FIXTURE_BY_CODE: Record<Exclude<UiContractCode, "legacy-ui">, string> = {
  "raw-control": "raw-controls.tsx", "unicode-control-icon": "unicode-icons.tsx",
  "inline-geometry": "inline-geometry.tsx", "raw-theme-value": "theme-drift.css",
  "undersized-target": "undersized-target.css", "overflow-risk": "overflow.css",
  "missing-shared-shell": "missing-shell.tsx", "unapproved-svg-icon": "unapproved-svg.tsx",
  "unapproved-action": "unapproved-action.tsx", "undocumented-compact-density": "compact-density.tsx",
};

describe("cohesive interface source contracts", () => {
  test.each(Object.entries(FIXTURE_BY_CODE) as [UiContractCode, string][])("isolates the purpose-built %s fixture", (code, fixture) => {
    expect(auditFixtureFile(`app/__fixtures__/ui-contract/${fixture}`).map((violation) => violation.code)).toEqual([code]);
  });

  test("does not grant whole-file immunity to a new raw control in a legacy composite", () => {
    const mutation = `export function FilterBar() { return <><div data-ui-contract-composite="filter listbox">ok</div><button>New unrelated action</button></>; }`;
    expect(auditSource("components/rolefit/FilterBar.tsx", mutation, false).map((violation) => violation.code)).toContain("raw-control");
  });

  test("rejects theme and layout bypass forms", () => {
    expect(auditSource("components/NewWidget.tsx", `export const X=()=> <div style={{ color: "hsl(1 2% 3%)", width: 500 }}>x</div>`, false).map((v) => v.code)).toEqual(expect.arrayContaining(["raw-theme-value", "inline-geometry"]));
    expect(auditSource("components/new-widget.css", `.cta:hover { height: 30px; color: blue } .container { min-width: 600px }`, false).map((v) => v.code)).toEqual(expect.arrayContaining(["raw-theme-value", "undersized-target", "overflow-risk"]));
  });

  test("rejects raw-control and class-prefix bypass forms", () => {
    const fieldButton = auditSource("components/NewWidget.tsx", `export const X=()=> <Field id="x"><button>Bypass</button></Field>`, false);
    const prefixedClass = auditSource("components/NewWidget.tsx", `export const X=()=> <button className="rf-control-bypass">Bypass</button>`, false);
    expect(fieldButton.map((violation) => violation.code)).toContain("raw-control");
    expect(prefixedClass.map((violation) => violation.code)).toContain("raw-control");
  });

  test("rejects base-selector and calculated-geometry bypass forms", () => {
    const baseSelector = auditSource("components/new-widget.css", `.cta { height: 30px; }`, false);
    const calculatedGeometry = auditSource("components/NewWidget.tsx", `export const X=()=> <div style={{ width: "calc(100% + 40px)" }}>x</div>`, false);
    expect(baseSelector.map((violation) => violation.code)).toContain("undersized-target");
    expect(calculatedGeometry.map((violation) => violation.code)).toContain("inline-geometry");
    const boardMutation = auditSource("components/rolefit/RolefitBoard.tsx", `export function RolefitBoard(){return <div style={{ width: "calc(100% + 40px)" }}>unsafe</div>}`, false);
    expect(boardMutation.map((violation) => violation.code)).toContain("inline-geometry");
  });

  test("the migration ratchet: the legacy UI layer is reported under a migrated root, and only there", () => {
    expect(auditFixtureFile("app/__fixtures__/ui-contract/legacy-ui.tsx").map((v) => v.code)).toEqual(["legacy-ui", "legacy-ui", "legacy-ui"]);
    expect(auditSource("components/unmigrated/X.tsx", `export const X = () => <div className="rf-card" />`, false).map((v) => v.code)).not.toContain("legacy-ui");
    expect(auditSource("themes/x.tsx", `export const X = () => <div className="rf-card" />`, false).map((v) => v.code)).toContain("legacy-ui");
  });

  test.each([
    ["an rf- class", `export const X = () => <div className="stack rf-card" />`],
    ["an app-shell class", `export const X = () => <div className={"app-shell__main"} />`],
    ["a settings- class", "export const X = () => <div className={`settings-card ${y}`} />"],
    ["a legacy token in a style", `export const X = () => <div style={{ background: "var(--bg-muted)" }} />`],
    ["a legacy token with a fallback", `export const X = () => <div style={{ color: "var(--text-secondary, red)" }} />`],
    ["the sonner toast", `import { toast } from "sonner";`],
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

  test("LEGACY_TOKENS covers every token the old :root block declares, except the families kept as local tokens", () => {
    const css = readFileSync(path.resolve(__dirname, "globals.css"), "utf8");
    const open = css.indexOf("{", css.indexOf(":root {"));
    const block = css.slice(open + 1, css.indexOf("\n}", open));
    const declared = [...block.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]);
    expect(declared.length).toBeGreaterThan(90);
    const uncovered = declared.filter((name) => !LEGACY_TOKENS.includes(name) && !KEPT_AS_LOCAL_TOKENS.some((kept) => kept.test(name)));
    expect(uncovered).toEqual([]);
    // And nothing kept as a local token is reported as legacy.
    expect(LEGACY_TOKENS.filter((name) => KEPT_AS_LOCAL_TOKENS.some((kept) => kept.test(name)))).toEqual([]);
  });

  test("production UI satisfies every source contract", () => {
    expect(auditProductionUi()).toEqual([]);
  });
});
