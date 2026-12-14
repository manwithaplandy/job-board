// Agent page screenshots (PR K1). Renders the gallery's agent page fixtures
// (/ui-gallery/states/agent-page-*, components/agent/AgentPageFixture.tsx) at six widths in
// dark and light, saves a full-page PNG of each, and checks the layout: nothing wider than
// the viewport, and no overlap between the conversation list, the toolbar (variant
// switcher) and the transcript. Not part of CI or the visual-regression suite.
//
// Run against a production build:
//   npx next build --webpack
//   node --experimental-strip-types --no-warnings scripts/agent-screens.ts --out <dir>
// Options: --base <url> uses a server that is already running instead of starting
// `next start`; --states a,b limits the states; --widths 375,1280 limits the widths.
// Chromium comes from PLAYWRIGHT_BROWSERS_PATH; nothing is downloaded.
// Exit code 1 when any check fails; every failure is printed.

import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";

const STATES = [
  "agent-page-empty",
  "agent-page-conversation",
  "agent-page-failed",
  "agent-page-steps-working",
  "agent-page-steps-done",
  "agent-page-steps-open",
  "agent-page-workspace-one",
  "agent-page-workspace-tabs",
  "agent-page-workspace-updating",
  "agent-page-workspace-degraded",
  "agent-page-workspace-code",
  "agent-page-pane-workspace",
  "agent-page-chat-cards",
  "agent-page-workspace-long-tabs",
] as const;
// A send through the sealed agent harness, with its failing reply enabled.
const LIVE_FAILED = "agent-page-failed-live";
const WIDTHS = [375, 768, 1024, 1280, 1440, 2000];
const THEMES = ["dark", "light"] as const;
const HEIGHT = 1000;

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? null : (process.argv[i + 1] ?? null);
}

async function waitForServer(base: string, timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const res = await fetch(`${base}/ui-gallery/states/agent-page-empty`);
      if (res.ok) return;
    } catch {
      // Not up yet.
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`server at ${base} did not answer within ${timeoutMs} ms`);
}

type Box = { name: string; x: number; y: number; w: number; h: number };

