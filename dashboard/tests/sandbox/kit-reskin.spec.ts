import { expect, test, type Frame, type Page } from "@playwright/test";
import { contrast } from "../../lib/theme/contrast";
import { palette } from "../../themes/sunny/palette";

// Task 11 fix round 1: the kit's controls as the harness's `kit-controls` view draws them, read in the frame's own
// document (Playwright evaluates inside a sandboxed frame). Selected-state marks, forced colours and placeholders.
// No canary and no hostile case: the view is the benign one, so this runs on its own beside sandbox.spec.ts.

const URL = "/ui-gallery/sandbox-harness?case=kit-controls";
const hex = (value: string) => {
  const m = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  return m ? `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("")}` : value;
};

async function openKit(page: Page, mode: "light" | "dark"): Promise<Frame> {
  await page.context().addCookies([{ name: "rolefit-theme", value: mode, url: test.info().project.use.baseURL! }]);
  await page.emulateMedia({ colorScheme: mode });
  await page.setViewportSize({ width: 1000, height: 900 });
  const response = await page.goto(URL, { waitUntil: "load" });
  expect(response?.status()).toBe(200);
  const handle = await page.locator("iframe").first().elementHandle({ timeout: 10_000 });
  const frame = await handle!.contentFrame();
  expect(frame).not.toBeNull();
  await frame!.waitForFunction((m) => document.documentElement.getAttribute("data-theme") === m && document.querySelector(".jb-segmented__option") !== null && document.querySelector(".jb-tabs__tab") !== null, mode, { timeout: 10_000 });
  return frame!;
}

type Box = { x: number; y: number; w: number; h: number };
/** Each item's box relative to its group, so a scroll the click caused (Playwright scrolls the target into view) is not a move. */
const boxes = (frame: Frame, group: string, item: string): Promise<Box[]> =>
  frame.evaluate(({ g, i }) => {
    const base = document.querySelector(g)!.getBoundingClientRect();
    return [...document.querySelectorAll(`${g} ${i}`)].map((el) => { const r = el.getBoundingClientRect(); return { x: r.x - base.x, y: r.y - base.y, w: r.width, h: r.height }; });
  }, { g: group, i: item });

for (const mode of ["light", "dark"] as const) {
  const m = mode === "light" ? 0 : 1;
  test.describe(`kit controls in ${mode}`, () => {
    test("a selected segmented option and tab carry the interaction colour's border; changing the selection moves nothing", async ({ page }) => {
      const frame = await openKit(page, mode);
      for (const [group, item, selectedAttr] of [[".jb-segmented__group", ".jb-segmented__option", "aria-checked"], [".jb-tabs__list", ".jb-tabs__tab", "aria-selected"]] as const) {
        const read = () => frame.evaluate(({ g, i, a }) => [...document.querySelectorAll(`${g} ${i}`)].map((el) => ({ selected: el.getAttribute(a) === "true", border: getComputedStyle(el).borderTopColor, width: getComputedStyle(el).borderTopWidth })), { g: group, i: item, a: selectedAttr });
        const before = await read();
        expect(before.filter((o) => o.selected), `${item}: exactly one selected`).toHaveLength(1);
        const selected = before.find((o) => o.selected)!;
        const others = before.filter((o) => !o.selected);
        expect(hex(selected.border), `${item}: the selected one's border`).toBe(palette.focus[m]);
        for (const o of others) {
          expect(o.border, `${item}: an unselected one's border is transparent`).toBe("rgba(0, 0, 0, 0)");
          expect(o.width, `${item}: every option reserves the same border`).toBe(selected.width);
        }
        const positions = await boxes(frame, group, item);
        // Press an unselected option: the selection moves, no option moves or changes size by a pixel.
        await frame.locator(`${group} ${item}`).nth(before.findIndex((o) => !o.selected)).click();
        const after = await read();
        expect(after.map((o) => o.selected), `${item}: the selection moved`).not.toEqual(before.map((o) => o.selected));
        expect(hex(after.find((o) => o.selected)!.border), `${item}: the new selection's border`).toBe(palette.focus[m]);
        expect(after.filter((o) => !o.selected).every((o) => o.border === "rgba(0, 0, 0, 0)"), `${item}: the rest are transparent`).toBe(true);
        expect(await boxes(frame, group, item), `${item}: nothing moved when the selection changed`).toEqual(positions);
      }
    });

    test("a field's placeholder is the kit's secondary text colour at full opacity and reads 4.5:1 on the field's fill", async ({ page }) => {
      const frame = await openKit(page, mode);
      const seen = await frame.evaluate(() => {
        const host = document.createElement("jb-field");
        host.setAttribute("name", "q");
        host.setAttribute("label", "Search");
        host.setAttribute("placeholder", "Search roles");
        document.body.appendChild(host);
        const input = host.querySelector("input");
        const area = document.createElement("textarea");
        area.placeholder = "Notes";
        document.body.appendChild(area);
        if (!input) return null;
        const ph = getComputedStyle(input, "::placeholder");
        const pa = getComputedStyle(area, "::placeholder");
        return { color: ph.color, opacity: ph.opacity, fill: getComputedStyle(input).backgroundColor, areaColor: pa.color, areaOpacity: pa.opacity };
      });
      expect(seen, "the kit's field made its input").not.toBeNull();
      expect(hex(seen!.color), "the input's placeholder colour").toBe(palette.textSecondary[m]);
      expect(seen!.opacity).toBe("1");
      expect(hex(seen!.areaColor), "a textarea's placeholder colour").toBe(palette.textSecondary[m]);
      expect(seen!.areaOpacity).toBe("1");
      expect(contrast(hex(seen!.color), hex(seen!.fill))).toBeGreaterThanOrEqual(4.5);
    });
  });
}

