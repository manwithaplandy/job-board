import { expect, test, type Locator, type Page } from "@playwright/test";

// The growing reply sends an edit_workspace result between paragraphs 7 and 8. Below 900px the
// transcript only scrolls inside itself with a workspace. Until then the document scrolls.
const desktop = { width: 1440, height: 900 };
const phone = { width: 390, height: 844 };

async function start(page: Page, state = "agent-page-conversation") {
  await page.goto(`/ui-gallery/agent?state=${state}&grows=workspace`, { waitUntil: "networkidle" });
  const log = page.getByRole("log");
  const box = page.getByRole("textbox", { name: "Message" });
  // Give the reader more than 300px to revisit even before the first part of the reply arrives.
  await box.fill(Array.from({ length: 30 }, (_, i) => `Compare choice ${i + 1}.`).join("\n"));
  await box.press("Enter");
  await expect(log).toHaveAttribute("aria-busy", "true");
  return log;
}

async function paragraph(page: Page, n: number) {
  await page.waitForFunction((point) => document.querySelector('[data-agent="transcript"]')?.textContent?.includes(`Point ${point} of 14:`), n);
}

async function position(log: Locator) {
  return log.evaluate(async (el) => {
    // A mobile viewport resize can take a second frame. Read after its ResizeObserver callbacks,
    // which run between the animation frame callback and paint.
    await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 0))));
    const top = Math.max(0, el.getBoundingClientRect().top);
    const first = [...el.querySelectorAll("[data-message-id]")].find((m) => m.getBoundingClientRect().bottom > top);
    if (!first || first.getBoundingClientRect().top >= top + el.clientHeight) throw new Error("No message in the transcript viewport");
    return {
      top: el.scrollTop, range: el.scrollHeight - el.clientHeight, pageTop: window.scrollY,
      message: first.getAttribute("data-message-id"), offset: Math.round(first.getBoundingClientRect().top - top),
    };
  });
}

async function swipeDown(page: Page, log: Locator) {
  const area = await log.boundingBox();
  if (!area) throw new Error("The transcript has no box");
  const cdp = await page.context().newCDPSession(page);
  const top = Math.max(0, area.y);
  const height = Math.min(page.viewportSize()!.height, area.y + area.height) - top;
  const at = (step: number) => [{ x: area.x + area.width / 2, y: top + height * (0.1 + step * 0.06) }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
  for (let step = 1; step <= 12; step++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(step) });
  }
  // Hold the finger still before lifting it so the swipe doesn't fling to the start of the thread.
  await page.waitForTimeout(180);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

async function scrollUp(page: Page, log: Locator, input: "wheel" | "PageUp" | "touch") {
  const before = await position(log);
  const scroll = await log.evaluateHandle((el) => {
    const result = { done: false };
    const scroller = el.scrollHeight > el.clientHeight ? el : document;
    scroller.addEventListener("scrollend", () => { result.done = true; }, { once: true });
    return result;
  });
  if (input === "wheel") {
    if (before.range === 0) await page.mouse.move(phone.width / 2, phone.height / 2);
    else await log.hover();
    await page.mouse.wheel(0, -300);
  } else if (input === "PageUp") {
    await log.focus();
    await expect(log).toBeFocused();
    await page.keyboard.press("PageUp");
  } else {
    await swipeDown(page, log);
  }
  await expect.poll(() => scroll.evaluate((s) => s.done)).toBe(true);
  const reading = await position(log);
  const key = before.range === 0 ? "pageTop" : "top";
  expect(before[key] - reading[key], "the input actually scrolled up").toBeGreaterThan(200);
  expect(reading[key], "the reader stopped part-way up the transcript").toBeGreaterThan(0);
  return reading;
}

async function finish(log: Locator) {
  await expect(log.getByText("That is the last line of the reply.")).toBeAttached();
  await expect(log).not.toHaveAttribute("aria-busy", "true");
}

async function followAgain(page: Page, log: Locator) {
  await log.focus();
  await page.keyboard.press("End");
  const gap = () => log.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  await expect.poll(gap).toBeLessThanOrEqual(4);
  // The bottom moves without another send. A send would independently jump there and mask a lost follow.
  const before = await position(log);
  await page.setViewportSize({ width: page.viewportSize()!.width, height: page.viewportSize()!.height - 90 });
  const after = await position(log);
  expect(after.range).toBeGreaterThan(before.range);
  expect(after.range - after.top, "the transcript follows again").toBeLessThanOrEqual(4);
}

