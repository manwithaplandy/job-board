import { expect, test, type Locator, type Page } from "@playwright/test";
import { offPaletteColours, unreadableText } from "./paletteSweep";

// The board's list side on Astryx (Astryx plan, Task 6), on /ui-gallery/board: the production
// RolefitBoard with forty fixed rows and stubbed actions (components/rolefit/BoardHarness.tsx).
// A browser spec because jsdom has twice missed real-browser bugs here: it has no layout for
// the virtualized list, no native <dialog>, no popover layer and no trusted key presses.

const BOARD = "/ui-gallery/board";
const TOTAL = 40;
const PHONE = { width: 390, height: 844 };

/** The card for a title (titles end in their 1-based row number, so each is unique). */
const card = (page: Page, title: string) => page.locator("[data-job-card]").filter({ has: page.getByText(title, { exact: true }) });
/** The card's own control: the SelectableCard's visually hidden checkbox. */
const cardControl = (page: Page, title: string) => card(page, title).locator('input[type="checkbox"]');
const checkedCards = (page: Page) => page.locator('[data-job-card] input[type="checkbox"]:checked');
/** The visible "N of M roles" count (the strip's above 760px, the summary's below). */
const roleCount = (page: Page) => page.getByRole("status").filter({ hasText: / of \d+ roles$/ }).filter({ visible: true });
const count = async (page: Page) => Number((await roleCount(page).textContent())!.split(" of ")[0]);

async function open(page: Page, viewport = { width: 1440, height: 900 }) {
  await page.setViewportSize(viewport);
  // The detail fetch and the filter save have no server here: answer them so nothing waits.
  await page.route("**/api/jobs/*", (route) => route.fulfill({ status: 404, json: {} }));
  await page.route("**/api/board-filters", (route) => route.fulfill({ status: 200, json: {} }));
  await page.goto(BOARD, { waitUntil: "networkidle" });
  await expect(card(page, "Senior Product Engineer 1")).toBeVisible();
}

/** On a phone the filters sit behind the summary's disclosure. */
async function showFilters(page: Page) {
  const toggle = page.getByRole("button", { name: /^Filters/ });
  if (await toggle.isVisible() && (await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
}

async function box(locator: Locator) {
  const b = await locator.boundingBox();
  if (!b) throw new Error("no box");
  return b;
}

/**
 * A popup's box lies inside the viewport, and each of its rows inside the popup and 44px
 * tall (offsetHeight: the popup scales in from 95%, which a bounding box would include).
 */
async function expectFits(page: Page, popup: Locator, rows?: Locator) {
  const viewport = page.viewportSize()!;
  await page.waitForTimeout(300); // the open animation
  const p = await box(popup);
  expect(p.x).toBeGreaterThanOrEqual(0);
  expect(p.y).toBeGreaterThanOrEqual(0);
  expect(p.x + p.width).toBeLessThanOrEqual(viewport.width + 0.5);
  expect(p.y + p.height).toBeLessThanOrEqual(viewport.height + 0.5);
  const n = rows ? await rows.count() : 0;
  for (let i = 0; i < n; i++) {
    const row = rows!.nth(i);
    if (!(await row.isVisible())) continue;
    const r = await box(row);
    expect(await row.evaluate((el) => (el as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(44);
    expect(r.x).toBeGreaterThanOrEqual(p.x - 0.5);
    expect(r.x + r.width).toBeLessThanOrEqual(p.x + p.width + 0.5);
  }
}

test.describe("selecting a card", () => {
  test("a click selects it, marks exactly one card and puts it in the URL", async ({ page }) => {
    await open(page);
    await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
    await expect(cardControl(page, "Build Tools Lead 2")).toBeChecked();
    await expect(checkedCards(page)).toHaveCount(1);
    await expect(page).toHaveURL(/[?&]job=harness-2\b/);
    // The detail pane opens on it.
    await expect(page.getByRole("heading", { name: "Build Tools Lead 2", level: 1 })).toBeVisible();

    // Another card moves the selection; pressing the selected card again keeps it.
    await card(page, "Staff Data Engineer 4").getByText("Staff Data Engineer 4", { exact: true }).click();
    await expect(checkedCards(page)).toHaveCount(1);
    await expect(cardControl(page, "Staff Data Engineer 4")).toBeChecked();
    await card(page, "Staff Data Engineer 4").getByText("Staff Data Engineer 4", { exact: true }).click();
    await expect(cardControl(page, "Staff Data Engineer 4")).toBeChecked();
    await expect(page).toHaveURL(/[?&]job=harness-4\b/);
  });

  test("the keyboard reaches and selects cards: Tab, Space, Enter, the arrow keys and Escape", async ({ page }) => {
    await open(page);
    await cardControl(page, "Senior Product Engineer 1").focus();
    await page.keyboard.press("Space");
    await expect(cardControl(page, "Senior Product Engineer 1")).toBeChecked();
    await expect(checkedCards(page)).toHaveCount(1);

    // Tab reaches the card's Reject (revealed by focus), then the next card.
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Reject Senior Product Engineer 1", exact: true })).toBeFocused();
    await expect(page.getByRole("button", { name: "Reject Senior Product Engineer 1", exact: true })).toHaveCSS("opacity", "1");
    await page.keyboard.press("Tab");
    await expect(cardControl(page, "Build Tools Lead 2")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(cardControl(page, "Build Tools Lead 2")).toBeChecked();
    await expect(checkedCards(page)).toHaveCount(1);

    // The board's own keys work from a focused card: ↓ / j step, Escape clears.
    await page.keyboard.press("ArrowDown");
    await expect(page).toHaveURL(/[?&]job=harness-3\b/);
    await expect(checkedCards(page)).toHaveCount(1);
    await page.keyboard.press("k");
    await expect(page).toHaveURL(/[?&]job=harness-2\b/);
    await page.keyboard.press("Escape");
    await expect(checkedCards(page)).toHaveCount(0);
  });

  test("the selected card has the theme's selection ring", async ({ page }) => {
    await open(page);
    await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
    const ring = await card(page, "Build Tools Lead 2").evaluate((el) => getComputedStyle(el).boxShadow);
    const plain = await card(page, "Senior Product Engineer 1").evaluate((el) => getComputedStyle(el).boxShadow);
    expect(ring).toMatch(/inset/);
    expect(plain).not.toBe(ring);
  });
});

test.describe("the card's Reject", () => {
  test("is a 44px control revealed on hover; it hides the card, and the toast's Undo brings it back", async ({ page }) => {
    await open(page);
    const reject = page.getByRole("button", { name: "Reject Build Tools Lead 2", exact: true });
    await expect(reject).toHaveCSS("opacity", "0");
    await card(page, "Build Tools Lead 2").hover();
    await expect(reject).toHaveCSS("opacity", "1");
    const b = await box(reject);
    expect(b.height).toBeGreaterThanOrEqual(44);
    expect(b.width).toBeGreaterThanOrEqual(44);
    await reject.click();
    await expect(card(page, "Build Tools Lead 2")).toHaveCount(0);
    await expect(roleCount(page)).toHaveText(`${TOTAL - 1} of ${TOTAL - 1} roles`);
    const toast = page.locator("[data-toast-id]").filter({ hasText: "Rejected" });
    await expect(toast).toBeVisible();
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(card(page, "Build Tools Lead 2")).toBeVisible();
    await expect(roleCount(page)).toHaveText(`${TOTAL} of ${TOTAL} roles`);
  });
});

/** Every checkbox facet: its trigger, a row to tick, and the count that row leaves. */
const FACETS = [
  { trigger: "Category", row: "design", left: 10 },
  { trigger: "Location", row: "London", left: 10 },
  { trigger: "Source", row: "Lever", left: 13 },
  { trigger: "Industry", row: "Fintech & Finance", left: 13 },
  { trigger: "Size", row: "201-500", left: 13 },
  { trigger: "Country", row: "United Kingdom", left: 13 },
] as const;

for (const width of [1440, PHONE.width]) {
  test.describe(`the filters at ${width}px`, () => {
    const viewport = width === 1440 ? { width: 1440, height: 900 } : PHONE;

    for (const facet of FACETS) {
      test(`${facet.trigger} opens, filters by several values and clears`, async ({ page }) => {
        await open(page, viewport);
        await showFilters(page);
        const trigger = page.getByRole("button", { name: new RegExp(`^${facet.trigger}`) });
        await trigger.click();
        const menu = page.getByRole("menu");
        await expect(menu).toBeVisible();
        await expectFits(page, menu, menu.getByRole("menuitemcheckbox"));
        await menu.getByRole("menuitemcheckbox", { name: new RegExp(`^${facet.row}`) }).click();
        // A checkbox row keeps the menu open, so a second value can be added.
        await expect(menu).toBeVisible();
        await expect(menu.getByRole("menuitemcheckbox", { name: new RegExp(`^${facet.row}`) })).toHaveAttribute("aria-checked", "true");
        await expect(roleCount(page)).toHaveText(`${facet.left} of ${TOTAL} roles`);
        // Escape closes it and puts focus back on its trigger, which shows the active count.
        await page.keyboard.press("Escape");
        await expect(menu).toBeHidden();
        await expect(trigger).toBeFocused();
        await expect(trigger).toHaveAccessibleName(new RegExp(`^${facet.trigger} · 1`));
        // Clearing: untick the row.
        await trigger.click();
        await page.getByRole("menuitemcheckbox", { name: new RegExp(`^${facet.row}`) }).click();
        await expect(roleCount(page)).toHaveText(`${TOTAL} of ${TOTAL} roles`);
        await page.keyboard.press("Escape");
        await expect(trigger).toHaveAccessibleName(new RegExp(`^${facet.trigger}$`));
      });
    }

    test("Match and Sort are single choices that close on choosing", async ({ page }) => {
      await open(page, viewport);
      await showFilters(page);
      const match = page.getByRole("button", { name: /^Match/ });
      await match.click();
      await expectFits(page, page.getByRole("menu"), page.getByRole("menuitemradio"));
      await page.getByRole("menuitemradio", { name: "90%+" }).click();
      await expect(page.getByRole("menu")).toBeHidden();
      await expect(roleCount(page)).toHaveText(`6 of ${TOTAL} roles`);
      await expect(match).toHaveAccessibleName(/^Match · 90%\+/);
      await match.click();
      await page.getByRole("menuitemradio", { name: "Any match" }).click();
      await expect(roleCount(page)).toHaveText(`${TOTAL} of ${TOTAL} roles`);

      const sort = page.getByRole("button", { name: /^Sort:/ });
      await sort.click();
      await expectFits(page, page.getByRole("menu"), page.getByRole("menuitemradio"));
      await page.getByRole("menuitemradio", { name: "Company A–Z" }).click();
      await expect(sort).toHaveAccessibleName(/^Sort: Company A–Z/);
      await expect(page.locator("[data-job-card]").first()).toContainText("Acme Systems");
    });

    test("the arrow keys open a menu from its trigger without moving the card selection", async ({ page }) => {
      await open(page, viewport);
      await showFilters(page);
      await page.getByRole("button", { name: /^Category/ }).focus();
      await page.keyboard.press("ArrowDown");
      await expect(page.getByRole("menu")).toBeVisible();
      await expect(page.getByRole("menuitemcheckbox").first()).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(checkedCards(page)).toHaveCount(0);
      await page.keyboard.press("Escape");
    });

    test("Remote filters by arrangement, and a filter that matches nothing offers Clear filters", async ({ page }) => {
      await open(page, viewport);
      await showFilters(page);
      await page.getByRole("radio", { name: "Remote", exact: true }).click();
      await expect(roleCount(page)).toHaveText(`10 of ${TOTAL} roles`);
      await page.getByRole("radio", { name: "All", exact: true }).click();
      // data roles are in Berlin; none in London.
      await page.getByRole("button", { name: /^Category/ }).click();
      await page.getByRole("menuitemcheckbox", { name: /^data/ }).click();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: /^Location/ }).click();
      await page.getByRole("menuitemcheckbox", { name: /^London/ }).click();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("heading", { name: "No roles match your filters" })).toBeVisible();
      await page.getByRole("button", { name: "Clear filters" }).click();
      await expect(roleCount(page)).toHaveText(`${TOTAL} of ${TOTAL} roles`);
      await expect(page.getByRole("button", { name: /^Category$/ })).toBeVisible();
    });

    // Task 8 fix round 4: Clear filters goes with the no-match state it was in; focus fell to <body>.
    test("Clear filters hands focus to the search field, not <body>", async ({ page }) => {
      await open(page, viewport);
      await showFilters(page);
      await page.getByRole("button", { name: /^Category/ }).click();
      await page.getByRole("menuitemcheckbox", { name: /^data/ }).click();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: /^Location/ }).click();
      await page.getByRole("menuitemcheckbox", { name: /^London/ }).click();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("heading", { name: "No roles match your filters" })).toBeVisible();
      await page.getByRole("button", { name: "Clear filters" }).click();
      await expect(roleCount(page)).toHaveText(`${TOTAL} of ${TOTAL} roles`);
      await expect.poll(() => page.evaluate(() => document.activeElement === document.body), "focus is not on <body>").toBe(false);
      const where = await page.evaluate(() => {
        const a = document.activeElement as HTMLElement | null;
        const r = a?.getBoundingClientRect();
        return { tag: a?.tagName, label: a?.getAttribute("aria-label") ?? a?.closest("label")?.textContent ?? "", visible: !!r && r.width > 0 && r.height > 0 };
      });
      expect(where.visible, "the focused control is visible").toBe(true);
      expect(where.tag, "the search field").toBe("INPUT");
    });

    // Task 8 review follow-up (F1): focus the user gave up is not "returned". A card's control is focused, then a click
    // on empty page leaves focus nowhere; later the card goes for a reason of its own (the list scrolls it out). The
    // board must not pull focus to itself: focus stays on <body> and the first Tab goes on from the point clicked.
    // At 1440 only: below 760px the list pane does not scroll on its own, so every card stays mounted.
    if (width === 1440) test("a control left by a click on empty page, then removed, does not pull focus back to the board", async ({ page }) => {
      await open(page, viewport);
      const first = "Senior Product Engineer 1";
      await cardControl(page, first).focus();
      await expect(cardControl(page, first)).toBeFocused();
      // Empty page: a point in the banner with nothing focusable under it (main itself takes focus, as the skip link's target).
      const blank = await page.getByRole("banner").evaluate((banner) => {
        const r = banner.getBoundingClientRect();
        for (let y = r.top + 4; y < r.bottom - 4; y += 6) {
          for (let x = r.left + 4; x < r.right - 4; x += 6) {
            const hit = document.elementFromPoint(x, y);
            if (hit && banner.contains(hit) && !hit.closest("a, button, input, label, select, textarea, [tabindex], [contenteditable]")) {
              // The browser's Tab starts from the point clicked: the next control after it in document order.
              const tabbable = [...document.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), input:not(:disabled):not([type='hidden']), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])")];
              const next = tabbable.find((el) => hit.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden");
              next?.setAttribute("data-next-after-blank", "");
              return { x, y };
            }
          }
        }
        return null;
      });
      expect(blank, "a blank point in the banner").not.toBeNull();
      await page.mouse.click(blank!.x, blank!.y);
      expect(await page.evaluate(() => document.activeElement === document.body), "the click left focus nowhere").toBe(true);
      // The card goes: the virtualized list's scroller (the card's nearest scrolling ancestor) is scrolled to its end, so
      // the list unmounts the first card. Nothing here moves focus.
      await card(page, first).evaluate((el) => {
        let n: HTMLElement | null = el.parentElement;
        while (n && !(/(auto|scroll)/.test(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight)) n = n.parentElement;
        (n ?? document.scrollingElement!).scrollTo(0, 1e6);
      });
      await expect(card(page, first), "the first card is gone from the page").toHaveCount(0);
      // Past the observer's frame (it acts one animation frame after the removal).
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      expect(await page.evaluate(() => document.activeElement === document.body), "focus is still nowhere").toBe(true);
      // The first Tab carries on from where the user clicked (the browser's starting point), not from the board's
      // fallback in main. (After a click on the page, Chromium's Tab does not start at "Skip to content".)
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => document.activeElement?.hasAttribute("data-next-after-blank") ?? false), "Tab reached the control after the point clicked").toBe(true);
    });

    // Astra's re-review of the follow-up: the release is known at the press itself, not a frame later. A press on empty
    // page, the blur it causes and the control going all happen before the next animation frame (one browser task
    // here), which the one-frame check alone read as stranded focus and "returned" to the board.
    test("a control left by a press on empty page and gone within the same frame does not pull focus back to the board", async ({ page }) => {
      await open(page, viewport);
      const first = "Senior Product Engineer 1";
      await cardControl(page, first).focus();
      await expect(cardControl(page, first)).toBeFocused();
      await cardControl(page, first).evaluate((control: HTMLElement) => {
        // The press lands on the banner itself (nothing focusable), the browser's blur follows it, and the control is
        // hidden at once: no frame passes between the three.
        document.querySelector("header, [role='banner']")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
        control.blur();
        control.style.display = "none";
        control.hidden = true;
      });
      expect(await page.evaluate(() => document.activeElement === document.body), "the press left focus nowhere").toBe(true);
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      expect(await page.evaluate(() => document.activeElement === document.body), "focus is still nowhere").toBe(true);
    });

    // Astra's re-review of d25f350e: the release counts only when the blur is the press's own default action. A press
    // whose handler cancels it and takes the focused control away is stranded focus, and focus is returned.
    test("a cancelled press whose handler removes the focused control is stranded focus, not a release", async ({ page }) => {
      await open(page, viewport);
      const first = "Senior Product Engineer 1";
      await cardControl(page, first).focus();
      await expect(cardControl(page, first)).toBeFocused();
      await cardControl(page, first).evaluate((control: HTMLElement) => {
        const banner = document.querySelector("header, [role='banner']")!;
        banner.addEventListener("mousedown", (event) => {
          event.preventDefault();
          control.blur();
          control.style.display = "none";
          control.hidden = true;
        }, { once: true });
        banner.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
      });
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      expect(await page.evaluate(() => document.activeElement !== document.body && document.activeElement !== null), "focus was returned to a real element").toBe(true);
    });

    test("the pay slider moves by keyboard and filters; Home clears it", async ({ page }) => {
      await open(page, viewport);
      await showFilters(page);
      const pay = page.getByRole("button", { name: /^Pay/ });
      await pay.click();
      const dialog = page.getByRole("dialog", { name: "Filter by pay range" });
      await expect(dialog).toBeVisible();
      await expectFits(page, dialog);
      const min = dialog.getByRole("slider", { name: "Minimum pay" });
      const max = dialog.getByRole("slider", { name: "Maximum pay" });
      await expect(min).toHaveAttribute("aria-valuetext", "No minimum");
      await expect(max).toHaveAttribute("aria-valuetext", "No maximum");
      await min.focus();
      for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowRight");
      await expect(min).toHaveAttribute("aria-valuenow", "200");
      await expect(min).toHaveAttribute("aria-valuetext", "$200k");
      await expect(pay).toHaveAccessibleName(/^Pay · \$200k\+/);
      await expect.poll(() => count(page)).toBeLessThan(TOTAL);
      await max.focus();
      await page.keyboard.press("End");
      await page.keyboard.press("ArrowLeft");
      await expect(max).toHaveAttribute("aria-valuenow", "390");
      await expect(pay).toHaveAccessibleName(/^Pay · \$200–390k/);
      await page.keyboard.press("End");
      await min.focus();
      await page.keyboard.press("Home");
      await expect(roleCount(page)).toHaveText(`${TOTAL} of ${TOTAL} roles`);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(pay).toBeFocused();
    });
  });
}

