import { expect, test, type Page } from "@playwright/test";
import { offPaletteColours, unreadableText } from "./paletteSweep";

// The sign-in, sign-up and password-reset pages after main's #89: each page is static, and what its query string
// asks for (?error=, ?deleted=, ?sent=, ?code=) is drawn in the browser by components/auth/AuthEntryQueryState.tsx.
// A browser spec because the query is read after hydration, which a server render (and jsdom with a mocked
// useSearchParams) does not show: the message must appear, in the shared Alert's tone, on a production build.

const banner = (page: Page, status: "error" | "success" | "info") => page.locator(`.astryx-banner[data-status="${status}"]`);
const DELETED = "Your account and data have been permanently deleted.";
const SIGNUP_SENT = "We sent a confirmation link to your inbox. Click it to verify your account and finish setting up your board.";
const RESET_SENT = "If that account exists, we've sent a link to reset your password.";

for (const [scheme, m] of [["light", 0], ["dark", 1]] as const) {
  test.describe(`the entry pages' query states (${scheme})`, () => {
    test.use({ colorScheme: scheme });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: scheme, url: baseURL! }]);
    });
    const sweeps = async (page: Page, state: string) => {
      await page.waitForTimeout(300);
      expect(await offPaletteColours(page, m), `${state}: palette`).toEqual([]);
      const reading = await unreadableText(page);
      expect(reading.failures, `${state}: reading`).toEqual([]);
      expect(reading.unassessed, `${state}: text over a background-image`).toEqual([]);
      const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      expect(sw, `${state}: no sideways scroll`).toBeLessThanOrEqual(cw);
    };

    for (const width of [390, 1440]) {
      test(`/login at ${width}: plain it shows no message; ?error= is an error alert with the given words; ?deleted= is a success status`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto("/login", { waitUntil: "networkidle" });
        await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
        await expect(page.locator(".astryx-banner")).toHaveCount(0);
        await sweeps(page, "plain");

        await page.goto(`/login?error=${encodeURIComponent("Invalid email or password.")}`, { waitUntil: "networkidle" });
        await expect(banner(page, "error")).toHaveText("Invalid email or password.");
        await expect(page.getByRole("alert").filter({ hasText: "Invalid email or password." })).toBeVisible();
        await expect(banner(page, "success")).toHaveCount(0);
        // The form is still there, the alert between its fields and its button.
        const [password, alert, submit] = [
          (await page.getByRole("textbox", { name: /^Password/ }).boundingBox())!,
          (await banner(page, "error").boundingBox())!,
          (await page.getByRole("button", { name: "Sign in" }).boundingBox())!,
        ];
        expect(alert.y).toBeGreaterThanOrEqual(password.y + password.height);
        expect(submit.y).toBeGreaterThanOrEqual(alert.y + alert.height);
        await sweeps(page, "?error=");

        await page.goto("/login?deleted=1", { waitUntil: "networkidle" });
        await expect(banner(page, "success")).toHaveText(DELETED);
        await expect(page.getByRole("status").filter({ hasText: DELETED })).toBeVisible();
        await expect(banner(page, "error")).toHaveCount(0);
        await sweeps(page, "?deleted=");
      });
    }

    test("/signup: ?code= fills the invite code, which stays required; ?error= shows; ?sent= swaps the form for the confirmation", async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 900 });
      await page.goto("/signup", { waitUntil: "networkidle" });
      await expect(page.getByRole("heading", { level: 1, name: "Create account" })).toBeVisible();
      const code = page.getByRole("textbox", { name: /^Invite code/ });
      await expect(code).toHaveValue("");
      await expect(code).toHaveAttribute("required", "");
      await expect(page.locator(".astryx-banner")).toHaveCount(0);

      await page.goto("/signup?code=RF-AAAA-2222", { waitUntil: "networkidle" });
      await expect(code).toHaveValue("RF-AAAA-2222");
      await expect(code).toHaveAttribute("required", "");
      await expect(code).toHaveAttribute("name", "invite_code");
      // Still a field the visitor can change: real keys are kept.
      await code.click();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("RF-BBBB-3333");
      await expect(code).toHaveValue("RF-BBBB-3333");
      await sweeps(page, "?code=");

      await page.goto(`/signup?code=RF-AAAA-2222&error=${encodeURIComponent("That invite code is not valid.")}`, { waitUntil: "networkidle" });
      await expect(banner(page, "error")).toHaveText("That invite code is not valid.");
      await expect(page.getByRole("alert").filter({ hasText: "That invite code is not valid." })).toBeVisible();
      await expect(code).toHaveValue("RF-AAAA-2222");
      await sweeps(page, "?error=");

      await page.goto("/signup?sent=1", { waitUntil: "networkidle" });
      await expect(page.getByRole("heading", { level: 1, name: "Check your email" })).toBeVisible();
      await expect(banner(page, "success")).toHaveText(SIGNUP_SENT);
      await expect(page.getByRole("textbox")).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Back to sign in" })).toHaveAttribute("href", "/login");
      await sweeps(page, "?sent=");
    });

    test("/reset-password: plain it is the form; ?sent= swaps it for the confirmation", async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 900 });
      await page.goto("/reset-password", { waitUntil: "networkidle" });
      await expect(page.getByRole("heading", { level: 1, name: "Reset password" })).toBeVisible();
      await expect(page.getByRole("textbox", { name: /^Email/ })).toBeVisible();
      await expect(page.locator(".astryx-banner")).toHaveCount(0);
      await sweeps(page, "plain");

      await page.goto("/reset-password?sent=1", { waitUntil: "networkidle" });
      await expect(page.getByRole("heading", { level: 1, name: "Check your email" })).toBeVisible();
      await expect(banner(page, "info")).toHaveText(RESET_SENT);
      await expect(page.getByRole("status").filter({ hasText: RESET_SENT })).toBeVisible();
      await expect(page.getByRole("textbox")).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Back to sign in" })).toHaveAttribute("href", "/login");
      await sweeps(page, "?sent=");
    });
  });
}
