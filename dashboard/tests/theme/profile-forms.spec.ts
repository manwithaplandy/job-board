import { expect, test, type Locator, type Page } from "@playwright/test";
import { contrast } from "../../lib/theme/contrast";
import { offPaletteColours, unreadableText } from "./paletteSweep";

// The production profile settings forms, rendered by /ui-gallery/profile-forms with fixed data
// and a stubbed save action that writes what it received into the page (Astryx plan Task 5).
// A browser spec because the bug it guards (the first edit to a field thrown away by the
// form's dirty tracking) does not show in jsdom. For each form and each kind of field: the
// first edit is kept, Save posts it, and the first edit after a save and after Cancel is kept too.

const URL = (form: string) => `/ui-gallery/profile-forms?form=${form}`;

type Posted = Record<string, string[]>;
const posted = async (page: Page): Promise<Posted[]> => JSON.parse((await page.getByTestId("posted").textContent()) ?? "[]");
const save = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const enabled = async (page: Page, name: string) => (await save(page, name).getAttribute("aria-disabled")) !== "true";
const field = (page: Page, label: RegExp | string) => page.getByRole("textbox", { name: label }).first();

/**
 * Typing with the keyboard, which the browser sends as trusted events. A trusted event runs a
 * microtask checkpoint between its listeners, which `fill` (untrusted) does not: that is the
 * ordering the form's dirty tracking once lost the first edit to.
 */
async function typeInto(page: Page, target: Locator, value: string) {
  await target.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(value);
}

/**
 * One kind of field: how to make an edit, what the field shows, and what the save posts.
 * `edit(n)` makes the n-th distinct edit (so two edits in a row never match each other).
 */
interface Field {
  name: string;
  edit: (page: Page, n: number) => Promise<void>;
  shown: (page: Page, n: number) => Promise<void>;
  postedAs: (entry: Posted, n: number) => void;
}

const text = (name: string, label: RegExp | string, key: string): Field => ({
  name,
  edit: async (page, n) => typeInto(page, field(page, label), `edit ${n}`),
  shown: async (page, n) => { await expect(field(page, label)).toHaveValue(`edit ${n}`); },
  postedAs: (entry, n) => expect(entry[key]).toEqual([`edit ${n}`]),
});

async function choose(page: Page, combobox: string, option: string) {
  await page.getByRole("combobox", { name: combobox }).click();
  // These short menus fit in the viewport. When Playwright retries during the opening
  // animation, scrolling the page can move the menu between hit testing and pointerdown.
  await page.getByRole("option", { name: option, exact: true }).click({ scroll: "none" });
}

// Each edit is a different value from the one before it, and never the field's starting value.
type Pair = Record<1 | 2, readonly [label: string, value: string]>;
const WORK: Pair = { 1: ["No", "no"], 2: ["Not specified", ""] };
const CITY: Record<1 | 2, string> = { 1: "Paris", 2: "Berlin" };
const INDUSTRY: Pair = { 1: ["Software & Internet", "software_internet"], 2: ["Commerce & Consumer", "commerce_consumer"] };
const EFFORT: Pair = { 1: ["High", "high"], 2: ["Medium", "medium"] };
const MODEL: Pair = { 1: ["DeepSeek V4 Flash", "deepseek/deepseek-v4-flash"], 2: ["GPT-5.5", "openai/gpt-5.5"] };
const at = <T,>(table: Record<1 | 2, T>, n: number) => table[n as 1 | 2];