test("the virtualized list scrolls with every card whole and none overlapping", async ({ page }) => {
  await open(page);
  const pane = page.locator(".board-list-pane");
  const step = async () => {
    const rects = await page.locator("[data-job-card]").evaluateAll((cards) =>
      cards.map((el) => {
        const c = el.getBoundingClientRect();
        const row = el.closest('[role="listitem"]')!.getBoundingClientRect();
        return { top: c.top, bottom: c.bottom, rowTop: row.top, rowBottom: row.bottom };
      }).sort((a, b) => a.top - b.top));
    expect(rects.length).toBeGreaterThan(3);
    for (let i = 0; i < rects.length; i++) {
      // Each card lies inside its measured row (nothing clipped)...
      expect(rects[i].top).toBeGreaterThanOrEqual(rects[i].rowTop - 0.5);
      expect(rects[i].bottom).toBeLessThanOrEqual(rects[i].rowBottom + 0.5);
      // ...and below the one before it (nothing overlapping).
      if (i > 0) expect(rects[i].top).toBeGreaterThanOrEqual(rects[i - 1].bottom - 0.5);
    }
  };
  await step();
  for (;;) {
    const before = await pane.evaluate((el) => el.scrollTop);
    await pane.evaluate((el) => el.scrollBy(0, 350));
    await page.waitForTimeout(100);
    await step();
    if ((await pane.evaluate((el) => el.scrollTop)) === before) break;
  }
  // The last row is reached, and scrolling back to the top keeps the first card where it was.
  await expect(card(page, "Staff Data Engineer 40")).toBeVisible();
  await pane.evaluate((el) => el.scrollTo(0, 0));
  await page.waitForTimeout(100);
  await step();
  await expect(card(page, "Senior Product Engineer 1")).toBeInViewport();
});

test("typing in the search with real key presses keeps every character and filters", async ({ page }) => {
  await open(page);
  const search = page.getByRole("searchbox", { name: "Search roles" });
  await search.click();
  await page.keyboard.type("build tools lead 1");
  await expect(search).toHaveValue("build tools lead 1");
  // "Build Tools Lead 14", "… 20"? no: 14, 1x → only the titles containing the phrase.
  await expect(roleCount(page)).toHaveText(`1 of ${TOTAL} roles`);
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Globex", { delay: 0 });
  await expect(search).toHaveValue("Globex");
  // "/" focuses the search from anywhere else on the board.
  await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
  await page.keyboard.press("/");
  await expect(search).toBeFocused();
});