async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > window.innerWidth) {
      problems.push(`page scrolls sideways: scrollWidth ${document.documentElement.scrollWidth} > innerWidth ${window.innerWidth}`);
    }
    // Check the scrollport itself. Its tabs may run past either edge while
    // scrolling, but only when the strip actually contains that overflow.
    const strip = document.querySelector('.agent-ws-tabs [role="tablist"]');
    const scrollable = strip && strip.scrollWidth > strip.clientWidth && /^(auto|scroll)$/.test(getComputedStyle(strip).overflowX);
    const parked = "[data-agent=panes] > [inert]";
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none" || style.position === "fixed") continue;
      // A narrow workspace intentionally parks its inactive pane just outside
      // the swipe viewport. The document and visible pane must still fit.
      if (el.closest(`.sr-only, [aria-hidden='true'], ${parked}`)) continue;
      if (scrollable && el !== strip && strip.contains(el)) continue;
      if (r.right > vw + 1 || r.left < -1) {
        problems.push(`element past the viewport: <${el.tagName.toLowerCase()} class="${el.getAttribute("class") ?? ""}"> ${Math.round(r.left)}..${Math.round(r.right)} of ${vw}`);
        break;
      }
    }
    const box = (name: string, selector: string): Box | null => {
      const el = document.querySelector(selector);
      if (!el || el.closest(parked)) return null;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return null;
      return { name, x: r.left, y: r.top, w: r.width, h: r.height };
    };
    const overlap = (a: Box, b: Box) => a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;
    const boxes = [
      box("conversation list", "nav[aria-label=\"Conversations\"]"),
      box("toolbar", "[data-agent=\"toolbar\"]"),
      box("transcript", "[data-agent=\"transcript\"]"),
      box("composer", "[data-agent=\"composer\"]"),
    ].filter((b): b is Box => b !== null);
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        if (overlap(boxes[i], boxes[j])) problems.push(`${boxes[i].name} overlaps ${boxes[j].name}`);
      }
    }
    // Each thread link stays inside the conversation list.
    const list = box("conversation list", "nav[aria-label=\"Conversations\"]");
    if (list) {
      for (const el of document.querySelectorAll("nav[aria-label=\"Conversations\"] a, nav[aria-label=\"Conversations\"] button")) {
        const r = el.getBoundingClientRect();
        if (r.width === 0) continue;
        if (r.right > list.x + list.w + 1 || r.left < list.x - 1) {
          problems.push(`"${(el.textContent ?? "").trim().slice(0, 40)}" runs outside the conversation list`);
        }
      }
    }
    // Measure the keyboard-only link in its revealed state, after the screenshot.
    const skip = document.querySelector<HTMLAnchorElement>('a[data-testid="skip-to-content"]');
    skip?.focus({ preventScroll: true });
    if (!skip || document.activeElement !== skip || getComputedStyle(skip).clipPath !== "none") {
      problems.push("Skip to content was not revealed on focus");
    }
    // Interactive targets under 44 px (the visual suite's rule).
    const visible = (el: Element) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return s.visibility !== "hidden" && s.display !== "none" && r.width > 0 && r.height > 0;
    };
    for (const el of document.querySelectorAll("button,a[href],[role=radio],textarea,label.agent-attach__face")) {
      if (!visible(el) || el.matches(".agent-attach__input")) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 44 || r.height < 44) problems.push(`target under 44px: <${el.tagName.toLowerCase()}> "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return problems;
  });
}

async function main(): Promise<void> {
  const out = arg("out");
  if (!out) throw new Error("--out <dir> is required");
  mkdirSync(out, { recursive: true });
  const states = arg("states")?.split(",") ?? [...STATES, LIVE_FAILED];
  const widths = arg("widths")?.split(",").map(Number) ?? WIDTHS;
  let base = arg("base");
  let server: ChildProcess | null = null;
  if (!base) {
    const port = 3210;
    base = `http://127.0.0.1:${port}`;
    server = spawn("npx", ["next", "start", "-p", String(port), "-H", "127.0.0.1"], { stdio: "ignore", env: process.env });
  }
  const failures: string[] = [];
  try {
    await waitForServer(base, 90_000);
    const browser = await chromium.launch();
    try {
      for (const theme of THEMES) {
        for (const width of widths) {
          const context = await browser.newContext({ viewport: { width, height: HEIGHT }, colorScheme: theme });
          // The appearance choice is the rolefit-theme cookie, which the head script applies before first paint.
          await context.addCookies([{ name: "rolefit-theme", value: theme, url: base }]);
          const page = await context.newPage();
          const requests: string[] = [];
          await page.route("**/api/**", (route) => {
            requests.push(new URL(route.request().url()).pathname);
            return route.abort();
          });
          for (const state of states) {
            const route = state === LIVE_FAILED ? "agent?state=agent-page-conversation&fail=1" : `states/${state}`;
            await page.goto(`${base}/ui-gallery/${route}`, { waitUntil: "networkidle" });
            if (state === LIVE_FAILED) {
              await page.getByRole("textbox", { name: "Message" }).fill("Show me remote platform roles.");
              await page.getByRole("button", { name: "Send" }).click();
              await page.waitForSelector("[data-agent=\"turn-error\"]", { timeout: 10_000 });
            }
            await page.waitForTimeout(150);
            const name = `${state}-${width}-${theme}`;
            await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true });
            const problems = await layoutProblems(page);
            for (const url of requests.splice(0)) problems.push(`unhandled gallery API call: ${url}`);
            for (const p of problems) failures.push(`${name}: ${p}`);
            console.log(`${problems.length === 0 ? "ok  " : "FAIL"} ${name}${problems.length ? `\n      ${problems.join("\n      ")}` : ""}`);
          }
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  } finally {
    server?.kill();
  }
  console.log(`\n${failures.length === 0 ? "All layout checks passed." : `${failures.length} layout problem(s).`}`);
  if (failures.length > 0) process.exitCode = 1;
}

void main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
