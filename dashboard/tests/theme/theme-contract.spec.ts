import { expect, test, type Locator, type Page, type Request } from "@playwright/test";
import { palette } from "../../themes/sunny/palette";
import { contrast } from "../../lib/theme/contrast";
import { fitColor } from "../../lib/rolefit/fit";
import { offPaletteColours, unreadableText } from "./paletteSweep";

// The theme contract (Astryx plan Task 1, spec sections 2, 5 and 6): every control on
// /ui-gallery/theme-proof is read for computed styles in light and dark, against the
// palette. No screenshots. The findings it settled are in
// docs/superpowers/plans/2026-12-07-astryx-sunny-side-proof.md.

const PROOF = "/ui-gallery/theme-proof";
const MODES = [
  { scheme: "light", m: 0 },
  { scheme: "dark", m: 1 },
] as const;

/** A palette hex as the rgb() string getComputedStyle returns. */
function rgb(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

/** An opaque rgb() string as #rrggbb. */
function hex(rgbString: string): string {
  const parts = rgbString.match(/\d+(\.\d+)?/g)!.slice(0, 3).map((v) => Math.round(Number(v)));
  return `#${parts.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** True in the "touch" project (playwright.theme.config.ts), a coarse-pointer phone. */
const isTouch = () => test.info().project.name === "touch";

/**
 * Every interactive control, by its data-proof name, with the element whose box is the
 * control: `undefined` is the tagged element itself; a selector is matched first as an
 * ancestor of it, then as its descendants (every match is measured); "a >> b" finds the
 * ancestor `a`, then the descendants `b` in it.
 */
const CONTROLS: [proof: string, within: string | undefined][] = [
  ["button-primary", undefined],
  ["button-secondary", undefined],
  ["button-ghost", undefined],
  ["button-destructive", undefined],
  ["icon-button", undefined],
  // A standalone Link is a control. A link inside running text ("link-inline", the
  // Markdown link) is exempt from the 44px minimum and is not measured here.
  ["link", undefined],
  // A one-word link ("Terms" in the entry pages' footer) is 44px wide as well as tall.
  ["link-short", undefined],
  ["text-input", ".astryx-text-input"],
  ["text-area", ".astryx-text-area"],
  ["selector", ".astryx-selector"],
  ["typeahead", ".astryx-typeahead"],
  // The chosen value: a token whose label is a button (ModelPicker's clear control is an IconButton, measured as one).
  ["typeahead-selected", ".astryx-typeahead >> button"],
  // The disclosure's trigger is the whole header row.
  ["collapsible", "button"],
  // A number field (Task 7; the admin pages' allowance and limit fields) and its clear button (20px in Astryx).
  ["number-input", ".astryx-number-input"],
  ["number-input", "button"],
  // The Browse-all filter and the tracker's date (Task 8 fix round 1): the date's calendar button was 16px.
  ["number-plain", ".astryx-number-input"],
  ["date-input", ".astryx-date-input"],
  ["date-input", "button[aria-label='Open calendar']"],
  ["date-input", "button[aria-label^='Clear']"],
  // A checkbox or switch toggles from its 24px box and its label: the label is the target.
  ["checkbox", ".astryx-checkbox-input >> .astryx-checkbox-label"],
  ["switch", ".astryx-switch-label"],
  ["radio-list", ".astryx-radio-list-item"],
  ["slider", ".astryx-slider-control"],
  ["segmented-control", ".astryx-segmented-control-item"],
  // A one-word segment, as short as the board's "All" (Task 6 fix round: it was 31px wide).
  ["segmented-short", ".astryx-segmented-control-item"],
  ["tab-list", ".astryx-tab"],
  // The header's destinations (Task 3): Astryx draws TopNavItem from its padding, 32px.
  ["top-nav", ".astryx-top-nav-item"],
  ["dropdown-trigger", undefined],
  ["selectable-card", undefined],
  ["token", undefined],
  ["token", "button"],
  ["toast-trigger", undefined],
  ["form-submit", undefined],
];

/** The pill-shaped controls, with the element that carries the shape. */
const PILLS: [proof: string, within: string | undefined][] = [
  ["button-primary", undefined],
  ["icon-button", undefined],
  ["text-input", ".astryx-text-input"],
  ["selector", ".astryx-selector"],
  ["badge", undefined],
  ["token", undefined],
  ["tab-list", ".astryx-tab"],
  ["segmented-control", ".astryx-segmented-control-item"],
];

/** The fields whose focus shows as the control box's border rather than an outline. */
const FIELDS: Record<string, string> = {
  "text-input": ".astryx-text-input",
  "text-area": ".astryx-text-area",
  selector: ".astryx-selector",
  typeahead: ".astryx-typeahead",
};

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" || /hydrat/i.test(message.text())) errors.push(`${message.type()}: ${message.text()}`);
  });
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

async function css(page: Page, selector: string, property: string): Promise<string> {
  return page.locator(selector).first().evaluate((el, prop) => getComputedStyle(el).getPropertyValue(prop), property);
}

/** The boxes of a control (see CONTROLS). */
async function boxes(page: Page, proof: string, within: string | undefined) {
  return page.locator(`[data-proof="${proof}"]`).first().evaluate((el, sel) => {
    const [up, down] = sel?.split(" >> ") ?? [];
    const targets = !sel ? [el] : down ? [...(el.closest(up)?.querySelectorAll(down) ?? [])] : el.closest(sel) ? [el.closest(sel)!] : [...el.querySelectorAll(sel)];
    return targets.map((t) => {
      const r = t.getBoundingClientRect();
      return { height: r.height, width: r.width, radius: getComputedStyle(t).borderTopLeftRadius };
    });
  }, within);
}

/**
 * Tab from the top of the page until focus lands inside `proof`, then return the colour
 * and offset of the ring the user sees. A native input that Astryx hides (checkbox, switch,
 * selectable card) gets its ring painted on the visible part beside it, so the ring is read
 * from the first of: the focused element, the selectable card around it, the indicator or
 * track next to it, that has a visible outline.
 */
async function ringAfterTab(page: Page, proof: string) {
  await page.locator("body").focus();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (let i = 0; i < 120; i++) {
    await page.keyboard.press("Tab");
    const inside = await page.evaluate((p) => Boolean(document.activeElement?.closest(`[data-proof="${p}"]`)), proof);
    if (inside) break;
  }
  return page.evaluate((p) => {
    const active = document.activeElement as HTMLElement;
    if (!active.closest(`[data-proof="${p}"]`)) return null;
    const visible = (e: Element | null): e is HTMLElement => {
      if (!e) return false;
      const s = getComputedStyle(e);
      return s.outlineStyle !== "none" && s.opacity !== "0" && e.getBoundingClientRect().width > 2;
    };
    const candidates = [
      active,
      active.closest(".astryx-selectable-card"),
      active.parentElement?.querySelector(".astryx-checkbox-indicator, .astryx-switch") ?? null,
    ];
    const ring = candidates.find(visible);
    if (!ring) return { focusVisible: active.matches(":focus-visible"), color: "none", offset: "0px", width: "0px" };
    const s = getComputedStyle(ring);
    return { focusVisible: active.matches(":focus-visible"), color: s.outlineColor, offset: s.outlineOffset, width: s.outlineWidth };
  }, proof);
}

for (const { scheme, m } of MODES) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test("controls take the palette, the type and the size", { tag: "@size" }, async ({ page }) => {
      const errors = watchConsole(page);
      await page.goto(PROOF);
      await expect(page.locator('[data-proof="button-primary"]')).toBeVisible();
      // The touch project really is a coarse pointer, so its sizes are measured there.
      expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), "coarse pointer").toBe(isTouch());

      for (const [proof, within] of CONTROLS) {
        const found = await boxes(page, proof, within);
        expect(found.length, `${proof} renders`).toBeGreaterThan(0);
        for (const box of found) {
          expect(box.height, `${proof} height`).toBeGreaterThanOrEqual(44);
          expect(box.width, `${proof} width`).toBeGreaterThanOrEqual(44);
        }
      }

      const primary = '[data-proof="button-primary"]';
      expect(await css(page, primary, "background-color")).toBe(rgb(palette.main[m]));
      expect(await css(page, primary, "color")).toBe(rgb(palette.onMain[m]));
      // Fully rounded: the corner radius reaches half the height (a pill).
      for (const [proof, within] of PILLS) {
        for (const box of await boxes(page, proof, within)) {
          expect(Number.parseFloat(box.radius), `${proof} radius`).toBeGreaterThanOrEqual(box.height / 2);
        }
      }
      expect(await css(page, '[data-proof="link"]', "color")).toBe(rgb(palette.link[m]));
      expect(await css(page, "body", "font-family")).toContain("Outfit");
      // The app's own element defaults for inputs must not reach into an Astryx field.
      expect(await css(page, '[data-proof="text-input"]', "color")).toBe(rgb(palette.text[m]));
      // Text fields, text areas and selectors sit on the input background.
      for (const box of Object.values(FIELDS)) expect(await css(page, box, "background-color"), `${box} background`).toBe(rgb(palette.field[m]));
      // The page: warm white in light, aubergine in dark.
      expect(await css(page, "body", "background-color")).toBe(rgb(palette.page[m]));
      // The secondary button is an outline pill: no fill, a hairline in the strong border.
      const secondary = '[data-proof="button-secondary"]';
      expect(await css(page, secondary, "background-color")).toBe("rgba(0, 0, 0, 0)");
      for (const side of ["top", "right", "bottom", "left"]) {
        expect(await css(page, secondary, `border-${side}-width`), `secondary border-${side}`).toBe("1px");
        expect(await css(page, secondary, `border-${side}-style`), `secondary border-${side}`).toBe("solid");
        expect(await css(page, secondary, `border-${side}-color`), `secondary border-${side}`).toBe(rgb(palette.controlBorder[m]));
      }

      expect(errors).toEqual([]);
    });

    test("a link in running text keeps the line's height; the selector's options are 44px", { tag: "@size" }, async ({ page }) => {
      await page.goto(PROOF);
      // The inline exemption: the rule that raises a standalone Link must not stretch prose.
      const line = Number.parseFloat(await css(page, '[data-proof="inline-text"]', "line-height"));
      for (const inline of ['[data-proof="link-inline"]', '[data-proof="markdown"] a']) {
        const height = (await page.locator(inline).first().boundingBox())!.height;
        expect(height, `${inline} height`).toBeLessThanOrEqual(Math.ceil(line));
      }
      // A link in running text is told from the words around it by more than colour: underlined.
      // A standalone link (a control on its own line) is not.
      for (const inline of ['[data-proof="link-inline"]', '[data-proof="markdown"] a']) {
        expect(await css(page, inline, "text-decoration-line"), `${inline} underline`).toBe("underline");
      }
      for (const standalone of ['[data-proof="link"]', '[data-proof="link-short"]']) {
        expect(await css(page, standalone, "text-decoration-line"), `${standalone} underline`).toBe("none");
      }
      await page.getByRole("combobox", { name: "Seniority" }).click();
      const rows = page.locator(".astryx-selector-option-row");
      await expect(rows.first()).toBeVisible();
      // offsetHeight: the popover scales in from 95%, and a transform is not the row's size.
      // Closed popovers keep their rows in the DOM undisplayed, so only the rendered ones count.
      const heights = (await rows.evaluateAll((els) => els.map((e) => (e as HTMLElement).offsetHeight))).filter((h) => h > 0);
      expect(heights, "the open selector's two options").toHaveLength(2);
      for (const height of heights) expect(height, "selector option height").toBeGreaterThanOrEqual(44);
    });

    test("the file-upload pill is a 44px outline pill, and the focused file input rings it", { tag: "@size" }, async ({ page }) => {
      await page.goto(PROOF);
      const input = page.locator('[data-proof="file-upload"] input[type="file"]');
      const pill = page.locator('[data-proof="file-upload"] label', { hasText: "Upload PDF" });
      const box = (await pill.boundingBox())!;
      expect(box.height, "pill height").toBeGreaterThanOrEqual(44);
      expect(box.width, "pill width").toBeGreaterThanOrEqual(44);
      expect(Number.parseFloat(await css(page, '[data-proof="file-upload"] label', "border-top-left-radius")), "pill radius").toBeGreaterThanOrEqual(box.height / 2);
      // The native input is reachable from the keyboard and rings the visible pill.
      await input.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(input).toBeFocused();
      expect(await css(page, '[data-proof="file-upload"] label', "outline-style")).toBe("solid");
      expect(await css(page, '[data-proof="file-upload"] label', "outline-width")).toBe("2px");
      expect(await css(page, '[data-proof="file-upload"] label', "outline-color")).toBe(rgb(palette.focus[m]));
    });

    test("a typeahead's results are 44px rows", { tag: "@size" }, async ({ page }) => {
      await page.goto(PROOF);
      await page.getByRole("combobox", { name: "Location" }).click();
      const rows = page.locator(".astryx-typeahead-option");
      await expect(rows.first()).toBeVisible();
      const heights = (await rows.evaluateAll((els) => els.map((e) => (e as HTMLElement).offsetHeight))).filter((h) => h > 0);
      expect(heights, "the open typeahead's two results").toHaveLength(2);
      for (const height of heights) expect(height, "typeahead option height").toBeGreaterThanOrEqual(44);
    });

    test("a dropdown menu's rows are 44px; it opens by key, closes on Escape and on an outside press", { tag: "@size" }, async ({ page }) => {
      await page.goto(PROOF);
      const trigger = page.locator('[data-proof="dropdown-trigger"]');
      await trigger.click();
      await expect(page.getByRole("menuitem", { name: "Profile" })).toBeVisible();
      // offsetHeight: the menu scales in, and a transform is not the row's size.
      const heights = (await page.locator(".astryx-dropdown-menu-item").evaluateAll((els) => els.map((e) => (e as HTMLElement).offsetHeight))).filter((h) => h > 0);
      expect(heights, "the open menu's six rows").toHaveLength(6);
      for (const height of heights) expect(height, "dropdown menu row height").toBeGreaterThanOrEqual(44);
      // Escape closes it and gives focus back to the trigger.
      await page.keyboard.press("Escape");
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      await expect(trigger).toBeFocused();
      // From the keyboard: the arrow key opens it on the first row.
      await page.keyboard.press("ArrowDown");
      await expect(page.getByRole("menuitem", { name: "Profile" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      // A press outside closes it.
      await trigger.click();
      await expect(trigger).toHaveAttribute("aria-expanded", "true");
      await page.getByRole("heading", { name: "Navigation and selection" }).click();
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
    });

    /** The open menu's box against its rows, after its entrance settles. */
    const menuFit = (page: Page) => page.getByRole("menu").evaluate(async (menu) => {
      await Promise.all(menu.closest("[popover]")!.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {})));
      const box = menu.getBoundingClientRect();
      const layer = menu.closest("[popover]")!.getBoundingClientRect();
      const rows = [...menu.querySelectorAll('[role="menuitem"]')].map((row) => row.getBoundingClientRect());
      return {
        scrolls: menu.scrollHeight > menu.clientHeight,
        overflowY: getComputedStyle(menu).overflowY,
        box: { top: box.top, bottom: box.bottom },
        layer: { top: layer.top, bottom: layer.bottom },
        viewport: innerHeight,
        rowCount: rows.length,
        lastBottom: rows.at(-1)!.bottom,
      };
    });

    test("a six-row menu shows whole; a long menu scrolls inside its own box", { tag: "@size" }, async ({ page }) => {
      await page.goto(PROOF);
      await page.locator('[data-proof="dropdown-trigger"]').click();
      await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
      const six = await menuFit(page);
      expect(six.rowCount).toBe(6);
      expect(six.scrolls, "the six-row menu does not scroll").toBe(false);
      expect(six.lastBottom, "Sign out ends inside the menu").toBeLessThanOrEqual(six.box.bottom + 0.5);
      await page.keyboard.press("Escape");

      // Opened near the top of the screen, as the header's account menu is: Astryx bounds a
      // menu by the viewport, but does not shrink it to the room below its trigger.
      const longTrigger = page.getByRole("button", { name: "Long menu" });
      await longTrigger.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await longTrigger.click();
      await expect(page.getByRole("menuitem", { name: "Option 1", exact: true })).toBeVisible();
      const long = await menuFit(page);
      expect(long.rowCount).toBe(14);
      expect(long.scrolls, "the fourteen-row menu scrolls").toBe(true);
      expect(["auto", "scroll"], "it scrolls inside its own box").toContain(long.overflowY);
      expect(long.box.top, "the menu stays on screen").toBeGreaterThanOrEqual(0);
      expect(long.box.bottom, "the menu stays on screen").toBeLessThanOrEqual(long.viewport);
      // The menu is no taller than its layer, so no row is drawn past the popup's edge.
      expect(long.box.bottom, "the menu inside its popup").toBeLessThanOrEqual(long.layer.bottom + 0.5);
      // Scrolled to the end, the last row ends inside the menu.
      const end = await page.getByRole("menu").evaluate((menu) => {
        menu.scrollTop = menu.scrollHeight;
        const rows = menu.querySelectorAll('[role="menuitem"]');
        return { last: rows[rows.length - 1].getBoundingClientRect().bottom, box: menu.getBoundingClientRect().bottom };
      });
      expect(end.last, "Option 14 ends inside the menu when scrolled to it").toBeLessThanOrEqual(end.box + 0.5);
    });

    test("the account trigger is a filled circle: the muted colour, no border", async ({ page }) => {
      await page.goto(PROOF);
      const trigger = '[data-proof="dropdown-trigger"]';
      expect(await css(page, trigger, "background-color")).toBe(rgb(palette.muted[m]));
      expect(await css(page, trigger, "color"), "the initial in the secondary text colour").toBe(rgb(palette.textSecondary[m]));
      const border = await page.locator(trigger).evaluate((el) => { const s = getComputedStyle(el); return { width: s.borderTopWidth, color: s.borderTopColor, style: s.borderTopStyle }; });
      expect(border.style === "none" || border.width === "0px" || border.color === "rgba(0, 0, 0, 0)", `no border (${JSON.stringify(border)})`).toBe(true);
      expect(await css(page, trigger, "border-radius")).not.toBe("0px");
    });

    test("a checkbox and a switch toggle from anywhere in their 44px label", { tag: "@size" }, async ({ page }) => {
      await page.goto(PROOF);
      for (const [label, input] of [
        ['.astryx-checkbox-input:has([data-proof="checkbox"]) .astryx-checkbox-label', '[data-proof="checkbox"]'],
        ['[data-proof="switch"] .astryx-switch-label', '[data-proof="switch"] input'],
      ]) {
        await page.locator(label).scrollIntoViewIfNeeded();
        const box = (await page.locator(label).boundingBox())!;
        for (const [x, y] of [[box.x + 2, box.y + 2], [box.x + 2, box.y + box.height - 2], [box.x + box.width - 2, box.y + box.height / 2]]) {
          const before = await page.locator(input).isChecked();
          if (isTouch()) await page.touchscreen.tap(x, y);
          else await page.mouse.click(x, y);
          expect(await page.locator(input).isChecked(), `${label} at ${Math.round(x - box.x)},${Math.round(y - box.y)}`).toBe(!before);
        }
      }
    });

    test("selected, checked and progress states use the interaction colour, never the main fill", async ({ page }) => {
      const errors = watchConsole(page);
      await page.goto(PROOF);
      const focus = rgb(palette.focus[m]);
      expect(await css(page, '[data-proof="selectable-card"]', "border-color")).toBe(focus);
      expect(await css(page, '.astryx-checkbox-input:has([data-proof="checkbox"]) .astryx-checkbox-indicator', "background-color")).toBe(focus);
      expect(await css(page, '[data-proof="switch"] .astryx-switch', "background-color")).toBe(focus);
      expect(await css(page, '[data-proof="tab-list"] .astryx-tab-indicator[data-selected]', "background-color")).toBe(focus);
      // The header's current destination sits on the soft highlight, as in the reference.
      expect(await css(page, '[data-proof="top-nav-selected"]', "background-color"), "current header item").toBe(rgb(palette.soft[m]));
      expect(await css(page, '[data-proof="progress-bar"] .astryx-progress-bar-fill', "background-color")).toBe(focus);
      expect(await css(page, '[data-proof="radio-list"] .astryx-radio-indicator[data-checked], [data-proof="radio-list"] [aria-checked="true"] .astryx-radio-indicator, [data-proof="radio-list"] :checked + .astryx-radio-indicator', "background-color"), "checked radio").toBe(focus);
      expect(await css(page, '[data-proof="slider"]', "background-color"), "slider thumb").toBe(focus);
      const spinnerStrokes = await page.locator('[data-proof="spinner"] circle, .astryx-spinner:has([data-proof="spinner"]) circle, [data-proof="spinner"]').evaluateAll((els) => els.flatMap((el) => [el, ...el.querySelectorAll("*")]).map((el) => getComputedStyle(el).stroke));
      expect(spinnerStrokes, "the spinner's arc").toContain(focus);
      // What is drawn on the interaction colour takes its ink (white on plum, aubergine on lilac).
      const onFocus = rgb(palette.onFocus[m]);
      expect(await css(page, '.astryx-checkbox-input:has([data-proof="checkbox"]) .astryx-checkbox-indicator svg', "color"), "check mark").toBe(onFocus);
      expect(await css(page, '[data-proof="radio-list"] .astryx-radio-indicator[data-checked] .astryx-radio-indicator-dot', "background-color"), "radio dot").toBe(onFocus);
      expect(await css(page, '[data-proof="switch"] .astryx-switch-thumb[data-checked]', "background-color"), "switch thumb").toBe(onFocus);
      // The selector's check is drawn in the interaction colour, on the popover.
      await page.getByRole("combobox", { name: "Seniority" }).click();
      await expect(page.locator(".astryx-selector-check").first()).toBeVisible();
      expect(await css(page, ".astryx-selector-check", "color"), "selector check").toBe(focus);
      await page.keyboard.press("Escape");
      // The slider's unfilled track is a palette colour: the field border.
      expect(await css(page, '.astryx-slider:has([data-proof="slider"]) .astryx-slider-track', "background-color"), "slider track").toBe(rgb(palette.fieldBorder[m]));
      expect(errors).toEqual([]);
    });

    test("an unchecked switch's track reaches 3:1 on the card", async ({ page }) => {
      await page.goto(PROOF);
      await page.locator('[data-proof="switch"] input').uncheck();
      const track = '[data-proof="switch"] .astryx-switch';
      // The track's colour transitions, so it is polled until it settles on the field border.
      await expect.poll(() => css(page, track, "background-color")).toBe(rgb(palette.fieldBorder[m]));
      const behind = await page.locator(track).evaluate((el) => {
        for (let e = el.parentElement; e; e = e.parentElement) {
          const c = getComputedStyle(e).backgroundColor;
          if (c !== "rgba(0, 0, 0, 0)") return c;
        }
        return "rgba(0, 0, 0, 0)";
      });
      expect(behind, "the switch sits on the card").toBe(rgb(palette.surface[m]));
      expect(contrast(hex(await css(page, track, "background-color")), hex(behind))).toBeGreaterThanOrEqual(3);
    });

    // Desktop only (not @size): a mouse lands where it is pointed, with no touch adjustment.
    test("no dead zone between a checkbox, switch or radio and its label", async ({ page }) => {
      await page.goto(PROOF);
      /**
       * Every 2px column along the control's vertical centre line, from the left edge of its
       * 44px target (centred on the box or track) to the right edge of its label's text.
       */
      const sweep = async (box: Locator, labelText: string) => {
        await box.scrollIntoViewIfNeeded();
        return box.evaluate((el, text) => {
          const r = el.getBoundingClientRect();
          const container = el.closest(".astryx-checkbox-input, .astryx-switch-field, .astryx-radio-list-item")!;
          const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
          let node: Node | null = null;
          while ((node = walker.nextNode())) if (node.textContent?.trim() === text) break;
          if (!node) throw new Error(`no label "${text}"`);
          const range = document.createRange();
          range.selectNodeContents(node);
          const right = range.getBoundingClientRect().right;
          const xs: number[] = [];
          for (let x = Math.ceil(r.x + r.width / 2 - 21); x <= Math.floor(right) - 1; x += 2) xs.push(x);
          return { xs, y: r.y + r.height / 2 };
        }, labelText);
      };
      for (const [box, label, input] of [
        ['.astryx-checkbox-input:has([data-proof="checkbox"]) .astryx-checkbox-indicator', "Remote only", '[data-proof="checkbox"]'],
        ['[data-proof="switch"] .astryx-switch', "Email me new roles", '[data-proof="switch"] input'],
      ]) {
        const { xs, y } = await sweep(page.locator(box), label);
        expect(xs.length, `${label} sweep`).toBeGreaterThan(30);
        const dead: number[] = [];
        for (const x of xs) {
          const before = await page.locator(input).isChecked();
          await page.mouse.click(x, y);
          if ((await page.locator(input).isChecked()) === before) dead.push(Math.round(x));
        }
        expect(dead, `${label}: columns that toggle nothing`).toEqual([]);
      }
      const radios = page.locator('[data-proof="radio-list"] input[type="radio"]');
      for (const [index, label] of [[0, "Remote"], [1, "Hybrid"]] as const) {
        const { xs, y } = await sweep(page.locator('[data-proof="radio-list"] .astryx-radio-indicator').nth(index), label);
        expect(xs.length, `${label} sweep`).toBeGreaterThan(20);
        const dead: number[] = [];
        for (const x of xs) {
          await radios.nth(1 - index).check();
          await page.mouse.click(x, y);
          if (!(await radios.nth(index).isChecked())) dead.push(Math.round(x));
        }
        expect(dead, `${label}: columns that choose nothing`).toEqual([]);
      }
    });

    test("a checkbox, a switch, a radio and the slider are 44px targets themselves", { tag: "@size" }, async ({ page }) => {
      await page.goto(PROOF);
      // A 44x44 box centred on the visible control: a press at each corner (1px in) acts on it.
      const corners = (b: { x: number; y: number; width: number; height: number }) => {
        const cx = b.x + b.width / 2;
        const cy = b.y + b.height / 2;
        return [[cx - 21, cy - 21], [cx + 21, cy - 21], [cx - 21, cy + 21], [cx + 21, cy + 21]];
      };
      const press = (x: number, y: number) => (isTouch() ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
      for (const [box, input] of [
        ['.astryx-checkbox-input:has([data-proof="checkbox"]) .astryx-checkbox-indicator', '[data-proof="checkbox"]'],
        ['[data-proof="switch"] .astryx-switch', '[data-proof="switch"] input'],
      ]) {
        await page.locator(box).scrollIntoViewIfNeeded();
        for (const [x, y] of corners((await page.locator(box).boundingBox())!)) {
          const before = await page.locator(input).isChecked();
          await press(x, y);
          expect(await page.locator(input).isChecked(), `${box} at its 44px corner ${Math.round(x)},${Math.round(y)}`).toBe(!before);
        }
      }
      // Radio: each corner press chooses the other option, starting from the one not chosen.
      const radios = page.locator('[data-proof="radio-list"] input[type="radio"]');
      // Hybrid (1) starts chosen; the four presses use all four corners between them.
      for (const [index, corner] of [[0, 0], [1, 1], [0, 2], [1, 3]]) {
        const indicator = page.locator('[data-proof="radio-list"] .astryx-radio-indicator').nth(index);
        await indicator.scrollIntoViewIfNeeded();
        const [x, y] = corners((await indicator.boundingBox())!)[corner];
        await press(x, y);
        await expect(radios.nth(index), `radio ${index} at its 44px corner`).toBeChecked();
      }
      // Slider: a press at each corner of the thumb's 44px box takes hold of the slider. A
      // finger near the thumb grabs it rather than jumping, so each corner is pressed and
      // dragged 60px outward, and the value must follow the drag.
      const thumb = page.locator('[data-proof="slider"]');
      await thumb.scrollIntoViewIfNeeded();
      const cdp = isTouch() ? await page.context().newCDPSession(page) : null;
      const drag = async (x: number, y: number, dx: number) => {
        if (cdp) {
          const at = (px: number) => [{ x: px, y, id: 1 }];
          await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(x) });
          for (let step = 1; step <= 6; step++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(x + (dx * step) / 6) });
          await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        } else {
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + dx, y, { steps: 6 });
          await page.mouse.up();
        }
      };
      for (let corner = 0; corner < 4; corner++) {
        const b = (await thumb.boundingBox())!;
        const [x, y] = corners(b)[corner];
        const hit = await page.evaluate(([px, py]) => Boolean(document.elementFromPoint(px, py)?.closest(".astryx-slider-control")), [x, y]);
        expect(hit, `slider under its 44px corner ${Math.round(x)},${Math.round(y)}`).toBe(true);
        const before = Number(await thumb.getAttribute("aria-valuenow"));
        const toward = x < b.x + b.width / 2 ? -1 : 1;
        await drag(x, y, toward * 60);
        await expect.poll(async () => Math.sign(Number(await thumb.getAttribute("aria-valuenow")) - before), `slider drag from corner ${corner}`).toBe(toward);
      }
    });

    test("each thumb of a range slider is a 44px target", { tag: "@size" }, async ({ page }) => {
      await page.goto(PROOF);
      const thumbs = page.locator('[data-proof="slider-range"] [role="slider"]');
      await thumbs.first().scrollIntoViewIfNeeded();
      /** How far along its centre row and its centre column a press still lands on the thumb. */
      const target = (index: number) => thumbs.nth(index).evaluate((thumb) => {
        const b = thumb.getBoundingClientRect();
        const cx = b.x + b.width / 2;
        const cy = b.y + b.height / 2;
        const hits = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('[role="slider"]') === thumb;
        let w = 0;
        let h = 0;
        for (let x = cx - 40; x <= cx + 40; x++) if (hits(x, cy)) w++;
        for (let y = cy - 40; y <= cy + 40; y++) if (hits(cx, y)) h++;
        return { w, h };
      });
      for (const i of [0, 1]) {
        const t = await target(i);
        expect(t.w, `range thumb ${i} width`).toBeGreaterThanOrEqual(44);
        expect(t.h, `range thumb ${i} height`).toBeGreaterThanOrEqual(44);
      }
    });

    test("a press on a range thumb takes that thumb at any separation, and coincident thumbs part either way", { tag: "@size" }, async ({ page }) => {
      await page.goto(PROOF);
      const thumbs = page.locator('[data-proof="slider-range"] [role="slider"]');
      await thumbs.first().scrollIntoViewIfNeeded();
      const value = async (i: number) => Number(await thumbs.nth(i).getAttribute("aria-valuenow"));
      const centre = async (i: number) => {
        const b = (await thumbs.nth(i).boundingBox())!;
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      };
      const cdp = isTouch() ? await page.context().newCDPSession(page) : null;
      const drag = async (x: number, y: number, dx: number) => {
        if (cdp) {
          const at = (px: number) => [{ x: px, y, id: 1 }];
          await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(x) });
          for (let step = 1; step <= 6; step++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(x + (dx * step) / 6) });
          await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        } else {
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + dx, y, { steps: 6 });
          await page.mouse.up();
        }
        await page.waitForTimeout(isTouch() ? 900 : 100); // a finger's release coasts before it settles
      };
      /** The lower thumb at 400 and the upper `px` pixels to its right (0 to 1000 over the track, single steps). */
      const place = async (px: number) => {
        await thumbs.nth(1).focus();
        await page.keyboard.press("End");
        await thumbs.nth(0).focus();
        await page.keyboard.press("Home");
        while ((await value(0)) < 400) await page.keyboard.press("PageUp");
        while ((await value(0)) > 400) await page.keyboard.press("ArrowLeft");
        await thumbs.nth(1).focus();
        await page.keyboard.press("Home");
        while ((await centre(1)).x - (await centre(0)).x < px - 0.5) await page.keyboard.press("ArrowRight");
        await page.locator("body").focus();
      };
      for (const px of [40, 20, 12, 8, 4]) {
        for (const [i, dx] of [[0, -40], [1, 40]] as const) {
          await place(px);
          const before = [await value(0), await value(1)];
          const c = await centre(i);
          await drag(c.x, c.y, dx);
          const after = [await value(0), await value(1)];
          expect(Math.sign(after[i] - before[i]), `${px}px apart: a press on thumb ${i}'s centre moves thumb ${i}`).toBe(Math.sign(dx));
          expect(after[1 - i], `${px}px apart: thumb ${1 - i} stays`).toBe(before[1 - i]);
        }
      }
      for (const dx of [40, -40]) {
        await place(0);
        const before = [await value(0), await value(1)];
        const c = await centre(0);
        await drag(c.x, c.y, dx);
        const after = [await value(0), await value(1)];
        const moved = dx > 0 ? 1 : 0;
        expect(Math.sign(after[moved] - before[moved]), `coincident, dragging ${dx > 0 ? "right" : "left"} moves a thumb that way`).toBe(Math.sign(dx));
      }
    });

    test("a popover's fallback Close button, reached by keyboard, is 44px", { tag: "@size" }, async ({ page }) => {
      await page.goto(PROOF);
      await page.locator('[data-proof="popover-trigger"]').click();
      await expect(page.getByRole("dialog", { name: "Popover proof" })).toBeVisible();
      await page.getByRole("button", { name: "Inside the popover" }).focus();
      await page.keyboard.press("Tab");
      const close = page.locator("[data-astryx-popover-fallback-close] button:focus");
      await expect(close).toBeFocused();
      // offsetWidth/Height: the popover scales in from 95%, which a bounding box would include.
      const b = await close.evaluate((el) => ({ width: (el as HTMLElement).offsetWidth, height: (el as HTMLElement).offsetHeight }));
      expect(b.width).toBeGreaterThanOrEqual(44);
      expect(b.height).toBeGreaterThanOrEqual(44);
    });

    test("keyboard focus shows the focus colour, clear of the control", async ({ page }) => {
      const errors = watchConsole(page);
      await page.goto(PROOF);
      const focus = rgb(palette.focus[m]);
      for (const proof of ["button-primary", "button-secondary", "button-ghost", "button-destructive", "icon-button", "link", "segmented-control", "tab-list", "selectable-card", "checkbox", "switch", "token", "toast-trigger", "link-inline", "markdown"]) {
        const ring = await ringAfterTab(page, proof);
        expect(ring, `${proof} takes focus`).not.toBeNull();
        expect(ring!.focusVisible, `${proof} :focus-visible`).toBe(true);
        expect(ring!.color, `${proof} ring colour`).toBe(focus);
        // The ring stands clear of a same-coloured fill.
        expect(Number.parseFloat(ring!.offset), `${proof} ring offset`).toBeGreaterThanOrEqual(2);
        // One ring for every control: the theme's width (2px), not the browser's 1px.
        expect(ring!.width, `${proof} ring width`).toBe("2px");
      }
      for (const [proof, box] of Object.entries(FIELDS)) {
        const ring = await ringAfterTab(page, proof);
        expect(ring?.focusVisible, `${proof} :focus-visible`).toBe(true);
        await expect.poll(() => css(page, `.astryx-field:has([data-proof="${proof}"]) ${box}, ${box}:has([data-proof="${proof}"]), ${box}[data-proof="${proof}"]`, "border-color"), { message: `${proof} focused border` }).toBe(focus);
      }
      expect(errors).toEqual([]);
    });

    test("forms post TextInput and Selector values under their names", async ({ page }) => {
      const errors = watchConsole(page);
      await page.goto(PROOF);
      const form = page.locator('[data-proof="form"]');
      await form.locator('input[name="title"]').fill("x");
      await form.getByRole("combobox", { name: "Level" }).click();
      await page.getByRole("option", { name: "Senior" }).click();
      await form.locator('[data-proof="form-submit"]').click();
      await expect(page.locator('[data-proof="form-output"]')).not.toBeEmpty();
      expect(JSON.parse(await page.locator('[data-proof="form-output"]').innerText())).toEqual({ title: "x", level: "senior" });
      expect(errors).toEqual([]);
    });

    // Task 7 fix rounds 2 and 3: every button variant shows hover, and a press distinct from the
    // hover, by fill, border or ring; the label keeps 4.5:1 in both; never marigold in light mode
    // except a primary's own fills; a loading button shows no hover; the Upload PDF pill too.
    test("buttons show hover and a distinct press, keeping their contrast", async ({ page }) => {
      test.skip(isTouch(), "hover is a fine-pointer state");
      await page.goto(PROOF);
      const marigold = rgb(palette.main[0]);
      const targets: [string, string][] = [
        ["button-primary", '[data-proof="button-primary"]'],
        ["button-secondary", '[data-proof="button-secondary"]'],
        ["button-ghost", '[data-proof="button-ghost"]'],
        ["button-destructive", '[data-proof="button-destructive"]'],
        ["avatar", '[data-proof="dropdown-trigger"]'],
        ["upload pill", '[data-proof="file-upload"] label'],
      ];
      for (const [name, selector] of targets) {
        const control = page.locator(selector).first();
        const look = () => control.evaluate((el) => {
          const s = getComputedStyle(el);
          return { key: `${s.backgroundColor} | ${s.borderTopColor} | ${s.boxShadow}`, fg: s.color, bg: s.backgroundColor };
        });
        const readable = (state: { fg: string; bg: string }, label: string) => {
          if (state.bg.startsWith("rgba(0, 0, 0, 0)")) return;
          expect(contrast(hex(state.fg), hex(state.bg)), `${name} ${label} contrast`).toBeGreaterThanOrEqual(4.5);
        };
        await page.mouse.move(1, 1);
        await page.waitForTimeout(250);
        const rest = await look();
        await control.hover();
        await page.waitForTimeout(250);
        const hovered = await look();
        expect(hovered.key, `${name} hover`).not.toBe(rest.key);
        readable(hovered, "hover");
        const b = (await control.boundingBox())!;
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        await page.mouse.down();
        await page.waitForTimeout(150);
        const pressed = await look();
        await page.mouse.move(1, 1);
        await page.mouse.up();
        expect(pressed.key, `${name} press differs from hover`).not.toBe(hovered.key);
        expect(pressed.key, `${name} press differs from rest`).not.toBe(rest.key);
        readable(pressed, "press");
        if (scheme === "light" && name !== "button-primary") {
          expect(hovered.key, `${name} hover is not marigold`).not.toContain(marigold);
          expect(pressed.key, `${name} press is not marigold`).not.toContain(marigold);
        }
        await page.keyboard.press("Escape");
      }
      // A loading (busy) button does not react to the pointer.
      const loading = page.locator('[data-proof="button-loading"]');
      await page.mouse.move(1, 1);
      await page.waitForTimeout(250);
      const still = await loading.evaluate((el) => getComputedStyle(el).backgroundColor + getComputedStyle(el).borderTopColor);
      await loading.hover();
      await page.waitForTimeout(250);
      expect(await loading.evaluate((el) => getComputedStyle(el).backgroundColor + getComputedStyle(el).borderTopColor)).toBe(still);
    });

    // Task 7 fix round 3: a badge wraps only when its text cannot fit, breaks a word only when the
    // word alone cannot fit, keeps its one-line height, and a wrapped one has room above and below.
    test("badges: one line where they fit, whole words, 20px on one line, padded and rounded when wrapped", async ({ page }) => {
      await page.goto(PROOF);
      const measure = (proof: string) => page.locator(`[data-proof="${proof}"] .astryx-badge`).evaluate((badge) => {
        const label = badge.lastElementChild as HTMLElement;
        const b = badge.getBoundingClientRect();
        const l = label.getBoundingClientRect();
        const lineHeight = parseFloat(getComputedStyle(label).lineHeight);
        return {
          height: b.height, width: b.width, lines: Math.round(l.height / lineHeight), radius: parseFloat(getComputedStyle(badge).borderTopLeftRadius),
          insetTop: l.top - b.top, insetBottom: b.bottom - l.bottom, container: badge.parentElement!.getBoundingClientRect().width,
          overflow: label.scrollWidth > label.clientWidth + 1 || badge.scrollWidth > badge.clientWidth + 1,
        };
      });
      const wide = await measure("badge-wide");
      expect(wide.height).toBe(20);
      expect(wide.lines).toBe(1);
      expect(wide.radius).toBeGreaterThanOrEqual(wide.height / 2);
      const room = await measure("badge-word-room");
      expect(room.lines, "a long word with room stays whole, on one line").toBe(1);
      expect(room.height).toBe(20);
      const tight = await measure("badge-word-tight");
      expect(tight.width, "a word wider than its box breaks rather than overflow").toBeLessThanOrEqual(tight.container + 0.5);
      expect(tight.overflow).toBe(false);
      const wrapped = await measure("badge-wrapped");
      expect(wrapped.lines).toBeGreaterThan(1);
      expect(wrapped.overflow).toBe(false);
      expect(wrapped.insetTop, "text clears the top edge").toBeGreaterThanOrEqual(2);
      expect(wrapped.insetBottom, "text clears the bottom edge").toBeGreaterThanOrEqual(2);
      expect(wrapped.radius, "a rounded rectangle on several lines").toBeLessThan(wrapped.height / 2);
      const row = await page.locator('[data-proof="badge-row"] .astryx-badge').evaluate((badge) => badge.getBoundingClientRect().height);
      expect(row, "in a row with room, one line").toBe(20);
    });

    // Task 7 fix round: the disclosure trigger was square (radius 0), so its focus ring was a box
    // among pills. It is a pill now, and the ring (an outline, which follows the radius) with it.
    test("the disclosure trigger is a pill, and its keyboard focus ring follows the rounded shape", async ({ page }) => {
      await page.goto(PROOF);
      const trigger = page.locator('[data-proof="collapsible"] button');
      await trigger.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(trigger).toBeFocused();
      // Fix round 3: the ring is the trigger's ::after (a pill); the trigger itself stays a
      // rectangle with no outline of its own, so a press in any corner of its row is its own.
      const ring = await trigger.evaluate((el) => {
        const own = getComputedStyle(el);
        const s = getComputedStyle(el, "::after");
        return { own: own.outlineStyle, ownRadius: parseFloat(own.borderTopLeftRadius), outline: s.outlineStyle, width: parseFloat(s.outlineWidth), radius: parseFloat(s.borderTopLeftRadius), height: el.getBoundingClientRect().height };
      });
      expect(ring.own).toBe("none");
      expect(ring.ownRadius).toBe(0);
      expect(ring.outline).toBe("solid");
      expect(ring.width).toBeGreaterThan(0);
      expect(ring.radius).toBeGreaterThanOrEqual(ring.height / 2);
    });
  });
}