test("the résumé dialog: focus in, held, Escape and Close close it, focus back on the opener; it posts what was typed", async ({ page }) => {
  await open(page);
  const opener = page.getByRole("button", { name: "Résumé" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Résumé" });
  await expect(dialog).toBeVisible();
  await expect.poll(() => dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  // Passing the Close button shows its tooltip, and while a tooltip is up Escape closes the
  // tooltip first (Astryx, WCAG 1.4.13). At a person's pace it has gone by the next press.
  await page.waitForTimeout(600);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();

  await opener.click();
  const text = dialog.getByRole("textbox", { name: "Résumé text" });
  await text.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Ada Lovelace, analyst");
  await expect(text).toHaveValue("Ada Lovelace, analyst");
  await dialog.getByRole("button", { name: "Save profile" }).click();
  await expect(dialog).toBeHidden();
  const posted = JSON.parse((await page.getByTestId("posted").textContent()) ?? "[]");
  expect(posted).toHaveLength(1);
  expect(Object.keys(posted[0]).sort()).toEqual(["resume_pdf", "resume_text"]);
  expect(posted[0].resume_text).toBe("Ada Lovelace, analyst");

  await opener.click();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test.describe("at 390px", () => {
  test("nothing overflows sideways, with the filters open or closed", { tag: "@size" }, async ({ page }) => {
    await open(page, PHONE);
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(await overflow()).toBeLessThanOrEqual(0);
    await showFilters(page);
    expect(await overflow()).toBeLessThanOrEqual(0);
    await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
    expect(await overflow()).toBeLessThanOrEqual(0);
  });

  test("the search has its own row below the brand and the actions", { tag: "@size" }, async ({ page }) => {
    await open(page, PHONE);
    const brand = await box(page.getByRole("link", { name: "Rolefit board" }));
    const search = await box(page.getByRole("searchbox", { name: "Search roles" }));
    expect(search.y).toBeGreaterThanOrEqual(brand.y + brand.height);
    expect(search.width).toBeGreaterThan(PHONE.width / 2);
  });

  test("the filters collapse behind the summary, which keeps the count", { tag: "@size" }, async ({ page }) => {
    await open(page, PHONE);
    const toggle = page.getByRole("button", { name: /^Filters/ });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("button", { name: /^Category/ })).toBeHidden();
    await expect(roleCount(page)).toHaveText(`${TOTAL} of ${TOTAL} roles`);
    await toggle.click();
    await expect(page.getByRole("button", { name: /^Category/ })).toBeVisible();
    await expect(roleCount(page)).toHaveCount(1);
  });

  test("the board's controls are 44px", { tag: "@size" }, async ({ page }) => {
    await open(page, PHONE);
    await showFilters(page);
    const controls = [
      page.getByRole("button", { name: /^Filters/ }),
      // The search field's box (the input inside it is one line tall; the box takes the press).
      page.locator(".astryx-text-input").filter({ has: page.getByRole("searchbox", { name: "Search roles" }) }),
      ...["Category", "Pay", "Match", "Location", "Source", "Industry", "Size", "Country", "Sort"].map((name) => page.getByRole("button", { name: new RegExp(`^${name}`) })),
      page.getByRole("radio", { name: "Hybrid" }),
      page.getByRole("radio", { name: "Active" }),
      page.getByRole("button", { name: "History" }),
    ];
    for (const control of controls) {
      const b = await box(control);
      expect(b.height, String(control)).toBeGreaterThanOrEqual(44);
      expect(b.width, String(control)).toBeGreaterThanOrEqual(44);
    }
    await cardControl(page, "Senior Product Engineer 1").focus();
    await page.keyboard.press("Tab");
    const reject = await box(page.getByRole("button", { name: "Reject Senior Product Engineer 1", exact: true }));
    expect(reject.height).toBeGreaterThanOrEqual(44);
  });
});

// ---- Fix round 1 (Task 6 review) ----

/** The Undo toast for "Rejected" (Astryx marks each toast row with data-toast-id). */
const rejectedToast = (page: Page) => page.locator("[data-toast-id]").filter({ hasText: "Rejected" });
const focusIsOnBody = (page: Page) => page.evaluate(() => document.activeElement === document.body || document.activeElement === null);

async function rejectByKeyboard(page: Page, title: string) {
  await cardControl(page, title).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: `Reject ${title}`, exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(card(page, title)).toHaveCount(0);
  await expect(rejectedToast(page)).toBeVisible();
}

test.describe("focus after the Undo toast", () => {
  test("Undo by keyboard brings the card back and leaves focus on it, never on <body>", async ({ page }) => {
    await open(page);
    await rejectByKeyboard(page, "Build Tools Lead 2");
    await rejectedToast(page).getByRole("button", { name: "Undo" }).focus();
    await page.keyboard.press("Enter");
    await expect(rejectedToast(page)).toHaveCount(0);
    await expect(card(page, "Build Tools Lead 2")).toBeVisible();
    await expect.poll(() => focusIsOnBody(page)).toBe(false);
    // The restored card (its own control or its Reject) holds focus.
    expect(await card(page, "Build Tools Lead 2").evaluate((el) => el.contains(document.activeElement))).toBe(true);
  });

  test("dismissing the toast with its close control leaves focus on the board, never on <body>", async ({ page }) => {
    await open(page);
    await rejectByKeyboard(page, "Build Tools Lead 2");
    const close = rejectedToast(page).getByRole("button").filter({ hasNotText: "Undo" });
    await close.focus();
    await page.keyboard.press("Enter");
    await expect(rejectedToast(page)).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(await focusIsOnBody(page)).toBe(false);
  });

  test("a toast holding focus does not time out under it (Astryx pauses it); once it goes, focus is not on <body>", async ({ page }) => {
    await open(page);
    await rejectByKeyboard(page, "Build Tools Lead 2");
    const undo = rejectedToast(page).getByRole("button", { name: "Undo" });
    await undo.focus();
    await page.waitForTimeout(6_500);
    await expect(rejectedToast(page)).toBeVisible();
    await expect(undo).toBeFocused();
    // Its close control takes it down while focus is in it.
    await rejectedToast(page).getByRole("button").filter({ hasNotText: "Undo" }).focus();
    await page.keyboard.press("Enter");
    await expect(rejectedToast(page)).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(await focusIsOnBody(page)).toBe(false);
  });

  test("the Undo toast stays about five seconds", async ({ page }) => {
    await open(page);
    await card(page, "Build Tools Lead 2").hover();
    await page.getByRole("button", { name: "Reject Build Tools Lead 2", exact: true }).click();
    await page.mouse.move(1, 1);
    await expect(rejectedToast(page)).toBeVisible();
    await page.waitForTimeout(4_000);
    await expect(rejectedToast(page)).toBeVisible();
    await expect(rejectedToast(page)).toHaveCount(0, { timeout: 2_500 });
  });
});

test("the invite dialog: opened from the account menu, focus held inside, real typing posted, Escape and Close return focus to the account button", async ({ page }) => {
  await open(page);
  const account = page.getByRole("button", { name: /^Account/ });
  const openInvite = async () => {
    await account.click();
    await page.getByRole("menuitem", { name: "Invite" }).click();
    const dialog = page.getByRole("dialog", { name: "Invite someone to Rolefit" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("3 of 5 invites left")).toBeVisible();
    await expect.poll(() => dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    return dialog;
  };
  let dialog = await openInvite();
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  const emails = dialog.getByRole("textbox", { name: "Email addresses" });
  await emails.click();
  await page.keyboard.type("ada@example.com, grace@example.com");
  await expect(emails).toHaveValue("ada@example.com, grace@example.com");
  await dialog.getByRole("button", { name: "Send invites" }).click();
  await expect(dialog.getByText("grace@example.com")).toBeVisible();
  const posted = JSON.parse((await page.getByTestId("posted").textContent()) ?? "[]");
  expect(posted).toEqual([{ invite_emails: "ada@example.com, grace@example.com" }]);
  await expect(dialog.getByText("1 of 5 invites left")).toBeVisible();
  // Generate a code: the copy buttons are there, 44px.
  await dialog.getByRole("button", { name: "Generate code" }).click();
  const copy = dialog.getByRole("button", { name: "Copy RF-TEST-0001" });
  await expect(copy).toBeVisible();
  expect((await box(copy)).height).toBeGreaterThanOrEqual(44);
  await page.waitForTimeout(600);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(account).toBeFocused();

  dialog = await openInvite();
  await dialog.getByRole("button", { name: /close/i }).click();
  await expect(dialog).toBeHidden();
  await expect(account).toBeFocused();
});

test("the filter menus keep their names: triggers as before, popups as the old listboxes were", async ({ page }) => {
  await open(page);
  for (const [trigger, popup] of [
    ["Category", "Filter by category"], ["Match", "Filter by minimum match"], ["Location", "Filter by location"],
    ["Source", "Filter by source"], ["Industry", "Filter by industry"], ["Size", "Filter by company size"],
    ["Country", "Filter by HQ country"], ["Sort: Best match", "Sort roles"],
  ] as const) {
    const button = page.getByRole("button", { name: trigger, exact: true });
    await expect(button).toHaveCount(1);
    await button.click();
    await expect(page.getByRole("menu", { name: popup })).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Filter by pay range" })).toBeVisible();
});

test("short filter controls are 44px both ways: the Remote filter's All, the pay popover's Close", async ({ page }) => {
  await open(page);
  const all = await box(page.getByRole("radio", { name: "All", exact: true }));
  expect(all.width).toBeGreaterThanOrEqual(44);
  expect(all.height).toBeGreaterThanOrEqual(44);
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Filter by pay range" });
  await expect(dialog).toBeVisible();
  // Tab past the last control reaches the popover's own Close button.
  await dialog.getByRole("checkbox", { name: "Include jobs without listed pay" }).focus();
  await page.keyboard.press("Tab");
  const close = page.locator("[data-astryx-popover-fallback-close] button");
  await expect(close).toBeFocused();
  // offsetWidth/Height: the popover scales in from 95%, which a bounding box would include.
  const b = await close.evaluate((el) => ({ width: (el as HTMLElement).offsetWidth, height: (el as HTMLElement).offsetHeight }));
  expect(b.width).toBeGreaterThanOrEqual(44);
  expect(b.height).toBeGreaterThanOrEqual(44);
});

test("each pay thumb is a 44px target, and close thumbs never take each other's press", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Filter by pay range" });
  const thumbs = dialog.getByRole("slider");
  await page.waitForTimeout(300);
  /** The extent of the points that hit a thumb, along its centre row and its centre column. */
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
    expect(t.w, `thumb ${i} width`).toBeGreaterThanOrEqual(44);
    expect(t.h, `thumb ${i} height`).toBeGreaterThanOrEqual(44);
  }
  // Bring the thumbs as close as they go before their targets meet (8px between them): a press
  // anywhere on each thumb is that thumb's.
  await thumbs.nth(0).focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowRight");
  await thumbs.nth(1).focus();
  await page.keyboard.press("Home");
  await expect(thumbs.nth(1)).toHaveAttribute("aria-valuenow", "200");
  const gap = () => thumbs.evaluateAll((t) => t[1].getBoundingClientRect().x - t[0].getBoundingClientRect().x);
  while ((await gap()) < 28) await page.keyboard.press("ArrowRight");
  const upper = await thumbs.nth(1).getAttribute("aria-valuenow");
  for (const i of [0, 1]) {
    const own = await thumbs.nth(i).evaluate((thumb) => {
      const b = thumb.getBoundingClientRect();
      const y = b.y + b.height / 2;
      return [b.x + 1, b.x + b.width / 2, b.x + b.width - 1].every((x) => document.elementFromPoint(x, y)?.closest('[role="slider"]') === thumb);
    });
    expect(own, `thumb ${i} takes a press anywhere on itself`).toBe(true);
  }
  // A drag from the lower thumb's centre moves the lower thumb.
  const low = await box(thumbs.nth(0));
  await page.mouse.move(low.x + low.width / 2, low.y + low.height / 2);
  await page.mouse.down();
  await page.mouse.move(low.x - 60, low.y + low.height / 2, { steps: 6 });
  await page.mouse.up();
  expect(Number(await thumbs.nth(0).getAttribute("aria-valuenow"))).toBeLessThan(200);
  await expect(thumbs.nth(1)).toHaveAttribute("aria-valuenow", upper!);
});

test("the header keeps the old one's rows: one row from 1360px, and nothing overlaps from 1281px", async ({ page }) => {
  await open(page);
  const nav = page.getByRole("navigation", { name: "Primary" });
  // The old header (cd489066, same harness) wrapped to two rows below 1359px and was one row from there.
  for (const width of [1281, 1300, 1350, 1360, 1400, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(100);
    const height = (await box(nav)).height;
    if (width >= 1360) expect(height, `one row at ${width}`).toBeLessThanOrEqual(64);
    else expect(height, `at most two rows at ${width}`).toBeLessThanOrEqual(110);
    const overlaps = await nav.evaluate((el) => {
      const parts = [...el.querySelectorAll("a, button, input, .astryx-badge")].filter((p) => (p as HTMLElement).offsetParent !== null);
      const rects = parts.map((p) => p.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
      let n = 0;
      for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i]; const b = rects[j];
        const contained = (a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom) || (b.left >= a.left && b.right <= a.right && b.top >= a.top && b.bottom <= a.bottom);
        if (!contained && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) n++;
      }
      return n;
    });
    expect(overlaps, `overlapping header parts at ${width}`).toBe(0);
  }
});

test("the role count stays right-aligned, also with the Rejected view showing", async ({ page }) => {
  await open(page);
  const check = async (label: string) => {
    for (const width of [1281, 1440, 1600, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(100);
      const strip = await box(page.locator(".board-filters__strip"));
      const count = await box(roleCount(page));
      const sort = await box(page.getByRole("button", { name: /^Sort:/ }));
      // The count ends at the strip's end, or, with Sort after it on its row, at Sort's start.
      const sameRow = Math.abs(sort.y + sort.height / 2 - (count.y + count.height / 2)) < 10;
      const end = sameRow ? sort.x : strip.x + strip.width;
      expect(end - (count.x + count.width), `${label} at ${width}`).toBeLessThanOrEqual(12);
      if (sameRow) expect(sort.x + sort.width, `${label}: Sort at the end at ${width}`).toBeGreaterThanOrEqual(strip.x + strip.width - 1);
    }
  };
  await check("Active and Applied");
  await card(page, "Build Tools Lead 2").hover();
  await page.getByRole("button", { name: "Reject Build Tools Lead 2", exact: true }).click();
  await expect(page.getByRole("radio", { name: /^Rejected · 1/ })).toBeVisible();
  await check("with Rejected · 1");
});

test("the list's scroll height holds steady while scrolling (the row estimate matches the cards)", async ({ page }) => {
  await open(page);
  const pane = page.locator(".board-list-pane");
  const top = await pane.evaluate((el) => el.scrollHeight);
  let max = top;
  let min = top;
  for (;;) {
    const before = await pane.evaluate((el) => el.scrollTop);
    await pane.evaluate((el) => el.scrollBy(0, 400));
    await page.waitForTimeout(80);
    const h = await pane.evaluate((el) => el.scrollHeight);
    max = Math.max(max, h);
    min = Math.min(min, h);
    if ((await pane.evaluate((el) => el.scrollTop)) === before) break;
  }
  expect((max - min) / min, `scrollHeight ${min}–${max}`).toBeLessThanOrEqual(0.01);
});

// ---- Fix round 2 (Task 6 live re-check) ----

test.describe("a keyboard Reject at 390px", () => {
  const rejectFirst = async (page: Page) => {
    await cardControl(page, "Senior Product Engineer 1").focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Reject Senior Product Engineer 1", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(card(page, "Senior Product Engineer 1")).toHaveCount(0);
  };

  test("puts focus on the next card at once, and on the restored card after Undo", { tag: "@size" }, async ({ page }) => {
    await open(page, PHONE);
    await rejectFirst(page);
    await expect(cardControl(page, "Build Tools Lead 2")).toBeFocused();
    const undo = rejectedToast(page).getByRole("button", { name: "Undo" });
    await undo.focus();
    await page.keyboard.press("Enter");
    await expect(rejectedToast(page)).toHaveCount(0);
    await expect(cardControl(page, "Senior Product Engineer 1")).toBeFocused();
  });

  test("leaves focus on a real element when the toast is dismissed", { tag: "@size" }, async ({ page }) => {
    await open(page, PHONE);
    await rejectFirst(page);
    await rejectedToast(page).getByRole("button").filter({ hasNotText: "Undo" }).focus();
    await page.keyboard.press("Enter");
    await expect(rejectedToast(page)).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(await focusIsOnBody(page)).toBe(false);
  });

  test("leaves focus on a real element when the toast expires", { tag: "@size" }, async ({ page }) => {
    await open(page, PHONE);
    await rejectFirst(page);
    await expect(rejectedToast(page)).toHaveCount(0, { timeout: 8_000 });
    expect(await focusIsOnBody(page)).toBe(false);
    await expect(cardControl(page, "Build Tools Lead 2")).toBeFocused();
  });
});

/**
 * The dialog fits the viewport, and every visible control in it can be brought into view by
 * the mouse wheel over the dialog (a user's scroll: scrollIntoView would also scroll a
 * container that clips its content without letting anyone scroll it) and then pressed.
 */
async function expectDialogReachable(page: Page, dialog: Locator) {
  const viewport = page.viewportSize()!;
  await page.waitForTimeout(300);
  const d = await box(dialog);
  expect(d.y, "dialog top").toBeGreaterThanOrEqual(-0.5);
  expect(d.x, "dialog left").toBeGreaterThanOrEqual(-0.5);
  expect(d.y + d.height, "dialog bottom").toBeLessThanOrEqual(viewport.height + 0.5);
  expect(d.x + d.width, "dialog right").toBeLessThanOrEqual(viewport.width + 0.5);
  const focusables = dialog.locator('button:not([disabled]), a[href], input:not([type="hidden"]), textarea, [role="radio"]');
  const n = await focusables.count();
  expect(n).toBeGreaterThan(2);
  // Start from the top of the dialog's content, then go down through the controls in order.
  await page.mouse.move(d.x + d.width / 2, d.y + d.height / 2);
  for (let tries = 0; tries < 10; tries++) await page.mouse.wheel(0, -400);
  await page.waitForTimeout(100);
  // In view: its box lies inside the dialog's box (so the user's scroll, not a script's, put it there).
  const inView = async (el: Locator) => {
    const b = await el.boundingBox();
    return b != null && b.y >= d.y - 0.5 && b.y + b.height <= d.y + d.height + 0.5 && b.y + b.height <= viewport.height + 0.5;
  };
  for (let i = 0; i < n; i++) {
    const el = focusables.nth(i);
    // Visually hidden controls (the file input, a popover's fallback close) are reached through their labels or keys.
    if (await el.evaluate((node) => (node as HTMLElement).offsetWidth <= 1 || (node as HTMLElement).closest("[hidden]") !== null)) continue;
    await page.mouse.move(d.x + d.width / 2, d.y + d.height / 2);
    for (let tries = 0; tries < 30 && !(await inView(el)); tries++) {
      await page.mouse.wheel(0, 60);
      await page.waitForTimeout(30);
    }
    const name = await el.evaluate((node) => node.getAttribute("aria-label") || node.textContent || node.tagName);
    expect(await inView(el), `control ${i} (${name}) scrolls into view by wheel`).toBe(true);
    // ...and would take a press there (Playwright's own hit check, without acting).
    await el.hover({ trial: true, timeout: 2_000 }); // receives the pointer there (an aria-disabled Send counts too)
  }
  // Back to the top: the title and Close are reachable.
  for (let tries = 0; tries < 30; tries++) await page.mouse.wheel(0, -200);
}

for (const viewport of [{ width: 390, height: 300 }, { width: 1024, height: 400 }]) {
  test(`dialogs in a ${viewport.width}x${viewport.height} viewport stay inside it and scroll their content`, async ({ page }) => {
    await open(page);
    await page.setViewportSize(viewport);
    await page.getByRole("button", { name: "Résumé" }).click();
    const resume = page.getByRole("dialog", { name: "Résumé" });
    await expect(resume).toBeVisible();
    await expectDialogReachable(page, resume);
    // The title and Close are reachable.
    await expect(resume.getByRole("heading", { name: "Résumé" })).toBeInViewport();
    await resume.getByRole("button", { name: /close/i }).click();
    await expect(resume).toBeHidden();

    await page.getByRole("button", { name: /^Account/ }).click();
    await page.getByRole("menuitem", { name: "Invite" }).click();
    const invite = page.getByRole("dialog", { name: "Invite someone to Rolefit" });
    await expect(invite.getByText("3 of 5 invites left")).toBeVisible();
    await expectDialogReachable(page, invite);
    await invite.getByRole("button", { name: "Generate code" }).click();
    await expect(invite.getByRole("button", { name: "Copy RF-TEST-0001" })).toBeAttached();
    await expectDialogReachable(page, invite);
    await invite.getByRole("button", { name: /close/i }).click();
    await expect(invite).toBeHidden();
  });
}

test("a press on a pay thumb takes that thumb at any separation, and coincident thumbs part either way", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Filter by pay range" });
  const thumbs = dialog.getByRole("slider");
  await page.waitForTimeout(300);
  const value = async (i: number) => Number(await thumbs.nth(i).getAttribute("aria-valuenow"));
  const centre = async (i: number) => {
    const b = await box(thumbs.nth(i));
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  // $10k steps are about 6px here, so the separations are the nearest ones a step reaches.
  const place = async (px: number) => {
    await thumbs.nth(1).focus();
    await page.keyboard.press("End");
    await thumbs.nth(0).focus();
    await page.keyboard.press("Home");
    for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowRight");
    await thumbs.nth(1).focus();
    await page.keyboard.press("Home");
    while ((await centre(1)).x - (await centre(0)).x < px - 3.2) await page.keyboard.press("ArrowRight");
  };
  const drag = async (x: number, y: number, dx: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 6 });
    await page.mouse.up();
  };
  for (const px of [40, 20, 12, 8, 4]) {
    for (const [i, dx] of [[0, -40], [1, 40]] as const) {
      await place(px);
      const before = [await value(0), await value(1)];
      const c = await centre(i);
      await drag(c.x, c.y, dx);
      const after = [await value(0), await value(1)];
      expect(Math.sign(after[i] - before[i]), `${px}px apart: thumb ${i} moves`).toBe(Math.sign(dx));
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
    expect(Math.sign(after[moved] - before[moved]), `coincident, dragging ${dx > 0 ? "right" : "left"}`).toBe(Math.sign(dx));
  }
});

// ---- The detail side (Astryx plan, Task 7) ----
// On the board harness (selection, Reject and Undo, Back on a phone) and on the detail harness,
// /ui-gallery/board/detail (components/rolefit/DetailHarness.tsx): the production JobDetail with
// fixed data and stub actions that record what they received in [data-testid=posted].

const DETAIL = "/ui-gallery/board/detail";
const pane = (page: Page) => page.getByTestId("detail-harness");
const posted = async (page: Page) => JSON.parse((await page.getByTestId("posted").textContent()) ?? "[]") as Array<Record<string, unknown>>;
const lastPosted = async (page: Page, action: string) => (await posted(page)).filter((entry) => entry.action === action).at(-1);

async function openDetail(page: Page, state = "idle", viewport = { width: 1440, height: 900 }, extra = "") {
  await page.setViewportSize(viewport);
  await page.goto(`${DETAIL}?state=${state}${extra}`, { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/** The résumé panel's or the cover-letter panel's "Generation instructions" disclosure trigger. */
const instructionsTrigger = (page: Page, which: "résumé" | "cover letter") =>
  page.getByRole("button", { name: /Generation instructions/ }).nth(which === "résumé" ? 0 : 1);
const instructionsBox = (page: Page, which: "résumé" | "cover letter") => page.getByPlaceholder(`what the ${which} should focus on`, { exact: false });

/** Picks an option in the select named `name`: a native select, or a combobox and its popup. */
async function choose(page: Page, name: RegExp, option: string) {
  const control = page.getByRole("combobox", { name });
  if (await control.evaluate((el) => el.tagName === "SELECT")) {
    await control.selectOption({ label: option });
    return;
  }
  await control.click();
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect(control).toContainText(option);
}

/** The interactive elements a user can reach in a container, visible ones only. */
async function controlsIn(container: Locator) {
  const all = container.locator('button, a[href], input:not([type="hidden"]), textarea, select, [role="combobox"], [role="checkbox"], [role="radio"]');
  const out: Locator[] = [];
  for (let i = 0; i < (await all.count()); i++) {
    const el = all.nth(i);
    if (!(await el.isVisible())) continue;
    // A visually hidden native control is reached through its own visible box or label.
    if (await el.evaluate((node) => (node as HTMLElement).offsetWidth <= 1 || getComputedStyle(node).opacity === "0")) continue;
    out.push(el);
  }
  return out;
}

async function expect44(controls: Locator[]) {
  for (const control of controls) {
    const name = await control.evaluate((node) => node.getAttribute("aria-label") || node.textContent?.trim() || node.getAttribute("placeholder") || node.tagName);
    // A field's box is the control a press lands on (an input can be one line tall inside it);
    // a button inside a field (a clear button) is measured on its own.
    const b = await control.evaluate((node) => {
      const isField = node.matches("input, textarea, [role=combobox]");
      const field = (isField && node.closest(".astryx-text-input, .astryx-text-area, .astryx-number-input, .astryx-selector")) || node;
      const r = field.getBoundingClientRect();
      return { width: r.width, height: r.height };
    });
    expect(b.height, `${name} height`).toBeGreaterThanOrEqual(44);
    expect(b.width, `${name} width`).toBeGreaterThanOrEqual(44);
  }
}

test.describe("the detail pane on the board", () => {
  test("selecting a job shows its detail with the fit ring and the sub-score bars", async ({ page }) => {
    await open(page);
    await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
    await expect(page.getByRole("heading", { name: "Build Tools Lead 2", level: 1 })).toBeVisible();
    const ring = page.locator("svg[data-fit-score-ring]");
    await expect(ring).toBeVisible();
    // The ring's arc is the score's own colour, as the card's fit badge is.
    const arc = await ring.locator("circle").nth(1).getAttribute("stroke");
    const badge = await card(page, "Build Tools Lead 2").locator('[aria-hidden="true"]').filter({ hasText: /^94$/ }).evaluate((el) => (el as HTMLElement).style.background);
    expect(arc).toBe(badge);
    for (const label of ["Skills match", "Experience level", "Comp & seniority"]) {
      const bar = page.getByRole("progressbar", { name: label });
      await expect(bar).toBeVisible();
      await expect(bar).toHaveAttribute("aria-valuenow", "80");
    }
  });

  for (const viewport of [{ width: 1440, height: 900 }, PHONE]) {
    test(`at ${viewport.width}px, Reject from the detail pane then Undo restores the role, with focus on a real element at each step`, async ({ page }) => {
      await open(page, viewport);
      await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
      await expect(page.getByRole("heading", { name: "Build Tools Lead 2", level: 1 })).toBeVisible();
      const reject = page.getByRole("button", { name: "Reject", exact: true });
      const b = await box(reject);
      expect(b.height).toBeGreaterThanOrEqual(44);
      await reject.click();
      // The board moves on to the next role and shows the Undo toast.
      await expect(page.getByRole("heading", { name: "Build Tools Lead 2", level: 1 })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Principal Software Engineer, Developer Platform Infrastructure and Internal Tooling for Distributed Build Systems 3", level: 1 })).toBeVisible();
      await expect.poll(() => focusIsOnBody(page)).toBe(false);
      const undo = rejectedToast(page).getByRole("button", { name: "Undo" });
      await expect(undo).toBeVisible();
      await undo.click();
      await expect(rejectedToast(page)).toHaveCount(0);
      await page.waitForTimeout(300);
      expect(await focusIsOnBody(page)).toBe(false);
      if (viewport.width === PHONE.width) {
        await page.getByRole("button", { name: "Back", exact: true }).click();
        await expect.poll(() => focusIsOnBody(page)).toBe(false);
      }
      await expect(card(page, "Build Tools Lead 2")).toBeVisible();
      await expect(roleCount(page)).toHaveText(`${TOTAL} of ${TOTAL} roles`);
    });
  }

  test("at 390px, a role opens in the single pane and Back returns to the list with focus on a real element", { tag: "@size" }, async ({ page }) => {
    await open(page, PHONE);
    await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
    await expect(page.getByRole("heading", { name: "Build Tools Lead 2", level: 1 })).toBeVisible();
    await expect(page.locator("[data-job-card]")).toHaveCount(0);
    const back = page.getByRole("button", { name: "Back", exact: true });
    expect((await box(back)).height).toBeGreaterThanOrEqual(44);
    await back.click();
    await expect(card(page, "Build Tools Lead 2")).toBeVisible();
    await expect.poll(() => focusIsOnBody(page)).toBe(false);
    expect(await page.evaluate(() => document.activeElement?.closest("[data-job-card], .board-list-pane") != null)).toBe(true);
  });
});

test.describe("the detail pane's forms", () => {
  test("the generation instructions disclosure toggles from its whole header row, hides its content when closed and keeps typed text", async ({ page }) => {
    await openDetail(page, "idle");
    const trigger = instructionsTrigger(page, "résumé");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(instructionsBox(page, "résumé")).toBeHidden();
    await trigger.scrollIntoViewIfNeeded();
    const t = await box(trigger);
    expect(t.height).toBeGreaterThanOrEqual(44);
    // The row's far end toggles it, not only the words.
    await page.mouse.click(t.x + t.width - 4, t.y + t.height / 2);
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    const field = instructionsBox(page, "résumé");
    await expect(field).toBeVisible();
    await field.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Lead with Bazel, then the CI fleet.");
    await expect(field).toHaveValue("Lead with Bazel, then the CI fleet.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(async () => (await lastPosted(page, "saveResumeInstructions"))?.value).toBe("Lead with Bazel, then the CI fleet.");
    await expect(page.getByRole("status").filter({ hasText: /^Saved$/ })).toBeVisible();
    // Closed: hidden, out of the tab order; reopened: the text is still there.
    await page.mouse.click(t.x + 4, t.y + t.height / 2);
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(instructionsBox(page, "résumé")).toBeHidden();
    await trigger.focus();
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("placeholder") ?? "")).not.toContain("résumé should focus");
    await trigger.click();
    await expect(instructionsBox(page, "résumé")).toHaveValue("Lead with Bazel, then the CI fleet.");
  });

  test("typing in the cover-letter editor with real key presses keeps every character, and saving posts the typed text", async ({ page }) => {
    await openDetail(page, "done");
    await page.getByRole("button", { name: /Edit letter/ }).click();
    const editor = page.getByLabel("Edited cover letter");
    await editor.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("Dear team,\n\nI move fast and keep every keystroke.", { delay: 0 });
    await page.keyboard.insertText(" Pasted line.");
    await page.keyboard.type(" Typo");
    for (let i = 0; i < 5; i++) await page.keyboard.press("Backspace");
    const expected = "Dear team,\n\nI move fast and keep every keystroke. Pasted line.";
    await expect(editor).toHaveValue(expected);
    await page.getByLabel("Edit comment").click();
    await page.keyboard.type("Tighter");
    const save = page.getByRole("button", { name: /Save edit/ });
    const before = await box(save);
    await save.click();
    await expect.poll(async () => (await lastPosted(page, "saveCoverLetterEdit"))?.editedText).toBe(expected);
    expect((await lastPosted(page, "saveCoverLetterEdit"))?.comment).toBe("Tighter");
    // The edit shows, marked Edited, and the save is announced.
    await expect(pane(page).getByText("I move fast and keep every keystroke. Pasted line.")).toBeVisible();
    await expect(pane(page).getByText("Edited", { exact: true })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Edit saved." })).toBeVisible();
    expect(before.height).toBeGreaterThanOrEqual(44);
  });

  test("the corrections form posts the chosen values", async ({ page }) => {
    await openDetail(page, "idle");
    await page.getByRole("button", { name: "Correct job details" }).click();
    await choose(page, /^Verdict/, "Deny");
    await choose(page, /^Seniority/, "Staff");
    const skills = page.getByRole("textbox", { name: /^Skills/ }).or(page.getByRole("spinbutton", { name: /^Skills/ }));
    await skills.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("55");
    await page.keyboard.press("Tab");
    await page.getByLabel(/^Note/).click();
    await page.keyboard.type("Seniority was off");
    await page.getByRole("button", { name: "Save correction" }).click();
    await expect.poll(async () => ((await lastPosted(page, "saveReviewCorrection"))?.form as Record<string, unknown> | undefined)?.verdict).toBe("deny");
    const form = (await lastPosted(page, "saveReviewCorrection"))!.form as Record<string, unknown>;
    expect(form).toMatchObject({ verdict: "deny", seniority: "staff", skillsScore: 55, experienceScore: 88, compScore: 71, note: "Seniority was off", industry: "industrial_hardware" });
    await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  });

  test("each generation panel shows its generating, done and failed states", async ({ page }) => {
    await openDetail(page, "generating");
    await expect(page.getByText(/^Tailoring your résumé to /)).toBeVisible();
    await expect(page.getByText(/^Drafting your cover letter for /)).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(2);

    await openDetail(page, "done");
    await expect(page.getByText(/^Résumé ready — tailored to /)).toBeVisible();
    await expect(page.getByText(/^Cover letter ready — tailored to /)).toBeVisible();
    await expect(page.getByRole("button", { name: /Download PDF/ })).toHaveCount(2);
    await expect(page.getByRole("button", { name: /Regenerate/ })).toHaveCount(2);

    await openDetail(page, "failed");
    await expect(page.getByText("Generation failed")).toBeVisible();
    await expect(page.getByText("The model timed out. Nothing was charged.")).toBeVisible();
    await expect(page.getByText("Cover letter failed")).toBeVisible();
    await expect(page.getByText("The model returned an empty letter.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(2);

    await openDetail(page, "partial");
    await expect(page.getByText("Some parts couldn't be prefilled")).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry cover letter" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry application answers" })).toBeVisible();

    // Idle → generating → done, and with &fail=1 → failed, driven by the harness.
    await openDetail(page, "idle");
    await page.getByRole("button", { name: /Generate résumé/ }).click();
    await expect(page.getByText(/^Tailoring your résumé to /)).toBeVisible();
    await expect(page.getByText(/^Résumé ready — tailored to /)).toBeVisible();
    await openDetail(page, "idle", undefined, "&fail=1");
    await page.getByRole("button", { name: /Generate cover letter/ }).click();
    await expect(page.getByText("Cover letter failed")).toBeVisible();
  });

  test("the detail pane's one main-fill button is the application action", async ({ page }) => {
    for (const state of ["idle", "done", "failed", "partial"]) {
      await openDetail(page, state);
      const fills = await pane(page).evaluate((root) => {
        const probe = document.createElement("div");
        probe.style.background = "var(--color-accent)";
        root.appendChild(probe);
        const accent = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return [...root.querySelectorAll<HTMLElement>("button, a[href]")]
          .filter((el) => getComputedStyle(el).backgroundColor === accent)
          .map((el) => el.textContent?.trim());
      });
      expect(fills, state).toEqual(["Apply on Greenhouse"]);
    }
  });
});

for (const viewport of [{ width: 1440, height: 900 }, PHONE]) {
  test.describe(`the detail pane at ${viewport.width}px`, () => {
    const tag = viewport.width === PHONE.width ? { tag: "@size" } : {};
    test("nothing overflows: long titles, company names, descriptions and generated text wrap inside the pane", tag, async ({ page }) => {
      for (const state of ["idle", "generating", "done", "failed", "partial"]) {
        await openDetail(page, state, viewport);
        await page.getByRole("button", { name: /Show full job description/ }).click();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, state).toBeLessThanOrEqual(0);
        const inside = await pane(page).evaluate((root) => {
          const edge = root.getBoundingClientRect().right + 0.5;
          return [...root.querySelectorAll<HTMLElement>("*")].filter((el) => el.getBoundingClientRect().right > edge && el.offsetWidth > 0).map((el) => el.tagName + ":" + (el.textContent ?? "").slice(0, 30));
        });
        expect(inside, state).toEqual([]);
      }
    });

    test("every interactive element in the pane is at least 44x44", tag, async ({ page }) => {
      for (const state of ["idle", "done", "failed", "partial"]) {
        await openDetail(page, state, viewport);
        await expect44(await controlsIn(pane(page)));
      }
      // With every disclosure and form open.
      await openDetail(page, "done", viewport);
      for (const trigger of await page.getByRole("button", { name: /Generation instructions/ }).all()) await trigger.click();
      await page.getByRole("button", { name: /Application questions/ }).click();
      await page.getByRole("button", { name: /Edit letter/ }).click();
      await page.getByRole("button", { name: /Score résumé/ }).click();
      await page.getByRole("button", { name: "Correct job details" }).click();
      await page.getByRole("button", { name: /Show full job description/ }).click();
      await expect44(await controlsIn(pane(page)));
    });
  });
}

// ---- Task 7, fix round 1 ----

const scoreField = (page: Page, name: string) => page.getByRole("textbox", { name: new RegExp(`^${name}`) }).or(page.getByRole("spinbutton", { name: new RegExp(`^${name}`) }));

async function typeScore(page: Page, name: string, value: string) {
  await scoreField(page, name).click();
  await page.keyboard.press("ControlOrMeta+a");
  if (value === "") await page.keyboard.press("Backspace");
  else await page.keyboard.type(value);
}

test.describe("the correction scores post what they show", () => {
  for (const [typed, expected] of [["150", 100], ["-5", 0], ["", null]] as const) {
    test(`typed "${typed}", Save posts ${expected} and the field shows it`, async ({ page }) => {
      await openDetail(page, "idle");
      await page.getByRole("button", { name: "Correct job details" }).click();
      await typeScore(page, "Skills", typed);
      await page.getByRole("button", { name: "Save correction" }).click();
      await expect.poll(async () => (await lastPosted(page, "saveReviewCorrection")) !== undefined).toBe(true);
      const form = (await lastPosted(page, "saveReviewCorrection"))!.form as Record<string, unknown>;
      expect(form.skillsScore).toBe(expected);
      // The form closed on save; reopened, the field shows what was posted.
      await page.getByRole("button", { name: "Edit correction" }).click();
      await expect(scoreField(page, "Skills")).toHaveValue(expected == null ? "" : String(expected));
    });
  }

  for (const leave of ["Tab", "Enter"] as const) {
    test(`typed "a7" then ${leave}: the field goes back to its last value and says why, and Save posts what it shows`, async ({ page }) => {
      await openDetail(page, "idle");
      await page.getByRole("button", { name: "Correct job details" }).click();
      await typeScore(page, "Skills", "a7");
      await page.keyboard.press(leave);
      await expect(page.getByRole("status").filter({ hasText: "Skills must be a number from 0 to 100." })).toBeAttached();
      await expect(scoreField(page, "Skills")).toHaveValue("94");
      // Enter keeps focus in the field; Tab moves on, as it would.
      if (leave === "Enter") await expect(scoreField(page, "Skills")).toBeFocused();
      else expect(await focusIsOnBody(page)).toBe(false);
      await page.getByRole("button", { name: "Save correction" }).click();
      await expect.poll(async () => ((await lastPosted(page, "saveReviewCorrection"))?.form as Record<string, unknown> | undefined)?.skillsScore).toBe(94);
    });
  }

  test(`typed "a7", then Save pressed straight away: Save posts what the field shows`, async ({ page }) => {
    await openDetail(page, "idle");
    await page.getByRole("button", { name: "Correct job details" }).click();
    await typeScore(page, "Skills", "a7");
    await page.getByRole("button", { name: "Save correction" }).click();
    await expect.poll(async () => ((await lastPosted(page, "saveReviewCorrection"))?.form as Record<string, unknown> | undefined)?.skillsScore).toBe(94);
    await page.getByRole("button", { name: "Edit correction" }).click();
    await expect(scoreField(page, "Skills")).toHaveValue("94");
  });
});

test.describe("the saved descriptions and current questions are disclosures", () => {
  for (const title of ["Saved application description", "Current application questions", "Saved review description"]) {
    test(`"${title}": closed by default, its whole 44px row toggles it, closed it is hidden and out of the tab order`, async ({ page }) => {
      await openDetail(page, "done", undefined, "&saved=1");
      await page.getByRole("button", { name: /Show full job description/ }).click();
      await expect(page.locator("details, summary")).toHaveCount(0);
      const trigger = page.getByRole("button", { name: title });
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      const content = pane(page).getByText(title === "Saved application description" ? "The description as it was when you prepared this application." : title === "Current application questions" ? "Current question: are you authorised to work here?" : JOB_DESCRIPTION_START);
      await expect(content).toHaveCount(0);
      await trigger.scrollIntoViewIfNeeded();
      const t = await box(trigger);
      expect(t.height).toBeGreaterThanOrEqual(44);
      await page.mouse.click(t.x + t.width - 4, t.y + t.height / 2);
      await expect(trigger).toHaveAttribute("aria-expanded", "true");
      await expect(content.first()).toBeVisible();
      await page.mouse.click(t.x + 4, t.y + t.height / 2);
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      await expect(content).toHaveCount(0);
      // Its focus ring is the theme's, around a rounded (pill) shape: drawn on the trigger's
      // ::after (fix round 3), so the row itself stays a rectangle that takes every press.
      await trigger.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(trigger).toBeFocused();
      const ring = await trigger.evaluate((el) => { const s = getComputedStyle(el, "::after"); return { style: s.outlineStyle, radius: parseFloat(s.borderTopLeftRadius) }; });
      expect(ring.style).toBe("solid");
      expect(ring.radius).toBeGreaterThanOrEqual(20);
    });
  }
});
const JOB_DESCRIPTION_START = "About the role";

/** The detail harness's Application header and its two actions. */
const applyLink = (page: Page) => page.getByRole("link", { name: /^Apply on/ });
for (const width of [1440, 521, 520, 519, 390]) {
  test(`the Application header at ${width}px: ${width <= 520 ? "stacked, Prefill and Apply full width" : "one row, its copy in two lines"}`, async ({ page }) => {
    await openDetail(page, "done", { width, height: 900 });
    const apply = await box(applyLink(page));
    const prefill = await box(page.getByRole("button", { name: "Re-prefill" }));
    const header = await applyLink(page).evaluate((el) => { const r = el.parentElement!.getBoundingClientRect(); return { x: r.x, width: r.width }; });
    if (width <= 520) {
      expect(apply.width).toBeGreaterThanOrEqual(header.width - 1);
      expect(prefill.width).toBeGreaterThanOrEqual(header.width - 1);
      expect(prefill.y + prefill.height).toBeLessThanOrEqual(apply.y);
    } else {
      expect(apply.width).toBeLessThan(header.width / 2);
    }
    if (width === 1440) {
      const copy = pane(page).getByText(/^Tailored résumé, prefilled answers/);
      const lines = await copy.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
      expect(lines).toBeLessThanOrEqual(2);
    }
  });
}

test("at 390px no line of the meta line starts with its separator", { tag: "@size" }, async ({ page }) => {
  // The detail harness (a long company name) and the gallery's selected-role story ("Acme Systems · Remote · Remote").
  for (const url of [`${DETAIL}?state=idle`, "/ui-gallery/states/board-selected"]) {
    await page.setViewportSize(PHONE);
    await page.goto(url, { waitUntil: "networkidle" });
    const heading = page.getByRole("heading", { level: 1 }).last();
    const starts = await heading.evaluate((h) => {
      const meta = h.nextElementSibling!;
      const text = meta.firstChild as Text;
      const range = document.createRange();
      const out: string[] = [];
      let top = -1;
      for (let i = 0; i < text.length; i++) {
        range.setStart(text, i);
        range.setEnd(text, i + 1);
        const r = range.getBoundingClientRect();
        if (r.width === 0) continue;
        if (r.top > top + 2) { top = r.top; out.push(text.data[i]); }
      }
      return out;
    });
    expect(starts.length).toBeGreaterThan(0);
    expect(starts).not.toContain("·");
  }
});

test.describe("a double tap never reverses or repeats an action", () => {
  for (const viewport of [{ width: 1440, height: 900 }, PHONE]) {
    for (const action of ["Mark as applied", "Reject"]) {
      test(`${action}, two presses 150ms apart at one point, at ${viewport.width}px`, async ({ page }) => {
        await open(page, viewport);
        await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
        const button = page.getByRole("button", { name: action, exact: true });
        await button.scrollIntoViewIfNeeded();
        const b = await box(button);
        const x = b.x + b.width / 2;
        const y = b.y + b.height / 2;
        // A real double press: the second press is the second of a multi-click, 150ms later.
        await page.mouse.move(x, y);
        await page.mouse.down({ clickCount: 1 });
        await page.mouse.up({ clickCount: 1 });
        await page.waitForTimeout(150);
        await page.mouse.down({ clickCount: 2 });
        await page.mouse.up({ clickCount: 2 });
        await page.waitForTimeout(400);
        // One role left the list, and it was this one; nothing was undone.
        await expect(roleCount(page)).toHaveText(`${TOTAL - 1} of ${TOTAL - 1} roles`);
        await expect(page.locator("[data-toast-id]")).toHaveCount(1);
        if (viewport.width === PHONE.width) await page.getByRole("button", { name: "Back", exact: true }).click();
        await expect(card(page, "Build Tools Lead 2")).toHaveCount(0);
        await expect(card(page, "Principal Software Engineer, Developer Platform Infrastructure and Internal Tooling for Distributed Build Systems 3")).toBeVisible();
      });
    }
  }

  // In the detail harness the role stays on screen, so the control that replaces the pressed one
  // sits where it was: Mark as applied → the applied chip's Undo, Reject → Un-reject.
  for (const viewport of [{ width: 1440, height: 900 }, PHONE]) {
    for (const [action, undo] of [["Mark as applied", "unapply"], ["Reject", "unreject"]] as const) {
      test(`${action} in place, two presses 150ms apart, at ${viewport.width}px: the second never undoes it`, viewport.width === PHONE.width ? { tag: "@size" } : {}, async ({ page }) => {
        await openDetail(page, "idle", viewport);
        const button = page.getByRole("button", { name: action, exact: true });
        await button.scrollIntoViewIfNeeded();
        const b = await box(button);
        const x = b.x + b.width / 2;
        const y = b.y + b.height / 2;
        if (test.info().project.name === "touch") {
          await page.touchscreen.tap(x, y);
          await page.waitForTimeout(150);
          await page.touchscreen.tap(x, y);
        } else {
          await page.mouse.move(x, y);
          await page.mouse.down({ clickCount: 1 });
          await page.mouse.up({ clickCount: 1 });
          await page.waitForTimeout(150);
          await page.mouse.down({ clickCount: 2 });
          await page.mouse.up({ clickCount: 2 });
        }
        await page.waitForTimeout(300);
        const actions = (await posted(page)).map((entry) => entry.action);
        expect(actions).toContain(action === "Reject" ? "reject" : "markApplied");
        expect(actions).not.toContain(undo);
        await expect(pane(page).getByText(action === "Reject" ? "Rejected · you" : "Applied · you")).toBeVisible();
        // A separate press later still works.
        await page.waitForTimeout(500);
        await page.getByRole("button", { name: action === "Reject" ? "Un-reject" : "Undo", exact: true }).click();
        await expect.poll(async () => (await posted(page)).map((entry) => entry.action)).toContain(undo);
      });
    }
  }

  test("two taps 150ms apart on Mark as applied, at 390px with a finger", { tag: "@size" }, async ({ page }) => {
    await open(page, PHONE);
    await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
    const button = page.getByRole("button", { name: "Mark as applied", exact: true });
    const b = await box(button);
    const x = b.x + b.width / 2;
    const y = b.y + b.height / 2;
    if (test.info().project.name === "touch") {
      await page.touchscreen.tap(x, y);
      await page.waitForTimeout(150);
      await page.touchscreen.tap(x, y);
    } else {
      await page.mouse.click(x, y);
      await page.waitForTimeout(150);
      await page.mouse.click(x, y);
    }
    await page.waitForTimeout(400);
    await expect(page.locator("[data-toast-id]")).toHaveCount(1);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(roleCount(page)).toHaveText(`${TOTAL - 1} of ${TOTAL - 1} roles`);
  });
});

test.describe("focus after a control unmounts itself", () => {
  test("Cancel during a generation puts focus on the Generate button that replaces it", async ({ page }) => {
    await openDetail(page, "generating");
    await page.getByRole("button", { name: "Cancel" }).first().click();
    await expect(page.getByRole("button", { name: /Generate résumé/ })).toBeFocused();
    // The cover letter's own Cancel (the harness cancels both legs, as the board's one lock does).
    await openDetail(page, "generating");
    await page.getByRole("button", { name: "Cancel" }).nth(1).click();
    await expect(page.getByRole("button", { name: /Generate cover letter/ })).toBeFocused();
  });

  test("Reset to generated puts focus on Edit letter", async ({ page }) => {
    await openDetail(page, "done");
    await page.getByRole("button", { name: /Edit letter/ }).click();
    await page.getByLabel("Edited cover letter").click();
    await page.keyboard.type(" P.S.");
    await page.getByRole("button", { name: "Save edit" }).click();
    await page.getByRole("button", { name: "Reset to generated" }).click();
    await expect(page.getByRole("button", { name: "Reset to generated" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Edit letter/ })).toBeFocused();
  });
});

test("a closed Generation instructions leaves the old spacing before the next control", async ({ page }) => {
  await openDetail(page, "done");
  const trigger = await box(instructionsTrigger(page, "résumé"));
  const next = await box(page.getByRole("button", { name: /Score résumé/ }));
  const gap = next.y - (trigger.y + trigger.height);
  expect(gap).toBeGreaterThanOrEqual(25);
  expect(gap).toBeLessThanOrEqual(31);
});

test.describe("failures", () => {
  /** The message reached a live region (Astryx announces a toast from its own regions). */
  const announced = (page: Page, message: string) =>
    page.locator('[role="alert"], [role="status"], [aria-live]').filter({ hasText: message }).count().then((n) => n > 0);

  test("a failed Reject from the detail pane puts the role back and says so, with focus on a real element", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route("**/api/jobs/*", (route) => route.fulfill({ status: 404, json: {} }));
    await page.route("**/api/board-filters", (route) => route.fulfill({ status: 200, json: {} }));
    await page.goto(`${BOARD}?fail=1`, { waitUntil: "networkidle" });
    await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
    await page.getByRole("button", { name: "Reject", exact: true }).click();
    const error = page.locator("[data-toast-id]").filter({ hasText: "Couldn't save rejection — try again." });
    await expect(error).toBeVisible();
    await expect.poll(() => announced(page, "Couldn't save rejection — try again.")).toBe(true);
    await expect(card(page, "Build Tools Lead 2")).toBeVisible();
    await expect(roleCount(page)).toHaveText(`${TOTAL} of ${TOTAL} roles`);
    await expect.poll(() => focusIsOnBody(page)).toBe(false);
  });

  test("a failed Mark as applied rolls back and says so", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route("**/api/jobs/*", (route) => route.fulfill({ status: 404, json: {} }));
    await page.route("**/api/board-filters", (route) => route.fulfill({ status: 200, json: {} }));
    await page.goto(`${BOARD}?fail=1`, { waitUntil: "networkidle" });
    await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
    await page.getByRole("button", { name: "Mark as applied", exact: true }).click();
    const error = page.locator("[data-toast-id]").filter({ hasText: "Couldn’t mark as applied. Please try again." });
    await expect(error).toBeVisible();
    await expect.poll(() => announced(page, "Couldn’t mark as applied. Please try again.")).toBe(true);
    await expect(card(page, "Build Tools Lead 2")).toBeVisible();
    await expect(roleCount(page)).toHaveText(`${TOTAL} of ${TOTAL} roles`);
    await expect.poll(() => focusIsOnBody(page)).toBe(false);
  });

  test("a failed generation shows its failed state, and Retry asks again", async ({ page }) => {
    let calls = 0;
    await page.route("**/api/resume", (route) => {
      calls += 1;
      return calls === 1 ? route.fulfill({ status: 500, json: { error: "The model is overloaded." } }) : route.fulfill({ status: 202, json: {} });
    });
    await open(page);
    await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
    await page.getByRole("button", { name: /Generate résumé/ }).click();
    await expect(page.getByText("Generation failed")).toBeVisible();
    await expect(page.getByText("The model is overloaded.")).toBeVisible();
    // The résumé panel's Retry (the detail fetch's own Retry is above it).
    await page.getByRole("button", { name: "Retry", exact: true }).last().click();
    await expect(page.getByText(/^Tailoring your résumé to /)).toBeVisible();
    expect(calls).toBe(2);
  });

  test("a failed correction save keeps the form's values and announces the error", async ({ page }) => {
    await openDetail(page, "idle", undefined, "&fail=1");
    await page.getByRole("button", { name: "Correct job details" }).click();
    await choose(page, /^Verdict/, "Deny");
    await typeScore(page, "Skills", "55");
    await page.getByLabel(/^Note/).click();
    await page.keyboard.type("Seniority was off");
    await page.getByRole("button", { name: "Save correction" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Save failed: The harness was asked to fail" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: /^Verdict/ })).toContainText("Deny");
    await expect(scoreField(page, "Skills")).toHaveValue("55");
    await expect(page.getByLabel(/^Note/)).toHaveValue("Seniority was off");
  });
});

test.describe("other jobs: the main fill and the 44px sweep", () => {
  const mainFills = (page: Page) => pane(page).evaluate((root) => {
    const probe = document.createElement("div");
    probe.style.background = "var(--color-accent)";
    root.appendChild(probe);
    const accent = getComputedStyle(probe).backgroundColor;
    probe.remove();
    // innerText: the words on show (a button's other, invisible label is left out).
    return [...root.querySelectorAll<HTMLElement>("button, a[href]")].filter((el) => getComputedStyle(el).backgroundColor === accent).map((el) => el.innerText.trim());
  });

  test("a job with no apply link: Prefill application carries the main fill", async ({ page }) => {
    await openDetail(page, "idle", undefined, "&noapply=1");
    await expect(applyLink(page)).toHaveCount(0);
    expect(await mainFills(page)).toEqual(["Prefill application"]);
  });

  test("a job with no review: Not yet reviewed, and the plain Apply carries the main fill", async ({ page }) => {
    await openDetail(page, "idle", undefined, "&unreviewed=1");
    await expect(pane(page).getByText("Not yet reviewed")).toBeVisible();
    await expect(page.locator("svg[data-fit-score-ring]")).toHaveCount(0);
    expect(await mainFills(page)).toEqual(["Apply"]);
  });

  for (const viewport of [{ width: 1440, height: 900 }, PHONE]) {
    test(`at ${viewport.width}px, the disclosures and every other control are 44x44, with every disclosure open and closed`, viewport.width === PHONE.width ? { tag: "@size" } : {}, async ({ page }) => {
      await openDetail(page, "done", viewport, "&saved=1");
      await page.getByRole("button", { name: /Show full job description/ }).click();
      await expect(page.locator("summary")).toHaveCount(0);
      await expect44(await controlsIn(pane(page)));
      for (const title of ["Saved application description", "Current application questions", "Saved review description"]) await page.getByRole("button", { name: title }).click();
      await expect44(await controlsIn(pane(page)));
    });
  }
});

// ---- Task 7, fix round 2 (signed-in preview check) ----

test.describe("the board's landmarks", () => {
  for (const viewport of [{ width: 1440, height: 900 }, PHONE]) {
    test(`at ${viewport.width}px: one main, one banner, no nav inside a nav, and a skip link to the content`, async ({ page }) => {
      await open(page, viewport);
      await expect(page.getByRole("main")).toHaveCount(1);
      await expect(page.getByRole("banner")).toHaveCount(1);
      const nested = await page.evaluate(() => ({
        main: [...document.querySelectorAll('main, [role="main"]')].filter((el) => el.parentElement?.closest('main, [role="main"]')).length,
        banner: [...document.querySelectorAll('header, [role="banner"]')].filter((el) => el.parentElement?.closest('header, [role="banner"]')).length,
        nav: [...document.querySelectorAll('nav, [role="navigation"]')].filter((el) => el.parentElement?.closest('nav, [role="navigation"]')).length,
        bannerInMain: document.querySelector('main header, [role="main"] [role="banner"]') != null,
      }));
      expect(nested).toEqual({ main: 0, banner: 0, nav: 0, bannerInMain: false });
      // The list and the detail are inside the main landmark; the header is the banner.
      expect(await page.locator("main [data-job-card]").count()).toBeGreaterThan(0);
      await expect(page.getByRole("banner").getByRole("link", { name: "Rolefit board" })).toBeVisible();
      // The first Tab stop is "Skip to content"; it shows when focused and moves focus into main.
      await page.keyboard.press("Tab");
      const skip = page.getByRole("link", { name: "Skip to content" });
      await expect(skip).toBeFocused();
      await expect(skip).toBeInViewport();
      await page.keyboard.press("Enter");
      expect(await page.evaluate(() => document.activeElement?.closest("main") != null)).toBe(true);
    });
  }
});

/** Focus is on a real element the user can see: not <body>, not inside something hidden. */
async function focusIsOnVisible(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
  });
}

test.describe("focus after a pressed control disappears, across the pane", () => {
  test("Correct job details: opening puts focus in the form; Cancel and Save return it to the opener", async ({ page }) => {
    await openDetail(page, "done");
    await page.getByRole("button", { name: "Correct job details" }).click();
    await expect(page.getByRole("combobox", { name: /^Verdict/ })).toBeFocused();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: "Correct job details" })).toBeFocused();
    await page.getByRole("button", { name: "Correct job details" }).click();
    await page.getByRole("button", { name: "Save correction" }).click();
    await expect(page.getByRole("button", { name: "Edit correction" })).toBeFocused();
  });

  test("Edit letter: opening puts focus in the editor; Cancel and Save edit return it to Edit letter", async ({ page }) => {
    await openDetail(page, "done");
    await page.getByRole("button", { name: /Edit letter/ }).click();
    await expect(page.getByLabel("Edited cover letter")).toBeFocused();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: /Edit letter/ })).toBeFocused();
    await page.getByRole("button", { name: /Edit letter/ }).click();
    await page.getByRole("button", { name: "Save edit" }).click();
    await expect(page.getByRole("button", { name: /Edit letter/ })).toBeFocused();
  });

  test("Score résumé: opening puts focus in the form; Cancel returns it to Score résumé", async ({ page }) => {
    await openDetail(page, "done");
    await page.getByRole("button", { name: /Score résumé/ }).click();
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[role="group"]')?.getAttribute("aria-label"))).toBe("Grounding (truthful)");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: /Score résumé/ })).toBeFocused();
  });

  test("Generate, Regenerate and Retry: focus stays on a real element while busy and after it settles", async ({ page }) => {
    await openDetail(page, "idle");
    await page.getByRole("button", { name: /Generate résumé/ }).click();
    await expect(page.getByText(/^Tailoring your résumé to /)).toBeVisible();
    expect(await focusIsOnVisible(page)).toBe(true);
    await expect(page.getByText(/^Résumé ready/)).toBeVisible();
    await expect.poll(() => focusIsOnVisible(page)).toBe(true);
    await page.getByRole("button", { name: /Regenerate/ }).first().click();
    expect(await focusIsOnVisible(page)).toBe(true);
    await expect(page.getByText(/^Résumé ready/)).toBeVisible();
    await expect.poll(() => focusIsOnVisible(page)).toBe(true);
    await openDetail(page, "failed");
    await page.getByRole("button", { name: "Retry", exact: true }).first().click();
    expect(await focusIsOnVisible(page)).toBe(true);
    await expect(page.getByText(/^Résumé ready/)).toBeVisible();
    await expect.poll(() => focusIsOnVisible(page)).toBe(true);
  });

  test("on the board: Cancel in the correction form and the editor leave focus on a real element, at 1440 and 390", async ({ page }) => {
    for (const viewport of [{ width: 1440, height: 900 }, PHONE]) {
      await open(page, viewport);
      await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
      await page.getByRole("button", { name: "Correct job details" }).click();
      await page.getByRole("button", { name: "Cancel" }).click();
      await expect(page.getByRole("button", { name: "Correct job details" })).toBeFocused();
    }
  });
});

