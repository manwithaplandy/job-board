// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const read = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");

describe("board workspace design contract", () => {
  // The list side's layout lives in board-layout.css (Astryx tokens, the old breakpoints);
  // tests/theme/board.spec.ts checks it in a browser at 1440 and 390.
  test("the board exposes stable responsive list and detail regions", () => {
    const source = read("./RolefitBoard.tsx");
    expect(source).toContain('className="board-workspace"');
    expect(source).toContain('className="board-list-pane"');
    expect(source).toContain('className="board-detail-pane"');
    expect(source).toContain('className="board-detail-pane__back"');
  });

  test("filters expose a compact toolbar of Astryx menus with the shared segmented control", () => {
    const source = read("./FilterBar.tsx");
    expect(source).toContain('className="board-filters"');
    expect(source).toContain('className="board-filters__strip"');
    expect(source).toContain("<SegmentedControl");
    // Category, Location, Source, Industry, Size, Country (checkbox menus), Match and Sort
    // (radio menus); Pay is a popover with the range slider. Every menu fits its rows.
    expect(source.match(/<FacetMenu /g)).toHaveLength(6);
    expect(source.match(/<ChoiceMenu/g)).toHaveLength(2);
    expect(source.match(/menuMaxHeight=\{MENU_MAX_HEIGHT\}/g)).toHaveLength(2);
    expect(source).toContain("<Popover");
  });

  test("cards are selectable cards with one selection treatment", () => {
    const source = read("./JobCard.tsx");
    expect(source).toContain("<SelectableCard");
    expect(source).toContain("isSelected={selected}");
    expect(source).toContain("fitColor(job.fit_score ?? 0)");
    expect(source).not.toContain("cardBg");
    expect(source).not.toContain("cardShadow");
  });

  test("detail and generation surfaces expose overflow-safe structural classes", () => {
    expect(read("./JobDetail.tsx")).toContain('className="rf-job-detail"');
    expect(read("./ApplicationPanel.tsx")).toContain("rf-generation-panel");
    expect(read("./ResumePanel.tsx")).toContain("rf-generation-panel");
    expect(read("./ReviewPanel.tsx")).toContain("rf-review-panel");
    expect(read("./ResumePanel.tsx")).toContain('className="rf-generation-actions"');
    expect(read("./ResumeScorePanel.tsx")).toContain('className="rf-resume-score-row"');
    expect(read("./ResumeScorePanel.tsx")).toContain('className="rf-generation-actions"');
    expect(read("./CoverLetterEditor.tsx").match(/className="rf-generation-actions"/g)).toHaveLength(2);
  });

  test("board CSS defines narrow full-width modes with no minimum-content overflow", () => {
    const layout = read("./board-layout.css");
    const css = read("./board.css");
    expect(layout).toMatch(/\.board-workspace\s*\{[^}]*min-width:\s*0/s);
    expect(layout).toMatch(/\.board-list-pane\s*\{[^}]*flex:\s*0 0 400px[^}]*min-width:\s*0[^}]*overflow-y:\s*auto/s);
    expect(layout).toMatch(/\.board-detail-pane\s*\{[^}]*min-width:\s*0[^}]*overflow-y:\s*auto/s);
    expect(layout).toMatch(/\.board-frame\s*\{[^}]*height:\s*100vh[^}]*overflow:\s*hidden/s);
    expect(layout).toMatch(/@media\s*\(max-width:\s*760px\)[\s\S]*\.board-frame\s*\{[^}]*height:\s*auto/s);
    expect(layout).toMatch(/@media\s*\(max-width:\s*760px\)[\s\S]*\.board-workspace\s*\{[^}]*display:\s*block/s);
    expect(layout).toMatch(/@media\s*\(max-width:\s*1280px\)[\s\S]*\.board-header__operator/s);
    expect(css).toMatch(/\.rf-job-detail[^}]*overflow-wrap:\s*anywhere/s);
    expect(css).toMatch(/\.rf-generation-actions\s*\{[^}]*flex-wrap:\s*wrap[^}]*min-width:\s*0/s);
    expect(css).toMatch(/\.rf-resume-score-row\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*150px\)\s*repeat\(5,\s*44px\)/s);
    expect(css).toMatch(/@media\s*\(max-width:\s*520px\)[\s\S]*\.rf-resume-score-row[^}]*grid-template-columns:\s*repeat\(5,\s*minmax\(44px,\s*1fr\)\)/s);
  });

  test("stacks production generation headers and artifact actions at phone widths", () => {
    const css = read("./board.css");
    const instructions = read("./GenerationInstructions.tsx");
    const resume = read("./ResumePanel.tsx");
    const application = read("./ApplicationPanel.tsx");

    expect(instructions).toContain('className="rf-generation-instructions"');
    expect(resume).toContain('className="rf-generation-panel__row"');
    expect(application).toContain('className="rf-generation-panel__row"');
    expect(application.match(/className="rf-generation-actions"/g)?.length).toBeGreaterThanOrEqual(1);
    expect(css).toMatch(/@media\s*\(max-width:\s*520px\)[\s\S]*\.rf-generation-panel__row\s*\{[^}]*flex-direction:\s*column[^}]*align-items:\s*stretch/s);
    expect(css).toMatch(/@media\s*\(max-width:\s*520px\)[\s\S]*\.rf-generation-actions\s*\{[^}]*flex-direction:\s*column[^}]*align-items:\s*stretch/s);
    expect(css).toMatch(/\.rf-generation-actions\s*>\s*\.rf-button[^}]*width:\s*100%/s);
    expect(css).toMatch(/\.rf-generation-instructions\s*>\s*\.rf-button[^}]*width:\s*100%/s);
  });

  test("on a phone the filters collapse behind the summary, two triggers a row", () => {
    const layout = read("./board-layout.css");
    expect(layout).toMatch(/\.board-filters__summary\s*\{\s*display:\s*none/s);
    expect(layout).toMatch(/@media\s*\(max-width:\s*760px\)[\s\S]*\.board-filters__strip\s*\{\s*display:\s*none/s);
    expect(layout).toMatch(/\.board-filters\[data-filters-open\]\s*\.board-filters__strip\s*\{\s*display:\s*flex/s);
    expect(layout).toMatch(/\.board-filters__item\s*\{\s*flex:\s*1 1 calc\(50% - var\(--spacing-2\)\)/s);
  });
});
