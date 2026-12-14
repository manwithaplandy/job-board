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

  // The detail side's layout lives in job-detail.css (Astryx tokens, the old 760px
  // breakpoint); tests/theme/board.spec.ts checks it in a browser at 1440 and 390.
  test("detail and review surfaces use the overflow-safe detail layout", () => {
    expect(read("./JobDetail.tsx")).toContain('className="job-detail"');
    expect(read("./JobDetail.tsx")).toContain("job-detail__header");
    expect(read("./ReviewPanel.tsx")).toContain('className="review-panel"');
  });

  test("board CSS defines narrow full-width modes with no minimum-content overflow", () => {
    const layout = read("./board-layout.css");
    const css = read("./job-detail.css");
    expect(layout).toMatch(/\.board-workspace\s*\{[^}]*min-width:\s*0/s);
    expect(layout).toMatch(/\.board-list-pane\s*\{[^}]*flex:\s*0 0 400px[^}]*min-width:\s*0[^}]*overflow-y:\s*auto/s);
    expect(layout).toMatch(/\.board-detail-pane\s*\{[^}]*min-width:\s*0[^}]*overflow-y:\s*auto/s);
    expect(layout).toMatch(/\.board-frame\s*\{[^}]*height:\s*100vh[^}]*overflow:\s*hidden/s);
    expect(layout).toMatch(/@media\s*\(max-width:\s*760px\)[\s\S]*\.board-frame\s*\{[^}]*height:\s*auto/s);
    expect(layout).toMatch(/@media\s*\(max-width:\s*760px\)[\s\S]*\.board-workspace\s*\{[^}]*display:\s*block/s);
    expect(layout).toMatch(/@media\s*\(max-width:\s*1280px\)[\s\S]*\.board-header__reviewed/s);
    expect(css).toMatch(/\.job-detail\s*\{[^}]*overflow-wrap:\s*anywhere/s);
    expect(css).toMatch(/\.review-panel\s*\{[^}]*min-width:\s*0[^}]*max-width:\s*100%/s);
    expect(css).toMatch(/@media\s*\(max-width:\s*760px\)[\s\S]*\.job-detail__header\s*\{[^}]*flex-wrap:\s*wrap/s);
  });

  test("on a phone the filters collapse behind the summary, two triggers a row", () => {
    const layout = read("./board-layout.css");
    expect(layout).toMatch(/\.board-filters__summary\s*\{\s*display:\s*none/s);
    expect(layout).toMatch(/@media\s*\(max-width:\s*760px\)[\s\S]*\.board-filters__strip\s*\{\s*display:\s*none/s);
    expect(layout).toMatch(/\.board-filters\[data-filters-open\]\s*\.board-filters__strip\s*\{\s*display:\s*flex/s);
    expect(layout).toMatch(/\.board-filters__item\s*\{\s*flex:\s*1 1 calc\(50% - var\(--spacing-2\)\)/s);
  });
});