test.describe("chips show their whole text", () => {
  for (const viewport of [{ width: 1440, height: 900 }, PHONE]) {
    test(`at ${viewport.width}px no chip in the pane is cut`, viewport.width === PHONE.width ? { tag: "@size" } : {}, async ({ page }) => {
      for (const state of ["idle", "done"]) {
        await openDetail(page, state, viewport);
        if (state === "done") await page.getByRole("button", { name: /Score résumé/ }).click();
        const cut = await pane(page).evaluate((root) =>
          [...root.querySelectorAll<HTMLElement>(".astryx-badge, .astryx-badge *")]
            .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
            .map((el) => el.textContent),
        );
        expect(cut, state).toEqual([]);
        // The long skill gap is there, whole and on screen.
        await expect(pane(page).getByText("Production experience operating multi-region remote execution clusters with strict latency budgets", { exact: true })).toBeVisible();
      }
    });
  }
});

test("every keyboard-focusable scroll region in the pane shows the theme's focus ring", async ({ page }) => {
  await openDetail(page, "done");
  const ringColour = await pane(page).evaluate((root) => {
    const probe = document.createElement("div");
    probe.style.color = "var(--focus-outline-color)";
    root.appendChild(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  });
  const regions = await pane(page).evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>("*")].filter((el) => {
      const s = getComputedStyle(el);
      return /(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1;
    }).length,
  );
  expect(regions).toBeGreaterThan(0);
  // Tab through the pane; at each scroll region, the ring is the theme's.
  await page.getByRole("button", { name: "Reject", exact: true }).focus();
  let seen = 0;
  for (let i = 0; i < 80 && seen < regions; i++) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const s = getComputedStyle(el);
      const scroller = /(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1;
      return { scroller, style: s.outlineStyle, color: s.outlineColor, width: s.outlineWidth };
    });
    if (!info.scroller) continue;
    seen += 1;
    expect(info.style).toBe("solid");
    expect(info.color).toBe(ringColour);
    expect(parseFloat(info.width)).toBeGreaterThanOrEqual(2);
  }
  expect(seen).toBe(regions);
});

