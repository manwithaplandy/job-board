import { expect, test, type Page } from "@playwright/test";
import { ASK_PENDING_TEXT } from "../../components/agent/agentPageFixtureStates";
import { VISUAL_ROUTES } from "./routes";

// Behaviour on the agent page fixtures that a screenshot cannot prove (spec 08 section
// 14.2, plan "Browser validation" item 4). It runs in the public visual job against the
// gallery fixtures, at a desktop and a phone width, and takes no screenshots. PR 1: the
// steps row opens and closes by click and by keyboard, says so through aria-expanded, and
// keeps a 44px target. Plan Task 1.6 (spec 10 S10.2, replacing
// PR 3's Expand cases): below 1100px a swipe or the switch moves between the chat and the
// workspace panes, the pane off screen is inert and outside the viewport, the composer works
// on both, Back returns to the chat with the URL unchanged, round trips leave no history,
// fast switches leave at most one of the page's own back() calls in flight, and crossing
// 1100px shows both panes and then the same pane again. PR 6 (spec 08 S10.2):
// the pending ask shows its whole text, Dismiss clears it, and Send posts it to
// /api/agent as a view message (its id starts "view-") and leaves a draft in the composer
// alone; below 1100px agent-page-ask-pending starts on the workspace pane, so both are pressed
// there (the pane off screen is inert). The sealed gallery records each message and
// workspace reload locally. A request sent to the actual server is a test failure.

const AUTHENTICATED_ONLY = process.env.VISUAL_SCOPE === "authenticated";
const VIEWPORTS = [
  { width: 1280, height: 1000 },
  { width: 375, height: 800 },
] as const;
const MIN_TARGET_PX = 44;

// Task 1.6's panes cases run on the gallery state with one view in its workspace.
const PANES_STATE = "agent-page-workspace-one";

/** The switch's radio for a pane. */
function paneRadio(page: Page, name: "Chat" | "Workspace") {
  return page.getByRole("radiogroup", { name: "View" }).getByRole("radio", { name: new RegExp(`^${name}`) });
}

/**
 * What is on screen below 1100px, not what the attributes say: the shown pane fills the track
 * and the other lies outside the viewport and is inert, the composer in the dock can be focused,
 * and the page is one viewport tall.
 */
async function expectOnScreen(page: Page, shown: "chat" | "workspace", viewport: { width: number; height: number }) {
  const panes = { chat: page.locator('section[data-agent="chat"]'), workspace: page.locator('aside[data-agent="workspace"]') };
  const off = shown === "chat" ? "workspace" : "chat";
  await expect(panes[shown]).toBeInViewport({ ratio: 0.99 });
  await expect.poll(async () => {
    const box = await panes[off].boundingBox();
    return box === null || box.x >= viewport.width - 1 || box.x + box.width <= 1;
  }, `the ${off} pane lies outside the viewport`).toBe(true);
  await expect(panes[off]).toHaveAttribute("inert", "");
  await expect(panes[shown]).not.toHaveAttribute("inert");
  await expect(page.locator('[data-agent="dock"]')).not.toHaveAttribute("inert");
  await expect(page.locator('[data-agent="dock"] [inert]')).toHaveCount(0);
  const composer = page.getByRole("textbox", { name: "Message" });
  await expect(composer).toBeInViewport();
  await composer.focus();
  await expect(composer).toBeFocused();
  const heights = await page.evaluate(() => ({ scroll: document.documentElement.scrollHeight, inner: window.innerHeight }));
  expect(heights.scroll, `the page is one viewport tall: ${JSON.stringify(heights)}`).toBe(heights.inner);
}

/**
 * Fix wave I1: Send ignores presses for CHIP_ARM_MS (700 ms) after any frame's height last
 * changed (or the page scrolled with no user input), as well as after the ask appeared. Waits until the sandbox frame's applied height
 * has held still for longer than that, so a press is not lost to a late resize at load.
 */
async function waitForFrameStill(page: Page, stillMs = 900, capMs = 8_000) {
  await page.evaluate(
    async ({ still, cap }) => {
      const t0 = performance.now();
      let last = "";
      let since = t0;
      for (;;) {
        const now = performance.now();
        const h = [...document.querySelectorAll<HTMLIFrameElement>("[data-sandbox-frame]")].map((f) => f.style.height).join(",");
        if (h !== last) {
          last = h;
          since = now;
        } else if (now - since >= still) return;
        if (now - t0 >= cap) return;
        await new Promise((r) => setTimeout(r, 50));
      }
    },
    { still: stillMs, cap: capMs },
  );
}

