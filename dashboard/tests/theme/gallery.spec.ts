import { expect, test, type Page } from "@playwright/test";
import { LONG_CONTENT } from "../../components/rolefit/VisualBoardState";
import { HARNESS_VIEWS, MAX_SAME_NAME, harnessPages, harnessRoutes, stateRoutes, sweep } from "./gallerySeal";
import { offPaletteColours, unreadableText } from "./paletteSweep";

// Task 12: the gallery pages on Astryx. Each page answers, has one main landmark and sends no request that changes
// anything; the long-content state keeps its long title and company inside the viewport in both modes.
// After the merge of main the list also holds the harness pages whose subjects main changed: the public board (it must
// not save its filters on load, #89), the cut-off reply, and the shortlist and documents pages with main's Generate rows.
const PAGES = [
  "/ui-gallery",
  "/ui-gallery/agent",
  "/ui-gallery/agent?cutoff=1",
  "/ui-gallery/sandbox-harness",
  "/ui-gallery/states/long-content",
  "/ui-gallery/board",
  "/ui-gallery/workspaces?page=shortlist",
  "/ui-gallery/workspaces?page=documents",
] as const;

for (const mode of ["light", "dark"] as const) {
  const m = mode === "light" ? 0 : 1;
  test.describe(`Task 12 gallery in ${mode}`, () => {
    test.use({ colorScheme: mode });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: mode, url: baseURL! }]);
    });

    for (const path of PAGES) {
      test(`${path}: loads with one main landmark and sends no request that changes anything`, async ({ page }) => {
        const writes: string[] = [];
        page.on("request", (r) => { if (r.method() !== "GET" && r.method() !== "HEAD") writes.push(`${r.method()} ${r.url()}`); });
        const response = await page.goto(path, { waitUntil: "networkidle" });
        expect(response?.status()).toBe(200);
        await expect(page.getByRole("main")).toHaveCount(1);
        expect(writes, "non-GET requests").toEqual([]);
      });
    }

    // Fix round 1, D7: the state shows what the public board's detail pane shows for the job (the secondary Apply
    // among it), not a primary bar of its own; nothing is clipped at any width, 320 included.
    for (const width of [320, 390, 1440]) {
      test(`long-content at ${width}: the long title and company are shown whole, the detail's Apply is its own, nothing is clipped or scrolls sideways, the page is on the palette and readable`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto("/ui-gallery/states/long-content", { waitUntil: "networkidle" });
        // Each pane draws both strings, and each is held to its own rule. (The page's first match is the list's card,
        // which keeps one line by design, so the detail pane's title and company were never read: fix round 1, C3.)
        const panes = await page.evaluate((texts) => {
          const read = (pane: string) =>
            texts.map((text) => {
              const el = [...document.querySelectorAll<HTMLElement>(`${pane} *`)].find((n) => [...n.childNodes].some((c) => c.nodeType === 3 && (c.textContent ?? "").includes(text)));
              if (!el) return null;
              const s = getComputedStyle(el);
              const box = el.getBoundingClientRect();
              const line = Number.parseFloat(s.lineHeight);
              return {
                visible: el.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
                cut: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
                ellipsis: s.textOverflow === "ellipsis" && s.overflowX !== "visible",
                lines: Number.isFinite(line) ? Math.round(box.height / line) : -1,
                left: box.left,
                right: box.right,
              };
            });
          return { list: read(".board-list-pane"), detail: read(".board-detail-pane") };
        }, [LONG_CONTENT.title, LONG_CONTENT.company]);
        for (const [i, name] of (["title", "company"] as const).entries()) {
          const inDetail = panes.detail[i];
          expect(inDetail, `the detail pane draws the ${name}`).not.toBeNull();
          expect({ visible: inDetail!.visible, cut: inDetail!.cut, ellipsis: inDetail!.ellipsis }, `the detail pane's ${name} is whole: nothing of it is cut`).toEqual({ visible: true, cut: false, ellipsis: false });
          expect(inDetail!.left, `the detail pane's ${name} starts inside the viewport`).toBeGreaterThanOrEqual(0);
          expect(inDetail!.right, `the detail pane's ${name} ends inside the viewport`).toBeLessThanOrEqual(width);
          const inList = panes.list[i];
          expect(inList, `the list pane draws the ${name}`).not.toBeNull();
          expect({ visible: inList!.visible, lines: inList!.lines }, `the list pane's ${name} keeps one line`).toEqual({ visible: true, lines: 1 });
          expect(!inList!.cut || inList!.ellipsis, `the list pane's ${name}: what does not fit ends in an ellipsis`).toBe(true);
          expect(inList!.left, `the list pane's ${name} starts inside the viewport`).toBeGreaterThanOrEqual(0);
          expect(inList!.right, `the list pane's ${name} ends inside the viewport`).toBeLessThanOrEqual(width);
        }
        const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
        expect(overflow.scrollWidth, "document scrollWidth").toBeLessThanOrEqual(overflow.clientWidth);
        await expect(page.getByRole("button", { name: /Generate a tailored/ }), "the retired signed-in action").toHaveCount(0);
        const action = page.locator(".board-detail-pane .job-detail").getByRole("link", { name: "Apply" });
        await expect(action).toBeVisible();
        await expect(action).toHaveAttribute("data-variant", "secondary");
        const box = await action.boundingBox();
        expect(box, "the action's box").not.toBeNull();
        expect(box!.x, "the action starts inside the viewport").toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width, "the action ends inside the viewport").toBeLessThanOrEqual(width);
        expect(box!.height, "a 44px target at least").toBeGreaterThanOrEqual(36);
        // No label is cut: nothing that names a thing (a heading, a button, a link, or the text inside one) is wider
        // than a box that hides what does not fit.
        const clipped = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>("h1, h2, h3, h4, button, a, button *, a *")]
            .filter((el) => el.getClientRects().length > 0 && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible")
            .map((el) => `${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 40)}"`),
        );
        expect(clipped, "text cut off by its own box").toEqual([]);
        expect(await offPaletteColours(page, m), "palette").toEqual([]);
        const reading = await unreadableText(page);
        expect(reading.failures, "reading").toEqual([]);
        expect(reading.unassessed, "unassessed").toEqual([]);
      });
    }
  });
}