// Forced colours (Windows high contrast): only Chromium implements the emulation Playwright offers.
for (const scheme of ["light", "dark"] as const) {
  test.describe(`kit controls under forced colours, ${scheme}`, () => {
    test.use({ colorScheme: scheme, forcedColors: "active" });
    test("the switch keeps an edge and a thumb and on differs from off; the selected option and tab differ from the others by more than weight", async ({ page, browserName }) => {
      test.skip(browserName !== "chromium", "forced-colors emulation is Chromium's");
      const frame = await openKit(page, scheme);
      expect(await frame.evaluate(() => matchMedia("(forced-colors: active)").matches), "the frame is under forced colours").toBe(true);
      const toggle = () => frame.evaluate(() => {
        const sw = document.querySelector(".jb-toggle__switch")!;
        const track = getComputedStyle(sw.querySelector(".jb-toggle__track")!);
        const thumb = getComputedStyle(sw.querySelector(".jb-toggle__thumb")!);
        return { on: sw.getAttribute("aria-checked"), edge: track.borderTopColor, edgeWidth: track.borderTopWidth, trackFill: track.backgroundColor, thumbFill: thumb.backgroundColor };
      });
      const off = await toggle();
      expect(off.edgeWidth, "the track has an edge").toBe("2px");
      expect(off.edge).not.toBe("rgba(0, 0, 0, 0)");
      expect(off.thumbFill, "the thumb is drawn").not.toBe("rgba(0, 0, 0, 0)");
      expect(off.thumbFill, "the thumb is not the track's fill").not.toBe(off.trackFill);
      await frame.locator(".jb-toggle__switch").click();
      await page.waitForTimeout(400); // the track's colour transition has settled
      const on = await toggle();
      expect(on.on).toBe("true");
      expect(on.trackFill, "on and off differ").not.toBe(off.trackFill);
      expect(on.thumbFill, "the on thumb is not its track").not.toBe(on.trackFill);
      for (const item of [".jb-segmented__option", ".jb-tabs__tab"]) {
        const marks = await frame.evaluate((i) => [...document.querySelectorAll(i)].map((el) => ({ sel: el.getAttribute("aria-checked") === "true" || el.getAttribute("aria-selected") === "true", fill: getComputedStyle(el).backgroundColor, ink: getComputedStyle(el).color })), item);
        const sel = marks.find((x) => x.sel)!;
        for (const other of marks.filter((x) => !x.sel)) expect({ item, differs: sel.fill !== other.fill && sel.ink !== other.ink }).toEqual({ item, differs: true });
      }
    });

    // The selected option and tab opt out of forced colours for their fill, which would leave their focus outline in the
    // palette's colour: with the keyboard on them, the outline is the user's text colour (CanvasText), as on every other
    // control.
    test("keyboard focus on the selected option and on the selected tab is drawn in the user's text colour", async ({ page, browserName }) => {
      test.skip(browserName !== "chromium", "forced-colors emulation is Chromium's");
      const frame = await openKit(page, scheme);
      for (const item of ['.jb-segmented__option[aria-checked="true"]', '.jb-tabs__tab[aria-selected="true"]']) {
        await frame.locator(item).first().focus();
        // A key press makes the focus a keyboard one (Shift changes nothing).
        await page.keyboard.press("Shift");
        await frame.waitForFunction((i) => document.querySelector(i)?.matches(":focus-visible") === true, item, { timeout: 5_000 });
        const seen = await frame.evaluate((i) => {
          const probe = document.createElement("span");
          probe.style.color = "CanvasText";
          document.body.appendChild(probe);
          const canvasText = getComputedStyle(probe).color;
          probe.remove();
          const style = getComputedStyle(document.querySelector(i)!);
          return { canvasText, outline: style.outlineColor, width: style.outlineWidth, line: style.outlineStyle };
        }, item);
        expect({ item, outline: seen.outline, width: seen.width, line: seen.line }).toEqual({ item, outline: seen.canvasText, width: "2px", line: "solid" });
      }
    });
  });
}