function routePath(state: string): string {
  const route = VISUAL_ROUTES.find((entry) => entry.path === `/ui-gallery/states/${state}`);
  expect(route, `${state} is in the visual inventory`).toBeDefined();
  return route!.path;
}

async function guardServer(page: Page) {
  const calls: string[] = [];
  await page.route("**/*", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (["GET", "HEAD"].includes(request.method()) && !path.startsWith("/api/")) return route.continue();
    calls.push(`${request.method()} ${path}`);
    return route.abort();
  });
  return calls;
}

// Let React commit each controlled radio before clicking the next one. Microtasks
// run before the browser can deliver the queued Back navigation. Two synchronous
// clicks in a single call stack otherwise leave the second radio already selected.
async function switchBeforeBack(page: Page, choices: ("Chat" | "Workspace")[]) {
  const result = await page.evaluate(async (choices) => {
    const selected: boolean[] = [];
    let navigated = false;
    const onPop = () => { navigated = true; };
    window.addEventListener("popstate", onPop);
    try {
      for (const name of choices) {
        const radio = [...document.querySelectorAll<HTMLElement>('[role="radiogroup"][aria-label="View"] [role="radio"]')]
          .find((item) => item.textContent?.startsWith(name))!;
        radio.click();
        await Promise.resolve();
        selected.push(radio.getAttribute("aria-checked") === "true");
      }
      return { selected, navigated };
    } finally {
      window.removeEventListener("popstate", onPop);
    }
  }, choices);
  expect(result).toEqual({ selected: choices.map(() => true), navigated: false });
}

