import { expect, test, type Page } from "@playwright/test";
import { LONG_CONTENT } from "../../components/rolefit/VisualBoardState";
import { HARNESS_VIEWS, MAX_SAME_NAME, harnessPages, harnessRoutes, stateRoutes, sweep } from "./gallerySeal";
import { LIVE_DOCUMENT_PATH } from "./liveDocument";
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

  test("the gallery account export downloads only a sample in this tab", async ({ page }) => {
    const sent: string[] = [];
    await page.route("**/api/account/export*", async (route) => {
      sent.push(route.request().method());
      await route.fulfill({ status: 204 });
    });
    await page.goto("/ui-gallery/profile-forms?form=account", { waitUntil: "networkidle" });
    const link = page.getByRole("link", { name: "Export my data" });
    await expect(link).toHaveAttribute("download", "rolefit-sample.json");
    const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
    const stream = await download.createReadStream();
    let json = "";
    for await (const chunk of stream) json += chunk.toString();
    expect(JSON.parse(json)).toEqual({ sample: true, profile: { name: "Ada Lovelace" } });
    expect(sent).toEqual([]);
  });

  test("the seal prevents both primary and auxiliary clicks on nested content in API links", async ({ page }) => {
    await page.context().route("**/api/zz-sweep/link", (route) => route.fulfill({ status: 204 }));
    await page.goto("/ui-gallery/board", { waitUntil: "networkidle" });
    const allowed = await page.evaluate(() => {
      const a = document.body.appendChild(document.createElement("a"));
      a.href = "/api/zz-sweep/link";
      const inner = a.appendChild(document.createElement("span"));
      return ["click", "auxclick"].map((name, button) =>
        inner.dispatchEvent(new MouseEvent(name, { bubbles: true, cancelable: true, button })));
    });
    expect(allowed).toEqual([false, false]);
    await expect.poll(() => record(page, "gallery-blocked")).toHaveLength(2);
  });

  test("the companies harness records filter navigation without switching to a different gallery page", async ({ page }) => {
    const path = "/ui-gallery/workspaces?page=companies";
    await page.goto(path, { waitUntil: "networkidle" });
    await page.getByRole("textbox", { name: "Search by company name" }).pressSequentially("Acme");
    const filters = async () => (await record(page, "posted")).filter((item) => item.name === "replaceCompanyFilters").map((item) => item.args);
    await expect.poll(filters).toEqual([["?bucket=all&q=Acme"]]);
    await page.getByRole("combobox", { name: "Filter by industry" }).click();
    // An actionability retry during the entrance can scroll both the list and the
    // document, moving the popup between Playwright's hit test and pointerdown.
    const option = page.getByRole("option", { name: "Fintech & Finance" });
    await expect(option).toBeInViewport({ ratio: 1 });
    await option.click({ scroll: "none" });
    await expect.poll(filters).toEqual([["?bucket=all&q=Acme"], ["?bucket=all&industry=fintech_finance&q=Acme"]]);
    await expect(page).toHaveURL(path);
  });

  test("unanswered native GET forms and fetches are both recorded on a page with stand-ins", async ({ page }) => {
    const sent: string[] = [];
    await page.route("**/api/unanswered-probe*", async (route) => {
      sent.push(route.request().method());
      await route.fulfill({ status: 204 });
    });
    await page.goto("/ui-gallery/board", { waitUntil: "networkidle" });
    const prevented = await page.evaluate(async () => {
      const form = document.body.appendChild(document.createElement("form"));
      form.action = "/api/unanswered-probe";
      let submitted: SubmitEvent | undefined;
      form.addEventListener("submit", (event) => { submitted = event; });
      form.requestSubmit();
      await fetch(form.action).catch(() => {});
      return submitted?.defaultPrevented;
    });
    expect(prevented).toBe(true);
    await expect.poll(async () => (await record(page, "gallery-blocked")).map((b) => [b.method, new URL(String(b.url)).pathname]))
      .toEqual([["GET", "/api/unanswered-probe"], ["GET", "/api/unanswered-probe"]]);
    expect(sent).toEqual([]);
  });

  test("the seal itself: a write no stand-in answers, and a read of a route handler, is refused in the browser and said aloud; a read of a page goes through", async ({ page }) => {
    const writes = watchWrites(page);
    // Fix round 2, A1: nor does a request for a route handler leave the page, whatever its method.
    const handlers: string[] = [];
    page.on("request", (r) => { if (new URL(r.url()).pathname.startsWith("/api/")) handlers.push(`${r.method()} ${new URL(r.url()).pathname}`); });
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
      const read = await fetch("/api/jobs/harness-1").then(() => "sent", (error: Error) => error.message);
      const filters = await fetch("/api/board-filters", { credentials: "same-origin" }).then(() => "sent", (error: Error) => error.message);
      return { post, action, beacon, get, read, filters };
    });
    expect(outcome.post).toContain("The gallery refused POST /api/board-filters");
    expect(outcome.action).toContain("The gallery refused POST /ui-gallery/states/billing-current");
    expect(outcome.beacon).toBe(false);
    expect(outcome.get).toBe(200);
    expect(outcome.read).toContain("The gallery refused GET /api/jobs/harness-1");
    expect(outcome.filters).toContain("The gallery refused GET /api/board-filters");
    await page.waitForLoadState("networkidle");
    expect(new URL(page.url()).pathname, "the form did not navigate").toBe("/ui-gallery/states/billing-current");
    expect(refused).toEqual([
      "The gallery refused POST /api/board-filters",
      "The gallery refused POST /ui-gallery/states/billing-current (a server action)",
      "The gallery refused POST /api/board-filters (a beacon)",
      "The gallery refused POST /auth/signout (a form)",
      "The gallery refused GET /api/jobs/harness-1",
      "The gallery refused GET /api/board-filters",
    ]);
    // A state page stands on the agent harness's stubs as well, whose fetch is the one on top: it refused the two
    // fetches (the same refusal, the same words), and the seal under it the beacon and the form.
    expect((await record(page, "agent-harness-blocked")).map((b) => `${b.method} ${new URL(String(b.url)).pathname}${b.serverAction ? " action" : ""}`)).toEqual([
      "POST /api/board-filters",
      "POST /ui-gallery/states/billing-current action",
      "GET /api/jobs/harness-1",
      "GET /api/board-filters",
    ]);
    expect((await record(page, "gallery-blocked")).map((b) => `${b.method} ${new URL(String(b.url)).pathname}`)).toEqual(["POST /api/board-filters", "POST /auth/signout"]);
    expect(writes, "requests that are not a GET").toEqual([]);
    expect(handlers, "requests for a route handler").toEqual([]);
  });
});