const FORMS: { form: string; submit: string; fields: Field[] }[] = [
  {
    form: "details", submit: "Save details",
    fields: [
      text("text: full name", /^Full name/, "full_name"),
      {
        name: "select: authorized to work",
        edit: async (page, n) => choose(page, "Authorized to work?", at(WORK, n)[0]),
        shown: async (page, n) => expect(page.getByRole("combobox", { name: "Authorized to work?" })).toContainText(at(WORK, n)[0]),
        postedAs: (entry, n) => expect(entry.work_authorized).toEqual([at(WORK, n)[1]]),
      },
    ],
  },
  { form: "personalization", submit: "Save writing preferences", fields: [text("textarea: résumé preferences", "Résumé writing preferences", "resume_generation_instructions")] },
  {
    form: "job", submit: "Save preferences",
    fields: [
      text("textarea: company guidance", /^Companies and industries/, "company_instructions"),
      {
        name: "picker: locations",
        edit: async (page, n) => { await page.getByRole("combobox", { name: /Locations to include/ }).click(); await page.getByRole("option", { name: new RegExp(at(CITY, n)) }).click(); },
        shown: async (page, n) => expect(page.getByRole("button", { name: `Remove ${at(CITY, n)}` })).toBeVisible(),
        postedAs: (entry, n) => expect(JSON.parse(entry.preferred_locations[0])).toContain(at(CITY, n)),
      },
    ],
  },
  {
    form: "filters", submit: "Save company filters",
    fields: [
      text("text: countries", "Countries to exclude", "exclude_countries"),
      {
        name: "checkbox: industry",
        edit: async (page, n) => { await page.getByLabel(at(INDUSTRY, n)[0]).check(); },
        shown: async (page, n) => expect(page.getByLabel(at(INDUSTRY, n)[0])).toBeChecked(),
        postedAs: (entry, n) => expect(entry.exclude_industries).toContain(at(INDUSTRY, n)[1]),
      },
    ],
  },
  {
    form: "advanced", submit: "Save AI settings",
    fields: [
      {
        name: "select: résumé reasoning effort",
        edit: async (page, n) => choose(page, "Résumé reasoning effort", at(EFFORT, n)[0]),
        shown: async (page, n) => expect(page.getByRole("combobox", { name: "Résumé reasoning effort" })).toContainText(at(EFFORT, n)[0]),
        postedAs: (entry, n) => expect(entry.reasoning_effort_resume).toEqual([at(EFFORT, n)[1]]),
      },
      {
        name: "picker: company review model",
        edit: async (page, n) => {
          // With a model chosen the field shows it as a button that reopens the list; empty, the input is clicked.
          const chosen = page.getByRole("button", { name: /^Company review model/ });
          if (await chosen.count()) {
            // Reopened on a chosen model, the list is filtered by that model's name: replace the query.
            await chosen.click();
            await page.keyboard.press("ControlOrMeta+A");
            await page.keyboard.type(at(MODEL, n)[0]);
          } else await page.getByRole("combobox", { name: "Company review model" }).click();
          await page.getByRole("option", { name: at(MODEL, n)[0], exact: false }).click();
        },
        shown: async (page, n) => expect(page.getByRole("button", { name: new RegExp(at(MODEL, n)[1].replace("/", "\\/").replace(".", "\\.")) })).toBeVisible(),
        postedAs: (entry, n) => expect(entry.model_company).toEqual([at(MODEL, n)[1]]),
      },
    ],
  },
];

for (const { form, submit, fields } of FORMS) {
  for (const f of fields) {
    test.describe(`${form}: ${f.name}`, () => {
      test.beforeEach(async ({ page }) => {
        await page.goto(URL(form), { waitUntil: "networkidle" });
      });

      test("the first edit after page load is kept, enables Save, and is what Save posts", async ({ page }) => {
        expect(await enabled(page, submit)).toBe(false);
        await f.edit(page, 1);
        await expect.poll(() => enabled(page, submit)).toBe(true);
        await f.shown(page, 1);
        await save(page, submit).click();
        await expect(page.getByText("Changes saved")).toBeVisible();
        const all = await posted(page);
        expect(all).toHaveLength(1);
        f.postedAs(all[0], 1);
      });

      test("the first edit after a save is kept too, and posts", async ({ page }) => {
        await f.edit(page, 1);
        await save(page, submit).click();
        await expect(page.getByText("Changes saved")).toBeVisible();
        await expect.poll(() => enabled(page, submit)).toBe(false);
        await f.edit(page, 2);
        await expect.poll(() => enabled(page, submit)).toBe(true);
        await f.shown(page, 2);
        await save(page, submit).click();
        await expect.poll(async () => (await posted(page)).length).toBe(2);
        f.postedAs((await posted(page))[1], 2);
      });

      test("after Cancel the next first edit is kept", async ({ page }) => {
        await f.edit(page, 1);
        await expect.poll(() => enabled(page, submit)).toBe(true);
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        await expect.poll(() => enabled(page, submit)).toBe(false);
        await f.edit(page, 2);
        await expect.poll(() => enabled(page, submit)).toBe(true);
        await f.shown(page, 2);
        await save(page, submit).click();
        await expect.poll(async () => (await posted(page)).length).toBe(1);
        f.postedAs((await posted(page))[0], 2);
      });
    });
  }
}

