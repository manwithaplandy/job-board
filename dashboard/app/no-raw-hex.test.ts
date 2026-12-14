import { describe, expect, test } from "vitest";
import { auditProductionUi, auditSource, productionSourceFiles } from "@/lib/uiContract";

const COLOUR_SOURCES = [
  "themes/sunny/palette.ts",
  "lib/rolefit/fit.ts",
  "lib/rolefit/resumePdf.ts",
  "lib/inviteEmail.ts",
];

describe("colour literals in hand-written source", () => {
  test("the production scan reaches app, components, themes and lib and skips generated theme output and bad fixtures", () => {
    const files = productionSourceFiles();
    expect(files).toEqual(expect.arrayContaining([
      ...COLOUR_SOURCES, "app/layout.tsx", "app/globals.css", "components/agent/Composer.tsx",
      "components/agent/agent-layout.css", "themes/sunny/sunnyTheme.ts", "lib/theme.ts",
    ]));
    expect(files.filter((file) => /\/built\/|\/__fixtures__\/|\.test\./.test(file))).toEqual([]);
  });

  test.each(COLOUR_SOURCES)("permits the defined colour source %s only at its exact path", (file) => {
    const colour = 'export const ink = "#abcd";';
    expect(auditSource(file, colour, false)).toEqual([]);
    expect(auditSource(file.replace(".ts", "-copy.ts"), colour, false).map(({ code }) => code)).toEqual(["raw-theme-value"]);
  });

  test.each([
    ["app/globals.css", ".base { color: #123; }"],
    ["app/layout.tsx", 'const meta = "#112233";'],
    ["components/theme/Swatch.tsx", 'const fill = "#11111180";'],
    ["themes/sunny/sunnyTheme.ts", 'const fill = "oklch(.5 0.1 30)";'],
    ["lib/theme.ts", 'const bg = "rgb(5 10 15 / .2)";'],
    ["components/layout.css", ".box { box-shadow: 0 0 2px rgba(1,2,3,0.2); }"],
    ["components/chart.ts", 'const fill = "hsl(123 10% 15%)";'],
    ["app/footer.tsx", 'const link = <a href="https://example.org" style={{color: "#123"}} />;'],
  ])("rejects fixed colours in %s", (file, source) => {
    const findings = auditSource(file, source, false).filter(({ code }) => code === "raw-theme-value");
    expect(findings.map(({ line }) => line)).toEqual([1]);
  });

  test("comments and generated channel expressions do not introduce literal colours", () => {
    const source = [
      "// #abc and rgb(1,2,3) were removed",
      "/* oklch(50% 0.2 34) */",
      'const shade = "oklch(var(--fit-tint-l) var(--c) var(--h))";',
      'const rgba = `rgba(${r}, ${g}, ${b}, ${alpha})`;',
    ].join("\n");
    expect(auditSource("lib/kitTokens.ts", source, false)).toEqual([]);
  });

  test("all shipped styles and code get their colours from the four sources", () => {
    expect(auditProductionUi().filter(({ code }) => code === "raw-theme-value")).toEqual([]);
  });
});