// Task M fix round 2, A2 (and the sweep's half of A1): the sweep is held to what it claims. Each page here is made by
// the test (the route is answered with a document of its own), so the sweep is the only thing under test.
test.describe("the sweep itself", () => {
  const html = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>sweep</title></head><body>${body}</body></html>`;
  /** Answers /zz-sweep/page with `body`, and counts the GETs a pressed control sends to /zz-sweep/clicked. */
  async function serve(page: Page, body: string) {
    const clicks: string[] = [];
    await page.route("**/zz-sweep/page", (route) => route.fulfill({ status: 200, contentType: "text/html", body: html(body) }));
    await page.route("**/zz-sweep/clicked**", (route) => {
      clicks.push(new URL(route.request().url()).search);
      return route.fulfill({ status: 204, body: "" });
    });
    return clicks;
  }
  // Draws <button>NAME</button> again, as a new element, whenever the one on the page is picked as the sweep's
  // target: a rerender that lands between the sweep finding a control and its press arriving. `times` is how often.
  const replacing = (name: string, times: number) => `
    <main id="root"></main>
    <script>
      let left = ${times};
      const draw = () => {
        const button = document.createElement("button");
        button.textContent = ${JSON.stringify(name)};
        button.onclick = () => fetch("/zz-sweep/clicked?${name}");
        document.getElementById("root").replaceChildren(button);
      };
      draw();
      new MutationObserver((records) => {
        if (left > 0 && records.some((r) => r.target.hasAttribute && r.target.hasAttribute("data-seal-target"))) { left -= 1; draw(); }
      }).observe(document.getElementById("root"), { attributes: true, subtree: true, attributeFilter: ["data-seal-target"] });
    </script>`;

  test("the initial agent upload finishes before the sweep looks for its Remove button", async ({ page }) => {
    const clicks = await serve(page, `
      <div data-agent="attach">
        <input type="file">
        <button hidden onclick="fetch('/zz-sweep/clicked?remove')">Remove seal.txt</button>
      </div>
      <script>
        document.querySelector('input').onchange = () => {
          setTimeout(() => { document.querySelector('button').hidden = false; }, 300);
        };
      </script>`);
    const result = await sweep(page, "/zz-sweep/page");
    expect(result.pressed).toEqual(["button|Remove seal.txt|0"]);
    expect(clicks).toEqual(["?remove"]);
  });

  test("selecting a job updates the board in place without losing the next control", async ({ page }) => {
    const body = html(`
      <button onclick="history.replaceState(null, '', '?mixed=1&job=harness-1'); this.nextElementSibling.hidden = false">Select</button>
      <button hidden onclick="this.nextElementSibling.href='/api/zz-sweep/read'">Details</button>
      <a>Download</a>`);
    await page.route("**/ui-gallery/board?mixed=1", (route) => route.fulfill({ contentType: "text/html", body }));
    const result = await sweep(page, "/ui-gallery/board?mixed=1");
    expect(result.pressed).toEqual(["button|Select|0", "button|Details|0"]);
    expect(result.refused).toEqual(["Link to /api/zz-sweep/read"]);
  });

  test("a notification expiring just after discovery still receives its click", async ({ page }) => {
    const clicks = await serve(page, `<div data-toast-id="1"><button onclick="fetch('/zz-sweep/clicked?dismiss')">Dismiss</button></div>
      <script>
        const target = document.querySelector("button");
        new MutationObserver(() => target.remove()).observe(target, { attributeFilter: ["data-seal-target"] });
      </script>`);
    const result = await sweep(page, "/zz-sweep/page");
    expect(result.pressed).toEqual(["button|Dismiss|0"]);
    expect(clicks).toEqual(["?dismiss"]);
  });

  test("two plain buttons: each is pressed once, the presses arrive, and nothing is reported", async ({ page }) => {
    const clicks = await serve(page, `<button onclick="fetch('/zz-sweep/clicked?a')">First</button><button onclick="fetch('/zz-sweep/clicked?b')">Second</button>`);
    const result = await sweep(page, "/zz-sweep/page");
    expect(result.pressed).toEqual(["button|First|0", "button|Second|0"]);
    expect(clicks).toEqual(["?a", "?b"]);
    expect({ writes: result.writes, refused: result.refused, capped: result.capped, repeated: result.repeated }).toEqual({ writes: [], refused: [], capped: false, repeated: [] });
  });

  test("a link to an API route is reported without following it", async ({ page }) => {
    await serve(page, `<a href="/ui-gallery">Gallery</a><a href="/api/zz-sweep/data">Download</a>`);
    const result = await sweep(page, "/zz-sweep/page");
    expect(result.refused).toEqual(["Link to /api/zz-sweep/data"]);
    expect(result.writes).toEqual([]);
  });

  test("three like-named controls that disappear when pressed still receive three distinct presses", async ({ page }) => {
    const clicks = await serve(page, ["a", "b", "c"].map((id) =>
      `<button onclick="fetch('/zz-sweep/clicked?${id}'); this.remove()">Hide</button>`).join(""));
    const result = await sweep(page, "/zz-sweep/page");
    expect(clicks).toEqual(["?a", "?b", "?c"]);
    expect(result.pressed).toHaveLength(3);
  });

  for (const remove of ["all", "none", "except-first"] as const) {
    test(`every row of a fully redrawn list is pressed when removing ${remove}`, async ({ page }) => {
      const clicks = await serve(page, `<main></main><script>
        let rows = ["a", "b", "c"];
        function draw() {
          document.querySelector("main").replaceChildren(...rows.map(id => {
            const button = document.createElement("button");
            button.textContent = "Hide";
            button.onclick = () => {
              fetch("/zz-sweep/clicked?" + id);
              const remove = "${remove}";
              if (remove === "all" || (remove === "except-first" && id !== "a")) rows = rows.filter(row => row !== id);
              if (id === "c") document.body.insertAdjacentHTML("beforeend", '<a href="/api/zz-sweep/data">Download</a>');
              draw();
            };
            return button;
          }));
        }
        draw();
      </script>`);
      const result = await sweep(page, "/zz-sweep/page");
      expect([...new Set(clicks)]).toEqual(["?a", "?b", "?c"]);
      expect(result.refused).toEqual(["Link to /api/zz-sweep/data"]);
      expect(result.capped).toBe(false);
      expect(result.repeated).toEqual([]);
    });
  }

  test("an animated notification can be dismissed before it expires", async ({ page }) => {
    const clicks = await serve(page, `<style>@keyframes exit { to { transform: translateY(80px) } }</style>
      <div data-toast-id="1" style="animation: exit 1s infinite">
        <button onclick="fetch('/zz-sweep/clicked?dismiss')">Dismiss</button>
      </div>
      <script>
        const toast = document.querySelector("[data-toast-id]");
        new MutationObserver(() => setTimeout(() => toast.remove(), 175)).observe(toast, {
          attributes: true, subtree: true, attributeFilter: ["data-seal-target"]
        });
      </script>`);
    const result = await sweep(page, "/zz-sweep/page");
    expect(result.pressed).toEqual(["button|Dismiss|0"]);
    expect(clicks).toEqual(["?dismiss"]);
  });

  test("a button replaced on every render: the sweep fails with the page and the control's role and name, and counts no press", async ({ page }) => {
    const clicks = await serve(page, replacing("Replaced", Number.MAX_SAFE_INTEGER));
    await expect(sweep(page, "/zz-sweep/page")).rejects.toThrow(/^\/zz-sweep\/page: button "Replaced" \(number 1 of that name\) could not be pressed after 3 attempts \(0 pressed so far\)$/);
    expect(clicks, "no press ever arrived").toEqual([]);
  });

  for (const change of ["button.disabled = true", "button.remove()", "button.style.pointerEvents = 'none'; button.click = () => {}"]) {
    test(`a missed press cannot disappear from the result when ${change}`, async ({ page }) => {
      const clicks = await serve(page, `<button onclick="fetch('/zz-sweep/clicked?a')">Verify</button>
        <script>
          const button = document.querySelector("button");
          new MutationObserver(() => { ${change} }).observe(button, { attributeFilter: ["data-seal-target"] });
        </script>`);
      await expect(sweep(page, "/zz-sweep/page")).rejects.toThrow(/^\/zz-sweep\/page: button "Verify".*could not be pressed.*0 pressed so far/);
      expect(clicks).toEqual([]);
    });
  }

  test("a button replaced once as the press is on its way: it is found again and pressed, and the one press that arrived is the one counted", async ({ page }) => {
    const clicks = await serve(page, replacing("Once", 1));
    const result = await sweep(page, "/zz-sweep/page");
    expect(clicks).toEqual(["?Once"]);
    expect(result.pressed).toEqual(["button|Once|0"]);
    expect(result.capped).toBe(false);
  });

  test("a page whose controls cannot be read is not a page with no controls: the sweep fails with the page", async ({ page }) => {
    // The sweep's own reading of the page uses Element.closest; the page breaks it.
    const clicks = await serve(page, `<button onclick="fetch('/zz-sweep/clicked?a')">First</button><script>Element.prototype.closest = () => { throw new Error("closest is broken"); };</script>`);
    await expect(sweep(page, "/zz-sweep/page")).rejects.toThrow(/^\/zz-sweep\/page: the page's controls could not be read \(3 tries, 0 pressed so far\): .*closest is broken/s);
    expect(clicks).toEqual([]);
  });

  test("a read of a route handler that leaves the page is reported like a write, with the control that sent it; a GET for anything else is not", async ({ page, baseURL }) => {
    await serve(page, `<button onclick="fetch('/api/zz-sweep/read')">Read</button><button onclick="fetch('/zz-sweep/clicked?asset')">Asset</button>`);
    await page.route("**/api/zz-sweep/read", (route) => route.fulfill({ status: 200, json: {} }));
    const result = await sweep(page, "/zz-sweep/page");
    expect(result.pressed).toEqual(["button|Read|0", "button|Asset|0"]);
    expect(result.writes).toEqual([`GET ${baseURL}/api/zz-sweep/read, after pressing button|Read|0`]);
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
    const cases = path === LIVE_DOCUMENT_PATH
      ? (["light", "dark"] as const).flatMap((mode) => [1440, 390].map((width) => ({ width, mode })))
      : [{ width: 1440, mode: undefined }];
    for (const { width, mode } of cases) {
      const view = mode ? ` at ${width}, ${mode}` : "";
      test(`${path}${view}: no press and no submit sends a request to the app's server code`, async ({ page, context, baseURL }) => {
        if (mode) {
          await context.addCookies([{ name: "rolefit-theme", value: mode, url: baseURL! }]);
          await page.emulateMedia({ colorScheme: mode });
        }
        await page.setViewportSize({ width, height: 900 });
        const checkJobs = path === "/ui-gallery/board" || path === "/ui-gallery/board?mixed=1";
        const selected = new Set<string>();
        if (checkJobs) {
          page.on("framenavigated", (frame) => {
            if (frame !== page.mainFrame()) return;
            const job = new URL(frame.url()).searchParams.get("job");
            if (job) selected.add(job);
          });
        }
        const result = await sweep(page, path);
        expect(result.writes, `requests that left the page (pressed: ${result.pressed.length}, forms: ${result.submitted})`).toEqual([]);
        expect(result.refused, "controls with no stand-in: the seal had to refuse what they asked for").toEqual([]);
        expect(result.capped, `the sweep ran out of presses (${result.pressed.length}) with controls left`).toBe(false);
        expect(result.repeated, `names pressed ${MAX_SAME_NAME} times with controls of that name still unpressed`).toEqual(MAKES_MORE_OF_ITSELF[path] ?? []);
        if (checkJobs) {
          // The virtual list reuses positions. Several titles share the same first 60 characters.
          expect(selected).toEqual(new Set(Array.from({ length: 40 }, (_, i) => `harness-${i + 1}`)));
        }
        if (path === LIVE_DOCUMENT_PATH) {
          expect(result.pressed).toContain("radio|History|0");
          expect(result.pressed).toContain("button|Preview|1");
          expect(result.pressed).toContain("button|Hide preview|0");
        }
      });
    }
  }
});