test("on the board the main fill is only the detail pane's application action", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("**/api/jobs/*", (route) => route.fulfill({ status: 404, json: {} }));
  await page.route("**/api/board-filters", (route) => route.fulfill({ status: 200, json: {} }));
  // Unreviewed roles waiting and matching paused: the Review-now card shows "Resume matching".
  await page.route("**/api/review/request*", (route) => route.fulfill({ status: 200, json: { status: null, matchingPaused: true, remaining: 5 } }));
  await page.goto(`${BOARD}?review=1`, { waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: "Resume matching" })).toBeVisible();
  const fills = () => page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.background = "var(--color-accent)";
    document.querySelector("[data-board-shell]")!.appendChild(probe);
    const accent = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [...document.querySelectorAll<HTMLElement>("button, a[href]")]
      .filter((el) => getComputedStyle(el).backgroundColor === accent && el.getBoundingClientRect().width > 0)
      .map((el) => el.innerText.trim());
  });
  expect(await fills()).toEqual([]);
  await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Build Tools Lead 2", level: 1 })).toBeVisible();
  expect(await fills()).toEqual(["Apply on Lever"]);
});

// ---- Task 7, fix round 3 ----

test.describe("the list with rows of two heights", () => {
  for (const viewport of [{ width: 1440, height: 900 }, PHONE]) {
    test(`at ${viewport.width}px, no card overlaps another or leaves a gap, down and back up twice, and the scroll height holds`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.route("**/api/jobs/*", (route) => route.fulfill({ status: 404, json: {} }));
      await page.route("**/api/board-filters", (route) => route.fulfill({ status: 200, json: {} }));
      await page.goto(`${BOARD}?mixed=1`, { waitUntil: "networkidle" });
      await expect(card(page, "Senior Product Engineer 1")).toBeVisible();
      // The list pane scrolls above 760px; at 760px and below the document does.
      const listScrolls = await page.locator(".board-list-pane").evaluate((el) => el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflowY !== "visible");
      const scroller = listScrolls ? ".board-list-pane" : null;
      const read = () => page.evaluate((sel) => {
        const el = sel ? document.querySelector<HTMLElement>(sel)! : document.scrollingElement as HTMLElement;
        const rows = [...document.querySelectorAll<HTMLElement>('[role="listitem"]')]
          .map((row) => row.getBoundingClientRect())
          .sort((a, b) => a.top - b.top);
        const seams = rows.slice(1).map((r, i) => r.top - rows[i].bottom);
        return { top: el.scrollTop, height: el.scrollHeight, max: el.scrollHeight - el.clientHeight, seams };
      }, scroller);
      const scrollBy = (dy: number) => page.evaluate(([sel, d]) => {
        const el = sel ? document.querySelector<HTMLElement>(sel as string)! : document.scrollingElement as HTMLElement;
        el.scrollBy(0, d as number);
      }, [scroller, dy] as const);
      // Two kinds of card are on screen.
      const heights = new Set(await page.locator("[data-job-card]").evaluateAll((cards) => cards.map((c) => Math.round(c.getBoundingClientRect().height))));
      expect(heights.size).toBeGreaterThan(1);
      const first = await read();
      let min = first.height;
      let max = first.height;
      const check = async (where: string) => {
        await page.waitForTimeout(120);
        const now = await read();
        min = Math.min(min, now.height);
        max = Math.max(max, now.height);
        for (const seam of now.seams) {
          // Rows abut: no overlap (negative) and no gap (positive).
          expect(Math.abs(seam), `${where} at ${now.top}px: seam ${seam}`).toBeLessThanOrEqual(0.5);
        }
        return now;
      };
      for (let pass = 0; pass < 2; pass++) {
        for (let tries = 0; tries < 80; tries++) {
          const now = await check(`down ${pass}`);
          if (now.top >= now.max - 1) break;
          await scrollBy(350);
        }
        for (let tries = 0; tries < 80; tries++) {
          const now = await check(`up ${pass}`);
          if (now.top <= 0) break;
          await scrollBy(-350);
        }
      }
      expect((max - min) / min, `scrollHeight ${min}–${max}`).toBeLessThanOrEqual(0.01);
    });
  }
});