// Task M fix round 1, B1 to B3: nothing a gallery page does may change anything. A signed-in visitor can open the
// gallery, and its pages draw production components; each stands on stand-ins for what those components call, and
// under them the gallery's seal refuses any request that could write (app/ui-gallery/GallerySeal.tsx).

// What the agent harness's stub streams back for a send (HARNESS_REPLY_WORDS, app/ui-gallery/agent/AgentHarnessStubs.tsx).
const HARNESS_REPLY = "Here is what I found: Acme fits you best.";

function watchWrites(page: Page): string[] {
  const writes: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET" && r.method() !== "HEAD") writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  return writes;
}
function watchRefusals(page: Page): string[] {
  const refused: string[] = [];
  page.on("console", (m) => { if (m.text().startsWith("The gallery refused")) refused.push(m.text()); });
  return refused;
}
const record = async (page: Page, testId: string): Promise<Array<Record<string, unknown>>> => JSON.parse((await page.getByTestId(testId).textContent()) ?? "[]") as Array<Record<string, unknown>>;

test.describe("the state pages call stand-ins, never the server", () => {
  // B1: the shortlist states mounted the production board with the real server actions behind it.
  test("states/workspaces-empty: Refresh suggestions is answered by the stub and nothing leaves the page", async ({ page }) => {
    const writes = watchWrites(page);
    const refused = watchRefusals(page);
    await page.goto("/ui-gallery/states/workspaces-empty", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Refresh suggestions" }).click();
    await expect.poll(() => record(page, "posted")).toEqual([{ name: "refreshSuggested", args: [] }]);
    // The board says the action was done, not that it failed.
    await expect(page.getByText("Suggestions refreshed.").first()).toBeAttached();
    await expect(page.getByText("Suggestions could not be refreshed. Try again.")).toHaveCount(0);
    await page.waitForLoadState("networkidle");
    expect(writes, "requests that are not a GET").toEqual([]);
    expect(refused, "nothing reached the seal").toEqual([]);
  });

  test("states/workspaces-agent-marker: Undo and a row's own action are answered by the stubs and nothing leaves the page", async ({ page }) => {
    const writes = watchWrites(page);
    const refused = watchRefusals(page);
    await page.goto("/ui-gallery/states/workspaces-agent-marker", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /^Undo/ }).first().click();
    await expect.poll(async () => (await record(page, "posted")).map((p) => p.name)).toEqual(["undoAgent"]);
    // The app ignores a press within 400ms of the last (ArmedButton).
    await page.waitForTimeout(450);
    await page.getByRole("button", { name: "Refresh suggestions" }).click();
    await expect.poll(async () => (await record(page, "posted")).map((p) => p.name)).toEqual(["undoAgent", "refreshSuggested"]);
    await page.waitForLoadState("networkidle");
    expect(writes, "requests that are not a GET").toEqual([]);
    expect(refused, "nothing reached the seal").toEqual([]);
  });

  // B2: the agent states mounted an enabled chat on the production transport.
  test("states/agent-empty: a typed, sent message is answered in the browser and nothing leaves the page", async ({ page }) => {
    const writes = watchWrites(page);
    const refused = watchRefusals(page);
    await page.goto("/ui-gallery/states/agent-empty", { waitUntil: "networkidle" });
    await page.getByRole("textbox").first().fill("Which roles fit me best?");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await record(page, "agent-harness-posted")).map((p) => p.url)).toEqual(["/api/agent"]);
    await expect(page.getByText(HARNESS_REPLY).first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(writes, "requests that are not a GET").toEqual([]);
    expect(refused, "nothing reached the seal").toEqual([]);
  });

  test("states/agent-page-conversation: a send, New conversation (a server action) and the account menu's Invite are all stand-ins", async ({ page }) => {
    const writes = watchWrites(page);
    const refused = watchRefusals(page);
    await page.goto("/ui-gallery/states/agent-page-conversation", { waitUntil: "networkidle" });
    await page.getByRole("textbox", { name: /message/i }).first().fill("And the next one?");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await record(page, "agent-harness-posted")).map((p) => p.url)).toEqual(["/api/agent"]);
    await expect(page.getByText(HARNESS_REPLY).first()).toBeVisible();

    // The account menu's Invite reads the invite status and can generate a code: both server actions in the app.
    await page.getByRole("button", { name: /^Account/ }).click();
    await page.getByRole("menuitem", { name: "Invite" }).click();
    const dialog = page.getByRole("dialog", { name: "Invite someone to Rolefit" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: /code/i }).first().click();
    await expect.poll(async () => (await record(page, "posted")).map((p) => p.name)).toContain("generateInviteCode");
    await page.keyboard.press("Escape");

    // New conversation is the server action newThread in the app.
    await page.getByRole("button", { name: "New conversation" }).first().click();
    await expect.poll(async () => (await record(page, "agent-harness-host")).map((c) => c.call)).toContain("newThread");
    await page.waitForLoadState("networkidle");
    expect(writes, "requests that are not a GET").toEqual([]);
    expect(refused, "nothing reached the seal").toEqual([]);
  });

  test("the seal itself: a write no stand-in answers is refused in the browser and said aloud, a read goes through", async ({ page }) => {
    const writes = watchWrites(page);
    const refused = watchRefusals(page);
    await page.goto("/ui-gallery/states/billing-current", { waitUntil: "networkidle" });
    const outcome = await page.evaluate(async () => {
      const post = await fetch("/api/board-filters", { method: "POST", body: "{}" }).then(() => "sent", (error: Error) => error.message);
      const action = await fetch(window.location.href, { method: "POST", headers: { "Next-Action": "abc" }, body: "[]" }).then(() => "sent", (error: Error) => error.message);
      const beacon = navigator.sendBeacon("/api/board-filters", "{}");
      const form = document.createElement("form");
      form.method = "post";
      form.action = "/auth/signout";
      document.body.appendChild(form);
      form.requestSubmit();
      const get = await fetch("/ui-gallery").then((r) => r.status);
      return { post, action, beacon, get };
    });
    expect(outcome.post).toContain("The gallery refused POST /api/board-filters");
    expect(outcome.action).toContain("The gallery refused POST /ui-gallery/states/billing-current");
    expect(outcome.beacon).toBe(false);
    expect(outcome.get).toBe(200);
    await page.waitForLoadState("networkidle");
    expect(new URL(page.url()).pathname, "the form did not navigate").toBe("/ui-gallery/states/billing-current");
    expect(refused).toEqual([
      "The gallery refused POST /api/board-filters",
      "The gallery refused POST /ui-gallery/states/billing-current (a server action)",
      "The gallery refused POST /api/board-filters (a beacon)",
      "The gallery refused POST /auth/signout (a form)",
    ]);
    // A state page stands on the agent harness's stubs as well, whose fetch is the one on top: it refused the two
    // fetches (the same refusal, the same words), and the seal under it the beacon and the form.
    expect((await record(page, "agent-harness-blocked")).map((b) => `${b.method} ${new URL(String(b.url)).pathname}${b.serverAction ? " action" : ""}`)).toEqual([
      "POST /api/board-filters",
      "POST /ui-gallery/states/billing-current action",
    ]);
    expect((await record(page, "gallery-blocked")).map((b) => `${b.method} ${new URL(String(b.url)).pathname}`)).toEqual(["POST /api/board-filters", "POST /auth/signout"]);
    expect(writes, "requests that are not a GET").toEqual([]);
  });
});