test.describe("a reply in progress", () => {
  test.use({ viewport: desktop });

  test("a wheel scroll while the working row is provisional survives the first reply text", async ({ page }) => {
    const log = await start(page);
    const reading = await scrollUp(page, log, "wheel");
    await expect(log.locator('[data-message-id="provisional"]')).toBeAttached();
    await paragraph(page, 1);
    expect((await position(log)).top).toBe(reading.top);
  });

  test("returning to the bottom during the reply follows the next paragraphs after the workspace opens", async ({ page }) => {
    const log = await start(page);
    await paragraph(page, 8);
    await expect(page.locator('[data-agent="workspace"] [role="tab"][aria-selected="true"]')).toContainText("Acme in focus");
    await scrollUp(page, log, "wheel");
    await paragraph(page, 10);
    await log.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    const back = await position(log);
    expect(back.range - back.top, "back at the bottom before the next paragraph").toBeLessThanOrEqual(4);
    await paragraph(page, 13);
    const later = await position(log);
    expect(later.range).toBeGreaterThan(back.range);
    expect(later.range - later.top, "still following the growing reply").toBeLessThanOrEqual(4);
    await finish(log);
    const end = await position(log);
    expect(end.range - end.top).toBeLessThanOrEqual(4);
  });
});

for (const input of ["wheel", "PageUp", "touch"] as const) {
  test.describe(`reading earlier messages by ${input}`, () => {
    test.use(input === "touch" ? { viewport: phone, hasTouch: true, isMobile: true } : { viewport: desktop });

    test("the current message holds through the edit, the rest of the stream and its finish", async ({ page }) => {
      const log = await start(page, input === "touch" ? "agent-page-workspace-one" : "agent-page-conversation");
      const selected = page.locator('[data-agent="workspace"] [role="tab"][aria-selected="true"]');
      await paragraph(page, 4);
      const reading = await scrollUp(page, log, input);
      await expect(selected).toHaveCount(0);
      await expect(log).toHaveAttribute("aria-busy", "true");
      for (const step of [7, 8, 10, 12, 14]) {
        await paragraph(page, step);
        if (step === 8) {
          await expect(selected).toContainText("Acme in focus");
          await expect(log).toHaveAttribute("aria-busy", "true");
        }
        expect(await position(log), `at paragraph ${step}`).toMatchObject({ message: reading.message, offset: reading.offset });
      }
      await finish(log);
      expect(await position(log), "after the finish").toMatchObject({ message: reading.message, offset: reading.offset });
      await followAgain(page, log);
    });
  });
}

test.describe("the narrow pane switch", () => {
  test.use({ viewport: phone, hasTouch: true, isMobile: true, reducedMotion: "reduce" });

  for (const input of ["wheel", "touch"] as const) {
    test(`a document scroll by ${input} holds the reader's place when the first workspace opens`, async ({ page }) => {
      const log = await start(page);
      await paragraph(page, 2);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      expect((await position(log)).range, "the page scrolls at first").toBe(0);
      const reading = await scrollUp(page, log, input);
      const anchor = { message: reading.message, offset: reading.offset };
      await paragraph(page, 7);
      expect(await position(log), "still reading on the page").toMatchObject({ ...anchor, range: 0 });
      await paragraph(page, 8);
      await expect(log).toHaveAttribute("aria-busy", "true");
      const opened = await position(log);
      expect(opened.range).toBeGreaterThan(0);
      expect(opened, "the transcript took over the scroll").toMatchObject({ ...anchor, pageTop: 0 });
      await paragraph(page, 13);
      expect(await position(log), "the reply kept growing").toMatchObject(anchor);
      await finish(log);
      expect(await position(log), "the stream finished").toMatchObject(anchor);
      await followAgain(page, log);
    });
  }

  test("hiding the workspace mid-reply keeps the message at the top when the scroll range returns", async ({ page }) => {
    const log = await start(page, "agent-page-workspace-one");
    await paragraph(page, 3);
    // Read part-way through a previous answer. A jump to the newest text would hide this message entirely.
    await log.evaluate((el) => {
      const answer = el.querySelector('[data-message-role="assistant"]')!;
      el.scrollTop += answer.getBoundingClientRect().top - el.getBoundingClientRect().top + 40;
    });
    const reading = await position(log);
    expect(reading.message).toBe("a1");
    expect(reading.offset).toBe(-40);
    await page.getByRole("radio", { name: /^Workspace/ }).tap();
    await page.getByRole("button", { name: "Hide", exact: true }).tap();
    await expect(page.getByRole("button", { name: "Show workspace" })).toBeVisible();
    expect((await position(log)).range, "no scroll range with the workspace hidden").toBe(0);
    await paragraph(page, 6);
    await page.getByRole("button", { name: "Show workspace" }).tap();
    await expect(page.getByRole("radio", { name: "Chat" })).toBeChecked();
    await expect(log).toHaveAttribute("aria-busy", "true");
    const restored = await position(log);
    expect(restored.range).toBeGreaterThan(reading.range);
    expect(restored, "the same answer at the top of the transcript").toMatchObject({ message: reading.message, offset: reading.offset });
    await finish(log);
    expect(await position(log), "still on the same answer after the reply").toMatchObject({ message: reading.message, offset: reading.offset });
  });
});
