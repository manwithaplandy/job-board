import { expect, test, type Page } from "@playwright/test";

const forms = [
  { view: "tenants", action: "setPlanOverride", button: /^Set plan override/ },
  { view: "invites", action: "createInvite", button: /^Generate invite$/ },
  { view: "applications", action: "setNextStep", button: /^Save date$/ },
] as const;

test.use({ locale: "en-US" });

for (const { view, action, button } of forms) {
  async function open(page: Page) {
    await page.goto(view === "applications" ? "/ui-gallery/workspaces?page=applications" : `/ui-gallery/secondary?view=${view}`, { waitUntil: "networkidle" });
    const row = view === "applications"
      ? page.getByRole("article", { name: "Engineer 42" })
      : view === "tenants"
        ? page.locator(".admin-override-editor").filter({ has: page.locator(".astryx-date-input") }).first()
        : page.locator(".admin-fields--generator");
    const date = row.locator(".astryx-date-input");
    const input = date.locator("input:not([type=hidden])");
    const save = row.getByRole("button", { name: button });
    const sent = async () => {
      const calls: { name: string; args: unknown[] }[] = JSON.parse(await page.getByTestId("posted").textContent() ?? "[]");
      return calls.filter((c) => c.name === action).map((c) => view === "applications" ? c.args[1] : (c.args[0] as { expiresAt: string | null }).expiresAt);
    };
    return { input, date, save, sent };
  }

  for (const width of [390, 1440]) {
    test(`${view}: a date error and its correction never move the button during a press at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const { input, save, sent } = await open(page);
      const type = async (text: string) => {
        await input.focus();
        await input.selectText();
        await page.keyboard.type(text);
      };
      await type("12/31/2027");
      await page.keyboard.press("Tab");
      await type("02/");
      await save.evaluate((el) => el.scrollIntoView({ block: "center", inline: "center" }));
      const before = (await save.boundingBox())!;
      await save.click();
      await expect(input).toHaveAttribute("aria-invalid", "true");
      expect((await save.boundingBox())!.y).toBeCloseTo(before.y, 0);
      await expect(input).toBeFocused();
      expect(await sent()).toEqual([]);
      // The tracker's ArmedButton ignores a second press within 400 ms.
      if (view === "applications") await page.waitForTimeout(450);
      await type("12/31/28");
      await save.click();
      await expect.poll(sent).toEqual(["2028-12-31"]);
    });
  }

  test(`${view}: a focused native date stays empty after Clear and save @size`, async ({ page, hasTouch }) => {
    test.skip(!hasTouch, "Touch devices use native dates.");
    const { input, date, save, sent } = await open(page);
    await expect(input).toHaveAttribute("type", "date");
    await input.fill("2027-12-31");
    await expect(input).toBeFocused();
    await date.locator(".astryx-input-clear-button").tap();
    await expect(input).toHaveValue("");
    await save.tap();
    await expect.poll(sent).toEqual([view === "tenants" ? "" : null]);
  });

  if (view === "invites") {
    test("a second invite can omit the expiry after a dated invite resets the native picker @size", async ({ page, hasTouch }) => {
      test.skip(!hasTouch, "Touch devices use native dates.");
      const { input, save, sent } = await open(page);
      await expect(input).toHaveAttribute("type", "date");
      await input.fill("2028-02-29");
      await save.tap();
      await expect.poll(sent).toEqual(["2028-02-29"]);
      await expect(input).toHaveValue("");
      await save.tap();
      await expect.poll(sent).toEqual(["2028-02-29", null]);
    });
  }
}