test.describe("the save bar while a save is in flight", () => {
  test("Save and Cancel do not move or resize, before, during and after a save, and a double click does not reach Cancel", { tag: "@size" }, async ({ page }) => {
    await page.goto(`${URL("details")}&slow=1`, { waitUntil: "networkidle" });
    await typeInto(page, field(page, /^Full name/), "Grace Hopper");
    const saveButton = save(page, "Save details");
    const cancelButton = page.getByRole("button", { name: "Cancel", exact: true });
    await expect.poll(() => enabled(page, "Save details")).toBe(true);
    const boxes = async (saveName: string) => ({ save: (await page.getByRole("button", { name: saveName, exact: true }).boundingBox())!, cancel: (await cancelButton.boundingBox())! });
    // On a phone the bar sits at the foot of the page: bring it into the viewport first, so the
    // clicks below land on it and the boxes are read in one scroll position.
    await saveButton.scrollIntoViewIfNeeded();
    const before = await boxes("Save details");

    // Two clicks at the same point, as a double click does, with the save in flight between them.
    const x = before.save.x + before.save.width / 2;
    const y = before.save.y + before.save.height / 2;
    await page.mouse.click(x, y);
    await expect(page.getByRole("button", { name: "Saving…" })).toBeVisible();
    const during = await boxes("Saving…");
    await page.mouse.click(x, y);
    await expect(page.getByText("Changes saved")).toBeVisible();
    const after = await boxes("Save details");

    // Every edge of both buttons, at every pointer type (the touch project runs this too).
    for (const [when, now] of [["during", during], ["after", after]] as const) {
      for (const button of ["save", "cancel"] as const) {
        for (const edge of ["x", "y", "width", "height"] as const) {
          expect(now[button][edge], `${button} ${edge} ${when} the save`).toBeCloseTo(before[button][edge], 0);
        }
      }
    }
    await expect(field(page, /^Full name/)).toHaveValue("Grace Hopper");
    expect(await posted(page)).toHaveLength(1);
    expect(await saveButton.count()).toBe(1);
  });
});

test.describe("the demographics section", () => {
  const toggle = (page: Page) => page.getByRole("button", { name: "Voluntary demographic information" });
  const ids = ["eeo_gender", "eeo_race", "eeo_veteran", "eeo_disability"];
  /** Tab from the top of the page to the end, collecting the id of every field focus lands on. */
  async function tabbed(page: Page) {
    await page.locator("body").focus();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const reached = new Set<string>();
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press("Tab");
      reached.add(await page.evaluate(() => document.activeElement?.id ?? ""));
    }
    return ids.filter((id) => reached.has(id));
  }

  test.beforeEach(async ({ page }) => {
    await page.goto(URL("details"), { waitUntil: "networkidle" });
  });

  test("collapsed, the fields have no box, cannot be focused and are not reached with Tab", async ({ page }) => {
    await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
    for (const id of ids) {
      await expect(page.locator(`#${id}`)).toBeHidden();
      expect(await page.locator(`#${id}`).boundingBox(), id).toBeNull();
    }
    expect(await page.evaluate(() => { document.getElementById("eeo_gender")!.focus(); return document.activeElement?.id; })).not.toBe("eeo_gender");
    expect(await tabbed(page)).toEqual([]);
  });

  test("expanded, the fields are visible and Tab reaches them", async ({ page }) => {
    await toggle(page).click();
    await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
    for (const id of ids) await expect(page.locator(`#${id}`)).toBeVisible();
    expect(await tabbed(page)).toEqual(ids);
  });

  test("the saved payload includes the four fields collapsed, and what was typed when expanded", async ({ page }) => {
    await typeInto(page, field(page, /^Phone/), "123");
    await save(page, "Save details").click();
    await expect(page.getByText("Changes saved")).toBeVisible();
    const [collapsed] = await posted(page);
    expect(Object.fromEntries(ids.map((id) => [id, collapsed[id]]))).toEqual({ eeo_gender: [""], eeo_race: [""], eeo_veteran: [""], eeo_disability: [""] });

    await toggle(page).click();
    await typeInto(page, field(page, "Gender"), "Woman");
    await save(page, "Save details").click();
    await expect.poll(async () => (await posted(page)).length).toBe(2);
    expect((await posted(page))[1].eeo_gender).toEqual(["Woman"]);
    // Collapsed again, the typed answer is still posted.
    await toggle(page).click();
    await typeInto(page, field(page, /^Phone/), "456");
    await save(page, "Save details").click();
    await expect.poll(async () => (await posted(page)).length).toBe(3);
    expect((await posted(page))[2].eeo_gender).toEqual(["Woman"]);
  });

  test("the whole header row toggles it, down to its four corners", async ({ page }) => {
    const heading = page.getByRole("heading", { level: 2, name: "Voluntary demographic information" });
    await heading.scrollIntoViewIfNeeded();
    const row = (await heading.boundingBox())!;
    expect(row.height).toBeGreaterThanOrEqual(44);
    const inset = 4;
    const corners = [[inset, inset], [row.width - inset, inset], [inset, row.height - inset], [row.width - inset, row.height - inset]];
    let open = false;
    for (const [dx, dy] of corners) {
      await page.mouse.click(row.x + dx, row.y + dy);
      open = !open;
      await expect(toggle(page), `a click ${dx.toFixed(0)},${dy.toFixed(0)} into the row`).toHaveAttribute("aria-expanded", String(open));
    }
  });
});

