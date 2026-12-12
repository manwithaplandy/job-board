import { expect, test, type Locator, type Page } from "@playwright/test";
import { offPaletteColours, unreadableText } from "./paletteSweep";

// The board on Astryx (Astryx plan, Tasks 6 and 7), on /ui-gallery/board: the production
// RolefitBoard with forty fixed rows (components/rolefit/BoardHarness.tsx). Since main's #88 the
// board is the public one only: search, filters, the list and one role's posting beside it.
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

/**
 * The board harness's address. The harness answers everything the board asks a route handler for, in the browser
 * (Task M fix round 2, A1: the gallery asks production for nothing, so there is no request for a test to intercept,
 * and one that left the page would be a failure). `saved` is the answer to the board's read of the visitor's saved
 * filters; `detail` is how a posting's detail read is answered ("missing": a 404, as these tests were written on).
 */
type BoardAnswers = { saved?: { status: number; json: unknown }; detail?: "ready" | "missing" | "fail-once"; hold?: boolean; mixed?: boolean };
function boardURL({ saved = { status: 200, json: {} }, detail = "missing", hold = false, mixed = false }: BoardAnswers = {}) {
  const query = new URLSearchParams();
  if (mixed) query.set("mixed", "1");
  query.set("saved", saved.status === 200 ? JSON.stringify(saved.json) : "error");
  query.set("detail", detail);
  if (hold) query.set("hold", "1");
  return `${BOARD}?${query.toString()}`;
}
/** What the harness was asked to read, in order: [data-testid=read]. */
const readsOf = async (page: Page): Promise<Array<{ name: "readFilters" | "readDetail"; args: unknown[] }>> => JSON.parse((await page.getByTestId("read").textContent()) ?? "[]");
const detailReads = async (page: Page) => (await readsOf(page)).filter((r) => r.name === "readDetail").length;

async function open(page: Page, viewport = { width: 1440, height: 900 }, savedFilters: { status: number; json: unknown } = { status: 200, json: {} }) {
  await page.setViewportSize(viewport);
  // `savedFilters` is the answer to the board's read of the visitor's saved filters (none saved, unless a test
  // says otherwise); a posting's detail read answers 404.
  await page.goto(boardURL({ saved: savedFilters }), { waitUntil: "networkidle" });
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

    // A card holds one control (the public board has no Reject): Tab reaches the next card.
    await expect(card(page, "Senior Product Engineer 1").getByRole("button")).toHaveCount(0);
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
    const brand = await box(page.getByRole("link", { name: "Rolefit home" }));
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
      // The way in, in the header.
      page.getByRole("link", { name: "Sign in" }),
      page.getByRole("link", { name: "Sign up" }),
    ];
    for (const control of controls) {
      const b = await box(control);
      expect(b.height, String(control)).toBeGreaterThanOrEqual(44);
      expect(b.width, String(control)).toBeGreaterThanOrEqual(44);
    }
    // A card is one target, far taller than 44px.
    expect((await box(card(page, "Senior Product Engineer 1"))).height).toBeGreaterThanOrEqual(44);
  });
});

const focusIsOnBody = (page: Page) => page.evaluate(() => document.activeElement === document.body || document.activeElement === null);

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