for (const viewport of VIEWPORTS) {
  test.describe(`agent page interactions w${viewport.width}`, () => {
    test.use({ viewport, colorScheme: "light" });

    test.beforeEach(async ({ page }) => {
      test.skip(AUTHENTICATED_ONLY, "Explicit authenticated-only screenshot subset.");
      // The appearance choice is the rolefit-theme cookie, which the head script applies before first paint.
      await page.context().addCookies([{ name: "rolefit-theme", value: "light", url: test.info().project.use.baseURL! }]);
    });

    test(`steps row opens and closes w${viewport.width}`, async ({ page }) => {
      await page.goto(routePath("agent-page-steps-done"), { waitUntil: "networkidle" });
      const toggle = page.getByRole("button", { name: /Worked through 8 steps/ });
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      const panelId = await toggle.getAttribute("aria-controls");
      expect(panelId, "the toggle names its panel").toBeTruthy();
      const panel = page.locator(`[id="${panelId}"]`);
      await expect(panel).toBeHidden();

      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(panel).toBeVisible();
      await expect(panel).toContainText("Searched your reviewed jobs (5 times)");
      await expect(panel).toContainText("Could not read a job review");

      // Keyboard: the toggle keeps focus after the click; Enter closes the panel again.
      await toggle.focus();
      await page.keyboard.press("Enter");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(panel).toBeHidden();
      await page.keyboard.press("Space");
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
    });

    test(`steps row keeps a 44px target w${viewport.width}`, async ({ page }) => {
      await page.goto(routePath("agent-page-steps-done"), { waitUntil: "networkidle" });
      const box = await page.getByRole("button", { name: /Worked through 8 steps/ }).boundingBox();
      expect(box, "the toggle is laid out").not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(MIN_TARGET_PX);
    });

    test(`the working row shows its step and frozen timer w${viewport.width}`, async ({ page }) => {
      await page.goto(routePath("agent-page-steps-working"), { waitUntil: "networkidle" });
      const toggle = page.getByRole("button", { name: /Searching your reviewed jobs/ });
      await expect(toggle).toBeVisible();
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(page.locator('[data-steps="working"] [data-steps-part="timer"]')).toHaveText("1:05");
    });

    if (viewport.width < 1100) {
      // Plan Task 1.6 (spec 10 S10.2): below 1100px the chat and the workspace are two panes in a
      // swipe track, with a required switch, a dock outside both, and the phone's Back returning
      // to the chat. agent-page-workspace-one is the gallery state with one view.
      test(`a swipe from the chat to the workspace moves the switch, and each pane is the one on screen w${viewport.width}`, async ({ page }) => {
        await page.goto(routePath(PANES_STATE), { waitUntil: "networkidle" });
        await expectOnScreen(page, "chat", viewport);
        const track = await page.locator('[data-agent="panes"]').boundingBox();
        expect(track, "the track is laid out").not.toBeNull();
        // A finger drag as real touch events. Input.synthesizeScrollGesture with a touch source moves
        // nothing in the pinned Linux Chromium (found on PR 85's first CI run; it works on macOS), while
        // these events scroll the track in both.
        const cdp = await page.context().newCDPSession(page);
        const from = { x: Math.round(track!.x + track!.width * 0.8), y: Math.round(track!.y + track!.height / 2) };
        const distance = Math.round(track!.width * 0.7);
        const STEPS = 13;
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
        for (let i = 1; i <= STEPS; i++) {
          await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x - (distance * i) / STEPS, y: from.y }] });
          await page.waitForTimeout(16);
        }
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await expect(paneRadio(page, "Workspace")).toHaveAttribute("aria-checked", "true");
        await expectOnScreen(page, "workspace", viewport);
      });

      test(`the composer takes text on both panes w${viewport.width}`, async ({ page }) => {
        await page.goto(routePath(PANES_STATE), { waitUntil: "networkidle" });
        const composer = page.getByRole("textbox", { name: "Message" });
        await composer.click();
        await composer.pressSequentially("Typed on the chat");
        await expect(composer).toHaveValue("Typed on the chat");
        await paneRadio(page, "Workspace").click();
        await expectOnScreen(page, "workspace", viewport);
        await composer.click();
        // The click puts the caret where it landed; carry on typing at the end of the draft.
        await composer.press("End");
        await composer.pressSequentially(", then on the workspace");
        await expect(composer).toHaveValue("Typed on the chat, then on the workspace");
        await expect(paneRadio(page, "Workspace"), "typing did not leave the workspace").toHaveAttribute("aria-checked", "true");
      });

      test(`Back returns to the chat and the URL is unchanged w${viewport.width}`, async ({ page }) => {
        await page.goto(routePath(PANES_STATE), { waitUntil: "networkidle" });
        const url = page.url();
        await paneRadio(page, "Workspace").click();
        await expectOnScreen(page, "workspace", viewport);
        expect(page.url(), "entering the workspace does not change the URL").toBe(url);
        await page.goBack();
        await expectOnScreen(page, "chat", viewport);
        expect(page.url(), "Back returned to the chat and stayed on the page").toBe(url);
      });

      test(`three round trips leave no history behind, so one Back from the workspace lands on the chat w${viewport.width}`, async ({ page }) => {
        await page.goto(routePath(PANES_STATE), { waitUntil: "networkidle" });
        const url = page.url();
        const start = await page.evaluate(() => history.length);
        for (let i = 0; i < 3; i++) {
          await paneRadio(page, "Workspace").click();
          await expectOnScreen(page, "workspace", viewport);
          await paneRadio(page, "Chat").click();
          await expectOnScreen(page, "chat", viewport);
          await expect.poll(() => page.evaluate(() => (history.state as { rfPane?: unknown } | null)?.rfPane ?? null)).toBeNull();
          const now = await page.evaluate(() => history.length);
          expect(now - start, `history grew by ${now - start} after ${i + 1} round trip(s)`).toBeLessThanOrEqual(1);
        }
        await paneRadio(page, "Workspace").click();
        await expectOnScreen(page, "workspace", viewport);
        await page.goBack();
        await expectOnScreen(page, "chat", viewport);
        expect(page.url()).toBe(url);
      });

      test(`a fast Chat then Workspace, before the first Back lands, still leaves Back returning to the chat w${viewport.width}`, async ({ page }) => {
        await page.goto(routePath(PANES_STATE), { waitUntil: "networkidle" });
        const url = page.url();
        await paneRadio(page, "Workspace").click();
        await expectOnScreen(page, "workspace", viewport);
        await switchBeforeBack(page, ["Chat", "Workspace"]);
        await expectOnScreen(page, "workspace", viewport);
        await page.goBack();
        await expectOnScreen(page, "chat", viewport);
        expect(page.url(), "Back stayed on the page").toBe(url);
      });

      test(`a fast Chat, Workspace, Chat goes back once, so the page stays and leaves no workspace entry w${viewport.width}`, async ({ page }) => {
        // An entry before the fixture: a second back() from the page while the first is in flight
        // would land on it and leave the fixture. (With no entry before, that second back() is a
        // no-op and the case could not tell.)
        const before = routePath("agent-page-empty");
        await page.goto(before, { waitUntil: "networkidle" });
        const beforeUrl = page.url();
        await page.goto(routePath(PANES_STATE), { waitUntil: "networkidle" });
        const url = page.url();
        await paneRadio(page, "Workspace").click();
        await expectOnScreen(page, "workspace", viewport);
        await switchBeforeBack(page, ["Chat", "Workspace", "Chat"]);
        await expectOnScreen(page, "chat", viewport);
        // Let any back() still in flight land before reading where the page is.
        await page.waitForTimeout(1_000);
        expect(page.url(), "the fast switches stayed on the page").toBe(url);
        await expect.poll(() => page.evaluate(() => (history.state as { rfPane?: unknown } | null)?.rfPane ?? null), "the workspace entry is not on top").toBeNull();
        // The one workspace entry was taken back and nothing else: Back from the chat now leaves
        // for the page before, as it does on a page with no workspace.
        await page.goBack();
        await expect.poll(() => page.url(), "Back from the chat leaves for the page before").toBe(beforeUrl);
      });

      test(`crossing 1100px shows both panes side by side, then the same pane again w${viewport.width}`, async ({ page }) => {
        await page.goto(routePath(PANES_STATE), { waitUntil: "networkidle" });
        await paneRadio(page, "Workspace").click();
        await expectOnScreen(page, "workspace", viewport);
        await page.setViewportSize({ width: 1280, height: viewport.height });
        const chat = page.locator('section[data-agent="chat"]');
        const workspace = page.locator('aside[data-agent="workspace"]');
        await expect(chat).toBeInViewport({ ratio: 0.99 });
        await expect(workspace).toBeInViewport({ ratio: 0.99 });
        const [c, w] = [await chat.boundingBox(), await workspace.boundingBox()];
        expect(c!.x + c!.width, "the chat is left of the workspace").toBeLessThanOrEqual(w!.x + 1);
        await expect(page.locator("[inert]"), "nothing is inert side by side").toHaveCount(0);
        await expect(page.locator('[data-agent="pane-switch"]')).toBeHidden();
        await page.setViewportSize(viewport);
        await expectOnScreen(page, "workspace", viewport);
      });
    }

    test(`the pending ask shows its whole text and Dismiss clears it w${viewport.width}`, async ({ page }) => {
      await page.goto(routePath("agent-page-ask-pending"), { waitUntil: "networkidle" });
      if (viewport.width < 1100) await expectOnScreen(page, "workspace", viewport);
      const pending = page.locator("[data-sandbox-ask]");
      await expect(pending).toHaveCount(1);
      const text = pending.locator("[data-sandbox-ask-text]");
      await expect(text).toHaveText(ASK_PENDING_TEXT);
      await expect(text).toBeVisible();
      const fit = await text.evaluate((el) => {
        const own = el.getBoundingClientRect();
        const holder = el.closest("[data-view]")!.getBoundingClientRect();
        return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, right: own.right, holderRight: holder.right, pageScroll: document.documentElement.scrollWidth, inner: window.innerWidth };
      });
      expect(fit.scrollWidth, `the ask text is not clipped: ${JSON.stringify(fit)}`).toBeLessThanOrEqual(fit.clientWidth);
      expect(fit.right, `the ask text stays inside its view: ${JSON.stringify(fit)}`).toBeLessThanOrEqual(fit.holderRight + 1);
      expect(fit.pageScroll, "no horizontal page scroll").toBeLessThanOrEqual(fit.inner);
      await page.getByRole("button", { name: `Dismiss: ${ASK_PENDING_TEXT}` }).click();
      await expect(pending).toHaveCount(0);
    });

    test(`Send posts the ask as a view message and keeps the composer's draft w${viewport.width}`, async ({ page }) => {
      const calls = await guardServer(page);
      await page.goto(routePath("agent-page-ask-pending"), { waitUntil: "networkidle" });
      await page.reload({ waitUntil: "networkidle" });
      if (viewport.width < 1100) await expectOnScreen(page, "workspace", viewport);
      const pending = page.locator("[data-sandbox-ask]");
      await expect(pending).toHaveCount(1);
      const composer = page.getByRole("textbox", { name: "Message" });
      await composer.click();
      await composer.pressSequentially("A draft I am still writing");
      await expect(composer).toHaveValue("A draft I am still writing");

      // Fix wave follow-up: a script scroll re-arms Send too, and Playwright's click scrolls
      // into view first, so bring Send into view and let any re-arm run out before the press.
      const send = page.getByRole("button", { name: `Send: ${ASK_PENDING_TEXT}` });
      const before = await send.boundingBox();
      await send.scrollIntoViewIfNeeded();
      const after = await send.boundingBox();
      if (before === null || after === null || before.x !== after.x || before.y !== after.y) await page.waitForTimeout(900);
      await waitForFrameStill(page);
      await send.click();
      await expect.poll(async () => {
        const recorded: { url: string; body: unknown }[] = JSON.parse(await page.getByTestId("agent-harness-posted").innerText());
        return recorded.filter((entry) => entry.url === "/api/agent").map((entry) => entry.body);
      }).toMatchObject([{ kind: "message", id: expect.stringMatching(/^view-/), text: ASK_PENDING_TEXT, source: { kind: "view" } }]);
      await expect(pending, "Send cleared the pending ask").toHaveCount(0);
      await expect(composer, "the draft is still in the composer").toHaveValue("A draft I am still writing");
      expect(calls, "the send stayed in the gallery").toEqual([]);
    });

    test(`only the pane off screen is ever inert w${viewport.width}`, async ({ page }) => {
      await page.goto(routePath("agent-page-steps-done"), { waitUntil: "networkidle" });
      await expect(page.locator("[data-view]")).toHaveCount(1);
      // From 1100px both panes show and nothing is inert; below it the workspace waits off screen.
      await expect(page.locator("[inert]")).toHaveCount(viewport.width < 1100 ? 1 : 0);
      if (viewport.width < 1100) await expect(page.locator('aside[data-agent="workspace"]')).toHaveAttribute("inert", "");
    });

    // Final review C1 (spec 10 S10.1): a text-only conversation has no pane, and the reload a window
    // focus runs never opens one, while it is in flight or after it answers.
    for (const [result, url] of [
      ["successful", routePath("agent-page-conversation")],
      ["failed", "/ui-gallery/agent?state=agent-page-conversation&fail=1"],
    ]) {
      test(`a window blur and focus on a text-only conversation never opens the workspace pane on a ${result} reload w${viewport.width}`, async ({ page }) => {
        const calls = await guardServer(page);
        await page.goto(url, { waitUntil: "networkidle" });
        await expect(page.locator('[data-agent="conversation"]')).toBeVisible();
        await expect(page.locator('aside[data-agent="workspace"]')).toHaveCount(0);
        // Every value the open mark takes and every pane node mounted, even for one commit.
        await page.evaluate(() => {
          const seen: string[] = [];
          (window as unknown as { __paneSeen: string[] }).__paneSeen = seen;
          const root = document.querySelector('[data-agent="conversation"]')!;
          new MutationObserver((records) => {
            for (const r of records) {
              if (r.type === "attributes") seen.push(`data-workspace-open=${root.getAttribute("data-workspace-open")}`);
              for (const n of r.addedNodes) {
                if (n instanceof HTMLElement && (n.matches('aside[data-agent="workspace"], [data-agent="pane-switch"]') || n.querySelector('aside[data-agent="workspace"], [data-agent="pane-switch"]'))) seen.push("pane node");
              }
            }
          }).observe(root, { attributes: true, attributeFilter: ["data-workspace-open"], childList: true, subtree: true });
        });
        const reloads = async () => {
          const host: { call: string }[] = JSON.parse(await page.getByTestId("agent-harness-host").innerText());
          return host.filter(({ call }) => call === "loadWorkspace").length;
        };
        const before = await reloads();
        await page.evaluate(() => {
          window.dispatchEvent(new Event("blur"));
          window.dispatchEvent(new Event("focus"));
        });
        await expect.poll(reloads).toBeGreaterThan(before);
        await page.waitForTimeout(300);
        expect(await page.evaluate(() => (window as unknown as { __paneSeen: string[] }).__paneSeen), "the pane never opened").toEqual([]);
        await expect(page.locator('[data-agent="conversation"]')).not.toHaveAttribute("data-workspace-open");
        await expect(page.locator('aside[data-agent="workspace"]')).toHaveCount(0);
        await expect(page.locator('[data-agent="pane-switch"]')).toHaveCount(0);
        await expect(page.getByText("The workspace could not be loaded.")).toHaveCount(0);
        expect(calls, "the reload stayed in the gallery").toEqual([]);
      });
    }
  });
}