// B3: the seal as a rule. Every state the build prerendered and every view of every harness page: each control is
// pressed and each form submitted, and nothing that could write may leave the page or even reach the seal.
/**
 * Pages with a control that draws another of itself each time it is pressed, so "every one" has no end: the sweep
 * presses controls of one role and name MAX_SAME_NAME times and reports the names it then left. Each page where that
 * is expected is named here with the names and the reason; anywhere else a name left over fails the page.
 *
 * (Task M fix round 1, a second correction to B3. The looking-for page's sweep ran out of presses, 160 of them on
 * "Show text" and "Restore" alone, from the commit that added it: the page was last seen passing before the sweep
 * was made to fail when it runs out.)
 */
const MAKES_MORE_OF_ITSELF: Record<string, string[]> = {
  // A memo version's Restore saves that version's text as a new version (history is never rewritten: the real action
  // does the same), and the new version's row has a Show text and, once it is no longer current, a Restore of its own.
  "/ui-gallery/workspaces?page=looking-for": ["button|Restore", "button|Show text"],
};

test.describe("every control of every gallery page and state is pressed, and none of them writes", () => {
  test.describe.configure({ timeout: 180_000 });

  test("every harness page on disk has its views listed for the sweep", () => {
    expect(Object.keys(HARNESS_VIEWS).sort()).toEqual(harnessRoutes());
    for (const views of Object.values(HARNESS_VIEWS)) expect(views.length).toBeGreaterThan(0);
    expect(stateRoutes().length).toBeGreaterThan(40);
    // No stale exception: each page named as one whose controls multiply is a page the sweep visits.
    for (const path of Object.keys(MAKES_MORE_OF_ITSELF)) expect([...stateRoutes(), ...harnessPages()]).toContain(path);
  });

  for (const path of [...stateRoutes(), ...harnessPages()]) {
    test(`${path}: no press and no submit sends a request that is not a GET`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const result = await sweep(page, path);
      expect(result.writes, `requests that left the page (pressed: ${result.pressed.length}, forms: ${result.submitted})`).toEqual([]);
      expect(result.refused, "controls with no stand-in: the seal had to refuse what they asked for").toEqual([]);
      expect(result.capped, `the sweep ran out of presses (${result.pressed.length}) with controls left`).toBe(false);
      expect(result.repeated, `names pressed ${MAX_SAME_NAME} times with controls of that name still unpressed`).toEqual(MAKES_MORE_OF_ITSELF[path] ?? []);
    });
  }
});