test("the public header is one row from 1360px, and nothing overlaps from 1281px", async ({ page }) => {
  await open(page);
  // The public header shows no destinations, so its landmark is "Site", not "Primary" (main's #88).
  const nav = page.getByRole("navigation", { name: "Site" });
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

test("the role count stays right-aligned", async ({ page }) => {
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
  await check("at rest");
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
// On the board harness (selection, the detail read and its Retry, Back on a phone) and on the detail
// harness, /ui-gallery/board/detail (components/rolefit/DetailHarness.tsx): the production JobDetail
// with fixed data. ?state=ready|loading|error picks the detail read's state; Retry records itself in
// [data-testid=posted].

const DETAIL = "/ui-gallery/board/detail";
const pane = (page: Page) => page.getByTestId("detail-harness");
const posted = async (page: Page) => JSON.parse((await page.getByTestId("posted").textContent()) ?? "[]") as Array<Record<string, unknown>>;
const DETAIL_STATES = ["ready", "loading", "error"] as const;
const JOB_DESCRIPTION_START = "About the role";
const descriptionToggle = (page: Page) => page.getByRole("button", { name: /full job description$/ });
const applyLink = (page: Page) => page.getByRole("link", { name: "Apply", exact: true });
const LOADING = "Loading full job details";
const LOAD_FAILED = "Couldn’t load full job details";

async function openDetail(page: Page, state: (typeof DETAIL_STATES)[number] = "ready", viewport = { width: 1440, height: 900 }, extra = "") {
  await page.setViewportSize(viewport);
  await page.goto(`${DETAIL}?state=${state}${extra}`, { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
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

  test("the role's posting is read when it opens: loading, then a failure with Retry, then the description; focus is never on <body>", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    // The harness holds the first detail read until it is let go, fails it, and answers every later one with the
    // fixture's posting (its description starts JOB_DESCRIPTION_START and says "You will own the build platform.").
    const release = () => page.evaluate(() => { window.dispatchEvent(new Event("board-harness:release")); });
    await page.goto(boardURL({ detail: "fail-once", hold: true }), { waitUntil: "networkidle" });
    await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
    await expect(page.getByRole("heading", { name: "Build Tools Lead 2", level: 1 })).toBeVisible();
    // The summary shows at once; the read is announced as loading.
    await expect(page.getByRole("status", { name: LOADING })).toBeVisible();
    await expect(descriptionToggle(page)).toHaveCount(0);
    await release();
    await expect(page.getByRole("alert").filter({ hasText: LOAD_FAILED })).toBeVisible();
    await expect(page.getByRole("status", { name: LOADING })).toHaveCount(0);
    const retry = page.getByRole("button", { name: "Retry", exact: true });
    expect((await box(retry)).height).toBeGreaterThanOrEqual(44);
    await retry.focus();
    await page.keyboard.press("Enter");
    // Retry goes with the failure it sat in: focus is returned to the pane, not left on <body>.
    await expect(descriptionToggle(page)).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: LOAD_FAILED })).toHaveCount(0);
    expect(await detailReads(page)).toBe(2);
    await expect.poll(() => focusIsOnBody(page)).toBe(false);
    await descriptionToggle(page).click();
    await expect(descriptionToggle(page)).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByText("You will own the build platform.")).toBeVisible();
    // Opening the same role again asks nothing more (the read is kept).
    await card(page, "Staff Data Engineer 4").getByText("Staff Data Engineer 4", { exact: true }).click();
    await expect(page.getByRole("heading", { name: "Staff Data Engineer 4", level: 1 })).toBeVisible();
    await expect(descriptionToggle(page)).toBeVisible();
    await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
    await expect(page.getByRole("heading", { name: "Build Tools Lead 2", level: 1 })).toBeVisible();
    await expect(descriptionToggle(page)).toBeVisible();
    expect(await detailReads(page)).toBe(3);
  });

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

test.describe("the detail pane's states", () => {
  test("ready: the description opens and closes from its toggle, and Apply opens the posting in a new tab", async ({ page }) => {
    await openDetail(page, "ready");
    const toggle = descriptionToggle(page);
    await expect(toggle).toHaveAccessibleName("Show full job description");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(pane(page).getByText(JOB_DESCRIPTION_START)).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAccessibleName("Hide full job description");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(pane(page).getByText(JOB_DESCRIPTION_START)).toBeVisible();
    await expect(toggle).toBeFocused();
    await toggle.click();
    await expect(pane(page).getByText(JOB_DESCRIPTION_START)).toHaveCount(0);
    const apply = applyLink(page);
    await expect(apply).toHaveAttribute("href", "https://boards.greenhouse.io/interplanetary/jobs/1");
    await expect(apply).toHaveAttribute("target", "_blank");
    await expect(apply).toHaveAttribute("rel", "noopener noreferrer");
    // The read is over: neither its loading line nor its failure shows.
    await expect(page.getByRole("status", { name: LOADING })).toHaveCount(0);
    await expect(page.getByRole("alert").filter({ hasText: LOAD_FAILED })).toHaveCount(0);
    // The review is read-only: its sub-scores, with nothing to press in it.
    const review = pane(page).locator(".review-panel");
    for (const [label, value] of [["Skills match", "94"], ["Experience level", "88"], ["Comp & seniority", "71"]] as const) {
      await expect(review.getByRole("progressbar", { name: label })).toHaveAttribute("aria-valuenow", value);
    }
    await expect(review.locator("button, a[href], input, textarea, select")).toHaveCount(0);
  });

  test("loading: the read is announced, with the summary and Apply already there and no description yet", async ({ page }) => {
    await openDetail(page, "loading");
    await expect(page.getByRole("status", { name: LOADING })).toBeVisible();
    await expect(page.locator("svg[data-fit-score-ring]")).toBeVisible();
    await expect(applyLink(page)).toBeVisible();
    await expect(descriptionToggle(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  });

  test("error: the failure is an alert in the error tone with Retry, which asks again once", async ({ page }) => {
    await openDetail(page, "error");
    const banner = pane(page).locator('.astryx-banner[data-status="error"]').filter({ hasText: LOAD_FAILED });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("The summary is still available. Try loading the full description again.");
    await expect(page.getByRole("alert").filter({ hasText: LOAD_FAILED })).toBeAttached();
    await expect(descriptionToggle(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(descriptionToggle(page)).toBeVisible();
    await expect(banner).toHaveCount(0);
    expect(await posted(page)).toEqual([{ action: "retryDetail" }]);
  });
});

for (const viewport of [{ width: 1440, height: 900 }, PHONE]) {
  test.describe(`the detail pane at ${viewport.width}px`, () => {
    const tag = viewport.width === PHONE.width ? { tag: "@size" } : {};
    test("nothing overflows: long titles, company names, chips and the description wrap inside the pane", tag, async ({ page }) => {
      for (const state of DETAIL_STATES) {
        await openDetail(page, state, viewport);
        if (state === "ready") await descriptionToggle(page).click();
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
      const counts: Record<(typeof DETAIL_STATES)[number], number> = { ready: 2, loading: 1, error: 2 };
      for (const state of DETAIL_STATES) {
        await openDetail(page, state, viewport);
        const controls = await controlsIn(pane(page));
        // ready: the description toggle and Apply; loading: Apply; error: Retry and Apply.
        expect(controls.length, state).toBe(counts[state]);
        await expect44(controls);
      }
      // With the description open.
      await openDetail(page, "ready", viewport);
      await descriptionToggle(page).click();
      await expect44(await controlsIn(pane(page)));
    });
  });
}

test("at 390px no line of the meta line starts with its separator", { tag: "@size" }, async ({ page }) => {
  // The detail harness (a long company name) and the gallery's selected-role story ("Acme Systems · Remote · Remote").
  for (const url of [`${DETAIL}?state=ready`, "/ui-gallery/states/board-selected"]) {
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

// Fix round 1, D6. The detail header held the title between the company disc and the fit ring at every width: at
// a 320px window the title's column was 114px (80px in the long-content frame) and words broke inside themselves
// ("Infrastruc/ture"). Where the pane's column is too narrow for the three in a row, the disc and the ring share
// the first row and the title and company take the full row under them; a word breaks only when it alone is wider
// than that row.
type HeaderLook = { split: string[]; titleWidth: number; columnWidth: number; logo: number[]; title: number[]; ring: number[] | null; pageSw: number; pageCw: number };
const headerLook = (page: Page): Promise<HeaderLook> =>
  page.locator(".job-detail__header").first().evaluate((header) => {
    const box = (el: Element) => { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; };
    const column = header.querySelector<HTMLElement>(".job-detail__title")!;
    const heading = column.querySelector("h1")!;
    const company = heading.nextElementSibling!;
    const split: string[] = [];
    for (const el of [heading, company]) {
      const room = el.getBoundingClientRect().width;
      const probe = document.createElement("span");
      const cs = getComputedStyle(el);
      probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${cs.font};letter-spacing:${cs.letterSpacing};`;
      document.body.appendChild(probe);
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        // A word, or a part of one up to a hyphen or slash (a line may end after those).
        for (const m of (node.nodeValue ?? "").matchAll(/[^\s\-\/]+[\-\/]?/g)) {
          const range = document.createRange();
          range.setStart(node, m.index);
          range.setEnd(node, m.index + m[0].length);
          const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
          if (lines.size <= 1) continue;
          probe.textContent = m[0];
          if (probe.getBoundingClientRect().width <= room) split.push(m[0]);
        }
      }
      probe.remove();
    }
    const ring = header.querySelector(".job-detail__ring");
    return {
      split,
      titleWidth: Math.round(heading.getBoundingClientRect().width),
      columnWidth: Math.round(header.getBoundingClientRect().width),
      logo: box(header.querySelector(".job-detail__logo")!),
      title: box(column),
      ring: ring ? box(ring) : null,
      pageSw: document.documentElement.scrollWidth,
      pageCw: document.documentElement.clientWidth,
    };
  });

test.describe("the detail header: no word of the title or company is split unless it is wider than its row", () => {
  const PLACES: { name: string; go: (page: Page, viewport: { width: number; height: number }) => Promise<void> }[] = [
    { name: "the detail harness", go: (page, viewport) => openDetail(page, "ready", viewport) },
    {
      name: "the board",
      go: async (page, viewport) => {
        await open(page, viewport);
        await card(page, "Senior Product Engineer 1").getByText("Senior Product Engineer 1", { exact: true }).click();
        await expect(page.locator(".board-detail-pane").getByRole("heading", { level: 1 })).toHaveText("Senior Product Engineer 1");
      },
    },
    {
      name: "long-content",
      go: async (page, viewport) => {
        await page.setViewportSize(viewport);
        await page.goto("/ui-gallery/states/long-content", { waitUntil: "networkidle" });
        await expect(page.locator(".board-detail-pane").getByRole("heading", { level: 1 })).toBeVisible();
      },
    },
  ];
  for (const place of PLACES) {
    for (const width of [320, 390]) {
      test(`${place.name} at ${width}: the title and company have the full row, under the disc and the ring`, async ({ page }) => {
        await place.go(page, { width, height: 844 });
        const look = await headerLook(page);
        expect(look.split, "words drawn on two lines that would fit their row").toEqual([]);
        expect(look.titleWidth, "the title's box").toBeGreaterThanOrEqual(200);
        expect(look.titleWidth, "the title has the header's whole row").toBeGreaterThanOrEqual(look.columnWidth - 1);
        expect(look.title[1], "the title starts under the disc").toBeGreaterThanOrEqual(look.logo[3]);
        if (look.ring) {
          expect(look.title[1], "the title starts under the ring").toBeGreaterThanOrEqual(look.ring[3]);
          expect(look.ring[2], "the ring is at the row's end").toBeGreaterThanOrEqual(look.title[2] - 1);
          expect(look.ring[0], "the ring is clear of the disc").toBeGreaterThanOrEqual(look.logo[2]);
        }
        expect(look.logo[0], "the disc is at the row's start").toBeLessThanOrEqual(look.title[0] + 1);
        expect(look.pageSw, "the page does not scroll sideways").toBeLessThanOrEqual(look.pageCw);
      });
    }
  }

  test("the detail harness at 1440: the three stay in one row, the title between the disc and the ring", async ({ page }) => {
    await openDetail(page, "ready", { width: 1440, height: 900 });
    const look = await headerLook(page);
    expect(look.split).toEqual([]);
    expect(look.title[0], "the title starts after the disc").toBeGreaterThanOrEqual(look.logo[2]);
    expect(look.title[1], "the title starts level with the disc").toBeLessThan(look.logo[3]);
    expect(look.ring, "the harness job has a fit ring").not.toBeNull();
    expect(look.ring![0], "the ring is after the title").toBeGreaterThanOrEqual(look.title[2]);
    expect(look.ring![1], "the ring is level with the title").toBeLessThan(look.title[3]);
  });
});

test.describe("other jobs, and the pane's fills", () => {
  /** The buttons and links in the pane that carry the theme's main fill. */
  const mainFills = (page: Page) => pane(page).evaluate((root) => {
    const probe = document.createElement("div");
    probe.style.background = "var(--color-accent)";
    root.appendChild(probe);
    const accent = getComputedStyle(probe).backgroundColor;
    probe.remove();
    // innerText: the words on show (a button's other, invisible label is left out).
    return [...root.querySelectorAll<HTMLElement>("button, a[href]")].filter((el) => getComputedStyle(el).backgroundColor === accent).map((el) => el.innerText.trim());
  });

  test("nothing in the pane carries the main fill (it is the header's Sign up): Apply, the toggle and Retry are outline or ghost", async ({ page }) => {
    for (const state of DETAIL_STATES) {
      await openDetail(page, state);
      await expect(applyLink(page)).toBeVisible();
      expect(await mainFills(page), state).toEqual([]);
    }
  });

  test("a job with no apply link: no Apply, and the description is still offered", async ({ page }) => {
    await openDetail(page, "ready", undefined, "&noapply=1");
    await expect(applyLink(page)).toHaveCount(0);
    await expect(descriptionToggle(page)).toBeVisible();
    expect(await mainFills(page)).toEqual([]);
  });

  test("a job with no review: Not yet reviewed, no fit ring and no review panel; Apply and the description stay", async ({ page }) => {
    await openDetail(page, "ready", undefined, "&unreviewed=1");
    await expect(pane(page).getByText("Not yet reviewed")).toBeVisible();
    await expect(pane(page).getByText("AI analysis for this role is pending.")).toBeVisible();
    await expect(page.locator("svg[data-fit-score-ring]")).toHaveCount(0);
    await expect(pane(page).locator(".review-panel")).toHaveCount(0);
    await expect(pane(page).getByRole("progressbar")).toHaveCount(0);
    await expect(applyLink(page)).toBeVisible();
    await expect(descriptionToggle(page)).toBeVisible();
    expect(await mainFills(page)).toEqual([]);
  });

  for (const viewport of [{ width: 1440, height: 900 }, PHONE]) {
    test(`at ${viewport.width}px, the controls of a job with no review and of one with no apply link are 44x44`, viewport.width === PHONE.width ? { tag: "@size" } : {}, async ({ page }) => {
      await openDetail(page, "ready", viewport, "&unreviewed=1");
      const unreviewed = await controlsIn(pane(page));
      expect(unreviewed.length).toBe(2);
      await expect44(unreviewed);
      await openDetail(page, "error", viewport, "&noapply=1");
      const noApply = await controlsIn(pane(page));
      expect(noApply.length).toBe(1);
      await expect44(noApply);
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
      await expect(page.getByRole("banner").getByRole("link", { name: "Rolefit home" })).toBeVisible();
      // The public board offers no destinations: one navigation landmark, the header's, and it is not "Primary".
      await expect(page.getByRole("navigation")).toHaveCount(1);
      await expect(page.getByRole("navigation", { name: "Site" })).toHaveCount(1);
      await expect(page.getByRole("navigation", { name: "Primary" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Account/ })).toHaveCount(0);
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

test.describe("chips show their whole text", () => {
  for (const viewport of [{ width: 1440, height: 900 }, PHONE]) {
    test(`at ${viewport.width}px no chip in the pane is cut`, viewport.width === PHONE.width ? { tag: "@size" } : {}, async ({ page }) => {
      await openDetail(page, "ready", viewport);
      expect(await pane(page).locator(".astryx-badge").count()).toBeGreaterThanOrEqual(10);
      const cut = await pane(page).evaluate((root) =>
        [...root.querySelectorAll<HTMLElement>(".astryx-badge, .astryx-badge *")]
          .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
          .map((el) => el.textContent),
      );
      expect(cut).toEqual([]);
      // The long skill gap and the long benefit are there, whole and on screen.
      await expect(pane(page).getByText("Production experience operating multi-region remote execution clusters with strict latency budgets", { exact: true })).toBeVisible();
      await expect(pane(page).getByText("Sixteen weeks of fully paid parental leave for every parent, plus a phased return", { exact: true })).toBeVisible();
    });
  }
});

// ---- Task 7, fix round 3 ----

test.describe("the list with rows of two heights", () => {
  for (const viewport of [{ width: 1440, height: 900 }, PHONE]) {
    test(`at ${viewport.width}px, no card overlaps another or leaves a gap, down and back up twice, and the scroll height holds`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto(boardURL({ mixed: true }), { waitUntil: "networkidle" });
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

test("a filter that is on keeps its highlight while the pointer is over it", async ({ page }) => {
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

test.describe("the board's one main fill is Sign up", () => {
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
    await page.goto(boardURL(), { waitUntil: "networkidle" });
    await expect(page.getByRole("link", { name: "Sign up" })).toHaveAttribute("href", "/signup");
    await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
    expect(await fillsOnPage(page)).toEqual(["Sign up"]);
    await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
    await expect(page.getByRole("heading", { name: "Build Tools Lead 2", level: 1 })).toBeVisible();
    // The pane still offers the posting (Apply), as an outline action.
    await expect(applyLink(page)).toBeVisible();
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

// Fix round 1, B8 (the ruling on doubt 4). On a fresh board nothing holds focus; `j` selects the first role. Main
// then focused the detail pane, so the next Tab went into the role just opened; the merged stranded-focus rule
// returned early and Tab started at the page header. A selection made with the board's own keys focuses the pane
// once it has committed; nothing else about the stranded-focus rule changes (the tests above).
test.describe("a role selected with j, with nothing focused", () => {
  for (const viewport of [{ width: 1440, height: 900 }, PHONE]) {
    test(`at ${viewport.width}px: focus goes to the detail pane, and the next Tab lands inside it`, async ({ page }) => {
      await open(page, viewport);
      expect(await page.evaluate(() => document.activeElement === document.body), "nothing holds focus on a fresh board").toBe(true);
      await page.keyboard.press("j");
      const pane = page.locator(".board-detail-pane");
      await expect(pane.getByRole("heading", { level: 1 })).toHaveText("Senior Product Engineer 1");
      await expect(pane, "the detail pane has focus").toBeFocused();
      await page.keyboard.press("Tab");
      const landed = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        const pane = document.querySelector(".board-detail-pane");
        return { inside: !!el && !!pane && pane.contains(el) && el !== pane, what: el ? `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}"` : "nothing" };
      });
      expect(landed.inside, `Tab landed on ${landed.what}`).toBe(true);
    });
  }

  test("k and the arrow keys do the same; a second j with the pane focused keeps focus on it", async ({ page }) => {
    await open(page);
    const pane = page.locator(".board-detail-pane");
    await page.keyboard.press("ArrowDown");
    await expect(pane.getByRole("heading", { level: 1 })).toHaveText("Senior Product Engineer 1");
    await expect(pane).toBeFocused();
    await page.keyboard.press("j");
    await expect(pane.getByRole("heading", { level: 1 })).not.toHaveText("Senior Product Engineer 1");
    await expect(pane).toBeFocused();
    await page.keyboard.press("k");
    await expect(pane.getByRole("heading", { level: 1 })).toHaveText("Senior Product Engineer 1");
    await expect(pane).toBeFocused();
  });
});

// Main #89: the board saves the visitor's filters only when they change. On load nothing is posted, also once the
// saved filters have been read back (the save used to follow that read on every visit); one change is saved once.
//
// The gallery never writes, so the harness answers the save and the leaving beacon in the browser and records them
// (BoardHarness, [data-testid=posted]): the board's own code makes the same calls it makes in the app. The network
// is watched as well: nothing that is not a GET may leave the page.
type Save = { name: "saveFilters" | "beacon"; args: [string | null] };
const savesOf = async (page: Page): Promise<Save[]> => JSON.parse((await page.getByTestId("posted").textContent()) ?? "[]") as Save[];
function watchWrites(page: Page): string[] {
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" && r.method() !== "HEAD") writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  return writes;
}

// Task M fix round 2, A1. The gallery board asked production for two things: the visitor's saved filters (GET
// /api/board-filters, with their credentials, so a signed-in reviewer's own filters decided what the gallery showed)
// and a selected posting's detail (GET /api/jobs/<id>). Both are answered by the harness now, from the fixture, and
// no request for a route handler leaves the page.
test("the gallery board asks the app's server for nothing: the saved filters and a posting's detail are answered by the harness", async ({ page }) => {
  const handlers: string[] = [];
  const refused: string[] = [];
  page.on("request", (r) => { if (new URL(r.url()).pathname.startsWith("/api/")) handlers.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  page.on("console", (m) => { if (m.text().startsWith("The gallery refused")) refused.push(m.text()); });
  await page.setViewportSize({ width: 1440, height: 900 });
  // The page as the gallery links to it: no query, so every answer is the harness's default.
  await page.goto(BOARD, { waitUntil: "networkidle" });
  await expect(card(page, "Senior Product Engineer 1")).toBeVisible();
  expect(handlers, "requests for a route handler on load").toEqual([]);
  expect(await readsOf(page)).toEqual([{ name: "readFilters", args: [] }]);
  await expect(page.getByRole("radio", { name: "All", exact: true })).toBeChecked();
  expect(await count(page)).toBe(TOTAL);

  await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Build Tools Lead 2", level: 1 })).toBeVisible();
  await expect(descriptionToggle(page)).toBeVisible();
  await descriptionToggle(page).click();
  await expect(page.getByText("Build Tools Lead 2 at Globex. You will own the build platform.")).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: LOAD_FAILED })).toHaveCount(0);
  expect(await readsOf(page)).toEqual([{ name: "readFilters", args: [] }, { name: "readDetail", args: ["harness-2"] }]);
  expect(handlers, "requests for a route handler after opening a role").toEqual([]);
  expect(refused, "nothing reached the seal").toEqual([]);
});

test("the board posts nothing on load, and a changed filter is saved once", async ({ page }) => {
  const writes = watchWrites(page);
  await open(page);
  // Past the save's 400ms debounce, twice over.
  await page.waitForTimeout(1_000);
  expect(await savesOf(page), "nothing saved on load").toEqual([]);
  await page.getByRole("radio", { name: "Remote", exact: true }).click();
  await expect.poll(async () => (await savesOf(page)).length).toBe(1);
  const [save] = await savesOf(page);
  expect(save.name).toBe("saveFilters");
  expect(JSON.parse(save.args[0]!)).toMatchObject({ remote: "remote", includeOlderLive: false, search: "", sort: "match" });
  await page.waitForTimeout(1_000);
  expect(await savesOf(page), "the change is saved once").toHaveLength(1);
  // Leaving the page with nothing unsaved sends no beacon.
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  expect(await savesOf(page), "no beacon for a saved state").toHaveLength(1);
  await page.goto("about:blank");
  expect(writes, "no request that changes anything left the page").toEqual([]);
});

test("leaving with a change not yet saved sends it as a beacon, once, and the harness keeps it in the browser", async ({ page }) => {
  const writes = watchWrites(page);
  await open(page);
  await page.getByRole("radio", { name: "Remote", exact: true }).click();
  // Inside the 400ms debounce: the change is not saved yet when the page goes.
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  const saves = await savesOf(page);
  expect(saves.map((s) => s.name)).toEqual(["beacon"]);
  expect(JSON.parse(saves[0].args[0]!)).toMatchObject({ remote: "remote" });
  await page.goto("about:blank");
  expect(writes, "no request that changes anything left the page").toEqual([]);
});

// The rest of #89's rule, on a visit that changes nothing. Leaving sends a beacon only for an unsaved change;
// `pagehide` is fired as the browser fires it when the page goes.
test.describe("an untouched visit saves nothing, on load or on leaving", () => {
  const SAVED = { remote: "remote", sort: "newest", search: "", cats: [], locs: [], sources: [], industries: [], sizes: [], countries: [], minFit: 0, payMin: 0, payMax: null, payIncludeUndisclosed: false };
  const CASES: Array<{ name: string; answer: { status: number; json: unknown }; remoteChosen: boolean }> = [
    { name: "with no saved filters", answer: { status: 200, json: {} }, remoteChosen: false },
    { name: "when the saved filters cannot be read", answer: { status: 500, json: { error: "boom" } }, remoteChosen: false },
    { name: "with saved filters that the board reads back and applies", answer: { status: 200, json: SAVED }, remoteChosen: true },
  ];
  for (const c of CASES) {
    test(c.name, async ({ page }) => {
      const writes = watchWrites(page);
      await open(page, undefined, c.answer);
      // The saved filters are on the board before anything is judged: Remote chosen, or All as served.
      await expect(page.getByRole("radio", { name: c.remoteChosen ? "Remote" : "All", exact: true })).toBeChecked();
      // Past the save's 400ms debounce, twice over.
      await page.waitForTimeout(1_000);
      expect(await savesOf(page), "nothing saved on load").toEqual([]);
      await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
      expect(await savesOf(page), "no save and no beacon on leaving").toEqual([]);
      await page.goto("about:blank");
      expect(writes, "no request that changes anything left the page").toEqual([]);
    });
  }
});

// Task M fix round 1, D3: the detail read of a posting whose id holds slashes (Workday: `workday:{token}:/job/...`)
// reaches the route handler. The board asked for /api/jobs/<id> with the id as written, so the slashes made it another
// path and Next answered with its 404 page: every Workday posting showed "Couldn't load full job details". The client
// now encodes the id (RolefitBoard's jobDetailPath, unit-tested); this is the other half, on the production build:
// the encoded path is routed to app/api/jobs/[id] and the handler is given the id decoded. This build has no database
// (DATABASE_URL points at a closed port), so a read that gets past the handler's id check fails inside the handler:
// the handler's own answers are told from Next's 404 page by their type.
test("GET /api/jobs/<encoded id>: an id with slashes, colons and a percent sign reaches the handler, a Workday id of five parts included; unencoded, it is another path", async ({ request }) => {
  const WORKDAY = "workday:acme:/job/San-Francisco/Senior-Engineer_R-123";
  const PERCENT = "workday:acme:/job/100%25-Remote/Engineer_R-1";
  // Task M fix round 2, C1: the ids the Workday adapter writes. Its token is tenant:datacenter:site, so the id has
  // five colon-separated parts; the handler's id check allowed three and answered every Workday posting with its 404.
  const FIVE = [
    "workday:northwind:wd12:Careers:/job/Austin-TX/Senior-Platform-Engineer_JR002767",
    "workday:northwind:wd103:External_Career_Site:/job/Remote---United-States/Staff-Engineer--Build-Systems_R-0045812-1",
    "workday:contoso:wd3:Contoso:/job/Montréal-Québec/Développeur-Logiciel_JR-77",
  ];
  const THREE = "greenhouse:acme:123";
  const plain = await request.get(`/api/jobs/${encodeURIComponent(THREE)}`);
  const plainBody = await plain.text();
  expect(plain.status(), "a three-part id is answered by the handler past its id check").not.toBe(404);
  for (const id of [WORKDAY, PERCENT, THREE, ...FIVE]) {
    const res = await request.get(`/api/jobs/${encodeURIComponent(id)}`);
    const type = res.headers()["content-type"] ?? "";
    expect(type, `${id}: not Next's 404 page`).not.toContain("text/html");
    // Past the id check and into the read, which has no database here (500); with one it is the posting (200).
    expect([200, 500], `${id}: answered by the handler after its id check (was ${res.status()})`).toContain(res.status());
    // Whatever this build answers for a three-part id (there is no database behind it), every id gets the same.
    expect(res.status(), `${id}: the same status as a three-part id`).toBe(plain.status());
    expect(await res.text(), `${id}: the same body as a three-part id`).toBe(plainBody);
  }
  // A token of two parts or of four is no id: the handler's own 404.
  for (const id of ["workday:northwind:wd12:/job/Austin/Engineer_JR1", "workday:northwind:wd12:Careers:Extra:/job/Austin/Engineer_JR1"]) {
    const res = await request.get(`/api/jobs/${encodeURIComponent(id)}`);
    expect(res.status(), id).toBe(404);
    expect(await res.json(), id).toEqual({ error: "not found" });
  }
  // The handler's own 404, as JSON: it was reached, was given the decoded id, and refused it.
  const refused = await request.get(`/api/jobs/${encodeURIComponent("not an id/at all")}`);
  expect(refused.status()).toBe(404);
  expect(await refused.json()).toEqual({ error: "not found" });
  // What the board used to ask for: the id's slashes are path separators, and no route is there.
  const unencoded = await request.get(`/api/jobs/${WORKDAY}`);
  expect(unencoded.status()).toBe(404);
  expect(unencoded.headers()["content-type"]).toContain("text/html");
});

// Task M fix round 1, D1: a card under the pointer keeps its content. Astryx paints a card's hover and press as a
// layer over the whole card (its ::after); with this theme's opaque overlay colours that layer hid the title, the
// company, the avatar and the badge of every hovered row (seen on a production build, on real data, as "the row I
// clicked went blank"). Proved by paint, not by computed styles (those were all normal): a screenshot of the card
// with one part hidden must differ from the card as shown, for every part, while the pointer is over it and while
// it is pressed (by more than the one-level noise two screenshots of the same paint have at a rounded corner).
/**
 * How many pixels of two same-size screenshots differ by more than a rounding (two shots of the same paint differ by
 * one level at an anti-aliased corner). Counted in a blank page's canvas, so the page under the pointer is not touched.
 */
async function changedPixels(page: Page, a: Buffer, b: Buffer): Promise<number> {
  const bench = await page.context().newPage();
  try {
    return await bench.evaluate(async ([one, two]) => {
      const pixels = async (base64: string) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext("2d")!;
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, bitmap.width, bitmap.height);
      };
      const [x, y] = [await pixels(one), await pixels(two)];
      if (x.width !== y.width || x.height !== y.height) return x.width * x.height;
      let changed = 0;
      for (let i = 0; i < x.data.length; i += 4) {
        // Eight levels: far above the noise, and under the dark mode's step from a card's fill to its hover (14 to 21).
        if (Math.abs(x.data[i] - y.data[i]) > 8 || Math.abs(x.data[i + 1] - y.data[i + 1]) > 8 || Math.abs(x.data[i + 2] - y.data[i + 2]) > 8) changed++;
      }
      return changed;
    }, [a.toString("base64"), b.toString("base64")]);
  } finally {
    await bench.close();
  }
}
/** Fewer changed pixels than this is no paint: a glyph alone is more. */
const PAINTED_PX = 12;
/** The parts of `target` (each a selector inside it) that are NOT painted now: hiding one changes nothing. */
async function unpaintedParts(page: Page, target: Locator, parts: readonly string[]): Promise<string[]> {
  // The layer's colour transition has ended.
  await target.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => null))));
  const clip = await box(target);
  const shown = await page.screenshot({ clip });
  const missing: string[] = [];
  for (const part of parts) {
    const el = target.locator(part).first();
    await expect(el, part).toBeVisible();
    await el.evaluate((node) => ((node as HTMLElement).style.visibility = "hidden"));
    const hidden = await page.screenshot({ clip });
    await el.evaluate((node) => ((node as HTMLElement).style.visibility = ""));
    if ((await changedPixels(page, shown, hidden)) < PAINTED_PX) missing.push(part);
  }
  return missing;
}
const overlayOf = (target: Locator) => target.evaluate((el) => getComputedStyle(el, "::after").backgroundColor);
const CARD_PARTS = [".job-card__title", ".job-card__logo", ".job-card__fit", ".job-card__content > .astryx-text", ".job-card__chips"] as const;

