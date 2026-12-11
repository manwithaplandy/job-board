import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { AGENT_HARNESS_STATES, AGENT_PAGE_FIXTURE_STATES } from "../../components/agent/agentPageFixtureStates";

// What "the gallery" is, read from the code and the build rather than kept as a list, so a page or a state added
// later is swept without anyone remembering to add it (Task M fix round 1, B3).

const DASHBOARD = join(__dirname, "..", "..");

/**
 * Every /ui-gallery/states/[state] page the build prerendered: the route's generateStaticParams returns
 * VISUAL_STATE_KEYS and AGENT_PAGE_FIXTURE_STATES, and `dynamicParams = false` means there is no other.
 */
export function stateRoutes(): string[] {
  const manifest = JSON.parse(readFileSync(join(DASHBOARD, ".next", "prerender-manifest.json"), "utf8")) as { routes: Record<string, unknown> };
  const routes = Object.keys(manifest.routes).filter((route) => route.startsWith("/ui-gallery/states/")).sort();
  const missing = AGENT_PAGE_FIXTURE_STATES.filter((state) => !routes.includes(`/ui-gallery/states/${state}`));
  if (missing.length > 0) throw new Error(`the build prerendered no page for ${missing.join(", ")}`);
  return routes;
}

/** Every page file under app/ui-gallery but the state route: the harness pages, as routes. */
export function harnessRoutes(): string[] {
  const root = join(DASHBOARD, "app", "ui-gallery");
  const found: string[] = [];
  const walk = (dir: string, route: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name), `${route}/${entry.name}`);
      else if (entry.name === "page.tsx" && !route.includes("[")) found.push(route);
    }
  };
  walk(root, "/ui-gallery");
  return found.sort();
}

/**
 * The views of each harness page: one entry per route, each with the queries that pick its views. A route found on
 * disk with no entry here fails the spec, so a new harness page cannot go unswept.
 */
export const HARNESS_VIEWS: Record<string, readonly string[]> = {
  "/ui-gallery": [""],
  "/ui-gallery/theme-proof": [""],
  "/ui-gallery/board": ["", "?mixed=1"],
  "/ui-gallery/board/detail": ["", "?state=loading", "?state=error", "?noapply=1", "?unreviewed=1"],
  "/ui-gallery/profile-forms": ["hub", "account", "resume", "billing", "details", "personalization", "job", "filters", "advanced"].map((form) => `?form=${form}`),
  "/ui-gallery/secondary": ["analytics", "tenants", "invites", "classification"].map((view) => `?view=${view}`),
  "/ui-gallery/workspaces": [
    ...["shortlist", "applications", "documents", "looking-for", "companies", "agent"].map((page) => `?page=${page}`),
    "?page=shortlist&empty=1",
    "?page=applications&empty=1",
    "?page=documents&empty=1",
    "?page=looking-for&empty=1",
    "?page=companies&empty=1",
  ],
  "/ui-gallery/agent": [...AGENT_HARNESS_STATES.map((state) => `?state=${state}`), "?cutoff=1", "?grows=1"],
  "/ui-gallery/sandbox-harness": [""],
  "/ui-gallery/sandbox-harness/baseline-csp": [""],
  "/ui-gallery/surface-replay": [""],
};

export function harnessPages(): string[] {
  return harnessRoutes().flatMap((route) => (HARNESS_VIEWS[route] ?? []).map((query) => `${route}${query}`));
}

/** What the gallery refuses in the browser says so in the console (app/ui-gallery/GallerySeal.tsx). */
export const REFUSED = "The gallery refused";

/** Signing out is a real form post in the app; the gallery's seal stops it, which is the stub for it. */
const EXPECTED_REFUSALS = [/^The gallery refused POST \/auth\/signout \(a form\)$/];

/**
 * `capped`: the sweep stopped at its press limit with controls still unpressed, so it proves nothing about the rest.
 * `repeated`: each role and name that was pressed MAX_SAME_NAME times with controls of that role and name still
 * unpressed, which were then left. A spec names the pages where that is expected and why.
 */