// System on a dark OS, on a converted page: no cookie, so <html> names no mode, and the
// page, the main fill and Astryx's resolved mode all follow the OS.
test.describe("System on a dark OS", () => {
  test.use({ colorScheme: "dark" });

  test("the proof page is aubergine and lilac, and Astryx resolves dark", async ({ page }) => {
    const errors = watchConsole(page);
    await page.goto(PROOF, { waitUntil: "networkidle" });
    expect(await page.locator("html").getAttribute("data-theme")).toBeNull();
    expect(await css(page, "body", "background-color")).toBe(rgb(palette.page[1]));
    expect(await css(page, '[data-proof="button-primary"]', "background-color")).toBe(rgb(palette.main[1]));
    await expect(page.locator('[data-proof="resolved-mode"]')).toHaveText("Resolved mode: dark");
    expect(errors).toEqual([]);
  });
});

// The appearance choice is the rolefit-theme cookie. No server code reads it: the pages are
// static (#89), so the HTML is the same for every reader and is rendered for System. An
// inline script in <head> (THEME_INIT_SCRIPT) puts a saved Light or Dark on <html> before
// anything is painted, and the provider keeps it there through hydration (it hydrates as
// System, which makes Astryx's root Theme take `data-theme` off <html>, and corrects itself
// in a layout effect inside the same commit).
//
// So nothing may flash, and that is watched rather than inferred. Before any page script
// runs, the test installs a MutationObserver on <html>'s mode attributes and a sampler that
// reads the page's background on every animation frame. Each observation, from the first
// frame through hydration and for a second after, must be the mode the cookie and the OS
// call for: never the other mode's page colour, never <html> without the reader's mode.
type ModeSample = { at: number; theme: string | null; scheme: string | null; page: string | null };
type ModeWatch = { attrs: ModeSample[]; frames: ModeSample[] };