for (const scheme of ["light", "dark"] as const) {
  test.describe(`a card under the pointer keeps its content (${scheme})`, () => {
    test.use({ colorScheme: scheme });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: scheme, url: baseURL! }]);
    });

    test("a row of the board, hovered, pressed, selected and hovered again: its title, company, avatar, badge and chips are painted", async ({ page }) => {
      await open(page);
      const row = card(page, "Staff Data Engineer 4");
      expect(await unpaintedParts(page, row, CARD_PARTS), "at rest (the check itself: every part is found by hiding it)").toEqual([]);
      const rest = await page.screenshot({ clip: await box(row) });

      await row.hover();
      await expect.poll(() => row.evaluate((el) => el.matches(":hover"))).toBe(true);
      await expect.poll(() => overlayOf(row), "the hover layer is drawn").not.toBe("rgba(0, 0, 0, 0)");
      expect(await unpaintedParts(page, row, CARD_PARTS), "hovered").toEqual([]);
      expect(await changedPixels(page, rest, await page.screenshot({ clip: await box(row) })), "the hover still shows: the card's fill is not the one at rest").toBeGreaterThan(1000);

      await page.mouse.down();
      await expect.poll(() => row.evaluate((el) => el.matches(":active"))).toBe(true);
      expect(await unpaintedParts(page, row, CARD_PARTS), "pressed").toEqual([]);
      await page.mouse.up();

      // The press selected it; the pointer has not moved (the reported case).
      await expect(cardControl(page, "Staff Data Engineer 4")).toBeChecked();
      await expect.poll(() => row.evaluate((el) => el.matches(":hover"))).toBe(true);
      expect(await unpaintedParts(page, row, CARD_PARTS), "selected, with the pointer still over it").toEqual([]);
    });

    test("the proof page's selectable card, hovered and pressed: its text is painted", async ({ page }) => {
      await page.goto("/ui-gallery/theme-proof", { waitUntil: "networkidle" });
      const proof = page.locator('[data-proof="selectable-card"]');
      await proof.scrollIntoViewIfNeeded();
      const text = ['[data-proof="selectable-card-text"]'];
      await proof.hover();
      await expect.poll(() => overlayOf(proof), "the hover layer is drawn").not.toBe("rgba(0, 0, 0, 0)");
      expect(await unpaintedParts(page, proof, text), "hovered").toEqual([]);
      await page.mouse.down();
      expect(await unpaintedParts(page, proof, text), "pressed").toEqual([]);
      await page.mouse.up();
      expect(await unpaintedParts(page, proof, text), "after the press, the pointer still over it").toEqual([]);
    });
  });
}