export type Sweep = { pressed: string[]; submitted: number; writes: string[]; refused: string[]; capped: boolean; repeated: string[] };

const INTERACTIVE = [
  "button", "summary", "input[type=submit]", "input[type=button]", "input[type=checkbox]", "input[type=radio]",
  "[role=button]", "[role=menuitem]", "[role=menuitemradio]", "[role=menuitemcheckbox]", "[role=tab]", "[role=radio]",
  "[role=checkbox]", "[role=switch]", "[role=option]",
].join(", ");

const MAX_PRESSES = 160;
/**
 * How often controls of one role and name are pressed. A control that draws another of itself each time it is pressed
 * (a memo version's Restore saves a new version, whose row has a Restore of its own) would otherwise be pressed until
 * the sweep ran out of presses, and the page's other controls with it. The names left over are returned, not dropped.
 */
export const MAX_SAME_NAME = 40;

/**
 * Loads `path`, types into every text field, chooses a file for every file input, presses every enabled control once (twice at most: a control that is
 * drawn again after its own press is pressed again) and submits every form once. Links are left alone: they
 * navigate away. Controls inside a layer a press opened (a menu, a dialog) are found on the next pass, like any
 * other. If a press navigates, the page is loaded again and the sweep goes on with what is left.
 *
 * Returns every request that left the page with a method other than GET or HEAD, and every refusal the gallery's
 * seal made that is not an expected one: a control whose harness has no stand-in for what it calls.
 */