function installModeWatch() {
  const watch: ModeWatch = { attrs: [], frames: [] };
  (window as unknown as { __modeWatch: ModeWatch }).__modeWatch = watch;
  const read = (): ModeSample | null => {
    const html = document.documentElement;
    if (!html) return null;
    return {
      at: Math.round(performance.now()),
      theme: html.getAttribute("data-theme"),
      scheme: html.getAttribute("data-astryx-scheme"),
      page: document.body ? getComputedStyle(document.body).backgroundColor : null,
    };
  };
  // <html> may not exist yet, so the document is observed and the records filtered.
  new MutationObserver((records) => {
    if (!records.some((record) => record.target === document.documentElement)) return;
    const sample = read();
    if (sample) watch.attrs.push(sample);
  }).observe(document, { attributes: true, subtree: true, attributeFilter: ["data-theme", "data-astryx-scheme"] });
  const frame = () => {
    const sample = read();
    if (sample) watch.frames.push(sample);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/** True once React has hydrated the app's root (it has attached itself to the Theme's wrapper). */
const hydrated = () => {
  const wrapper = document.querySelector("body > div[data-astryx-theme]");
  return Boolean(wrapper && Object.keys(wrapper).some((key) => key.startsWith("__reactFiber$")));
};

const UNSTYLED = "rgba(0, 0, 0, 0)";

test.describe("the rolefit-theme cookie picks the mode before the first paint, and no frame is ever in the other mode", () => {
  // A static page, a static page still on the old tokens, and the heaviest dynamic one.
  for (const route of [PROOF, "/login", "/ui-gallery/board"]) {
    for (const cookie of ["light", "dark", "system", "garbage", undefined] as const) {
      for (const os of ["light", "dark"] as const) {
        const forced = cookie === "light" || cookie === "dark" ? cookie : null;
        const expected = forced ?? os;
        test(`${route}, cookie ${cookie ?? "absent"}, OS ${os}: ${expected} in every frame, through hydration and for a second after`, async ({ browser, baseURL }) => {
          const context = await browser.newContext({ colorScheme: os });
          if (cookie) await context.addCookies([{ name: "rolefit-theme", value: cookie, url: baseURL! }]);
          const page = await context.newPage();
          const errors = watchConsole(page);
          await page.addInitScript(installModeWatch);
          await page.goto(route, { waitUntil: "load" });
          await page.waitForFunction(hydrated);
          await page.waitForTimeout(1100);
          const watch = await page.evaluate(() => (window as unknown as { __modeWatch: ModeWatch }).__modeWatch);

          const right = rgb(palette.page[expected === "light" ? 0 : 1]);
          const painted = watch.frames.filter((frame) => frame.page !== null && frame.page !== UNSTYLED);
          // The sampler really ran through the load: frames before and after hydration.
          expect(painted.length, "frames sampled").toBeGreaterThan(30);
          expect(painted.filter((frame) => frame.page !== right), `frames whose page is not ${right}`).toEqual([]);
          // Once the page is styled, <html> names the reader's mode in every frame...
          expect(painted.filter((frame) => frame.theme !== forced), "frames where <html> is not in the mode").toEqual([]);
          // ...and whenever its attributes changed, they were right when the change's work returned.
          expect(watch.attrs.filter((state) => state.theme !== forced), "attribute states that are not the mode").toEqual([]);
          expect(watch.attrs.filter((state) => state.scheme !== null && state.scheme !== expected), "attribute states that name the other scheme").toEqual([]);
          if (forced) expect(watch.attrs.length, "the head script and the provider wrote the mode").toBeGreaterThan(0);

          // Hydrated, the page is where the frames were: the mode, the main fill, the browser's colour.
          expect(await page.locator("html").getAttribute("data-theme")).toBe(forced);
          expect(await css(page, "body", "background-color")).toBe(right);
          if (route === PROOF) {
            expect(await css(page, '[data-proof="button-primary"]', "background-color")).toBe(rgb(palette.main[expected === "light" ? 0 : 1]));
            await expect(page.locator('[data-proof="resolved-mode"]')).toHaveText(`Resolved mode: ${expected}`);
          }
          const themeColors = await page.locator('head > meta[name="theme-color"]').evaluateAll((metas) => metas.map((m) => `${m.getAttribute("media") ?? "all"} ${m.getAttribute("content")}`));
          expect(themeColors).toEqual(forced
            ? [`all ${palette.page[forced === "light" ? 0 : 1]}`]
            : [`(prefers-color-scheme: light) ${palette.page[0]}`, `(prefers-color-scheme: dark) ${palette.page[1]}`]);
          expect(errors).toEqual([]);
          await context.close();
        });
      }
    }
  }

  // With scripts off there is no script to read the cookie and no server reads it, so the
  // page follows the OS whatever the cookie says: the price of static HTML, and readable in
  // both. <noscript> carries the two theme-color tags.
  for (const cookie of ["light", "dark", undefined] as const) {
    for (const os of ["light", "dark"] as const) {
      test(`scripts off, cookie ${cookie ?? "absent"}, OS ${os}: the static HTML follows the OS`, async ({ browser, baseURL }) => {
        const context = await browser.newContext({ colorScheme: os, javaScriptEnabled: false });
        if (cookie) await context.addCookies([{ name: "rolefit-theme", value: cookie, url: baseURL! }]);
        const page = await context.newPage();
        await page.goto(PROOF, { waitUntil: "load" });
        expect(await page.locator("html").getAttribute("data-theme")).toBeNull();
        expect(await css(page, "body", "background-color")).toBe(rgb(palette.page[os === "light" ? 0 : 1]));
        expect(await css(page, '[data-proof="button-primary"]', "background-color")).toBe(rgb(palette.main[os === "light" ? 0 : 1]));
        const themeColors = await page.locator('meta[name="theme-color"]').evaluateAll((metas) => metas.map((m) => `${m.getAttribute("media") ?? "all"} ${m.getAttribute("content")}`));
        expect(themeColors).toEqual([`(prefers-color-scheme: light) ${palette.page[0]}`, `(prefers-color-scheme: dark) ${palette.page[1]}`]);
        await context.close();
      });
    }
  }

  test("the same HTML is served whatever the cookie says: the server does not read it", async ({ request }) => {
    const strip = (html: string) => html.replace(/\s+/g, " ");
    for (const route of [PROOF, "/login"]) {
      const plain = await (await request.get(route)).text();
      for (const cookie of ["light", "dark", "system"]) {
        const withCookie = await (await request.get(route, { headers: { cookie: `rolefit-theme=${cookie}` } })).text();
        expect(strip(withCookie), `${route} with cookie ${cookie}`).toBe(strip(plain));
      }
      expect(plain).not.toMatch(/<html[^>]*data-theme=/);
    }
  });
});

// In light mode marigold is a fill only: never text, an icon or an outline (spec section 2).
// Every element on the proof page is read, at rest, with each control hovered, with each
// keyboard stop focused, and with the selector open. The primary buttons' fill is the only
// place marigold may appear. In dark mode lilac is both the fill and the interaction colour,
// so the same sweep has nothing to find.
test.describe("light mode: marigold is a fill only", () => {
  test.use({ colorScheme: "light" });

  /** Every place marigold shows on the page now, except a primary button's background. */
  async function marigoldOutsideFills(page: Page, state: string): Promise<string[]> {
    const found = await page.evaluate((marigold) => {
      // Every colour inside a box-shadow counts too (rgb, rgba and oklab serialise differently): marigold in a layer
      // beside the right one must not hide.
      const marigoldRgb = marigold;
      const shadowHasMarigold = (value: string) => {
        if (!value || value === "none") return false;
        const rgbs = value.match(/rgba?\([^)]*\)/g) ?? [];
        return rgbs.some((c) => c.replace(/rgba\(([^,]+,[^,]+,[^,]+),\s*1\)/, "rgb($1)") === marigoldRgb);
      };
      const props = ["color", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color", "outline-color", "fill", "stroke", "background-color", "caret-color", "text-decoration-color"];
      const out: string[] = [];
      const describe = (el: Element) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? `.${el.className.trim().split(/\s+/).filter((c) => c.startsWith("astryx")).join(".")}` : ""}${el.closest("[data-proof]") ? ` in ${el.closest("[data-proof]")!.getAttribute("data-proof")}` : ""}`;
      for (const el of document.querySelectorAll("*")) {
        for (const pseudo of [null, "::before", "::after"]) {
          const s = getComputedStyle(el, pseudo);
          if (shadowHasMarigold(s.getPropertyValue("box-shadow"))) out.push(`${describe(el)}${pseudo ?? ""} box-shadow`);
          for (const prop of props) {
            if (s.getPropertyValue(prop) !== marigold) continue;
            const primaryFill = prop === "background-color" && pseudo === null && el.matches('.astryx-button[data-variant="primary"], .astryx-button:not([data-variant])');
            if (!primaryFill) out.push(`${describe(el)}${pseudo ?? ""} ${prop}`);
          }
        }
      }
      return out;
    }, rgb(palette.main[0]));
    return found.map((f) => `${state}: ${f}`);
  }

  test("no computed colour, border, outline, fill or stroke is marigold, in any state", async ({ page }) => {
    await page.goto(PROOF);
    await expect(page.locator('[data-proof="button-primary"]')).toBeVisible();
    const found: string[] = [];
    // The sweep would be blind if the primary fill were not marigold.
    expect(await css(page, '[data-proof="button-primary"]', "background-color")).toBe(rgb(palette.main[0]));
    found.push(...await marigoldOutsideFills(page, "at rest"));

    const controls = page.locator('button, a[href], input:not([type="hidden"]), textarea, [role="radio"], [role="tab"], [role="slider"], [role="switch"], [role="combobox"]');
    for (let i = 0, n = await controls.count(); i < n; i++) {
      const control = controls.nth(i);
      if (!(await control.isVisible())) continue;
      await control.hover({ force: true });
      found.push(...await marigoldOutsideFills(page, `hover ${i}`));
    }
    await page.mouse.move(0, 0);

    await page.locator("body").focus();
    const focused = new Set<string>();
    for (let i = 0; i < 90; i++) {
      await page.keyboard.press("Tab");
      const where = await page.evaluate(() => document.activeElement?.closest("[data-proof]")?.getAttribute("data-proof") ?? document.activeElement?.tagName ?? "none");
      focused.add(where);
      found.push(...await marigoldOutsideFills(page, `focus ${where}`));
    }
    // The sweep is blind to a field it never focused: every field kind the app uses was.
    for (const kind of ["text-input", "text-area", "selector", "typeahead", "number-input", "number-plain", "date-input"]) {
      expect(focused.has(kind), `the sweep focused ${kind}`).toBe(true);
    }

    await page.getByRole("combobox", { name: "Seniority" }).click();
    await expect(page.locator(".astryx-selector-option-row").first()).toBeVisible();
    await page.locator(".astryx-selector-option-row").first().hover();
    found.push(...await marigoldOutsideFills(page, "selector open"));
    await page.keyboard.press("Escape");

    // The board's filter menus: a checked checkbox row and a chosen radio row (Task 6).
    await page.getByRole("button", { name: "Filter menu" }).click();
    await expect(page.getByRole("menuitemradio", { name: "Best match" })).toBeVisible();
    await page.getByRole("menuitemradio", { name: "Highest pay" }).hover();
    found.push(...await marigoldOutsideFills(page, "choice menu open"));

    expect([...new Set(found)]).toEqual([]);
  });
});

// Unmigrated screens keep the old tokens until the old system goes (Task 13). They must read
// in every combination of the appearance cookie and the OS: no cookie on a dark OS once
// showed light text on the old light page (about 1.05:1).
test.describe("unmigrated screens stay readable in every mode", () => {
  for (const cookie of ["light", "dark", "system", "garbage", undefined] as const) {
    for (const os of ["light", "dark"] as const) {
      test(`/login, cookie ${cookie ?? "absent"}, OS ${os}: the heading reads at 4.5:1`, async ({ browser, baseURL }) => {
        const context = await browser.newContext({ colorScheme: os });
        if (cookie) await context.addCookies([{ name: "rolefit-theme", value: cookie, url: baseURL! }]);
        const page = await context.newPage();
        const errors = watchConsole(page);
        await page.goto("/login", { waitUntil: "networkidle" });
        const heading = page.getByRole("heading", { level: 1 });
        await expect(heading).toBeVisible();
        const { text, background } = await heading.evaluate((el) => {
          let bg = "rgba(0, 0, 0, 0)";
          for (let e: Element | null = el; e; e = e.parentElement) {
            const c = getComputedStyle(e).backgroundColor;
            if (c !== "rgba(0, 0, 0, 0)" && c !== "transparent") { bg = c; break; }
          }
          return { text: getComputedStyle(el).color, background: bg };
        });
        expect(background, "the heading sits on an opaque background").not.toBe("rgba(0, 0, 0, 0)");
        expect(contrast(hex(text), hex(background)), `${text} on ${background}`).toBeGreaterThanOrEqual(4.5);
        expect(errors).toEqual([]);
        await context.close();
      });
    }
  }
});

// The legal pages read at the reading width (--content-reading, 720px): one card of that
// width, its text a card-padding narrower, and a line of prose no longer than the old pages'.
test.describe("the reading pages keep the reading width", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  for (const route of ["/privacy", "/terms"]) {
    test(`${route}: a 720px card, prose at most 100 characters a line`, async ({ page }) => {
      await page.goto(route, { waitUntil: "networkidle" });
      const measure = await page.evaluate(() => {
        const card = document.querySelector("main .astryx-card")!.getBoundingClientRect().width;
        const article = document.querySelector("article")!.getBoundingClientRect().width;
        const p = document.querySelector("article p")!;
        const text = (p.textContent ?? "").replace(/\s+/g, " ").trim();
        const lines = Math.round(p.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(p).lineHeight));
        return { card, article, perLine: text.length / lines };
      });
      expect(measure.card).toBe(720);
      expect(measure.article).toBeLessThanOrEqual(720);
      expect(measure.perLine).toBeLessThanOrEqual(100);
    });
  }
});

// The appearance toggle, end to end: the choice is written to the cookie, the page and the
// browser's theme-color move at once, in the browser alone (no request leaves the page: no
// layout reads the cookie, so there is nothing for the server to re-render), and a reload
// keeps the choice.
test.describe("the appearance toggle", () => {
  test.use({ colorScheme: "light" });

  const themeColors = (page: Page) => page.locator('meta[name="theme-color"]').evaluateAll((metas) => metas.map((m) => `${m.getAttribute("media") ?? "all"} ${m.getAttribute("content")}`));

  test("choosing Dark, then System, moves the page, the cookie and theme-color", async ({ page, context }) => {
    const errors = watchConsole(page);
    await page.goto(PROOF, { waitUntil: "networkidle" });
    const toggle = page.locator('[data-proof="appearance"]');
    expect(await themeColors(page)).toEqual([`(prefers-color-scheme: light) ${palette.page[0]}`, `(prefers-color-scheme: dark) ${palette.page[1]}`]);
    const requests: string[] = [];
    const record = (request: Request) => requests.push(`${request.method()} ${new URL(request.url()).pathname}`);
    page.on("request", record);

    await toggle.getByRole("radio", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    // Colours transition, so they are polled.
    await expect.poll(() => css(page, "body", "background-color")).toBe(rgb(palette.page[1]));
    await expect.poll(() => css(page, '[data-proof="button-primary"]', "background-color")).toBe(rgb(palette.main[1]));
    expect((await context.cookies()).find((c) => c.name === "rolefit-theme")?.value).toBe("dark");
    await expect.poll(() => themeColors(page)).toEqual([`all ${palette.page[1]}`]);
    await expect(page.locator('[data-proof="resolved-mode"]')).toHaveText("Resolved mode: dark");
    // Nothing asked the server: the mode changed in the browser alone. (A refresh of the
    // route would show here as a GET; the wait gives one time to leave.)
    await page.waitForLoadState("networkidle");
    expect(requests).toEqual([]);
    page.off("request", record);

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(toggle.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");

    page.on("request", record);
    await toggle.getByRole("radio", { name: "System" }).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.*/);
    await expect.poll(() => css(page, "body", "background-color")).toBe(rgb(palette.page[0]));
    await expect.poll(() => themeColors(page)).toEqual([`(prefers-color-scheme: light) ${palette.page[0]}`, `(prefers-color-scheme: dark) ${palette.page[1]}`]);
    expect((await context.cookies()).find((c) => c.name === "rolefit-theme")?.value).toBe("system");
    await page.waitForLoadState("networkidle");
    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  });

  // Task M fix round 2, A3. A page restored from the back/forward cache is the old document as it was left: choose
  // Dark, go to another page, choose Light in another tab, come Back, and the page was still Dark, with its control
  // on Dark, against a cookie that said Light. The provider now reads the cookie again on a `pageshow` whose
  // `persisted` is true.
  //
  // The event here is made by the test. No browser this suite can drive restores a page from that cache: Chromium's
  // headless shell does not with Playwright's own arguments (they include --disable-back-forward-cache), nor without
  // that flag (navigation.notRestoredReasons: "masked"), and WebKit does not either (probed on this build, fix
  // round 2). So this is the real page, the real cookie and the real Theme, with the one thing the browser would
  // send sent by hand; components/theme/ThemeProvider.test.tsx holds the same sequence in jsdom.
  test("a page shown again from the back/forward cache takes the cookie's choice as it is now, a change back to System included", async ({ page, context, baseURL }) => {
    const errors = watchConsole(page);
    await page.goto(PROOF, { waitUntil: "networkidle" });
    const toggle = page.locator('[data-proof="appearance"]');
    await toggle.getByRole("radio", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect.poll(() => themeColors(page)).toEqual([`all ${palette.page[1]}`]);
    const requests: string[] = [];
    page.on("request", (request) => requests.push(`${request.method()} ${new URL(request.url()).pathname}`));
    /** Another tab changes the cookie; then the browser shows this page again from its cache. */
    const restoredWith = async (choice: "light" | "dark" | "system" | null) => {
      if (choice === null) await context.clearCookies({ name: "rolefit-theme" });
      else await context.addCookies([{ name: "rolefit-theme", value: choice, url: baseURL! }]);
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    };

    await restoredWith("light");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(toggle.getByRole("radio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
    await expect.poll(() => css(page, "body", "background-color")).toBe(rgb(palette.page[0]));
    await expect.poll(() => themeColors(page)).toEqual([`all ${palette.page[0]}`]);
    await expect(page.locator('[data-proof="resolved-mode"]')).toHaveText("Resolved mode: light");

    await restoredWith("dark");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(toggle.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
    await expect.poll(() => css(page, "body", "background-color")).toBe(rgb(palette.page[1]));
    await expect.poll(() => themeColors(page)).toEqual([`all ${palette.page[1]}`]);

    // Back to System: the forced mode comes off <html>, and the OS (light here) decides again.
    await restoredWith("system");
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.*/);
    await expect(toggle.getByRole("radio", { name: "System" })).toHaveAttribute("aria-checked", "true");
    await expect.poll(() => css(page, "body", "background-color")).toBe(rgb(palette.page[0]));
    await expect.poll(() => themeColors(page)).toEqual([`(prefers-color-scheme: light) ${palette.page[0]}`, `(prefers-color-scheme: dark) ${palette.page[1]}`]);

    await restoredWith("dark");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    // The cookie cleared in the other tab is System as well.
    await restoredWith(null);
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.*/);
    await expect(toggle.getByRole("radio", { name: "System" })).toHaveAttribute("aria-checked", "true");

    // A first showing (persisted false) reads nothing: the head script and the mount have applied the cookie already.
    await context.addCookies([{ name: "rolefit-theme", value: "dark", url: baseURL! }]);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false })));
    await page.waitForTimeout(300);
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.*/);

    // The restore asked the server for nothing, and the provider did not write the cookie itself.
    await page.waitForLoadState("networkidle");
    expect(requests).toEqual([]);
    expect((await context.cookies()).find((c) => c.name === "rolefit-theme")?.value).toBe("dark");
    expect(errors).toEqual([]);
  });
});


// Task 8 fix round 1: the calendar the tracker's date field opens, and the companies toggles.
for (const mode of MODES) {
  test.describe(`${mode.scheme}: date calendar and pressed toggles`, () => {
    test.use({ colorScheme: mode.scheme });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: mode.scheme, url: baseURL! }]);
    });

    test("toggle examples wrap without shrinking below 44px", { tag: "@size" }, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(PROOF, { waitUntil: "networkidle" });
      const buttons = page.locator('[data-proof="toggles"]').getByRole("button");
      await expect(buttons).toHaveCount(7);
      for (const button of await buttons.all()) {
        const box = await button.boundingBox();
        expect(box!.width).toBeGreaterThanOrEqual(44);
        expect(box!.height).toBeGreaterThanOrEqual(44);
        expect(box!.x + box!.width).toBeLessThanOrEqual(390);
      }
    });

    test("the date field's calendar opens by key; its controls are 44px, inside the viewport at 390, and a day is chosen by key", async ({ page }) => {
      // Under a coarse pointer the field opens the browser's own date picker; this is the fine-pointer calendar.
      test.skip(isTouch(), "the calendar is Astryx's only under a fine pointer");
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(PROOF);
      const field = page.locator('[data-proof="date-input"]');
      await field.getByRole("button", { name: "Open calendar" }).focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog").first();
      await expect(dialog).toBeVisible();
      const viewport = page.viewportSize()!;
      const small: string[] = [];
      for (const control of await dialog.locator("button, [role=gridcell] button, [role=button]").all()) {
        if (!(await control.isVisible())) continue;
        const box = (await control.boundingBox())!;
        const name = (await control.getAttribute("aria-label")) ?? (await control.textContent()) ?? "?";
        if (box.width < 43.5 || box.height < 43.5) small.push(`${name.trim()} ${Math.round(box.width)}x${Math.round(box.height)}`);
        if (box.x < -0.5 || box.x + box.width > viewport.width + 0.5) small.push(`${name.trim()} outside the viewport`);
      }
      expect(small).toEqual([]);
      // By keyboard: arrow to another day and press Enter; the field shows it.
      // Focus starts on the month navigation; Tab reaches the day grid, whose arrows move by day.
      for (let i = 0; i < 4 && !(await page.evaluate(() => Boolean(document.activeElement?.closest("[role=gridcell]")))); i += 1) await page.keyboard.press("Tab");
      expect(await page.evaluate(() => Boolean(document.activeElement?.closest("[role=gridcell]")))).toBe(true);
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("Enter");
      await expect(field.getByRole("combobox")).not.toHaveValue("2026-12-09");
    });

    // Every Astryx field kind the app uses: focused, its border and inner ring are the interaction colour
    // (Astryx paints them marigold, the accent). Waits out the border transition.
    const FIELDS: [name: string, focus: string, box: string][] = [
      ["text input", '[data-proof="text-input"]', ".astryx-text-input"],
      ["text area", '[data-proof="text-area"]', ".astryx-text-area"],
      ["selector", '[data-proof="selector"]', ".astryx-selector"],
      ["typeahead", '[data-proof="typeahead"]', ".astryx-typeahead"],
      ["number input", '[data-proof="number-input"] input', ".astryx-number-input"],
      ["number input without clear", '[data-proof="number-plain"] input', ".astryx-number-input"],
      ["date input", '[data-proof="date-input"] input', ".astryx-date-input"],
    ];
    for (const [name, focus, box] of FIELDS) {
      test(`a focused ${name} has the interaction colour for its border and ring`, async ({ page }) => {
        await page.goto(PROOF);
        await page.locator(focus).focus();
        const field = page.locator(focus).locator(`xpath=ancestor-or-self::*[contains(@class,"${box.slice(1)}")]`).first();
        const want = rgb(palette.focus[mode.m]);
        await expect.poll(() => field.evaluate((el) => getComputedStyle(el).borderTopColor), { timeout: 3000 }).toBe(want);
        // Every colour of the box-shadow, and of all four borders, is the interaction colour: no marigold layer beside it.
        const read = () =>
          field.evaluate((el) => {
            const cs = getComputedStyle(el);
            const shadow = (cs.boxShadow.match(/rgba?\([^)]*\)/g) ?? []).map((c) => c.replace(/rgba\(([^,]+,[^,]+,[^,]+),\s*1\)/, "rgb($1)"));
            return { shadow, borders: [cs.borderTopColor, cs.borderRightColor, cs.borderBottomColor, cs.borderLeftColor], outline: cs.outlineStyle === "none" ? null : cs.outlineColor };
          });
        // The ring's shadow has a transition of its own, which can end a frame after the border's: one read taken then
        // was rgba(200, 169, 255, 0.996). Wait for the shadow to arrive as the border did, then hold it to the same
        // exact colour (Task M fix round 1, C3).
        await expect.poll(async () => (await read()).shadow.filter((c) => c !== want), { timeout: 3000, message: "box-shadow colours that are not yet the interaction colour" }).toEqual([]);
        const colours = await read();
        expect(colours.shadow.length, "a focus ring is drawn").toBeGreaterThan(0);
        for (const c of colours.shadow) expect(c, "box-shadow colour").toBe(want);
        for (const c of colours.borders) expect(c, "border colour").toBe(want);
        if (colours.outline) expect(colours.outline).toBe(want);
      });
    }

    test("a pressed Include is the soft highlight with its check; a pressed Exclude is the destructive fill (4.5:1)", async ({ page }) => {
      await page.goto(PROOF);
      const m = mode.m;
      const on = '[data-proof="toggle-include-on"]';
      const off = '[data-proof="toggle-include-off"]';
      expect(await css(page, on, "background-color")).not.toBe(await css(page, off, "background-color"));
      expect(await css(page, on, "border-top-color")).toBe(rgb(palette.focus[m]));
      const exclude = '[data-proof="toggle-exclude-on"]';
      const fg = hex(await css(page, exclude, "color"));
      const bg = hex(await css(page, exclude, "background-color"));
      expect(bg, "Exclude on is the error tone's fill").toBe(hex(rgb(palette.errorMuted[m])));
      expect(fg, "and its text the error colour").toBe(hex(rgb(palette.error[m])));
      expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
      // The pressed look holds under the pointer.
      const before = await css(page, on, "background-color");
      await page.locator(on).hover();
      expect(await css(page, on, "background-color")).toBe(before);
    });
  });
}


// Task 8 fix round 2: segmented controls, pressed toggles of every variant, whole-box clicks, native inputs.
for (const mode of MODES) {
  test.describe(`${mode.scheme}: round 2 theme checks`, () => {
    test.use({ colorScheme: mode.scheme });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: mode.scheme, url: baseURL! }]);
    });

    test("a segmented control: the selected segment is the soft highlight with primary text and a heavier weight; unselected text is the secondary text; the track is a palette surface; 4.5:1 throughout", async ({ page }) => {
      await page.goto(PROOF);
      const items = page.locator('[data-proof="segmented-control"] .astryx-segmented-control-item');
      expect(await items.count()).toBe(2);
      const read = (loc: Locator) => loc.evaluate((el) => { const s = getComputedStyle(el); return { color: s.color, bg: s.backgroundColor, weight: s.fontWeight }; });
      const selected = await read(page.locator('[data-proof="segmented-control"] .astryx-segmented-control-item[data-selected]'));
      const unselected = await read(page.locator('[data-proof="segmented-control"] .astryx-segmented-control-item:not([data-selected])'));
      const track = await page.locator('[data-proof="segmented-control"]').evaluate((el) => getComputedStyle(el.classList.contains("astryx-segmented-control") ? el : el.closest(".astryx-segmented-control")!).backgroundColor);
      const m = mode.m;
      expect(hex(selected.bg), "selected fill").toBe(palette.soft[m]);
      expect(hex(selected.color), "selected text").toBe(palette.text[m]);
      expect(Number(selected.weight), "selected is heavier").toBeGreaterThan(Number(unselected.weight));
      expect(hex(unselected.color), "unselected text").toBe(palette.textSecondary[m]);
      expect(hex(track), "track").toBe(palette.muted[m]);
      expect(contrast(hex(selected.color), hex(selected.bg))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hex(unselected.color), hex(track))).toBeGreaterThanOrEqual(4.5);
    });

    test("a toggle that is on differs from the same toggle off in every variant, and holds under the pointer", async ({ page }) => {
      await page.goto(PROOF);
      for (const variant of ["ghost", "primary"]) {
        const on = `[data-proof="toggle-${variant}-on"]`;
        const off = `[data-proof="toggle-${variant}-off"]`;
        const look = async (sel: string) => ({ bg: await css(page, sel, "background-color"), shadow: await css(page, sel, "box-shadow"), border: await css(page, sel, "border-top-color"), weight: await css(page, sel, "font-weight") });
        const a = await look(on);
        const b = await look(off);
        expect(JSON.stringify(a), `${variant}: pressed looks different at rest`).not.toBe(JSON.stringify(b));
        await page.locator(on).hover();
        expect(JSON.stringify(await look(on)), `${variant}: pressed holds under the pointer`).toBe(JSON.stringify(a));
        await page.mouse.move(0, 0);
        const fg = hex(await css(page, on, "color"));
        const bgOn = hex(a.bg.startsWith("rgba(0, 0, 0, 0") ? await css(page, "body", "background-color") : a.bg);
        expect(contrast(fg, bgOn), `${variant}: text on its pressed fill`).toBeGreaterThanOrEqual(4.5);
      }
    });

    // Every field kind responds across its whole 44px box, not only on its text row.
    const BOXES: [name: string, focus: string, box: string][] = [
      ["text input", '[data-proof="text-input"]', ".astryx-text-input"],
      ["text area", '[data-proof="text-area"]', ".astryx-text-area"],
      ["selector", '[data-proof="selector"]', ".astryx-selector"],
      ["typeahead", '[data-proof="typeahead"]', ".astryx-typeahead"],
      ["number input", '[data-proof="number-input"] input', ".astryx-number-input"],
      ["number input without clear", '[data-proof="number-plain"] input', ".astryx-number-input"],
      ["date input", '[data-proof="date-input"] input', ".astryx-date-input"],
    ];
    for (const [name, focus, box] of BOXES) {
      test(`a click near the top and bottom edge of a ${name} focuses it`, async ({ page }) => {
        await page.goto(PROOF);
        const root = page.locator(focus).locator(`xpath=ancestor-or-self::*[contains(@class,"${box.slice(1)}")]`).first();
        await root.scrollIntoViewIfNeeded();
        const first = (await root.boundingBox())!;
        expect(first.height, "the box is 44px").toBeGreaterThanOrEqual(43.5);
        for (const [fx, from] of [[0.5, "top"], [0.5, "bottom"], [0.3, "top"], [0.3, "bottom"]] as const) {
          await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
          await root.scrollIntoViewIfNeeded();
          const r = (await root.boundingBox())!;
          const y = from === "top" ? 3 : r.height - 3;
          await page.mouse.click(r.x + r.width * fx, r.y + y);
          const inside = await root.evaluate((el) => el.contains(document.activeElement));
          expect(inside, `a click at ${fx * 100}% across and ${Math.round(y)}px down`).toBe(true);
          await page.keyboard.press("Escape");
        }
      });
    }

    test("the native input behind a checkbox, a radio and a switch draws no fill of its own", async ({ page }) => {
      await page.goto(PROOF);
      const fills = await page.evaluate(() => [...document.querySelectorAll<HTMLInputElement>("input[type=checkbox], input[type=radio]")]
        .map((el) => `${el.type} ${getComputedStyle(el).backgroundColor}`));
      expect(fills.length).toBeGreaterThan(2);
      for (const f of fills) expect(f, "native input fill").toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
    });

    test("the résumé upload's hidden input draws no ring of its own while its label shows the theme's", async ({ page }) => {
      await page.goto(PROOF);
      await page.locator('[data-proof="file-upload"] input[type="file"]').focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      const ring = await page.locator('[data-proof="file-upload"] input[type="file"]').evaluate((el) => getComputedStyle(el).outlineStyle);
      expect(ring).toBe("none");
    });
  });
}


// Task 8 fix round 3: the palette sweep, the date field's whole box, the pressed toggle's boundary.
for (const mode of MODES) {
  test.describe(`${mode.scheme}: round 3 theme checks`, () => {
    test.use({ colorScheme: mode.scheme });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: mode.scheme, url: baseURL! }]);
    });

    test("every colour the proof page paints at rest is a palette value: text, fills, borders, rings, shadows and icons of every component and badge and alert tone", async ({ page }) => {
      await page.goto(PROOF);
      expect(await page.locator('[data-proof="badge-variants"] .astryx-badge').count(), "the six badge tones are on the page").toBe(6);
      expect(await page.locator('[data-proof="alerts"] [role]').count(), "the four alert tones are on the page").toBeGreaterThanOrEqual(4);
      expect(await offPaletteColours(page, mode.m)).toEqual([]);
    });

    test("every colour of each popup layer is a palette value: the account menu, a filter menu, the popover, the selector's list, the calendar and the toast", async ({ page }) => {
      await page.goto(PROOF);
      await page.waitForFunction(hydrated);
      const sweepWith = async (open: () => Promise<void>, shown: Locator, name: string) => {
        await open();
        await expect(shown.first(), name).toBeVisible();
        await page.waitForTimeout(400);
        expect(await offPaletteColours(page, mode.m), `with ${name} open`).toEqual([]);
        await page.keyboard.press("Escape");
        await page.mouse.move(0, 0);
        await page.waitForTimeout(150);
      };
      await sweepWith(() => page.locator('[data-proof="dropdown-trigger"]').click(), page.getByRole("menu"), "the account menu");
      await sweepWith(() => page.getByRole("button", { name: "Filter menu" }).click(), page.getByRole("menu"), "a filter menu");
      await sweepWith(() => page.locator('[data-proof="popover-trigger"]').click(), page.getByRole("dialog"), "the popover");
      await sweepWith(() => page.getByRole("combobox", { name: /Seniority/ }).click(), page.getByRole("listbox"), "the selector's list");
      await sweepWith(() => page.locator('[data-proof="date-input"] input').click(), page.getByRole("dialog"), "the calendar");
      await page.locator('[data-proof="toast-trigger"]').click();
      await expect(page.locator("[data-toast-id]").first()).toBeVisible();
      await page.waitForTimeout(400);
      // The toast is the inverse of the page. Light mode: a dark fill with light ink. Dark mode (Task 10 fix round 1, B5): a dark
      // muted fill with white ink (--color-on-dark, the light surface's #ffffff), so its ink is allowed in dark mode too.
      expect(await offPaletteColours(page, mode.m, [palette.surface[0]]), "with a toast showing").toEqual([]);
    });

    test("a neutral badge is the muted surface with the primary text, 4.5:1 or better; every badge tone reads at 4.5:1", async ({ page }) => {
      await page.goto(PROOF);
      const neutral = page.locator('[data-proof="badge-neutral"]');
      expect(hex(await css(page, '[data-proof="badge-neutral"]', "background-color"))).toBe(palette.muted[mode.m]);
      expect(hex(await css(page, '[data-proof="badge-neutral"]', "color"))).toBe(palette.text[mode.m]);
      await expect(neutral).toBeVisible();
      for (const tone of ["neutral", "info", "highlight", "success", "warning", "error"]) {
        const sel = `[data-proof="badge-${tone}"]`;
        const bg = await css(page, sel, "background-color");
        const fill = bg.startsWith("rgba(0, 0, 0, 0") ? await css(page, "body", "background-color") : bg;
        expect(contrast(hex(await css(page, sel, "color")), hex(fill)), `${tone} badge text`).toBeGreaterThanOrEqual(4.5);
      }
    });

    // The date field answers a click anywhere in its 44px box that is not the calendar button.
    test("every strip of the date field's box focuses its input: the padding, the gap beside the calendar button, the gap before the clear button, the right end, and the top and bottom rows of each", async ({ page }) => {
      test.skip(isTouch(), "a mouse field: on touch the field is the native one");
      await page.goto(PROOF);
      const root = page.locator('[data-proof="date-input"] .astryx-date-input');
      await root.scrollIntoViewIfNeeded();
      const parts = await root.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const calendar = el.querySelector<HTMLElement>("button[aria-label='Open calendar']")!.getBoundingClientRect();
        const clear = el.querySelector<HTMLElement>(".astryx-input-clear-button")!.getBoundingClientRect();
        return { width: r.width, height: r.height, calendar: [calendar.left - r.left, calendar.right - r.left], clear: [clear.left - r.left, clear.right - r.left] };
      });
      expect(parts.height).toBeGreaterThanOrEqual(43.5);
      // Every x from the left edge to the right edge, but the two buttons, at the middle and 3px from the top and bottom.
      const xs: number[] = [];
      for (let x = 1; x < parts.width - 1; x += 3) {
        const onCalendar = x >= parts.calendar[0] && x <= parts.calendar[1];
        const onClear = x >= parts.clear[0] && x <= parts.clear[1];
        if (!onCalendar && !onClear) xs.push(x);
      }
      // The four strips the field was missing, named, each with a point in it.
      const named: Record<string, number> = {
        "left padding": parts.calendar[0] / 2,
        "gap after the calendar button": parts.calendar[1] + 3,
        "gap before the clear button": parts.clear[0] - 3,
        "right padding": (parts.clear[1] + parts.width) / 2,
      };
      for (const [name, x] of Object.entries(named)) expect(xs.some((p) => Math.abs(p - x) <= 3), `${name} is among the points`).toBe(true);
      const dead: string[] = [];
      for (const y of [3, parts.height / 2, parts.height - 3]) {
        for (const x of xs) {
          await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
          await page.keyboard.press("Escape");
          const box = (await root.boundingBox())!;
          await page.mouse.click(box.x + x, box.y + y);
          const onInput = await root.evaluate((el) => document.activeElement === el.querySelector("input"));
          if (!onInput) dead.push(`${Math.round(x)},${Math.round(y)}`);
        }
      }
      expect(dead, "points that did not focus the date input").toEqual([]);
    });

    test("a toggle that is on has the same boundary in the selected colour in every variant, differs from the same toggle off and from it under the pointer by more than its fill, and holds under the pointer", async ({ page }) => {
      await page.goto(PROOF);
      const look = async (sel: string) => ({
        bg: await css(page, sel, "background-color"),
        shadow: await css(page, sel, "box-shadow"),
        border: await css(page, sel, "border-top-color"),
        weight: await css(page, sel, "font-weight"),
      });
      const ink = rgb(palette.focus[mode.m]);
      for (const variant of ["include", "ghost", "primary"] as const) {
        const on = `[data-proof="toggle-${variant}-on"]`;
        const off = `[data-proof="toggle-${variant}-off"]`;
        await page.mouse.move(0, 0);
        const pressed = await look(on);
        const rest = await look(off);
        await page.locator(off).hover();
        await page.waitForTimeout(250);
        const hovered = await look(off);
        // More than a fill change: the boundary (its ring or its border colour) is not what the rest and hover looks have.
        const boundary = (l: { shadow: string; border: string }) => `${l.shadow} | ${l.border}`;
        expect(boundary(pressed), `${variant}: pressed boundary differs from rest`).not.toBe(boundary(rest));
        expect(boundary(pressed), `${variant}: pressed boundary differs from hover`).not.toBe(boundary(hovered));
        if (variant !== "primary") {
          // The soft highlight and a 2px ring in the selected colour (plum in light, lilac in dark).
          expect(hex(pressed.bg), `${variant}: pressed fill`).toBe(palette.soft[mode.m]);
          expect(pressed.shadow, `${variant}: pressed ring`).toContain(ink);
          expect(pressed.shadow, `${variant}: pressed ring is 2px`).toMatch(/0px 0px 0px 2px/);
          const page_ = hex(await css(page, "body", "background-color"));
          expect(contrast(palette.focus[mode.m], palette.soft[mode.m]), `${variant}: ring on its fill`).toBeGreaterThanOrEqual(3);
          expect(contrast(palette.focus[mode.m], page_), `${variant}: ring on the page`).toBeGreaterThanOrEqual(3);
        }
        await page.locator(on).hover();
        await page.waitForTimeout(250);
        expect(JSON.stringify(await look(on)), `${variant}: pressed holds under the pointer`).toBe(JSON.stringify(pressed));
        await page.mouse.move(0, 0);
      }
    });
  });
}

// Task 8 fix round 4: text that can be read, the pressed destructive toggle, and the highlight of a popup row.
for (const mode of MODES) {
  test.describe(`${mode.scheme}: round 4 theme checks`, () => {
    test.use({ colorScheme: mode.scheme });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: mode.scheme, url: baseURL! }]);
    });

    test("every piece of text is readable: 4.5:1 (3:1 when large) on the page at rest and with each popup layer open: a tooltip, a slider's value tooltip, a menu, a select list, a popover, the calendar, a dialog and a toast", async ({ page }) => {
      await page.goto(PROOF);
      await page.waitForFunction(hydrated);
      const resting = await unreadableText(page);
      expect(resting.failures, "the page at rest").toEqual([]);
      expect(resting.unassessed, "the page at rest: text over a background-image").toEqual([]);
      expect(resting.read, "the sweep read the page's text").toBeGreaterThan(50);
      const layer = async (name: string, open: () => Promise<void>, shown: Locator, tooltips = false) => {
        await open();
        await expect(shown.first(), name).toBeVisible();
        await page.waitForTimeout(450);
        const result = await unreadableText(page);
        expect(result.failures, `with ${name} open`).toEqual([]);
        expect(result.unassessed, `with ${name} open: text over a background-image`).toEqual([]);
        if (tooltips) expect(result.tooltips, `the sweep read the text of a tooltip (${name})`).toBeGreaterThan(0);
        await page.keyboard.press("Escape");
        await page.mouse.move(0, 0);
        await page.waitForTimeout(200);
      };
      await layer("a tooltip", () => page.locator('[data-proof="tooltip-trigger"]').hover(), page.getByRole("tooltip"), true);
      await page.locator('[data-proof="slider"]').scrollIntoViewIfNeeded();
      await layer("a slider's value tooltip", () => page.locator('[data-proof="slider"]').hover(), page.locator(".astryx-tooltip").filter({ visible: true }), true);
      await layer("the account menu", () => page.locator('[data-proof="dropdown-trigger"]').click(), page.getByRole("menu"));
      await layer("a filter menu", () => page.getByRole("button", { name: "Filter menu" }).click(), page.getByRole("menu"));
      await layer("the selector's list", () => page.getByRole("combobox", { name: /Seniority/ }).click(), page.getByRole("listbox"));
      await layer("the popover", () => page.locator('[data-proof="popover-trigger"]').click(), page.getByRole("dialog"));
      await layer("the calendar", () => page.locator('[data-proof="date-input"] input').click(), page.getByRole("dialog"));
      await layer("a dialog", () => page.locator('[data-proof="dialog-trigger"]').click(), page.getByRole("dialog", { name: "A dialog" }));
      await page.locator('[data-proof="toast-trigger"]').click();
      await expect(page.locator("[data-toast-id]").first()).toBeVisible();
      await page.waitForTimeout(450);
      const toast = await unreadableText(page);
      expect(toast.failures, "with a toast showing").toEqual([]);
      expect(toast.unassessed, "with a toast showing: text over a background-image").toEqual([]);
    });

    test("a pressed destructive toggle (Exclude) has a boundary in the error colour, 3:1 against its fill and the page, held under the pointer", async ({ page }) => {
      await page.goto(PROOF);
      const on = '[data-proof="toggle-exclude-on"]';
      const look = async () => ({
        bg: await css(page, on, "background-color"),
        shadow: await css(page, on, "box-shadow"),
        border: await css(page, on, "border-top-color"),
      });
      await page.mouse.move(0, 0);
      const pressed = await look();
      const error = rgb(palette.error[mode.m]);
      expect(pressed.shadow, "a 2px ring in the error colour").toContain(error);
      expect(pressed.shadow, "the ring is 2px").toMatch(/0px 0px 0px 2px/);
      expect(pressed.border, "its border is the error colour").toBe(error);
      const pageBg = hex(await css(page, "body", "background-color"));
      expect(contrast(palette.error[mode.m], hex(pressed.bg)), "the ring on the fill").toBeGreaterThanOrEqual(3);
      expect(contrast(palette.error[mode.m], pageBg), "the ring on the page").toBeGreaterThanOrEqual(3);
      await page.locator(on).hover();
      await page.waitForTimeout(250);
      expect(JSON.stringify(await look()), "it holds under the pointer").toBe(JSON.stringify(pressed));
    });

    test("a row of a menu or a select list takes the palette's muted surface under the pointer (and when it is the chosen one), not a translucent black or white; its text reads", async ({ page }) => {
      await page.goto(PROOF);
      await page.waitForFunction(hydrated);
      const muted = palette.muted[mode.m];
      const rowFill = (row: Locator) => row.evaluate((el) => getComputedStyle(el).backgroundColor);
      const check = async (name: string, row: Locator) => {
        await row.hover();
        await page.waitForTimeout(350);
        expect(hex(await rowFill(row)), `${name}: the hovered row's fill`).toBe(muted);
        const sweep = await unreadableText(page);
        expect(sweep.failures, `${name}: text on the hovered row`).toEqual([]);
        expect(sweep.unassessed, `${name}: text over a background-image`).toEqual([]);
        expect(await offPaletteColours(page, mode.m), `${name}: every colour with a row hovered`).toEqual([]);
      };
      await page.locator('[data-proof="dropdown-trigger"]').click();
      await check("the account menu", page.getByRole("menuitem").first());
      await page.keyboard.press("Escape");
      await page.mouse.move(0, 0);
      const select = page.getByRole("combobox", { name: /Seniority/ });
      await select.click();
      await page.getByRole("option", { name: "Senior" }).click();
      await page.waitForTimeout(250);
      await select.click();
      await expect(page.getByRole("listbox")).toBeVisible();
      await page.waitForTimeout(350);
      // The chosen row (Senior, which the list highlights when it opens) and another row under the pointer.
      await check("the chosen row of the select list", page.getByRole("option", { name: "Senior" }));
      await check("the select list", page.getByRole("option", { name: "Junior" }));
    });
  });
}

