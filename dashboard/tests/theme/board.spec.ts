import { expect, test, type Locator, type Page } from "@playwright/test";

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