/** An rgb()/rgba() string as #rrggbb. */
const hexOf = (rgb: string) => `#${rgb.match(/\d+(\.\d+)?/g)!.slice(0, 3).map((v) => Math.round(Number(v)).toString(16).padStart(2, "0")).join("")}`;

for (const scheme of ["light", "dark"] as const) {
  test.describe(`the danger zone, ${scheme} mode`, () => {
    test.use({ colorScheme: scheme });
    const confirm = (page: Page) => page.getByRole("textbox", { name: /confirm account deletion/i });

    test("the confirmation field's boundary is 3:1 against its surface; the label's text is 4.5:1 on its fill", async ({ page }) => {
      await page.goto(URL("account"), { waitUntil: "networkidle" });
      const colours = await confirm(page).evaluate((input) => {
        const box = input.closest(".astryx-text-input") as HTMLElement;
        // The surface the field sits on: the nearest opaque background around its box.
        let surface: HTMLElement | null = box.parentElement;
        while (surface && /rgba?\(\d+, \d+, \d+, 0\)|transparent/.test(getComputedStyle(surface).backgroundColor)) surface = surface.parentElement;
        const badge = [...document.querySelectorAll(".astryx-badge")].find((b) => b.textContent === "Danger zone") as HTMLElement;
        return {
          border: getComputedStyle(box).borderTopColor,
          surface: getComputedStyle(surface!).backgroundColor,
          badgeText: getComputedStyle(badge).color,
          badgeFill: getComputedStyle(badge).backgroundColor,
        };
      });
      expect(contrast(hexOf(colours.border), hexOf(colours.surface)), `field border ${colours.border} on ${colours.surface}`).toBeGreaterThanOrEqual(3);
      expect(contrast(hexOf(colours.badgeText), hexOf(colours.badgeFill)), `label ${colours.badgeText} on ${colours.badgeFill}`).toBeGreaterThanOrEqual(4.5);
    });

    test("typing the confirmation word and pressing Delete sends `confirm` once", async ({ page }) => {
      await page.goto(`${URL("account")}&slow=1`, { waitUntil: "networkidle" });
      expect(await posted(page)).toEqual([]);
      await confirm(page).click();
      await page.keyboard.type("DELETE");
      await page.getByRole("button", { name: "Delete account" }).click();
      // A second press while the first is in flight sends nothing more.
      const box = (await page.getByRole("button", { name: "Deleting…" }).boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect.poll(async () => (await posted(page)).length).toBe(1);
      expect(await posted(page)).toEqual([{ confirm: ["DELETE"] }]);
    });

    test("a refused deletion is announced and keeps what was typed", async ({ page }) => {
      await page.goto(`${URL("account")}&fail=1`, { waitUntil: "networkidle" });
      await confirm(page).click();
      await page.keyboard.type("nope");
      await page.getByRole("button", { name: "Delete account" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "Type DELETE (or your email) to confirm." })).toHaveCount(1);
      await expect(confirm(page)).toHaveValue("nope");
      await expect(confirm(page)).toHaveAttribute("aria-invalid", "true");
    });
  });
}

