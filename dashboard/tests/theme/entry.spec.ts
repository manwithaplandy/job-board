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

// Task M fix round 1, D9: /signup?code= and /signup?error= painted the static page (the empty form) for a frame or
// more before the page for the query; /login?error= and the ?sent= pages did the same. The pages stay static, so
// the HTML cannot know the query: lib/entryQuery.ts keeps the entry shell unpainted until it is drawn for it.
//
// Every frame is sampled from the document's first one (requestAnimationFrame runs before each paint, so what a
// sample reads is what that frame shows). The app's scripts are held back a quarter of a second, as on a slow
// connection, so the time between the static HTML and React is many frames wide, not two or three.
type Frame = { shell: boolean; shown: boolean; heading: string; code: string | null; alerts: string[]; fields: number };

async function frames(page: Page, url: string): Promise<Frame[]> {
  await page.addInitScript(() => {
    const seen: unknown[] = [];
    (window as unknown as { __entryFrames: unknown[] }).__entryFrames = seen;
    const sample = () => {
      const shell = document.querySelector('[data-testid="entry-shell"]');
      const code = document.querySelector<HTMLInputElement>('input[name="invite_code"]');
      seen.push({
        shell: shell !== null,
        shown: shell !== null && getComputedStyle(shell).visibility === "visible" && shell.getBoundingClientRect().height > 0,
        heading: (document.querySelector("h1")?.textContent ?? "").trim(),
        code: code ? code.value : null,
        alerts: [...document.querySelectorAll(".astryx-banner")].map((b) => (b.textContent ?? "").trim()),
        fields: document.querySelectorAll("input").length,
      });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.route("**/_next/static/**/*.js", async (route) => {
    await new Promise((done) => setTimeout(done, 250));
    await route.continue();
  });
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForTimeout(200);
  return page.evaluate(() => (window as unknown as { __entryFrames: Frame[] }).__entryFrames);
}

const NOT_VALID = "That invite code is not valid.";
const QUERY_PAGES: Array<{ url: string; right: (f: Frame) => boolean; what: string }> = [
  { url: "/signup?code=RF-AAAA-2222", what: "the form with the code in it", right: (f) => f.heading === "Create account" && f.code === "RF-AAAA-2222" && f.alerts.length === 0 },
  { url: `/signup?error=${encodeURIComponent(NOT_VALID)}`, what: "the form with the alert", right: (f) => f.heading === "Create account" && f.code === "" && f.alerts.join("|") === NOT_VALID },
  { url: `/signup?code=RF-AAAA-2222&error=${encodeURIComponent(NOT_VALID)}`, what: "the form with the code and the alert", right: (f) => f.code === "RF-AAAA-2222" && f.alerts.join("|") === NOT_VALID },
  { url: "/signup?sent=1", what: "the confirmation, not the form", right: (f) => f.heading === "Check your email" && f.fields === 0 && f.alerts.join("|") === SIGNUP_SENT },
  { url: `/login?error=${encodeURIComponent("Invalid email or password.")}`, what: "the form with the alert", right: (f) => f.heading === "Sign in" && f.alerts.join("|") === "Invalid email or password." },
  { url: "/login?deleted=1", what: "the form with the notice", right: (f) => f.heading === "Sign in" && f.alerts.join("|") === DELETED },
  { url: "/reset-password?sent=1", what: "the confirmation, not the form", right: (f) => f.heading === "Check your email" && f.fields === 0 && f.alerts.join("|") === RESET_SENT },
];

test.describe("an entry page opened with a query paints no frame of the page without it", () => {
  for (const { url, right, what } of QUERY_PAGES) {
    test(`${url}: every painted frame of the page is ${what}`, async ({ page }) => {
      const all = await frames(page, url);
      const painted = all.filter((f) => f.shown);
      expect(painted.filter((f) => !right(f)).slice(0, 3), "painted frames that were not the page for this query").toEqual([]);
      expect(painted.length, "the page was painted in the end").toBeGreaterThan(0);
      expect(right(all.at(-1)!), "and is the page for this query now").toBe(true);
      // The frames before React were sampled too (the static HTML was there, unpainted): the check above had the
      // frames in which the wrong page used to show.
      expect(all.filter((f) => f.shell && !f.shown).length, "frames with the static page held back").toBeGreaterThan(3);
      await expect(page.locator("html")).not.toHaveAttribute("data-entry-query");
    });
  }

  for (const url of ["/signup", "/login", "/reset-password", "/login?next=%2Fprofile", "/signup?code="]) {
    test(`${url}: nothing to wait for, so the static page is painted from its first frame`, async ({ page }) => {
      const all = await frames(page, url);
      const withShell = all.filter((f) => f.shell);
      expect(withShell.length).toBeGreaterThan(10);
      expect(withShell.filter((f) => !f.shown), "frames with the page held back").toEqual([]);
      // Held-back scripts: these first frames are the static HTML, before React.
      expect(withShell[0].fields).toBeGreaterThan(0);
    });
  }

  test("/signup?code=: if the app's scripts never arrive, the static form is shown after three seconds", async ({ page }) => {
    await page.route("**/_next/static/**/*.js", (route) => route.abort());
    await page.goto("/signup?code=RF-AAAA-2222", { waitUntil: "commit" });
    const shell = page.getByTestId("entry-shell");
    await expect(page.locator("html")).toHaveAttribute("data-entry-query", "pending");
    await expect(shell).toBeHidden();
    await expect(shell).toBeVisible({ timeout: 6_000 });
    await expect(page.locator("html")).not.toHaveAttribute("data-entry-query");
    await expect(page.getByRole("heading", { level: 1, name: "Create account" })).toBeVisible();
  });

  test("/signup?code=, scripts off: the static form is painted, nothing is held back", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
    const page = await context.newPage();
    await page.goto("/signup?code=RF-AAAA-2222");
    await expect(page.getByTestId("entry-shell")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Create account" })).toBeVisible();
    await expect(page.locator("html")).not.toHaveAttribute("data-entry-query");
    await context.close();
  });
});