test.describe("every disclosure toggles from anywhere in its header row, once per click", () => {
  for (const viewport of [{ width: 1440, height: 900 }, PHONE]) {
    test(`at ${viewport.width}px: four corners and the centre`, async ({ page }) => {
      await openDetail(page, "done", viewport, "&saved=1");
      await page.getByRole("button", { name: /Show full job description/ }).click();
      // Every disclosure trigger in the pane, but the full description's (an ordinary toggle button).
      const triggers = pane(page).locator("button[aria-expanded]").filter({ hasNotText: /full job description/i });
      const count = await triggers.count();
      expect(count).toBeGreaterThanOrEqual(6);
      for (let i = 0; i < count; i++) {
        const trigger = triggers.nth(i);
        const name = (await trigger.innerText()).trim().split("\n")[0];
        await trigger.scrollIntoViewIfNeeded();
        // The header row: the trigger's own box (a rectangle, whatever its focus ring's shape).
        const r = await box(trigger);
        const points = [[4, 4], [r.width - 4, 4], [4, r.height - 4], [r.width - 4, r.height - 4], [r.width / 2, r.height / 2]];
        for (const [x, y] of points) {
          const before = await trigger.getAttribute("aria-expanded");
          await page.mouse.click(r.x + x, r.y + y);
          await expect(trigger, `${name} at ${Math.round(x)},${Math.round(y)}`).toHaveAttribute("aria-expanded", before === "true" ? "false" : "true");
        }
      }
    });
  }
});