export async function sweep(page: Page, path: string): Promise<Sweep> {
  const writes: string[] = [];
  const refused: string[] = [];
  const pressed: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.method() !== "HEAD") writes.push(`${request.method()} ${request.url()}, after pressing ${pressed.at(-1) ?? "nothing"}`);
  });
  page.on("console", (message) => {
    const text = message.text();
    if (text.startsWith(REFUSED) && !EXPECTED_REFUSALS.some((expected) => expected.test(text))) refused.push(`${text}, after pressing ${pressed.at(-1) ?? "nothing"}`);
  });
  page.on("dialog", (dialog) => void dialog.dismiss().catch(() => {}));
  page.on("popup", (popup) => void popup.close().catch(() => {}));

  // The page's clock is the test's: the app ignores a press within 400ms of the last one (ArmedButton), and waiting
  // that out in real time for every press would take hours. Each press is followed by half a second of page time.
  await page.clock.install();
  const start = new URL(path, "http://gallery.invalid");
  // Anywhere else, the same page with another query included (a conversation the harness opened on itself), is away.
  const here = () => {
    const url = new URL(page.url());
    return url.pathname === start.pathname && url.search === start.search;
  };
  // Something to submit: a composer's Send is disabled while its field is empty. True when a field was filled.
  const fill = async () => {
    let filled = false;
    for (const field of await page.locator("textarea:visible, input[type=text]:visible, input[type=search]:visible, input[type=email]:visible, input:not([type]):visible").all()) {
      if (!(await field.isEditable().catch(() => false)) || (await field.inputValue().catch(() => "x")) !== "") continue;
      filled = (await field.fill("seal@example.com", { timeout: 1_000 }).then(() => true, () => false)) || filled;
    }
    // And something to upload: an Upload button is disabled until a file is chosen (the documents page), so a sweep
    // that chose none never pressed it, and the seal's refusal of that upload went unseen (Task M fix round 1).
    for (const input of await page.locator("input[type=file]").all()) {
      if ((await input.evaluate((el: HTMLInputElement) => el.files?.length ?? 0).catch(() => 1)) > 0) continue;
      filled = (await input.setInputFiles({ name: "seal.txt", mimeType: "text/plain", buffer: Buffer.from("seal") }, { timeout: 1_000 }).then(() => true, () => false)) || filled;
    }
    return filled;
  };
  const load = async () => {
    await page.goto(path, { waitUntil: "networkidle" });
    await fill();
  };
  await load();

  const presses = new Map<string, number>();
  const sameName = new Map<string, number>();
  const repeated = new Set<string>();
  let refills = 0;
  let capped = true;
  for (let i = 0; i < MAX_PRESSES; i++) {
    const done = [...presses].filter(([, times]) => times >= 2).map(([key]) => key);
    const once = [...presses].filter(([, times]) => times === 1).map(([key]) => key);
    const full = [...sameName].filter(([, times]) => times >= MAX_SAME_NAME).map(([base]) => base);
    const found = await page.evaluate(({ selector, done, once, full }) => {
      const seen = new Map<string, number>();
      const left: string[] = [];
      for (const el of document.querySelectorAll<HTMLElement>(selector)) {
        if (el.closest("a[href]") || el.closest("[hidden], [inert], [aria-hidden=true]")) continue;
        if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") continue;
        const box = el.getBoundingClientRect();
        if (box.width === 0 || box.height === 0 || getComputedStyle(el).visibility !== "visible") continue;
        const name = (el.getAttribute("aria-label") ?? el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
        const base = `${el.getAttribute("role") ?? el.tagName.toLowerCase()}|${name}`;
        const nth = seen.get(base) ?? 0;
        seen.set(base, nth + 1);
        const key = `${base}|${nth}`;
        if (done.includes(key)) continue;
        // A control already pressed once is pressed again only if it is a new element (drawn again since).
        if (once.includes(key) && el.dataset.sealPressed === "1") continue;
        // Pressed often enough under this role and name: what is left of it is reported, not pressed.
        if (full.includes(base)) {
          if (!left.includes(base)) left.push(base);
          continue;
        }
        for (const old of document.querySelectorAll("[data-seal-target]")) old.removeAttribute("data-seal-target");
        el.dataset.sealTarget = "1";
        el.dataset.sealPressed = "1";
        return { key, base, left };
      }
      return { key: null, base: null, left };
    }, { selector: INTERACTIVE, done, once, full }).catch(() => ({ key: null, base: null, left: [] as string[] }));
    for (const base of found.left) repeated.add(base);
    const key = found.key;
    if (key === null) {
      if (!here()) {
        await load();
        continue;
      }
      // A field a press emptied (a sent message's composer) is filled again, which can enable a control.
      if (refills++ < 5 && (await fill())) continue;
      capped = false;
      break;
    }
    presses.set(key, (presses.get(key) ?? 0) + 1);
    if (found.base !== null) sameName.set(found.base, (sameName.get(found.base) ?? 0) + 1);
    pressed.push(key);
    const target = page.locator("[data-seal-target]");
    // A real press where the control can take one (it takes well under 100ms); a control under another layer (a
    // toast over it, a pane off screen) is clicked in the page.
    await target.click({ timeout: 350 }).catch(() => target.evaluate((el: HTMLElement) => el.click()).catch(() => {}));
    await page.clock.fastForward(500).catch(() => {});
    if (!here()) await load();
  }

  let submitted = 0;
  const forms = await page.locator("form").count();
  for (let i = 0; i < forms; i++) {
    if (!here()) await load();
    const sent = await page.locator("form").nth(i).evaluate((form: HTMLFormElement) => {
      form.noValidate = true;
      form.requestSubmit();
      return true;
    }).catch(() => false);
    if (sent) submitted++;
    await page.clock.fastForward(500).catch(() => {});
  }
  // Whatever a press started has time to ask for something: past the board's 400ms save debounce and a stub's
  // whole reply, in page time, and long enough in real time for a request to be seen leaving.
  await page.clock.fastForward(5_000).catch(() => {});
  await page.waitForLoadState("networkidle").catch(() => {});
  // Leaving is when a beacon goes.
  await page.goto("about:blank");
  return { pressed, submitted, writes, refused, capped, repeated: [...repeated].sort() };
}
