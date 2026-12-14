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
  // A pressed card reads its posting from the harness: answered, missing (the pane's Retry), or held (its loading state).
  "/ui-gallery/board": ["", "?mixed=1", "?detail=missing", "?detail=fail-once", "?hold=1", "?saved=error"],
  "/ui-gallery/board/detail": ["", "?state=loading", "?state=error", "?noapply=1", "?unreviewed=1"],
  "/ui-gallery/profile-forms": ["onboarding", "hub", "account", "resume", "billing", "details", "personalization", "job", "filters", "advanced"].map((form) => `?form=${form}`),
  "/ui-gallery/secondary": ["analytics", "tenants", "invites", "classification"].map((view) => `?view=${view}`),
  "/ui-gallery/workspaces": [
    ...["shortlist", "applications", "documents", "looking-for", "companies", "agent"].map((page) => `?page=${page}`),
    "?page=shortlist&empty=1",
    "?page=applications&empty=1",
    "?page=documents&empty=1",
    "?page=looking-for&empty=1",
    "?page=companies&empty=1",
  ],
  "/ui-gallery/agent": [...AGENT_HARNESS_STATES.map((state) => `?state=${state}`), "?cutoff=1", "?grows=1", "?grows=workspace"],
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
/** How often a control is found and missed, or a page read in vain, before the sweep fails. */
export const MAX_TRIES = 3;

/**
 * Loads `path`, types into every text field, chooses a file for every file input, presses every enabled control once (twice at most: a control that is
 * drawn again after its own press is pressed again) and submits every form once. Links are inspected without
 * following them, since the context menu can bypass click handlers. Controls inside a layer a press opened are found on the next pass, like any
 * other. If a press navigates, the page is loaded again and the sweep goes on with what is left.
 *
 * Returns every request that left the page for the app's own server code: one with a method other than GET or HEAD
 * (a server action is a POST), and one to a route handler (/api/**) whatever its method, since a GET handler answers
 * with the visitor's own data and can record what it served (Task M fix round 2, A1). And every refusal the gallery's
 * seal made that is not an expected one: a control whose harness has no stand-in for what it calls.
 *
 * A press is counted once it was dispatched, never before (fix round 2, A2). A control that is gone by the time the
 * press arrives (a rerender replaced it) is looked for again; one that is gone MAX_TRIES times in a row fails the
 * sweep, by throwing, with the page and the control's role and name. So does a page whose controls cannot be read.
 */