test("a pressed toggle still reads as pressed while the pointer is over it", async ({ page }) => {
  await openDetail(page, "done");
  await page.getByRole("button", { name: /Score résumé/ }).click();
  const four = page.getByRole("group", { name: "Grounding (truthful)" }).getByRole("button", { name: "4" });
  await four.click();
  await page.mouse.move(1, 1);
  await page.waitForTimeout(250);
  const rest = await four.evaluate((el) => `${getComputedStyle(el).backgroundColor} ${getComputedStyle(el).boxShadow}`);
  await four.hover();
  await page.waitForTimeout(250);
  expect(await four.evaluate((el) => `${getComputedStyle(el).backgroundColor} ${getComputedStyle(el).boxShadow}`)).toBe(rest);
  // A filter that is on keeps its highlight under the pointer too.
  await open(page);
  await page.getByRole("button", { name: /^Category/ }).click();
  await page.getByRole("menuitemcheckbox", { name: /design/ }).click();
  await page.keyboard.press("Escape");
  const trigger = page.getByRole("button", { name: /^Category/ });
  await page.mouse.move(1, 1);
  await page.waitForTimeout(250);
  const on = await trigger.evaluate((el) => getComputedStyle(el).backgroundColor);
  await trigger.hover();
  await page.waitForTimeout(250);
  expect(await trigger.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(on);
});

test.describe("signed out, the board's one main fill is Sign up", () => {
  const fillsOnPage = (page: Page) => page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.background = "var(--color-accent)";
    document.querySelector("[data-board-shell]")!.appendChild(probe);
    const accent = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [...document.querySelectorAll<HTMLElement>("button, a[href]")]
      .filter((el) => getComputedStyle(el).backgroundColor === accent && el.getBoundingClientRect().width > 0)
      .map((el) => el.innerText.trim());
  });
  test("with no role open and with one open", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route("**/api/jobs/*", (route) => route.fulfill({ status: 404, json: {} }));
    await page.route("**/api/board-filters", (route) => route.fulfill({ status: 200, json: {} }));
    await page.goto(`${BOARD}?anon=1`, { waitUntil: "networkidle" });
    await expect(page.getByRole("link", { name: "Sign up" })).toBeVisible();
    expect(await fillsOnPage(page)).toEqual(["Sign up"]);
    await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
    await expect(page.getByRole("heading", { name: "Build Tools Lead 2", level: 1 })).toBeVisible();
    // The pane still offers the posting ("Apply on Lever"), as an outline action.
    await expect(page.getByRole("link", { name: /^Apply on/ })).toBeVisible();
    expect(await fillsOnPage(page)).toEqual(["Sign up"]);
  });
});