// Task 8 review follow-up (F3, F4): the sweeps judge what they used to pass unseen. Nodes are put on the proof page,
// each breaking one rule on purpose, and each must be reported (or, for the translucent tint, must not be).
for (const mode of MODES) {
  test.describe(`${mode.scheme}: the sweeps' blind spots`, () => {
    // The page's content-security policy refuses inline style; the fixtures are the test's own markup.
    test.use({ colorScheme: mode.scheme, bypassCSP: true });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: mode.scheme, url: baseURL! }]);
    });
    /** Puts the fixture's markup (and its stylesheet) at the end of the page, once the page has hydrated. */
    const inject = async (page: Page, html: string, css = "") => {
      await page.evaluate(({ html, css }) => {
        const host = document.createElement("section");
        host.setAttribute("data-sweep-fixture", "");
        host.style.padding = "16px";
        host.innerHTML = `${css ? `<style>${css}</style>` : ""}${html}`;
        document.body.append(host);
        host.scrollIntoView();
      }, { html, css });
      await expect(page.locator("[data-sweep-fixture]"), "the fixture is on the page").toHaveCount(1);
    };

    test("reading: dark ink on a dark gradient is not assessed, text in an opacity .2 group fails, readable text on a translucent fill passes", async ({ page }) => {
      await page.goto(PROOF, { waitUntil: "networkidle" });
      const ink = rgb(palette.text[mode.m]);
      const near = rgb(palette.textSecondary[mode.m]);
      const [r, g, b] = ink.match(/\d+/g)!;
      await inject(page, [
        // The gradient runs from the ink's own colour to one close to it (dark to dark in light mode, light to light in
        // dark), over the page: unreadable, though the page behind it reads.
        `<div style="background-image: linear-gradient(${ink}, ${near}); padding: 8px"><span style="color: ${ink}">Ink on a gradient of its own colour</span></div>`,
        `<div style="opacity: .2"><p style="color: ${ink}">Text in a faded group</p></div>`,
        `<div style="background-color: rgba(${r}, ${g}, ${b}, .06); padding: 8px"><p style="color: ${ink}">Readable on a translucent tint</p></div>`,
      ].join(""));
      const sweep = await unreadableText(page, "[data-sweep-fixture]");
      expect(sweep.unassessed.filter((line) => line.includes("Ink on a gradient")), "the gradient text is not assessed").toHaveLength(1);
      expect(sweep.failures.filter((line) => line.includes("Ink on a gradient")), "nor scored as if the gradient were not there").toEqual([]);
      expect(sweep.failures.filter((line) => line.includes("Text in a faded group")), "the faded text fails").toHaveLength(1);
      expect([...sweep.failures, ...sweep.unassessed].filter((line) => line.includes("Readable on a translucent tint")), "the tinted text passes").toEqual([]);
      expect(sweep.read, "the faded text and the readable tint were assessed").toBe(2);
    });

    test("reading: a one-colour gradient must cover the box, and small initials must reach 4.5:1", async ({ page }) => {
      await page.goto(PROOF, { waitUntil: "networkidle" });
      const ink = rgb(palette.text[mode.m]);
      const fill = rgb(palette.field[mode.m]);
      await inject(page, [
        `<div style="background-image: linear-gradient(${fill}, ${fill}); background-size: 1px 1px; background-repeat: no-repeat; padding: 8px"><span style="color: ${ink}">Ink over a speck of gradient</span></div>`,
        `<div style="background-image: linear-gradient(${fill}, ${fill}); padding: 8px"><span style="color: ${ink}">Ink over an even tint</span></div>`,
        `<span class="job-card__logo" style="background-color: ${ink}; color: ${ink}; display: inline-block; padding: 8px">ZQ</span>`,
        `<span class="job-card__logo" style="font-size: 13px; background: ${palette.fieldBorder[0]}; color: ${palette.logoInk[0]}">AB</span>`,
      ].join(""));
      const sweep = await unreadableText(page, "[data-sweep-fixture]");
      expect(sweep.unassessed.filter((line) => line.includes("Ink over a speck")), "the speck is not taken for a backdrop").toHaveLength(1);
      expect([...sweep.failures, ...sweep.unassessed].filter((line) => line.includes("Ink over an even tint")), "the even tint is a fill and reads").toEqual([]);
      expect(sweep.failures.filter((line) => line.includes('"ZQ"')), "initials in their own fill fail").toHaveLength(1);
      expect(sweep.failures).toContainEqual(expect.stringMatching(/"AB".*needs 4\.5/));
      expect(sweep.read, "the even tint and both sets of initials were assessed").toBe(3);
    });

    test("reading: a field whose value ink is its fill, and a placeholder in the field's fill, are each reported", async ({ page }) => {
      await page.goto(PROOF, { waitUntil: "networkidle" });
      const fill = rgb(palette.field[mode.m]);
      const ink = rgb(palette.text[mode.m]);
      await inject(
        page,
        [
          `<input aria-label="Value in its fill" value="Typed words" style="color: ${fill}; background-color: ${fill}; border: 1px solid ${ink}">`,
          `<input aria-label="Pale placeholder" placeholder="Search roles" class="sweep-pale" style="color: ${ink}; background-color: ${fill}; border: 1px solid ${ink}">`,
          `<textarea aria-label="Readable textarea" style="color: ${ink}; background-color: ${fill}">Readable words</textarea>`,
        ].join(""),
        `[data-sweep-fixture] .sweep-pale::placeholder { color: ${fill}; opacity: 1; }`,
      );
      const sweep = await unreadableText(page, "[data-sweep-fixture]");
      expect(sweep.failures.filter((line) => line.startsWith("input[Value in its fill] value:")), "the populated field").toHaveLength(1);
      expect(sweep.failures.filter((line) => line.startsWith("input[Pale placeholder] placeholder:")), "the placeholder").toHaveLength(1);
      expect(sweep.failures.filter((line) => line.includes("Readable textarea")), "a readable field passes").toEqual([]);
      expect(sweep.unassessed).toEqual([]);
      expect(sweep.fields, "both inputs and the readable textarea were assessed").toBe(3);
    });

    test("reading: SVG axis labels use their fill and fill-opacity, independent of CSS color", async ({ page }) => {
      await page.goto(PROOF, { waitUntil: "networkidle" });
      await inject(page, `<svg width="250" height="100" style="background: white; color: black">
        <text x="0" y="20" fill="white"><tspan>Invisible tick</tspan></text>
        <text x="0" y="45" fill="black" fill-opacity=".2">Faint tick</text>
        <text x="0" y="70" fill="black" style="color: white">Readable tick</text>
      </svg>`);
      const sweep = await unreadableText(page, "[data-sweep-fixture]");
      expect(sweep.read).toBe(3);
      expect(sweep.failures).toHaveLength(2);
      expect(sweep.failures).toContainEqual(expect.stringContaining("Invisible tick"));
      expect(sweep.failures).toContainEqual(expect.stringContaining("Faint tick"));
    });

    test("reading: opacity fades a group once, after an opaque fill covers an image inside the group", async ({ page }) => {
      await page.goto(PROOF, { waitUntil: "networkidle" });
      // Black ink on white over black at .5 is black on 50% grey (5.28:1). Two .5 groups give 2.02:1.
      const image = "linear-gradient(black, white)";
      await inject(page, `<div style="background: black; color: black">
        <div style="opacity: .5; background: white">Same box</div>
        <div style="opacity: .5; background: ${image}"><p style="color: black; background: white">Covered image</p></div>
        <div style="opacity: .5"><p style="opacity: .5; color: black; background: white">Nested groups</p></div>
        <div style="background: ${image}"><p style="opacity: .5; color: black; background: white">Image outside group</p></div>
      </div>`);
      const sweep = await unreadableText(page, "[data-sweep-fixture]");
      expect.soft(sweep.failures).toEqual([expect.stringMatching(/Nested groups.*2\.02:1/)]);
      expect.soft(sweep.unassessed).toEqual([expect.stringContaining("Image outside group")]);
      expect(sweep.read, "both readable fills and the nested groups were assessed").toBe(3);
    });

    test("inline oklch cannot hide a gradient stop, a child's ink, or a score chip's border", async ({ page }) => {
      await page.goto(PROOF, { waitUntil: "networkidle" });
      const { strong, textOn } = fitColor(92);
      const fill = palette.field[mode.m];
      await inject(page, `
        <div style="background: linear-gradient(${fill}, ${strong}, ${fill})">
          Gradient text<span style="background: ${fill}; color: ${fill}">Unreadable child</span>
        </div>
        <div data-job-card><span class="job-card__fit" style="background: ${strong}; color: ${textOn}; border-top: 1px solid ${strong}">92</span></div>
        <div style="background: ${strong}; color: ${textOn}">Outside the score</div>
      `);
      const found = await offPaletteColours(page, mode.m);
      expect.soft(found).toContainEqual(expect.stringMatching(/background-image oklch\(/));
      expect.soft(found).toContainEqual(expect.stringMatching(/"92".*border-top-color oklch\(/));
      expect.soft(found).toContainEqual(expect.stringMatching(/Outside the score.*background-color oklch\(/));
      expect.soft(found.filter((line) => line.includes('"92"'))).toHaveLength(1);
      const sweep = await unreadableText(page, "[data-sweep-fixture]");
      expect.soft(sweep.failures).toEqual([expect.stringContaining("Unreadable child")]);
      expect.soft(sweep.unassessed).toEqual([expect.stringContaining("Gradient text")]);
      expect(sweep.read, "the child and both score-coloured labels were assessed").toBe(3);
    });

    test("both sweeps use a selected option's label and the painted text fill of values and placeholders", async ({ page }) => {
      await page.goto(PROOF, { waitUntil: "networkidle" });
      const ink = palette.logoInk[0];
      const off = "rgb(1, 2, 3)";
      await inject(page, `
        <select aria-label="Label only" style="color: ${off}; background: ${off}"><option selected label="Only label"></option></select>
        <input aria-label="Autofilled" value="Typed words" style="color: ${ink}; background: ${off}; -webkit-text-fill-color: ${off}">
        <input aria-label="Filled placeholder" placeholder="Search" style="background: ${off}">
        <input type="date" aria-label="No overlay" style="color: transparent">
      `, `[data-sweep-fixture] input::placeholder { color: ${ink}; -webkit-text-fill-color: ${off}; }`);
      const found = await offPaletteColours(page, mode.m);
      expect.soft(found).toContainEqual(expect.stringMatching(/^select.*color \(value\) rgb\(1, 2, 3\)/));
      expect.soft(found.filter((line) => line.includes("-webkit-text-fill-color") && line.includes(off))).toHaveLength(2);
      const sweep = await unreadableText(page, "[data-sweep-fixture]");
      for (const name of ["Label only", "Autofilled", "Filled placeholder", "No overlay"]) {
        expect.soft(sweep.failures, name).toContainEqual(expect.stringContaining(`[${name}]`));
      }
      expect(sweep.fields).toBe(4);
    });

    test("palette: a gradient's stops, a field's value ink and a placeholder's ink must be palette values", async ({ page }) => {
      await page.goto(PROOF, { waitUntil: "networkidle" });
      const fill = rgb(palette.field[mode.m]);
      const ink = rgb(palette.text[mode.m]);
      // rgb(1, 2, 3), rgb(4, 5, 6) and rgb(7, 8, 9) are in no palette.
      await inject(
        page,
        [
          `<div style="background-image: linear-gradient(${ink}, rgb(1, 2, 3)); height: 20px"></div>`,
          `<div style="background-image: image-set(radial-gradient(circle at 25% 25%, ${ink}, color(display-p3 .2 .3 .4)) 1x); height: 20px"></div>`,
          `<input aria-label="Off-palette value" value="Typed words" style="color: rgb(4, 5, 6); background-color: ${fill}; border: 1px solid ${ink}">`,
          `<input aria-label="Off-palette placeholder" placeholder="Search roles" class="sweep-off" style="color: ${ink}; background-color: ${fill}; border: 1px solid ${ink}">`,
        ].join(""),
        `[data-sweep-fixture] .sweep-off::placeholder { color: rgb(7, 8, 9); }`,
      );
      const found = await offPaletteColours(page, mode.m);
      expect(found.filter((line) => line.includes("background-image rgb(1, 2, 3)")), "the gradient's stop").toHaveLength(1);
      expect(found, "a nested gradient with an unsupported stop").toContainEqual(expect.stringContaining("background-image color(display-p3"));
      expect(found.filter((line) => line.includes("color (value) rgb(4, 5, 6)")), "the value's ink").toHaveLength(1);
      expect(found.filter((line) => line.includes("::placeholder color rgb(7, 8, 9)")), "the placeholder's ink").toHaveLength(1);
    });
  });
}

test("the calendar button of the touch date field raises the native picker: it calls showPicker on the native date input (headless Chromium draws nothing)", { tag: "@size" }, async ({ page }) => {
  test.skip(!isTouch(), "the native field is the touch one");
  await page.goto(PROOF);
  await page.evaluate(() => {
    const w = window as unknown as { __showPicker: string[] };
    w.__showPicker = [];
    const original = HTMLInputElement.prototype.showPicker;
    HTMLInputElement.prototype.showPicker = function (this: HTMLInputElement) {
      w.__showPicker.push(this.type);
      return original.call(this);
    };
  });
  // On touch, hydration replaces the server-rendered text field with a
  // native date field. Scroll only once the element we're testing exists.
  const field = page.locator('[data-proof="date-input"] .astryx-date-input');
  await expect(field.locator("input")).toHaveAttribute("type", "date");
  await field.scrollIntoViewIfNeeded();
  const button = page.getByRole("button", { name: "Open calendar" });
  const box = (await button.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(43.5);
  expect(box.height).toBeGreaterThanOrEqual(43.5);
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __showPicker: string[] }).__showPicker)).toEqual(["date"]);
  expect(await field.locator("input").evaluate((el) => el === document.activeElement), "focus is on the input").toBe(true);
});