test.describe("a failed save", () => {
  for (const [form, label, submit] of [["details", /^Full name/, "Save details"], ["resume", null, "Save résumé"]] as const) {
    test(`${form}: shows an announced error and keeps the user's input`, async ({ page }) => {
      await page.goto(`${URL(form)}&fail=1`, { waitUntil: "networkidle" });
      if (label) {
        await typeInto(page, field(page, label), "Kept text");
      } else {
        await page.getByRole("button", { name: /review extracted text/i }).click();
        await typeInto(page, page.getByRole("textbox", { name: "Reviewed résumé text" }), "Kept text");
      }
      await save(page, submit).click();
      await expect(page.getByRole("alert").filter({ hasText: "Changes were not saved. Please try again." })).toHaveCount(1);
      const input = label ? field(page, label) : page.getByRole("textbox", { name: "Reviewed résumé text" });
      await expect(input).toHaveValue("Kept text");
      // Nothing was marked saved, and the user can try again.
      await expect(page.getByText("Changes saved")).toHaveCount(0);
      expect(await enabled(page, submit)).toBe(true);
    });
  }
});

/** Every request that left the page with a method other than GET or HEAD, and everything the gallery's seal refused. */
function watch(page: Page) {
  const left: string[] = [];
  const refused: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.method() !== "HEAD") left.push(`${request.method()} ${new globalThis.URL(request.url()).pathname}`);
  });
  page.on("console", (message) => {
    if (message.text().startsWith("The gallery refused")) refused.push(message.text());
  });
  return { left, refused };
}