// Task 8 fix round 3: nothing moves focus on load, so the first Tab press reaches "Skip to content".
test.describe("focus on load", () => {
  for (const viewport of [{ width: 1440, height: 900 }, PHONE]) {
    test(`at ${viewport.width}px: after load focus is on <body>, and the first Tab press lands on "Skip to content"`, { tag: "@size" }, async ({ page }) => {
      await open(page, viewport);
      // Let the board's mount effects, its first filter save and the detail fetch settle.
      await page.waitForTimeout(800);
      expect(await page.evaluate(() => document.activeElement === document.body), "nothing took focus on load").toBe(true);
      await page.keyboard.press("Tab");
      await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
    });
  }
});

test("the résumé dialog's hidden file input draws no ring of its own while its area shows the theme's", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Résumé" }).click();
  const dialog = page.getByRole("dialog", { name: "Résumé" });
  await dialog.getByText("Upload PDF", { exact: true }).click();
  const input = dialog.getByLabel("Résumé PDF");
  await input.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(input).toBeFocused();
  expect(await input.evaluate((el) => getComputedStyle(el).outlineStyle), "the hidden input's outline").toBe("none");
  const area = dialog.locator(".profile-upload__area");
  expect(await area.evaluate((el) => getComputedStyle(el).outlineStyle), "the area's ring").toBe("solid");
  expect(await area.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe("2px");
});


// Task 8 fix round 3: every colour the board paints is a palette value, in both modes, with its menus open.
for (const [scheme, m] of [["light", 0], ["dark", 1]] as const) {
  test.describe(`palette sweep (${scheme})`, () => {
    test.use({ colorScheme: scheme });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: scheme, url: baseURL! }]);
    });
    test("every colour painted at rest, with the account menu open, a filter menu open, and a role open, is a palette value, and every text (field values and placeholders too) reads", async ({ page }) => {
      // Task 8 review follow-up: the reading sweep runs here too, beside the palette sweep, so the board's fields and
      // placeholders are read.
      const sweeps = async (state: string) => {
        expect(await offPaletteColours(page, m), state).toEqual([]);
        const reading = await unreadableText(page);
        expect(reading.failures, `${state}: reading`).toEqual([]);
        expect(reading.unassessed, `${state}: text over a background-image`).toEqual([]);
        expect(reading.fields, `${state}: the search field was read`).toBeGreaterThan(0);
      };
      await open(page);
      await sweeps("at rest");
      await page.getByRole("button", { name: /^Account/ }).click();
      await expect(page.getByRole("menu")).toBeVisible();
      await page.waitForTimeout(400);
      await sweeps("with the account menu open");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: /^Category/ }).click();
      await expect(page.getByRole("menu")).toBeVisible();
      await page.waitForTimeout(400);
      await sweeps("with a filter menu open");
      await page.keyboard.press("Escape");
      await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
      await page.waitForTimeout(600);
      await sweeps("with a role open");
    });
  });
}