// Task 8 fix round 3: every colour the board paints is a palette value, in both modes, with its menus open.
for (const [scheme, m] of [["light", 0], ["dark", 1]] as const) {
  test.describe(`palette sweep (${scheme})`, () => {
    test.use({ colorScheme: scheme });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: scheme, url: baseURL! }]);
    });
    test("every colour painted at rest, with a filter menu open, the pay popover open and a role open, is a palette value, and every text (field values and placeholders too) reads", async ({ page }) => {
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
      await page.getByRole("button", { name: /^Category/ }).click();
      await expect(page.getByRole("menu")).toBeVisible();
      await page.waitForTimeout(400);
      await sweeps("with a filter menu open");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Pay", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Filter by pay range" })).toBeVisible();
      await page.waitForTimeout(400);
      await sweeps("with the pay popover open");
      await page.keyboard.press("Escape");
      await card(page, "Build Tools Lead 2").getByText("Build Tools Lead 2", { exact: true }).click();
      await page.waitForTimeout(600);
      await sweeps("with a role open (its posting could not be read: the failure and Retry)");
    });

    test("the detail pane in each state of its read, a job with no review, and the description open are on the palette and read", async ({ page }) => {
      const sweeps = async (state: string) => {
        await page.waitForTimeout(400);
        expect(await offPaletteColours(page, m), state).toEqual([]);
        const reading = await unreadableText(page);
        expect(reading.failures, `${state}: reading`).toEqual([]);
        expect(reading.unassessed, `${state}: text over a background-image`).toEqual([]);
        expect(reading.read, `${state}: texts read`).toBeGreaterThan(10);
      };
      for (const state of DETAIL_STATES) {
        await openDetail(page, state);
        await sweeps(state);
      }
      await openDetail(page, "ready");
      await descriptionToggle(page).click();
      await sweeps("ready, description open");
      await openDetail(page, "ready", undefined, "&unreviewed=1");
      await sweeps("no review");
      await openDetail(page, "ready", PHONE);
      await sweeps("ready at 390");
    });
  });
}