test.describe("the billing buttons", () => {
  // The harness answers the two Stripe routes in the browser and records each call in [data-testid=posted] as
  // { stripe: [route, body] }: nothing a gallery page does leaves it (Task M fix round 1, B3), so there is no request
  // for the test to intercept, and one that did leave would be a failure. `slow` holds each answer for 700ms of the
  // page's clock, which the test owns, so "pressed again while the first is in flight" does not depend on the machine.
  const stripeCalls = async (page: Page) => (await posted(page)).flatMap((entry) => (entry.stripe ? [entry.stripe] : []));
  /** The calls recorded once the page has drawn them and had two more turns to draw any other. */
  const settledCalls = async (page: Page, expected: string[][]) => {
    await expect.poll(() => stripeCalls(page)).toEqual(expected);
    await page.evaluate(async () => {
      for (let i = 0; i < 2; i++) {
        await new Promise<void>((turn) => {
          const channel = new MessageChannel();
          channel.port1.onmessage = () => turn();
          channel.port2.postMessage(null);
        });
      }
    });
    expect(await stripeCalls(page)).toEqual(expected);
  };
  const press = async (page: Page, name: string) => {
    const box = (await page.getByRole("button", { name }).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    return box;
  };

  test("Subscribe posts the plan to the checkout route once, however often it is pressed, and follows the URL", async ({ page }) => {
    const seen = watch(page);
    await page.clock.install();
    await page.goto(`${URL("billing")}&slow=1`, { waitUntil: "networkidle" });
    const box = await press(page, "Subscribe to Pro");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    // The first press's request is still held: three presses, one call.
    await settledCalls(page, [["checkout", JSON.stringify({ plan: "pro" })]]);
    expect(new globalThis.URL(page.url()).searchParams.get("went"), "not followed before the answer").toBeNull();
    await page.clock.fastForward(1_000);
    await page.waitForURL(/[?&]went=checkout/);
    expect(seen.left, "requests that left the page").toEqual([]);
    expect(seen.refused, "nothing reached the seal").toEqual([]);
  });

  test("Manage billing posts to the portal route once, with no body, and follows the URL", async ({ page }) => {
    const seen = watch(page);
    await page.clock.install();
    await page.goto(`${URL("billing")}&slow=1`, { waitUntil: "networkidle" });
    const box = await press(page, "Manage billing");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await settledCalls(page, [["portal", ""]]);
    await page.clock.fastForward(1_000);
    await page.waitForURL(/[?&]went=portal/);
    expect(seen.left, "requests that left the page").toEqual([]);
    expect(seen.refused, "nothing reached the seal").toEqual([]);
  });

  test("a refused request is announced and the button can be pressed again", async ({ page }) => {
    const seen = watch(page);
    await page.goto(`${URL("billing")}&fail=1`, { waitUntil: "networkidle" });
    await press(page, "Subscribe to Pro");
    await expect(page.getByRole("alert").filter({ hasText: "Billing is not available right now. Please try again." })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Subscribe to Pro" })).toBeVisible();
    await press(page, "Subscribe to Pro");
    await expect.poll(async () => (await stripeCalls(page)).length).toBe(2);
    expect(await stripeCalls(page)).toEqual([["checkout", JSON.stringify({ plan: "pro" })], ["checkout", JSON.stringify({ plan: "pro" })]]);
    expect(new globalThis.URL(page.url()).searchParams.get("went"), "a refusal is not followed").toBeNull();
    expect(seen.left, "requests that left the page").toEqual([]);
    expect(seen.refused, "nothing reached the seal").toEqual([]);
  });

});

// Task M fix round 1, a second correction to B3: the résumé form's file field posts the chosen file to the extract
// route itself, the moment it is chosen. The harness answers it; before, the seal refused it and the field said the
// file could not be read.
test.describe("the résumé form's file field", () => {
  test("the résumé form: a chosen PDF is answered by the harness, its text reaches the form, and nothing reaches the seal or leaves the page", async ({ page }) => {
    const seen = watch(page);
    await page.goto(URL("resume"), { waitUntil: "networkidle" });
    await page.getByLabel("Upload PDF").setInputFiles({ name: "cv.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 a test file") });
    await expect(page.getByText("Extracted — review the text below, then Save.")).toBeVisible();
    await expect(page.getByText("cv.pdf", { exact: true })).toBeVisible();
    expect((await posted(page)).flatMap((entry) => (entry.extract ? [entry.extract] : []))).toEqual([["file", "cv.pdf", "application/pdf", "20"]]);
    await page.getByRole("button", { name: /review extracted text/i }).click();
    await expect(page.getByRole("textbox", { name: "Reviewed résumé text" })).toHaveValue(/^# Ada Lovelace\n\nText the gallery made up/);
    await expect(page.getByTestId("gallery-blocked")).toHaveText("[]");
    expect(seen.left, "requests that left the page").toEqual([]);
    expect(seen.refused, "nothing reached the seal").toEqual([]);
  });

  test("the résumé form with fail=1: the harness answers as the route does for a file it cannot read, and the field says so", async ({ page }) => {
    const seen = watch(page);
    await page.goto(`${URL("resume")}&fail=1`, { waitUntil: "networkidle" });
    await page.getByLabel("Upload PDF").setInputFiles({ name: "cv.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 a test file") });
    await expect(page.getByText(/Couldn't read that file/)).toBeVisible();
    // When the PDF was the only edit, removing it leaves nothing to save.
    await expect(save(page, "Save résumé")).toBeEnabled();
    await page.getByRole("button", { name: "Remove PDF" }).press("Enter");
    await expect(save(page, "Save résumé")).toBeDisabled();
    await expect(page.getByTestId("gallery-blocked")).toHaveText("[]");
    expect(seen.left, "requests that left the page").toEqual([]);
    expect(seen.refused, "nothing reached the seal").toEqual([]);
  });

  test("a failed résumé save retries with the chosen PDF until the user removes it", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${URL("resume")}&fail=1`, { waitUntil: "networkidle" });
    const upload = page.getByLabel("Upload PDF");
    await upload.setInputFiles({ name: "cv.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 a test file") });
    await expect(page.getByText(/Couldn't read that file/)).toBeVisible();
    const submit = save(page, "Save résumé");
    await submit.click();
    await expect(page.getByRole("alert").filter({ hasText: "Changes were not saved" })).toBeVisible();
    await expect(page.getByText("cv.pdf", { exact: true })).toBeVisible();
    await submit.click();
    const uploads = async () => (await posted(page)).flatMap((entry) => entry.resume_pdf ?? []);
    await expect.poll(uploads).toHaveLength(2);
    expect(await uploads()).toEqual(["cv.pdf", "cv.pdf"]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    await page.getByRole("button", { name: /review extracted text/i }).click();
    const editor = field(page, "Reviewed résumé text");
    await typeInto(page, editor, "Kept text");
    await page.getByRole("button", { name: "Remove PDF" }).click();
    await expect(upload).toBeFocused();
    await expect(upload).toHaveValue("");
    await expect(page.getByText("No file chosen")).toBeVisible();
    await expect(editor).toHaveValue("Kept text");
    await submit.click();
    await expect.poll(async () => (await posted(page)).at(-1)).toEqual({ resume_pdf: [""], resume_text: ["Kept text"] });
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Changes were not saved" })).toHaveCount(0);
    await expect(submit).toBeDisabled();
  });

  for (const form of ["onboarding", "resume"] as const) {
    test(`${form}: the PDF filename fits the card on a phone @size`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(URL(form), { waitUntil: "networkidle" });
      const name = "Staff_Software_Engineering_Manager_Product_Platform_Resume_December_2026.pdf";
      await page.getByLabel("Upload PDF").setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from("fixture") });
      const filename = page.getByText(name, { exact: true });
      await expect(filename).toBeVisible();
      const fits = await filename.evaluate((el) => {
        const text = document.createRange();
        text.selectNodeContents(el);
        const bounds = el.parentElement!.getBoundingClientRect();
        return [...text.getClientRects()].every((line) => line.left >= bounds.left - 1 && line.right <= bounds.right + 1);
      });
      expect(fits).toBe(true);
    });
  }
});

test.describe("the profile overview's readiness line", () => {
  const direction = (page: Page) => page.getByRole("status", { name: "Profile readiness" }).evaluate((el) => getComputedStyle(el).flexDirection);

  test("is a row above 720px", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(URL("hub"), { waitUntil: "networkidle" });
    expect(await direction(page)).toBe("row");
  });

  test("stacks into a column at 720px and below", async ({ page }) => {
    for (const width of [720, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(URL("hub"), { waitUntil: "networkidle" });
      expect(await direction(page), `${width}px`).toBe("column");
    }
  });
});

// Task 8 review follow-up: the palette and reading sweeps on every profile form, in both modes, so the forms' field
// values and placeholders are read too.
const SWEPT_FORMS = ["hub", "account", "resume", "billing", "details", "personalization", "job", "filters", "advanced"] as const;
for (const [scheme, m] of [["light", 0], ["dark", 1]] as const) {
  test.describe(`the sweeps (${scheme})`, () => {
    test.use({ colorScheme: scheme });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: scheme, url: baseURL! }]);
    });
    for (const form of SWEPT_FORMS) {
      test(`${form}: every colour is a palette value and every text reads, field values and placeholders included`, async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(URL(form), { waitUntil: "networkidle" });
        expect(await offPaletteColours(page, m), "palette").toEqual([]);
        const reading = await unreadableText(page);
        expect(reading.read, "the sweep read the form's text").toBeGreaterThan(5);
        expect(reading.failures, "reading").toEqual([]);
        expect(reading.unassessed, "text over a background-image").toEqual([]);
      });
    }
  });
}

test("onboarding validates and submits the reviewed résumé and locations inside the gallery", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" || new globalThis.URL(r.url()).pathname.startsWith("/api/")) requests.push(r.url());
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(URL("onboarding"), { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Set up your board" })).toBeVisible();
  const submit = save(page, "Build my board");
  await page.locator('input[type="file"]').setInputFiles({ name: "test.pdf", mimeType: "application/pdf", buffer: Buffer.from("fixture") });
  const resume = field(page, /Résumé text/);
  await expect(resume).toHaveValue(/Ada Lovelace/);
  await typeInto(page, resume, "Reviewed text");
  await submit.click();
  await expect(page.getByRole("alert").filter({ hasText: "Pick at least one location" })).toBeVisible();
  await expect(page.getByText("test.pdf", { exact: true })).toBeVisible();
  await expect(resume).toHaveValue("Reviewed text");
  await page.getByRole("combobox", { name: /Locations to include/ }).click();
  await page.getByRole("option", { name: /London/ }).click();
  await submit.click();
  await expect.poll(async () => (await posted(page)).flatMap((entry) => entry.resume_pdf ?? [])).toHaveLength(2);
  expect((await posted(page)).at(-1)).toMatchObject({ resume_pdf: ["test.pdf"], resume_text: ["Reviewed text"] });
  expect(JSON.parse((await posted(page)).at(-1)!.preferred_locations[0])).toEqual(["London"]);
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(requests).toEqual([]);
});