export async function sweep(page: Page, path: string): Promise<Sweep> {
  const left: Array<{ method: string; url: string; after: string }> = [];
  const refused: string[] = [];
  const pressed: string[] = [];
  // A click can remove its target or navigate before Playwright regains control. Keep the
  // receipt in the test process. Neither a completed pointer sequence nor a call to click()
  // proves a click event reached the element (a disabled button silently ignores click()).
  let received = -1;
  // The control a press is being sent to, or was last sent to: what a request or a refusal is put down to.
  let last = "nothing";
  await page.exposeFunction("__galleryPressed", (attempt: number, key: string) => {
    received = attempt;
    last = key;
  });
  page.on("request", (request) => left.push({ method: request.method(), url: request.url(), after: last }));
  page.on("console", (message) => {
    const text = message.text();
    if (text.startsWith(REFUSED) && !EXPECTED_REFUSALS.some((expected) => expected.test(text))) refused.push(`${text}, after pressing ${last}`);
  });
  page.on("dialog", (dialog) => void dialog.dismiss().catch(() => {}));
  page.on("popup", (popup) => void popup.close().catch(() => {}));

  // The page's clock is the test's: the app ignores a press within 400ms of the last one (ArmedButton), and waiting
  // that out in real time for every press would take hours. Each press is followed by half a second of page time.
  await page.clock.install();
  const start = new URL(path, "http://gallery.invalid");
  // The board mirrors its selection into history in place. Reloading on each selection
  // would refill search and filter away the remaining jobs. All fixture options and
  // other query changes (e.g. a new conversation) still identify a different page.
  const view = (url: URL) => {
    if (url.pathname === "/ui-gallery/board") url.searchParams.delete("job");
    return url.search;
  };
  const initialView = view(start);
  const here = () => {
    const url = new URL(page.url());
    return url.pathname === start.pathname && view(url) === initialView;
  };
  // Something to submit: a composer's Send is disabled while its field is empty. True when a field was filled.
  const fill = async (initial = false) => {
    let filled = false;
    for (const field of await page.locator("textarea:visible, input[type=text]:visible, input[type=search]:visible, input[type=email]:visible, input:not([type]):visible").all()) {
      // Clear filters deliberately restores the job list. Refilling this filter
      // after the sweep would redraw the virtual list while it was being read.
      const boardSearch = start.pathname === "/ui-gallery/board" && await field.evaluate((el) => el.matches('input[type="search"]'));
      if (boardSearch && !initial) continue;
      if (!(await field.isEditable().catch(() => false)) || (await field.inputValue().catch(() => "x")) !== "") continue;
      if (boardSearch) {
        await field.fill("seal@example.com");
        // The board defers its search results. Do not discover stale cards in the meantime.
        await page.getByRole("heading", { name: "No roles match your filters" }).waitFor();
        filled = true;
      } else {
        filled = (await field.fill("seal@example.com", { timeout: 1_000 }).then(() => true, () => false)) || filled;
      }
    }
    // And something to upload: an Upload button is disabled until a file is chosen (the documents page), so a sweep
    // that chose none never pressed it, and the seal's refusal of that upload went unseen (Task M fix round 1).
    for (const input of await page.locator("input[type=file]").all()) {
      if ((await input.evaluate((el: HTMLInputElement) => el.files?.length ?? 0).catch(() => 1)) > 0) continue;
      const file = { name: "seal.txt", mimeType: "text/plain", buffer: Buffer.from("seal") };
      if (initial && await input.evaluate((el) => el.matches('[data-agent="attach"] input:enabled:not([aria-disabled=true])'))) {
        // A reload after navigation starts the stub upload again. setInputFiles
        // returns before React renders Remove, which may be the very next target.
        await input.setInputFiles(file);
        await page.locator('[data-agent="attach"]').getByRole("button", { name: "Remove seal.txt", exact: true }).first().waitFor();
      } else if (!(await input.setInputFiles(file, { timeout: 1_000 }).then(() => true, () => false))) {
        continue;
      }
      filled = true;
    }
    return filled;
  };
  const load = async () => {
    await page.goto(path, { waitUntil: "networkidle" });
    await fill(true);
  };
  await load();

  const origin = new URL(page.url()).origin;
  const presses = new Map<string, number>();
  const sameName = new Map<string, number>();
  const repeated = new Set<string>();
  // How often in a row a control was found and then could not be pressed, or the page could not be read.
  let retry: string | null = null;
  let misses = 0;
  const miss = (key: string) => {
    retry = key;
    if (++misses < MAX_TRIES) return;
    const [role, name, nth] = key.split("|");
    throw new Error(`${path}: ${role} "${name}" (number ${Number(nth) + 1} of that name) could not be pressed after ${MAX_TRIES} attempts (${pressed.length} pressed so far)`);
  };
  let unread = 0;
  let refills = 0;
  let capped = true;
  for (let i = 0; i < MAX_PRESSES; i++) {
    const done = [...presses].filter(([, times]) => times >= 2).map(([key]) => key);
    const once = [...presses].filter(([, times]) => times === 1).map(([key]) => key);
    const full = [...sameName].filter(([, times]) => times >= MAX_SAME_NAME).map(([base]) => base);
    let found: { key: string | null; base: string | null; left: string[]; links: string[]; toast?: boolean };
    try {
      found = await page.evaluate(async ({ selector, done, once, full, retry, attempt, last }) => {
        const links: string[] = [];
        for (const link of document.querySelectorAll("a[href], area[href]")) {
          const url = URL.parse(link.getAttribute("href")!, document.baseURI);
          if (url?.origin === location.origin && (url.pathname === "/api" || url.pathname.startsWith("/api/"))) {
            links.push(`Link to ${url.pathname}`);
          }
        }
        // Assign a position to every sibling before pressing one. If three "Hide" buttons
        // disappear in order, the third must not inherit the first one's two-press limit.
        const host = window as Window & {
          __galleryPressed?: (n: number, key: string) => Promise<void>;
          __gallerySlots?: Map<string, string[]>;
        };
        const controls: Array<{ el: HTMLElement; base: string; key: string }> = [];
        const groups = new Map<string, typeof controls>();
        const reserved = new Set<string>();
        const left: string[] = [];
        for (const el of document.querySelectorAll<HTMLElement>(selector)) {
          if (el.closest("a[href]") || el.closest("[hidden], [inert], [aria-hidden=true]")) continue;
          if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") continue;
          const box = el.getBoundingClientRect();
          if (box.width === 0 || box.height === 0 || getComputedStyle(el).visibility !== "visible") continue;
          // Distinct jobs can have long common prefixes, including in a virtual list.
          const name = (el.getAttribute("aria-label") ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
          const base = `${el.getAttribute("role") ?? el.tagName.toLowerCase()}|${name}`;
          const old = el.dataset.sealKey;
          const key = old?.slice(0, old.lastIndexOf("|")) === base && !reserved.has(old) ? old : "";
          if (key) reserved.add(key);
          const control = { el, base, key };
          controls.push(control);
          const group = groups.get(base) ?? [];
          group.push(control);
          groups.set(base, group);
        }
        const slots = new Map<string, string[]>();
        for (const [base, group] of groups) {
          // A complete redraw loses every DOM marker. Keep the old order for a fixed
          // list. If it shrank, retire the clicked row and keep the other rows in order.
          // An earlier row can still be there even after being pressed (a refused action).
          const previous = host.__gallerySlots?.get(base) ?? [];
          const shrank = group.length < previous.length;
          const available = previous.filter((key) => !reserved.has(key) && !(shrank && key === last));
          let nth = 0;
          for (const control of group) {
            if (control.key) continue;
            while (reserved.has(`${base}|${nth}`)) nth++;
            control.key = available.shift() ?? `${base}|${nth}`;
            control.el.dataset.sealKey = control.key;
            reserved.add(control.key);
          }
          slots.set(base, group.map(({ key }) => key));
        }
        host.__gallerySlots = slots;
        for (const { el, base, key } of controls) {
          if (done.includes(key) || (retry !== null && key !== retry)) continue;
          // A control already pressed once is pressed again only if it is a new element (drawn again since).
          if (once.includes(key) && el.dataset.sealPressed === "1") continue;
          // Pressed often enough under this role and name: what is left of it is reported, not pressed.
          if (full.includes(base)) {
            if (!left.includes(base)) left.push(base);
            continue;
          }
          for (const old of document.querySelectorAll("[data-seal-target]")) old.removeAttribute("data-seal-target");
          let receipt: Promise<void> | undefined;
          el.addEventListener("click", () => {
            receipt = host.__galleryPressed?.(attempt, key);
          }, { capture: true, once: true });
          el.dataset.sealTarget = "1";
          // A toast may expire before the next browser round trip. Click it in
          // this task, with the same event receipt required of any other control.
          const toast = !!el.closest("[data-toast-id]");
          if (toast) {
            el.click();
            await receipt;
          }
          return { key, base, left, links, toast };
        }
        return { key: null, base: null, left, links };
      }, { selector: INTERACTIVE, done, once, full, retry, attempt: i, last });
      unread = 0;
    } catch (error) {
      // A press that navigated takes the document away while it is read: load the page again and go on. A page that
      // is still here and cannot be read is not a page with no controls.
      if (!here()) {
        await load();
        continue;
      }
      if (++unread >= MAX_TRIES) throw new Error(`${path}: the page's controls could not be read (${MAX_TRIES} tries, ${pressed.length} pressed so far): ${error instanceof Error ? error.message : String(error)}`);
      await page.waitForLoadState("domcontentloaded").catch(() => {});
      continue;
    }
    for (const link of found.links) if (!refused.includes(link)) refused.push(link);
    for (const base of found.left) repeated.add(base);
    const key = found.key;
    if (key === null) {
      if (!here()) {
        await load();
        continue;
      }
      if (retry !== null) {
        // The missing control may return on the next render. Do not silently end the sweep.
        miss(retry);
        await page.clock.fastForward(100);
        continue;
      }
      // A field a press emptied (a sent message's composer) is filled again, which can enable a control.
      if (refills++ < 5 && (await fill())) continue;
      capped = false;
      break;
    }
    // A real press where the control can take one (it takes well under 100ms); a control under another layer (a
    // toast over it, a pane off screen) is clicked in the page. Either way the press counts only once it was
    // dispatched to the element that was found: one a rerender replaced in the meantime takes neither, and is
    // looked for again.
    const target = page.locator("[data-seal-target]");
    const before = last;
    last = key;
    if (!found.toast) await target.click({ timeout: 350 }).catch(() => {});
    if (!found.toast && received !== i) {
      await page.evaluate(() => {
        document.querySelector<HTMLElement>("[data-seal-target]")?.click();
      }).catch(() => {});
    }
    if (received !== i) {
      last = before;
      miss(key);
      if (!here()) await load();
      continue;
    }
    retry = null;
    misses = 0;
    await page.evaluate(() => document.querySelector<HTMLElement>("[data-seal-target]")?.setAttribute("data-seal-pressed", "1")).catch(() => {});
    presses.set(key, (presses.get(key) ?? 0) + 1);
    if (found.base !== null) sameName.set(found.base, (sameName.get(found.base) ?? 0) + 1);
    pressed.push(key);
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
  const writes = left
    .filter(({ method, url }) => {
      if (method !== "GET" && method !== "HEAD") return true;
      const to = new URL(url);
      return to.origin === origin && (to.pathname === "/api" || to.pathname.startsWith("/api/"));
    })
    .map(({ method, url, after }) => `${method} ${url}, after pressing ${after}`);
  return { pressed, submitted, writes, refused, capped, repeated: [...repeated].sort() };
}
