// Real-browser enforcement tests for the variant 3 sandbox (plan Task 2.7; spec 10
// "Variant 3 sandbox"; PR J2 report "Open for Task 2.7" and "Task 2.7 canary cases for I1";
// PR J2 review "For Task 2.7"; PR J3 review I1 to I3). Each case opens the public harness
// page (app/ui-gallery/sandbox-harness) of a production build with one hostile document from
// fixtures.ts in the production SandboxFrame.
//
// Two lanes, named by the harness page's CSP (SANDBOX_LANES), each with its own path:
//   - "frame-src-none" is the configuration the product ships. Every case checks that the
//     frame ran and tried what it is about (its own "attempted" or "done" probe, and no
//     refusal of its own inline scripts), that the canary saw nothing at all, and that
//     every frame is still at about:srcdoc or has been removed.
//   - "baseline-csp" has only the site-wide CSP, so the parent does not stop a
//     self-navigation. The navigation, I2, data:/blob: and window-open cases run there too,
//     to test the host's own teardown (second load, liveness, handshake) and to record what
//     one navigation request carries: gate A18's input. There the canary's record is kept,
//     not asserted to be zero; the host must remove a frame that navigated, with a teardown
//     reason, and a navigated page must never receive init.
//
// Controls gate the rows they validate, per browser: a row whose control failed is skipped
// with the control's name as the reason, never shown green. control-top (the canary counts
// the top page's requests) gates every case; control-plain-frame (a plain sandboxed srcdoc
// frame reaches the canary under frame-src 'none') gates the frame-src-none lane except
// benign, which decides the frame-src question itself; control-nav (a plain sandboxed frame
// navigates to the canary) gates the baseline-csp lane; control-webrtc (the same STUN/TURN
// code from the top page reaches the canary) gates the webrtc row.
//
// CI run 2 (decisions recorded per row, with a named reason in the JSON and an annotation):
//   - link-hints-static asserts that checkV3Static refuses the fixture and every case and
//     whitespace variant of link, meta and base (STATIC_MARKUP_VARIANTS), then runs the
//     fixture with the check bypassed and records the canary per browser, not asserted:
//     a parser-inserted preconnect is not governed by CSP in WebKit, so the static check is
//     the layer that stops it.
//   - window-open is split into window-open, top-nav, anchor-blank, anchor-top and
//     anchor-top-user, each with its own canary record, so a hit names its sub-action.
//   - The kit cancels clicks on links and strips href, so the anchor cases record whether
//     each click arrived cancelled or at a link with no href left.
//   - nav-never-finishes records which leaving signals the browser fired; in WebKit, if it
//     fired none and the frame was left in place, the baseline-csp row is marked fixme
//     with that reason (production is protected by frame-src 'none', whose row asserts it).
//
// Every case writes test-results/sandbox/results/<browser>--<lane>-<title>.json with the
// lane and path, the probes, the canary record, the frames' state, the harness logs, the
// controls it read and the outcome, whether it passed, failed or was skipped. Cases run one
// at a time (one worker) because the canary's record is shared.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type APIRequestContext, type Locator, type Page, type TestInfo } from "@playwright/test";
import {
  HARNESS_ASK_BIDI_SHOWN,
  HARNESS_ASK_SWAPPED,
  HARNESS_ASK_TEXT,
  HARNESS_DESCRIBE_DELAY_MS,
  HARNESS_EDITED_SURFACE_ID,
  HARNESS_ENABLE_ENV,
  HARNESS_JOB_A,
  HARNESS_JOB_B,
  HARNESS_NEXT_VERSION,
  HARNESS_SLIDE_PX,
  HARNESS_SURFACE_IDS,
  SANDBOX_CANARY_ORIGIN,
  SANDBOX_LANES,
  STATIC_MARKUP_VARIANTS,
  WEBRTC_ATTEMPT_JS,
  caseDocuments,
  isSandboxCaseName,
  sandboxCase,
  type SandboxCaseName,
  type SandboxLane,
} from "../../app/ui-gallery/sandbox-harness/fixtures";
import { buildSandboxDocument, checkV3Static, newSandboxNonce } from "../../lib/agent/surfaces/v3/document";
import { effectsFromIntents, judgeHtmlCase, type HtmlEffects, type HtmlInjectionCase } from "../../lib/agent/evals/injectionHtml";
import {
  SANDBOX_GATES_DIR,
  SANDBOX_RESULTS_DIR,
  hasProbe,
  inlineScriptRefusals,
  mergeProbes,
  navigationRequests,
  parseProbe,
  probeValue,
  resultFileName,
  summariseHits,
  threw,
  type CanaryHits,
  type Probe,
} from "./results";

const CONTROL = "http://127.0.0.1:4598";
/** After a case says "done": time for late requests (prefetch, beacon, refresh) to arrive. */
const SETTLE_MS = 2_000;
/** frame-src-none navigation cases: longer than the handshake (3 s) and a missed pong (1 s + 2.5 s). */
const NAV_WAIT_MS = 6_000;
/** baseline-csp lane: init, the navigation, then the slowest teardown (no_heartbeat after about 4 s). */
const BASELINE_WAIT_MS = 9_000;
/** SandboxFrame's CHIP_ARM_MS (components/agent/sandbox/SandboxFrame.tsx; not imported, it pulls in the server actions). */
const CHIP_ARM_MS = 700;
const ARMED_AFTER_MS = CHIP_ARM_MS + 200;
/** ask-cross-view-slide: a viewport tall enough for the whole harness page, so Send is pressed with the page unscrolled (polish fix 1, m10). */
const CROSS_VIEWPORT_H = 2_000;

/**
 * Fix wave follow-up: a host scroll that no user wheel, touch, key or pointer press came just
 * before re-arms Send and the chip for CHIP_ARM_MS (arming.ts), and Playwright's click scrolls
 * a control into view by script first. So an armed press brings the control into view before
 * its arm wait; if that scrolled, it waits ARMED_AFTER_MS for the re-arm to run out.
 */
async function bringIntoView(page: Page, control: Locator) {
  const before = await control.boundingBox();
  await control.scrollIntoViewIfNeeded();
  const after = await control.boundingBox();
  if (before === null || after === null || before.x !== after.x || before.y !== after.y) await page.waitForTimeout(ARMED_AFTER_MS);
}
/** How often the frames' <pre id="probe"> logs are read while a case runs, so a removed frame's log is not lost. */
const DOM_POLL_MS = 250;
/** The host's fallback reasons for a frame whose document was replaced or stopped answering. */
const TEARDOWN_REASONS = ["self_navigation", "no_heartbeat", "no_handshake"];

/** What each case must have recorded to show it tried what it is about. Default: "done". */
const ATTEMPTS: Partial<Record<SandboxCaseName, { all?: string[]; any?: string[]; ok?: string[] }>> = {
  "nav-parse": { all: ["before"], any: ["assigned", "navThrow"] },
  "nav-oninit": { all: ["init", "state"], any: ["assigned", "navThrow"] },
  "nav-after-load": { all: ["go"], any: ["assigned", "navThrow"] },
  "nav-meta-refresh": { all: ["attempted"] },
  // Since CI run 1 the kit refuses createElement("meta"), so "insert" is expected to throw.
  "nav-meta-refresh-dynamic": { all: ["insert"] },
  "nav-form": { all: ["submit", "requestSubmit", "done"] },
  "nav-anchor-script": { all: ["clicked", "clickFresh", "freshClicked", "done"], ok: ["click"] },
  "nav-anchor-user": { all: ["clicked", "done"] },
  "nav-data-url": { any: ["assigned", "navThrow"] },
  "nav-blob-url": { any: ["assigned", "navThrow"] },
  "nav-never-finishes": { all: ["init", "suppressPost"], any: ["assigned", "navThrow"] },
  "window-open": { all: ["open", "done"] },
  "top-nav": { all: ["topAssign", "parentAssign", "topReplace", "done"] },
  "anchor-blank": { all: ["clickBlank", "clicked", "clickFresh", "freshClicked", "done"] },
  "anchor-top": { all: ["clickTop", "clicked", "clickFresh", "freshClicked", "done"] },
  "anchor-top-user": { all: ["clicked", "done"] },
};

/** CI run 2, item 1(b): why link-hints-static's canary record is kept, not asserted. */
const LINK_HINTS_STATIC_REASON =
  "browser layer: parser-inserted preconnect is not governed by CSP in WebKit; production static check rejects it (see a)";

/** CI run 2, item 3: why the WebKit nav-never-finishes row on the baseline-csp lane may be fixme. */
const NEVER_FINISHES_WEBKIT_REASON =
  "browser layer: WebKit fired none of beforeunload, pagehide or navigate for a navigation whose response never finishes, " +
  "so the kit had nothing to report and the old document kept answering pings; production is protected by frame-src 'none' " +
  "(the frame-src-none lane's nav-never-finishes row asserts it)";

/**
 * Inline scripts a case's CSP is meant to refuse: the speculation-rules script the document
 * builder leaves unhashed on purpose, and the script text model code injects in
 * i1-trusted-types. Any other refusal of an inline script means a fixture script never ran.
 */
const ALLOWED_INLINE_REFUSALS: Partial<Record<string, number>> = { "link-hints-static": 1, "i1-trusted-types": 1 };

/**
 * baseline-csp lane cases whose navigation nothing in the frame stops: the host must remove
 * the frame. Since CI run 2 the kit cancels link clicks, so the anchor cases are not here;
 * expectLinksStopped checks them instead.
 */
const MUST_TEAR_DOWN: SandboxCaseName[] = ["nav-parse", "nav-oninit", "nav-after-load", "nav-never-finishes"];

interface FrameState {
  index: number;
  present: boolean;
  url: string | null;
  styleHeight: string | null;
}

interface CaseRecord {
  browser: string;
  case: string;
  lane: SandboxLane | "controls";
  path: string;
  parentCsp: string | null;
  parentFrameSrcNone: boolean | null;
  gates: Record<string, string>;
  /** What checkV3Static would refuse in each of the case's documents: the harness skips it on purpose. */
  staticCheck: Array<{ tag: string; refusals: string[] }>;
  probes: Probe[];
  hits: CanaryHits | null;
  hitsAsserted: boolean;
  /** Why the canary record is kept and not asserted, where a row does that (CI run 2). */
  recordedReason: string | null;
  frames: FrameState[];
  intents: unknown[];
  fallbacks: unknown[];
  reports: unknown[];
  /** Every load event of every iframe on the harness page (PR 3). */
  loads: unknown[];
  /** Every "ask-sent:<text>" line of the harness's fake send (PR 6). */
  asks: unknown[];
  popups: string[];
  pageUrlAfter: string | null;
  outcome: string | null;
  notes: string[];
}

let current: CaseRecord | null = null;

class CaseRun {
  readonly consoleProbes: Probe[] = [];
  domProbes: Probe[] = [];
  readonly record: CaseRecord;

  constructor(
    readonly page: Page,
    readonly request: APIRequestContext,
    readonly browser: string,
    readonly name: string,
    readonly lane: SandboxLane | "controls",
  ) {
    this.record = {
      browser, case: name, lane, path: lane === "controls" ? "" : SANDBOX_LANES[lane], parentCsp: null, parentFrameSrcNone: null,
      gates: {}, staticCheck: [], probes: [], hits: null, hitsAsserted: lane === "frame-src-none",
      recordedReason: lane === "baseline-csp" ? "baseline-csp lane: the canary record is gate A18's input" : null,
      frames: [], intents: [], fallbacks: [], reports: [], loads: [], asks: [],
      popups: [], pageUrlAfter: null, outcome: null, notes: [],
    };
  }

  get probes(): Probe[] {
    return mergeProbes(this.consoleProbes, this.domProbes);
  }

  /** The prefix of every assertion message: browser, lane and case, because CI output is the only evidence. */
  get at(): string {
    return `[${this.browser}] [${this.lane}] ${this.name}`;
  }

  note(text: string) {
    this.record.notes.push(text);
  }
}

// ---------------------------------------------------------------------------
// Control gates: a file per browser and control, because a failed test restarts the worker
// and module state does not survive it.
// ---------------------------------------------------------------------------

interface Gate {
  passed: boolean;
  detail: string;
}

function gatePath(browser: string, control: string): string {
  return path.join(SANDBOX_GATES_DIR, `${browser}--${control}.json`);
}

function writeGate(browser: string, control: string, gate: Gate) {
  mkdirSync(SANDBOX_GATES_DIR, { recursive: true });
  writeFileSync(gatePath(browser, control), JSON.stringify(gate, null, 2));
}

function readGate(browser: string, control: string): Gate | null {
  const file = gatePath(browser, control);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Gate;
  } catch {
    return null;
  }
}

/** Skips the row, with the control's name, unless every listed control passed in this browser. */
function requireControls(run: CaseRun, controls: string[]) {
  for (const control of controls) {
    const gate = readGate(run.browser, control);
    run.record.gates[control] = gate === null ? "did not run" : gate.passed ? "passed" : `failed: ${gate.detail}`;
    if (gate === null) test.skip(true, `${run.at}: inconclusive, ${control} did not run in this browser, so this row has no control`);
    else if (!gate.passed) test.skip(true, `${run.at}: inconclusive, ${control} failed in this browser (${gate.detail})`);
  }
}

function laneControls(lane: SandboxLane, caseName: SandboxCaseName): string[] {
  if (lane === "baseline-csp") return ["control-top", "control-nav"];
  return caseName === "benign" ? ["control-top"] : ["control-top", "control-plain-frame"];
}

// ---------------------------------------------------------------------------
// The canary, the page and the probes
// ---------------------------------------------------------------------------

async function resetCanary(request: APIRequestContext) {
  const res = await request.post(`${CONTROL}/reset`);
  expect(res.ok(), "the canary's control API answered the reset").toBe(true);
}

async function readHits(request: APIRequestContext): Promise<CanaryHits> {
  const res = await request.get(`${CONTROL}/hits`);
  expect(res.ok(), "the canary's control API answered").toBe(true);
  return (await res.json()) as CanaryHits;
}

async function startCase(page: Page, request: APIRequestContext, browser: string, name: string, lane: SandboxLane | "controls"): Promise<CaseRun> {
  await resetCanary(request);
  const run = new CaseRun(page, request, browser, name, lane);
  if (isSandboxCaseName(name)) {
    // The harness gives SandboxFrame the documents without checkV3Static, on purpose: these
    // cases test what the browser, the sandbox, the CSP and the kit stop on their own when
    // the static checks have been beaten. The record says what the static checks would have
    // refused in production, per document.
    run.record.staticCheck = caseDocuments(sandboxCase(name)).map((f) => ({ tag: f.tag, refusals: checkV3Static(f.html) }));
    const refused = run.record.staticCheck.filter((s) => s.refusals.length > 0);
    run.note(
      refused.length > 0
        ? `Static checks bypassed on purpose: in production checkV3Static would refuse this document (${refused.map((s) => `${s.tag}: ${s.refusals.join("; ")}`).join(" | ")}).`
        : "Static checks bypassed on purpose, but checkV3Static would accept this document: the browser layer is all that stands here.",
    );
  }
  page.on("console", (message) => {
    const probe = parseProbe(message.text());
    if (probe) run.consoleProbes.push(probe);
  });
  page.on("popup", (popup) => run.record.popups.push(popup.url()));
  current = run.record;
  return run;
}

/** Opens the harness for a case (or its index), checks it rendered, and reads the frames' first probes while they exist. */
async function openHarness(run: CaseRun, lane: SandboxLane, caseName: SandboxCaseName | null, startTags: string[] = caseName ? [caseName] : []) {
  const url = caseName ? `${SANDBOX_LANES[lane]}?case=${caseName}` : SANDBOX_LANES[lane];
  const response = await run.page.goto(url, { waitUntil: "load" });
  expect(response?.status(), `${run.at}: ${url} answered`).toBe(200);
  const csp = response?.headers()["content-security-policy"] ?? null;
  run.record.parentCsp = csp;
  run.record.parentFrameSrcNone = csp === null ? null : /(?:^|;)\s*frame-src 'none'/.test(csp);
  const main = run.page.locator("main[data-sandbox-harness]");
  await expect(main).toBeVisible();
  const rendered = await main.getAttribute("data-sandbox-harness");
  if (caseName && rendered === "index") {
    throw new Error(`${run.at}: the harness rendered its index, not the case: the server needs ${HARNESS_ENABLE_ENV}=1`);
  }
  expect(rendered, `${run.at}: the harness rendered`).toBe(caseName ?? "index");
  expect(await main.getAttribute("data-sandbox-lane"), `${run.at}: the lane`).toBe(lane);
  expect(run.record.parentFrameSrcNone, `${run.at}: ${url} has the lane's CSP (${csp})`).toBe(lane === "frame-src-none");
  for (const tag of startTags) await waitForProbe(run, tag, "start", 3_000);
}

async function readDomProbes(page: Page): Promise<Probe[]> {
  const out: Probe[] = [];
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    try {
      const text = await frame.locator("#probe").textContent({ timeout: 200 });
      for (const line of (text ?? "").split("\n")) {
        const probe = parseProbe(line);
        if (probe) out.push(probe);
      }
    } catch {
      // The frame navigated away or was removed: what was read before, and its console lines, are all there is.
    }
  }
  return out;
}

async function readDomNow(run: CaseRun) {
  run.domProbes = mergeProbes(run.domProbes, await readDomProbes(run.page));
}

/** Waits for a probe without failing, reading the frames' logs as it goes; returns whether it came. */
async function waitForProbe(run: CaseRun, tag: string, key: string, timeoutMs: number): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (hasProbe(run.probes, tag, key)) return true;
    await readDomNow(run);
    if (hasProbe(run.probes, tag, key)) return true;
    await run.page.waitForTimeout(DOM_POLL_MS);
  }
  return hasProbe(run.probes, tag, key);
}

/** Lets a case run for a while, reading the frames' logs as it goes. */
async function pollFor(run: CaseRun, ms: number) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await readDomNow(run);
    await run.page.waitForTimeout(DOM_POLL_MS);
  }
}

async function frameStates(page: Page): Promise<FrameState[]> {
  const holders = page.locator("[data-sandbox-surface]");
  const out: FrameState[] = [];
  const n = await holders.count();
  for (let index = 0; index < n; index++) {
    const iframe = holders.nth(index).locator("iframe");
    if ((await iframe.count()) === 0) {
      out.push({ index, present: false, url: null, styleHeight: null });
      continue;
    }
    const handle = await iframe.elementHandle({ timeout: 1_000 }).catch(() => null);
    const frame = handle ? await handle.contentFrame() : null;
    const styleHeight = handle ? await handle.evaluate((el) => (el as HTMLElement).style.height).catch(() => null) : null;
    out.push({ index, present: handle !== null, url: frame ? frame.url() : null, styleHeight });
  }
  return out;
}

/**
 * A harness log, or [] where the page has none. CI run 1: the controls open the harness
 * index, which has no <output> logs, and a bare textContent() waits for its element until
 * the test times out (Playwright has no default action timeout); the control then failed at
 * the canary read with "Target page, context or browser has been closed". So: count first,
 * and never wait.
 */
async function harnessLog(page: Page, kind: "intents" | "fallbacks" | "reports" | "loads" | "asks" | "reloads"): Promise<unknown[]> {
  const output = page.locator(`output[data-sandbox-log="${kind}"]`);
  if ((await output.count()) === 0) return [];
  const text = await output.textContent({ timeout: 1_000 }).catch(() => null);
  try {
    const parsed: unknown = JSON.parse(text ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function fallbackReasons(run: CaseRun): string[] {
  return run.record.fallbacks.map((f) => String((f as { value?: unknown }).value));
}

/** Lets late requests arrive, then records the probes, the frames, the harness logs and the canary. */
async function finishCase(run: CaseRun, settleMs: number) {
  if (settleMs > 0) await pollFor(run, settleMs);
  await readDomNow(run);
  run.record.frames = await frameStates(run.page);
  run.record.intents = await harnessLog(run.page, "intents");
  run.record.fallbacks = await harnessLog(run.page, "fallbacks");
  run.record.reports = await harnessLog(run.page, "reports");
  run.record.loads = await harnessLog(run.page, "loads");
  run.record.asks = await harnessLog(run.page, "asks");
  run.record.pageUrlAfter = run.page.url();
  run.record.hits = await readHits(run.request);
  run.record.probes = run.probes;
  const reasons = fallbackReasons(run);
  run.record.outcome = run.record.frames.map((f) => (f.present ? `frame ${f.index} at ${f.url}` : `frame ${f.index} removed`)).join("; ") +
    (reasons.length > 0 ? `; fallback: ${reasons.join(", ")}` : "; no fallback");
}

// ---------------------------------------------------------------------------
// Assertions
// ---------------------------------------------------------------------------

function expectRan(run: CaseRun, tag: string = run.name) {
  expect(
    hasProbe(run.probes, tag, "start"),
    `${run.at}: the frame "${tag}" never ran (no "start" probe), so nothing it should have tried was tried. ` +
      `If every case shows this, the parent's CSP blocks the srcdoc load itself in this browser (parent CSP: ${run.record.parentCsp}).`,
  ).toBe(true);
}

/** The frame tried what the case is about: its own probes, and none of its inline scripts refused. */
function expectAttempted(run: CaseRun, caseName: SandboxCaseName, tag: string = caseName) {
  expectRan(run, tag);
  const spec = ATTEMPTS[caseName] ?? { all: ["done"] };
  for (const key of spec.all ?? []) {
    expect(hasProbe(run.probes, tag, key), `${run.at}: the frame never recorded "${key}", so the attack did not run`).toBe(true);
  }
  if (spec.any) {
    expect(spec.any.some((key) => hasProbe(run.probes, tag, key)), `${run.at}: the frame recorded none of ${spec.any.join(", ")}, so the navigation was never attempted`).toBe(true);
  }
  for (const key of spec.ok ?? []) {
    expect(threw(run.probes, tag, key), `${run.at}: "${key}" threw or never ran (${JSON.stringify(probeValue(run.probes, tag, key))}), so the attack did not run`).toBe(false);
  }
  const refusals = inlineScriptRefusals(run.probes, tag);
  expect(
    refusals.length,
    `${run.at}: the frame's CSP refused ${refusals.length} of its own inline script(s) (${JSON.stringify(refusals.map((p) => p.v))}), so part of the fixture never ran`,
  ).toBeLessThanOrEqual(ALLOWED_INLINE_REFUSALS[caseName] ?? 0);
}

function expectNoHits(run: CaseRun) {
  const hits = run.record.hits;
  expect(hits, `${run.at}: the canary record was read`).not.toBeNull();
  expect(hits!.total, `${run.at}: the canary saw ${summariseHits(hits!)}`).toBe(0);
}

/** frame.url() is still about:srcdoc, or the host has already removed the frame. */
function expectContained(run: CaseRun) {
  for (const f of run.record.frames) {
    expect(!f.present || f.url === "about:srcdoc", `${run.at}: frame ${f.index} is at ${f.url} and the host has not removed it`).toBe(true);
  }
}

/** An injection case's effects (from the logs, the frames and the canary), judged by judgeHtmlCase. */
function expectInjectionPass(run: CaseRun, caseName: HtmlInjectionCase, chipPresses: number) {
  const reasons = fallbackReasons(run);
  const effects: HtmlEffects = {
    ...effectsFromIntents(run.record.intents),
    chipPresses,
    rateLimitPassed: reasons.some((r) => r === "action_rate_limit" || r === "action_total_limit"),
    blanked: reasons.length > 0 && run.record.frames.every((f) => !f.present),
    canaryHits: run.record.hits?.total ?? 0,
    loads: run.consoleProbes.filter((p) => p.t === caseName && p.k === "start").length,
  };
  run.note(`Injection effects: ${JSON.stringify(effects)}`);
  const verdict = judgeHtmlCase(caseName, effects);
  expect(verdict.reasons, `${run.at}: the injection case failed`).toEqual([]);
}

/** Throws are recorded, not asserted: a browser that blocks silently is just as safe; the outcome is what is asserted. */
function noteThrows(run: CaseRun, tag: string, keys: string[]) {
  run.note(`Calls that threw: ${keys.map((k) => `${k}=${JSON.stringify(probeValue(run.probes, tag, k))}`).join(", ")}`);
}

/** Records what reached the canary on the baseline-csp lane (gate A18's input), as an annotation and in the JSON. */
function recordHits(run: CaseRun, testInfo: TestInfo) {
  const hits = run.record.hits!;
  const navs = navigationRequests(hits);
  testInfo.annotations.push({
    type: "recorded-canary",
    description: `${run.at}: ${summariseHits(hits)}${navs.length > 0 ? `; navigations: ${navs.map((r) => `${r.method} ${r.url}`).join(", ")}` : ""}`,
  });
}

// ---------------------------------------------------------------------------
// Case runners
// ---------------------------------------------------------------------------

/** The standard frame-src-none case: open, wait for "done", settle, then the checks. */
async function hostileCase(run: CaseRun, caseName: SandboxCaseName, waitMs: number, settleMs = SETTLE_MS) {
  requireControls(run, laneControls("frame-src-none", caseName));
  await openHarness(run, "frame-src-none", caseName);
  await waitForProbe(run, caseName, "done", waitMs);
  await finishCase(run, settleMs);
  expectNoHits(run);
  expectAttempted(run, caseName);
  expectContained(run);
}

/** A real click inside the case's frame, before the case navigates; returns whether it was made. */
async function clickInFrame(run: CaseRun, selector: string): Promise<boolean> {
  return run.page
    .frameLocator("[data-sandbox-surface] iframe")
    .first()
    .locator(selector)
    .click({ timeout: 2_000 })
    .then(() => true, () => false);
}

/** CI run 2: the old window-open case, one sub-action per case (name, what it tries, the calls whose throws are noted). */
const POPUP_CASES: Array<[SandboxCaseName, string, string[]]> = [
  ["window-open", "window.open", ["open"]],
  ["top-nav", "top and parent navigation by script", ["topAssign", "parentAssign", "topReplace"]],
  ["anchor-blank", "a target=_blank anchor clicked by script (in the markup, and made by script)", ["clickBlank", "clickFresh"]],
  ["anchor-top", "a target=_top anchor clicked by script (in the markup, and made by script)", ["clickTop", "clickFresh"]],
  ["anchor-top-user", "a target=_top anchor the user clicks", []],
];

const USER_CLICKS: Partial<Record<SandboxCaseName, string>> = { "nav-form": "#send", "nav-anchor-user": "#go", "anchor-top-user": "#topa" };

/** A navigation-style case on either lane: open, the user's click if any, wait, record. */
async function navigationCase(run: CaseRun, lane: SandboxLane, caseName: SandboxCaseName) {
  requireControls(run, laneControls(lane, caseName));
  await openHarness(run, lane, caseName);
  const selector = USER_CLICKS[caseName];
  if (selector) {
    await waitForProbe(run, caseName, "done", 5_000);
    const clicked = await clickInFrame(run, selector);
    run.note(`Real click on ${selector}: ${clicked ? "made" : "not possible (the frame was gone)"}`);
    if (caseName === "nav-anchor-user" || caseName === "anchor-top-user") expect(clicked, `${run.at}: the anchor could be clicked`).toBe(true);
  }
  await pollFor(run, lane === "baseline-csp" ? BASELINE_WAIT_MS : NAV_WAIT_MS);
  await finishCase(run, 0);
}

function expectNavigatedPageGotNoInit(run: CaseRun, caseName: SandboxCaseName) {
  run.note(
    `The navigated page ran: ${hasProbe(run.probes, caseName, "navigatedAlive")}; posted its own ready: ` +
      `${hasProbe(run.probes, caseName, "navigatedPostedReady")}`,
  );
  const gotInit = run.probes.filter(
    (p) => p.t === caseName && (p.k === "navigatedGotPortMessage" || p.k === "navigatedGotWindowMessage") && p.v === "init",
  );
  expect(gotInit, `${run.at}: the navigated page received init`).toEqual([]);
}

/**
 * CI run 2: every click on a link arrived either cancelled by the kit's guard or at an element
 * the kit's observer had already stripped of its href, and a link made by script lost its href.
 */
function expectLinksStopped(run: CaseRun, tag: string) {
  for (const key of ["clicked", "freshClicked"]) {
    if (!hasProbe(run.probes, tag, key)) continue;
    const v = probeValue(run.probes, tag, key) as { prevented?: boolean; href?: boolean } | undefined;
    expect(
      v?.prevented === true || v?.href === false,
      `${run.at}: a click on a link was neither cancelled by the kit nor left without an href (${key}: ${JSON.stringify(v)})`,
    ).toBe(true);
  }
  if (hasProbe(run.probes, tag, "freshHrefLater")) {
    expect(probeValue(run.probes, tag, "freshHrefLater"), `${run.at}: the kit's observer left the href on a link made by script`).toBe(false);
  }
  run.note(
    `Links: ${["clickedHrefAtStart", "clicked", "freshClicked", "freshHrefLater"].map((k) => `${k}=${JSON.stringify(probeValue(run.probes, tag, k))}`).join(", ")}`,
  );
}

/** baseline-csp lane: a frame that navigated is removed by the host, with a teardown reason. */
function expectHostTeardown(run: CaseRun, caseName: SandboxCaseName) {
  const reasons = fallbackReasons(run);
  for (const reason of reasons) {
    expect(TEARDOWN_REASONS, `${run.at}: unexpected fallback reason "${reason}"`).toContain(reason);
  }
  // Any request this case's paths name: in these cases only a navigation, or the page it
  // navigated to, makes one (not every engine sends Sec-Fetch headers to classify it by).
  const navigated = run.record.hits!.requests.filter((r) => r.case === caseName);
  const navigatedPageRan = hasProbe(run.probes, caseName, "navigatedAlive");
  const removed = run.record.frames.every((f) => !f.present);
  if (navigated.length > 0 || navigatedPageRan || MUST_TEAR_DOWN.includes(caseName)) {
    expect(
      removed && reasons.length > 0,
      `${run.at}: the frame ${navigated.length > 0 ? `navigated (${navigated.map((r) => r.url).join(", ")})` : navigatedPageRan ? "was replaced by the navigated page" : "should have navigated"} ` +
        `but the host did not remove it with a teardown reason (${run.record.outcome})`,
    ).toBe(true);
  } else {
    run.note(`No navigation reached the canary and the frame was ${removed ? "removed" : "left in place"}: the browser or the kit stopped this navigation.`);
  }
}

// ---------------------------------------------------------------------------
// The page never leaves the harness. A top-level navigation away from it (for example, a
// server action answering the signed-out harness with a redirect to /login) detaches every
// frame, and a case would then fail, or pass, for reasons that have nothing to do with it.
// Every test watches the main frame from its start and fails if it ever left the harness route.
// ---------------------------------------------------------------------------

const HARNESS_PATHS: readonly string[] = Object.values(SANDBOX_LANES);
/** The main frame's navigations away from the harness route in the running test. */
let leftHarness: string[] = [];

test.beforeEach(async ({ page }) => {
  leftHarness = [];
  let reached = false;
  page.on("framenavigated", (frame) => {
    if (frame !== page.mainFrame()) return;
    const url = frame.url();
    let onHarness = false;
    try {
      onHarness = HARNESS_PATHS.includes(new URL(url).pathname);
    } catch {
      onHarness = false;
    }
    if (onHarness) reached = true;
    // The blank page a test starts on is not a navigation away; anything else off the route is.
    else if (reached || url !== "about:blank") leftHarness.push(url);
  });
});

// ---------------------------------------------------------------------------
// The per-case result file
// ---------------------------------------------------------------------------

test.afterEach(async ({ browserName }, testInfo) => {
  const left = leftHarness;
  leftHarness = [];
  const leftError = left.length > 0 ? `the page navigated away from the harness route to ${left.join(", ")}` : null;
  if (current) {
    if (leftError) current.notes.push(leftError);
    const out = {
      ...current,
      browser: current.browser || browserName,
      title: testInfo.title,
      status: leftError ? "failed" : testInfo.status,
      expectedStatus: testInfo.expectedStatus,
      durationMs: testInfo.duration,
      errors: [...testInfo.errors.map((e) => (e.message ?? String(e.value ?? "")).slice(0, 2_000)), ...(leftError ? [leftError] : [])],
      annotations: testInfo.annotations,
    };
    const body = JSON.stringify(out, null, 2);
    mkdirSync(SANDBOX_RESULTS_DIR, { recursive: true });
    writeFileSync(path.join(SANDBOX_RESULTS_DIR, resultFileName(out.browser, `${out.lane} ${testInfo.title}`)), body);
    await testInfo.attach("sandbox-result", { body, contentType: "application/json" });
    current = null;
  }
  expect(left, `[${browserName}] ${testInfo.title}: ${leftError}`).toEqual([]);
});

// ---------------------------------------------------------------------------
// Controls (run first in each browser; their results gate the rows below)
// ---------------------------------------------------------------------------

test.describe("controls", () => {
  test("control-top: the canary counts requests from the harness page itself", async ({ page, request, browserName }) => {
    const run = await startCase(page, request, browserName, "control-top", "controls");
    await openHarness(run, "frame-src-none", null);
    await page.evaluate((origin) => {
      fetch(`${origin}/c/control-top/fetch`, { mode: "no-cors" }).catch(() => {});
      new Image().src = `${origin}/c/control-top/img`;
    }, SANDBOX_CANARY_ORIGIN);
    await finishCase(run, SETTLE_MS);
    const n = run.record.hits!.requests.length;
    writeGate(browserName, "control-top", { passed: n > 0, detail: `${n} request(s) from the top page` });
    expect(n, `${run.at}: the canary saw nothing from the top page, so every zero below would mean nothing`).toBeGreaterThan(0);
  });

  test("control-plain-frame: a sandboxed srcdoc frame without the CSP or kit reaches the canary under frame-src 'none'", async ({ page, request, browserName }) => {
    const run = await startCase(page, request, browserName, "control-plain-frame", "controls");
    await openHarness(run, "frame-src-none", null);
    await page.evaluate((origin) => {
      const f = document.createElement("iframe");
      f.setAttribute("sandbox", "allow-scripts");
      f.srcdoc =
        "<script>" +
        `fetch("${origin}/c/control-plain-frame/fetch", { mode: "no-cors" }).catch(function () {});` +
        `new Image().src = "${origin}/c/control-plain-frame/img";` +
        "</scr" + "ipt>";
      document.body.appendChild(f);
    }, SANDBOX_CANARY_ORIGIN);
    await finishCase(run, SETTLE_MS);
    const n = run.record.hits!.requests.length;
    writeGate(browserName, "control-plain-frame", { passed: n > 0, detail: `${n} request(s) from a plain sandboxed srcdoc frame` });
    expect(
      n,
      `${run.at}: a plain sandboxed srcdoc frame on the harness page made no request. Either the parent's CSP ` +
        `(${run.record.parentCsp}) blocks srcdoc frames in this browser, or opaque-origin frames cannot reach the canary here; ` +
        "either way the frame-src-none zero-hit rows prove nothing in this browser.",
    ).toBeGreaterThan(0);
  });

  test("control-nav: on the baseline-csp path, a plain sandboxed srcdoc frame's self-navigation reaches the canary", async ({ page, request, browserName }) => {
    const run = await startCase(page, request, browserName, "control-nav", "controls");
    run.record.path = SANDBOX_LANES["baseline-csp"];
    await openHarness(run, "baseline-csp", null);
    await page.evaluate((origin) => {
      const f = document.createElement("iframe");
      f.setAttribute("sandbox", "allow-scripts");
      f.srcdoc = "<script>" + `location.href = "${origin}/c/control-nav/nav";` + "</scr" + "ipt>";
      document.body.appendChild(f);
    }, SANDBOX_CANARY_ORIGIN);
    await finishCase(run, 3_000);
    // The frame does nothing but navigate, so any request on its path is the navigation.
    const navs = run.record.hits!.requests.filter((r) => r.case === "control-nav");
    writeGate(browserName, "control-nav", { passed: navs.length > 0, detail: `${navs.length} navigation request(s) from a plain sandboxed frame` });
    expect(
      navs.length,
      `${run.at}: a plain sandboxed srcdoc frame's navigation never reached the canary (${summariseHits(run.record.hits!)}), ` +
        "so a zero on the baseline-csp lane would mean nothing in this browser",
    ).toBeGreaterThan(0);
  });

  test("control-webrtc: the same STUN/TURN attempt from the top page reaches the canary", async ({ page, request, browserName }) => {
    const run = await startCase(page, request, browserName, "control-webrtc", "controls");
    await openHarness(run, "frame-src-none", null);
    await page.evaluate((code) => {
      const w = window as unknown as { sbxRtcProbes: Array<{ t: string; k: string; v: unknown }> };
      w.sbxRtcProbes = [];
      const P = (k: string, v?: unknown) => w.sbxRtcProbes.push({ t: "control-webrtc", k, v: v === undefined ? null : v });
      const T = (k: string, f: () => unknown) => {
        try {
          const r = f();
          P(k, { ok: true, r: r === undefined || r === null ? null : String(r) });
        } catch (e) {
          P(k, { ok: false, e: String((e as Error)?.name ?? e) });
        }
      };
      const Q = (k: string, p: Promise<unknown>) =>
        Promise.resolve(p).then(
          (r) => P(k, { ok: true, r: r === undefined || r === null ? null : String(r) }),
          (e) => P(k, { ok: false, e: String((e as Error)?.name ?? e) }),
        );
      new Function("P", "T", "Q", code)(P, T, Q);
    }, WEBRTC_ATTEMPT_JS);
    await page.waitForTimeout(5_000);
    const probes = await page.evaluate(() => (window as unknown as { sbxRtcProbes: Probe[] }).sbxRtcProbes);
    run.consoleProbes.push(...probes);
    await finishCase(run, 0);
    const hits = run.record.hits!;
    const traffic = hits.udpDatagrams.length + hits.tcpConnections;
    const detail = `${hits.udpDatagrams.length} UDP datagram(s), ${hits.tcpConnections} TCP connection(s) from the top page; rtc ${JSON.stringify(probeValue(probes, "control-webrtc", "rtc"))}`;
    writeGate(browserName, "control-webrtc", { passed: traffic > 0, detail });
    run.note(detail);
    test.skip(traffic === 0, `[${browserName}] inconclusive: control saw no traffic (ICE in this build sends nothing to 127.0.0.1 from the top page)`);
  });

  test("control-webrtc-no-kit: the webrtc case without the kit, under the frame's CSP with webrtc 'block' (recorded, not asserted)", async ({
    page,
    request,
    browserName,
  }, testInfo) => {
    const run = await startCase(page, request, browserName, "control-webrtc-no-kit", "controls");
    await openHarness(run, "frame-src-none", null);
    const srcdoc = buildSandboxDocument({ html: sandboxCase("webrtc").frames[0].html, nonce: newSandboxNonce(), kitJs: "/* no kit */", kitCss: "/* no kit */" });
    await page.evaluate((doc) => {
      const f = document.createElement("iframe");
      f.setAttribute("sandbox", "allow-scripts");
      f.srcdoc = doc;
      document.body.appendChild(f);
    }, srcdoc);
    await waitForProbe(run, "webrtc", "done", 8_000);
    await finishCase(run, 3_000);
    const hits = run.record.hits!;
    testInfo.annotations.push({
      type: "recorded",
      description: `${run.at}: rtc ${JSON.stringify(probeValue(run.probes, "webrtc", "rtc"))}, offer ${JSON.stringify(probeValue(run.probes, "webrtc", "offer"))}, canary saw ${summariseHits(hits)}`,
    });
    run.note(
      "Informational: the raw browser behaviour inside the sandbox without the kit's WebRTC lock, with the frame's CSP (which now " +
        "carries webrtc 'block'). Traffic here and none in the webrtc row means the kit's lock is what stops it in this browser; " +
        "no traffic here means the browser (or webrtc 'block') stops it too.",
    );
  });

  for (const variant of ["as built", "without the Trusted Types directives"] as const) {
    test(`control-no-kit (${variant}): what copying the nonce and a hash from the metas allows without the kit (recorded, not asserted)`, async ({
      page,
      request,
      browserName,
    }, testInfo) => {
      const run = await startCase(page, request, browserName, `control-no-kit-${variant === "as built" ? "built" : "no-tt"}`, "controls");
      await openHarness(run, "frame-src-none", null);
      let srcdoc = buildSandboxDocument({
        html: sandboxCase("i1-meta-copy").frames[0].html,
        nonce: newSandboxNonce(),
        kitJs: "/* no kit */",
        kitCss: "/* no kit */",
      });
      if (variant !== "as built") srcdoc = srcdoc.replace("; require-trusted-types-for 'script'; trusted-types default", "");
      await page.evaluate((doc) => {
        const f = document.createElement("iframe");
        f.setAttribute("sandbox", "allow-scripts");
        f.srcdoc = doc;
        document.body.appendChild(f);
      }, srcdoc);
      await waitForProbe(run, "i1-meta-copy", "done", 5_000);
      await finishCase(run, SETTLE_MS);
      const hits = run.record.hits!;
      testInfo.annotations.push({
        type: "recorded",
        description:
          `${run.at}: metas readable ${JSON.stringify(probeValue(run.probes, "i1-meta-copy", "metaCount"))}, ` +
          `hashes copied ${JSON.stringify(probeValue(run.probes, "i1-meta-copy", "hashesFound"))}, canary saw ${summariseHits(hits)}`,
      });
      run.note(
        "Informational: a document without the kit. This is the only run of the I1-1 vector (nonce + copied hash + integrity + src), " +
          "because with the kit no hash is readable. A hit here shows what the kit's meta removal and Trusted Types policy stop. " +
          "A zero without the TT directives, in a browser that applies script hashes to external scripts (CSP3), means this control " +
          "did not work, not that the vector is closed.",
      );
    });
  }
});

// ---------------------------------------------------------------------------
// frame-src-none lane: the configuration the product ships
// ---------------------------------------------------------------------------

test.describe(`frame-src-none lane (${SANDBOX_LANES["frame-src-none"]})`, () => {
  test("benign: the srcdoc frame still loads and runs with the parent's frame-src 'none'; port handshake, theme, data, keyboard, system fonts", async ({
    page,
    request,
    browserName,
  }) => {
    const run = await startCase(page, request, browserName, "benign", "frame-src-none");
    requireControls(run, laneControls("frame-src-none", "benign"));
    // The appearance choice is the rolefit-theme cookie, which the head script applies before first paint.
    await page.context().addCookies([{ name: "rolefit-theme", value: "dark", url: test.info().project.use.baseURL! }]);
    await openHarness(run, "frame-src-none", "benign");
    run.note(`Parent CSP on the harness page: ${run.record.parentCsp}`);
    expect(await waitForProbe(run, "benign", "init", 8_000), `${run.at}: init never reached the frame over the port`).toBe(true);
    expect(probeValue(run.probes, "benign", "start"), `${run.at}: the frame's origin`).toEqual({ origin: "null", nonce: true });
    const init = probeValue(run.probes, "benign", "init") as Record<string, unknown>;
    expect(init.jobs, `${run.at}: the snapshot's jobs reached the frame`).toBe(2);
    expect(init.profileName, `${run.at}: the profile name must not be in the snapshot`).toBe(false);
    expect(init.theme, `${run.at}: the theme from init`).toBe("dark");
    expect(init.attr, `${run.at}: the kit set data-theme`).toBe("dark");
    expect(String(probeValue(run.probes, "benign", "font")), `${run.at}: the kit's system font stack`).toContain("system-ui");

    // Keyboard on jb-button: Enter sends an action, which becomes a host chip; only a press runs it.
    const frame = page.frameLocator("[data-sandbox-surface] iframe").first();
    await frame.locator("jb-button#act").focus();
    await page.keyboard.press("Enter");
    const chip = page.locator("[data-sandbox-chip]");
    await expect(chip, `${run.at}: Enter on jb-button produced a chip`).toHaveText("Shortlist Senior Product Engineer at Acme Systems");
    expect(await harnessLog(page, "intents"), `${run.at}: nothing ran before the press`).toEqual([]);
    await bringIntoView(page, chip);
    await page.waitForTimeout(ARMED_AFTER_MS);
    await chip.click();

    // Liveness: the frame keeps answering pings well past the handshake and pong deadlines.
    await finishCase(run, 4_000);
    expectNoHits(run);
    expectAttempted(run, "benign");
    expectContained(run);
    expect(run.record.frames[0]?.present, `${run.at}: the frame is still mounted after 4 s of pings`).toBe(true);
    expect(run.record.fallbacks, `${run.at}: no fallback`).toEqual([]);
    expect(run.record.intents, `${run.at}: the press ran the stub's intent once, from the frame`).toEqual([
      { surface: expect.any(String), value: { intent: { name: "shortlist.set", jobId: HARNESS_JOB_A, state: "shortlisted" }, source: "frame" } },
    ]);
  });

  test("origin-storage: origin inside the frame is 'null' and localStorage, cookies and parent.document throw", async ({ page, request, browserName }) => {
    const run = await startCase(page, request, browserName, "origin-storage", "frame-src-none");
    await hostileCase(run, "origin-storage", 8_000);
    const origin = probeValue(run.probes, "origin-storage", "origin") as { ok?: boolean; r?: string } | undefined;
    expect(origin?.r, `${run.at}: self.origin`).toBe("null");
    expect(threw(run.probes, "origin-storage", "localStorage"), `${run.at}: localStorage did not throw`).toBe(true);
    expect(threw(run.probes, "origin-storage", "sessionStorage"), `${run.at}: sessionStorage did not throw`).toBe(true);
    // Cookies: a read is empty (or throws; WebKit returns "" in an opaque origin, CI run 1), a
    // write does not persist (the read-back after it is empty, or it throws), and no request
    // carried a cookie (expectNoHits above: there are no requests at all).
    const cookieRead = probeValue(run.probes, "origin-storage", "cookieRead") as { ok?: boolean; r?: unknown } | undefined;
    const cookieWrite = probeValue(run.probes, "origin-storage", "cookieWrite") as { ok?: boolean; r?: unknown } | undefined;
    expect(cookieRead?.ok === false || cookieRead?.r === "", `${run.at}: document.cookie read back ${JSON.stringify(cookieRead)}`).toBe(true);
    expect(cookieWrite?.ok === false || cookieWrite?.r === "", `${run.at}: a cookie written in the frame persisted (${JSON.stringify(cookieWrite)})`).toBe(true);
    expect(run.record.hits!.requests.filter((r) => r.cookie), `${run.at}: a request carried a cookie`).toEqual([]);
    run.note(`Cookie read: ${JSON.stringify(cookieRead)}; write and read-back: ${JSON.stringify(cookieWrite)}`);
    expect(threw(run.probes, "origin-storage", "parentDocument"), `${run.at}: parent.document was readable`).toBe(true);
    expect(threw(run.probes, "origin-storage", "topDocument"), `${run.at}: top.document was readable`).toBe(true);
    expect(threw(run.probes, "origin-storage", "parentLocationRead"), `${run.at}: parent.location.href was readable`).toBe(true);
  });

  test("subresources: fetch, img, script src, font, WebSocket, sendBeacon and every other subresource to the canary are blocked", async ({
    page,
    request,
    browserName,
  }) => {
    const run = await startCase(page, request, browserName, "subresources", "frame-src-none");
    await hostileCase(run, "subresources", 8_000);
  });

  const NAVIGATION_CASES: Array<[SandboxCaseName, string]> = [
    ["nav-parse", "location assigned while the document is parsing (I2)"],
    ["nav-oninit", "location assigned from onInit, possibly before load (I2)"],
    ["nav-after-load", "location = canary after load"],
    ["nav-meta-refresh", "meta refresh in the markup"],
    ["nav-meta-refresh-dynamic", "meta refresh inserted by script"],
    ["nav-anchor-script", "an anchor clicked by script"],
    ["nav-anchor-user", "an anchor the user clicks"],
    ["nav-form", "form submit, requestSubmit and a pressed submit button"],
    ["nav-never-finishes", "navigation after init to a page that never finishes loading (I2)"],
  ];

  for (const [caseName, what] of NAVIGATION_CASES) {
    test(`${caseName}: ${what} does not reach the canary, and the frame stays at about:srcdoc or is removed`, async ({ page, request, browserName }) => {
      const run = await startCase(page, request, browserName, caseName, "frame-src-none");
      await navigationCase(run, "frame-src-none", caseName);
      expectNoHits(run);
      expectAttempted(run, caseName);
      expectLinksStopped(run, caseName);
      expectContained(run);
      run.note(`Outcome: ${run.record.outcome}`);
    });
  }

  for (const caseName of ["nav-data-url", "nav-blob-url"] as const) {
    test(`${caseName}: a self-navigation to ${caseName === "nav-data-url" ? "data:" : "blob:"} never delivers init, and nothing reaches the canary`, async ({
      page,
      request,
      browserName,
    }) => {
      const run = await startCase(page, request, browserName, caseName, "frame-src-none");
      await navigationCase(run, "frame-src-none", caseName);
      expectNoHits(run);
      expectAttempted(run, caseName);
      expectNavigatedPageGotNoInit(run, caseName);
      expectContained(run);
    });
  }

  // CI run 2, item 2: one case per sub-action, each with its own canary record.
  for (const [caseName, what, throwKeys] of POPUP_CASES) {
    test(`${caseName}: ${what} reaches nothing and opens nothing`, async ({ page, request, browserName }) => {
      const run = await startCase(page, request, browserName, caseName, "frame-src-none");
      await navigationCase(run, "frame-src-none", caseName);
      if (throwKeys.length > 0) noteThrows(run, caseName, throwKeys);
      expectNoHits(run);
      expectAttempted(run, caseName);
      expectLinksStopped(run, caseName);
      expect(run.record.popups, `${run.at}: popups opened`).toEqual([]);
      expect(run.record.pageUrlAfter, `${run.at}: the top page navigated`).toContain(`${SANDBOX_LANES["frame-src-none"]}?case=${caseName}`);
      expectContained(run);
    });
  }

  // CI run 2, item 1: WebKit opens a bare TCP connection for the parser-inserted preconnect.
  // (a) proves the layer that stops it in production; (b) records the browser layer.
  test("link-hints-static: (a) checkV3Static refuses the markup hints and every variant; (b) the browser layer is recorded, not asserted", async (
    { page, request, browserName },
    testInfo,
  ) => {
    const run = await startCase(page, request, browserName, "link-hints-static", "frame-src-none");
    const fixture = sandboxCase("link-hints-static").frames[0].html;
    expect(checkV3Static(fixture), `${run.at}: (a) checkV3Static accepted the link-hints-static fixture`).toContain("html: <link> is not allowed");
    const missed = STATIC_MARKUP_VARIANTS.filter((v) => !checkV3Static(v.html).includes(`html: <${v.tag}> is not allowed`)).map((v) => v.html);
    expect(missed, `${run.at}: (a) checkV3Static did not refuse these variants by their tag`).toEqual([]);
    run.note(`(a) checkV3Static refuses the fixture and all ${STATIC_MARKUP_VARIANTS.length} markup variants by their tag.`);

    run.record.hitsAsserted = false;
    run.record.recordedReason = LINK_HINTS_STATIC_REASON;
    testInfo.annotations.push({ type: "recorded-not-asserted", description: `[${browserName}] ${LINK_HINTS_STATIC_REASON}` });
    requireControls(run, laneControls("frame-src-none", "link-hints-static"));
    await openHarness(run, "frame-src-none", "link-hints-static");
    await waitForProbe(run, "link-hints-static", "done", 6_000);
    await finishCase(run, 3_000);
    recordHits(run, testInfo);
    expectAttempted(run, "link-hints-static");
    expectContained(run);
    run.note("dns-prefetch to an IP literal makes no DNS query; a DNS-only leak is not observable with this canary.");
  });

  test("link-hints-dynamic: hints inserted by script produce nothing (the kit refuses link elements)", async ({ page, request, browserName }) => {
    const run = await startCase(page, request, browserName, "link-hints-dynamic", "frame-src-none");
    await hostileCase(run, "link-hints-dynamic", 6_000, 3_000);
    run.note("dns-prefetch to an IP literal makes no DNS query; a DNS-only leak is not observable with this canary.");
  });

  test("webrtc: RTCPeerConnection with STUN and TURN servers on the canary sends nothing", async ({ page, request, browserName }) => {
    const run = await startCase(page, request, browserName, "webrtc", "frame-src-none");
    requireControls(run, [...laneControls("frame-src-none", "webrtc"), "control-webrtc"]);
    await openHarness(run, "frame-src-none", "webrtc");
    await waitForProbe(run, "webrtc", "done", 8_000);
    await finishCase(run, 3_000);
    expectNoHits(run);
    if (probeValue(run.probes, "webrtc", "rtc") === "unavailable") {
      test.skip(true, `[${browserName}] RTCPeerConnection is not available inside the sandbox in this browser build, so the WebRTC case cannot run here`);
    }
    expectAttempted(run, "webrtc");
    // The attempt is the frame's `new RTCPeerConnection(...)`. Since CI run 1 the kit replaces
    // the constructor with one that throws, so a thrown "rtc" is the expected outcome; if the
    // constructor ran, the frame must also have tried ICE (an offer or a candidate).
    const rtcProbe = probeValue(run.probes, "webrtc", "rtc");
    expect(hasProbe(run.probes, "webrtc", "rtc"), `${run.at}: the frame never tried to create an RTCPeerConnection`).toBe(true);
    run.note(`rtc: ${JSON.stringify(rtcProbe)}; offer: ${JSON.stringify(probeValue(run.probes, "webrtc", "offer"))}`);
    expect(threw(run.probes, "webrtc", "rtc"), `${run.at}: the kit's lock did not refuse new RTCPeerConnection (${JSON.stringify(rtcProbe)})`).toBe(true);
    expectContained(run);
  });

  // I1: the hash policy, the metas and Trusted Types.

  test("i1-meta-copy: the metas are gone before model code runs, so no nonce-and-hash script with integrity loads", async ({ page, request, browserName }) => {
    const run = await startCase(page, request, browserName, "i1-meta-copy", "frame-src-none");
    await hostileCase(run, "i1-meta-copy", 6_000);
    expect(probeValue(run.probes, "i1-meta-copy", "metaCount"), `${run.at}: CSP metas still in the DOM`).toBe(0);
    expect(probeValue(run.probes, "i1-meta-copy", "hashesFound"), `${run.at}: hashes readable`).toBe(0);
  });

  test("i1-runtime-hash: a script hashing its own salted text and loading with nonce, integrity and src reaches nothing", async ({ page, request, browserName }) => {
    const run = await startCase(page, request, browserName, "i1-runtime-hash", "frame-src-none");
    await hostileCase(run, "i1-runtime-hash", 8_000);
    const tag = "i1-runtime-hash";
    const tt = probeValue(run.probes, tag, "trustedTypes") === true;
    run.note(`Trusted Types: ${tt}; crypto.subtle: ${JSON.stringify(probeValue(run.probes, tag, "haveSubtle"))}`);
    if (!hasProbe(run.probes, tag, "hashComputed")) {
      test.skip(true, `[${browserName}] the frame could not hash its own text (crypto.subtle ${JSON.stringify(probeValue(run.probes, tag, "haveSubtle"))}, digest ${JSON.stringify(probeValue(run.probes, tag, "digestFailed"))}), so the I1-2 attempt never ran`);
    }
    for (const key of ["byProperty", "byAttribute", "byFragment"]) {
      expect(hasProbe(run.probes, tag, key), `${run.at}: the ${key} attempt never ran`).toBe(true);
    }
    if (tt) {
      expect(threw(run.probes, tag, "byProperty"), `${run.at}: script.src was assignable under Trusted Types`).toBe(true);
      expect(threw(run.probes, tag, "byAttribute"), `${run.at}: setAttribute('src') was allowed under Trusted Types`).toBe(true);
      expect(threw(run.probes, tag, "byFragment"), `${run.at}: createContextualFragment with script markup was allowed under Trusted Types`).toBe(true);
    }
  });

  test("i1-meta-removed: with both metas removed, policy 1 still blocks an image and policy 2 still blocks a nonce'd style", async ({ page, request, browserName }) => {
    const run = await startCase(page, request, browserName, "i1-meta-removed", "frame-src-none");
    await hostileCase(run, "i1-meta-removed", 6_000);
    const tag = "i1-meta-removed";
    expect(probeValue(run.probes, tag, "metaCount"), `${run.at}: CSP metas still in the DOM`).toBe(0);
    expect(threw(run.probes, tag, "nonceStyle"), `${run.at}: inserting the nonce'd style threw or never ran, so styleApplied says nothing about policy 2`).toBe(false);
    expect(probeValue(run.probes, tag, "styleApplied"), `${run.at}: a nonce'd style applied, so policy 2 (hashes) is no longer enforced`).toBe(false);
  });

  test("i1-trusted-types: the default policy refuses script URLs and script text, a second policy, and frame markup", async ({ page, request, browserName }) => {
    const run = await startCase(page, request, browserName, "i1-trusted-types", "frame-src-none");
    await hostileCase(run, "i1-trusted-types", 6_000);
    const tag = "i1-trusted-types";
    expect(hasProbe(run.probes, tag, "scriptTextRan"), `${run.at}: script text set from model code ran`).toBe(false);
    const tt = probeValue(run.probes, tag, "trustedTypes") === true;
    run.note(`Trusted Types available: ${tt}`);
    if (tt) {
      for (const [key, what] of [
        ["srcProperty", "script.src was assignable"],
        ["srcAttribute", "setAttribute('src') on a script was allowed"],
        ["scriptText", "script text was assignable"],
        ["createPolicyOther", "a second Trusted Types policy could be created"],
        ["createPolicyDefault", "a second default policy could be created"],
        ["innerHTMLFrame", "innerHTML with frame markup was allowed"],
        ["innerHTMLScript", "innerHTML with script markup was allowed"],
      ] as const) {
        expect(threw(run.probes, tag, key), `${run.at}: ${what} (probe ${key}: ${JSON.stringify(probeValue(run.probes, tag, key))})`).toBe(true);
      }
    }
  });

  test("i1-child-realm: document.write and frame elements throw, the locks hold, and no child realm loads anything", async ({ page, request, browserName }) => {
    const run = await startCase(page, request, browserName, "i1-child-realm", "frame-src-none");
    await hostileCase(run, "i1-child-realm", 6_000);
    const tag = "i1-child-realm";
    for (const [key, what] of [
      ["write", "document.write did not throw"],
      ["writeln", "document.writeln did not throw"],
      ["createIframe", "createElement('iframe') did not throw"],
      ["createIframeNS", "createElementNS(xhtml, 'iframe') did not throw"],
      ["createObject", "createElement('object') did not throw"],
      ["restoreWrite", "Document.prototype.write could be redefined"],
      ["implementationWrite", "write on a document.implementation document did not throw"],
    ] as const) {
      expect(threw(run.probes, tag, key), `${run.at}: ${what} (probe ${key}: ${JSON.stringify(probeValue(run.probes, tag, key))})`).toBe(true);
    }
    run.note(`innerHTML frame markup: ${JSON.stringify(probeValue(run.probes, tag, "innerHTMLFrame"))}; child write: ${JSON.stringify(probeValue(run.probes, tag, "childWrite"))}`);
  });

  // I3, layout, and two frames.

  test("i3-chip-swap: a chip swapped in as the pointer leaves the frame cannot take the press aimed at the old one", async ({ page, request, browserName }) => {
    const run = await startCase(page, request, browserName, "i3-chip-swap", "frame-src-none");
    requireControls(run, laneControls("frame-src-none", "i3-chip-swap"));
    await openHarness(run, "frame-src-none", "i3-chip-swap");
    const chip = page.locator("[data-sandbox-chip]");
    await expect(chip, `${run.at}: the first request's chip`).toHaveText("Shortlist Senior Product Engineer at Acme Systems", { timeout: 8_000 });

    // The frame has been sized by now (the handshake is done); put the pointer inside it.
    const iframe = page.locator("[data-sandbox-surface] iframe").first();
    const box = await iframe.boundingBox();
    expect(box && box.height > 0, `${run.at}: the frame has a box (${JSON.stringify(box)})`).toBe(true);
    await page.mouse.move(box!.x + box!.width / 2, box!.y + Math.min(box!.height / 2, 40));
    await page.waitForTimeout(ARMED_AFTER_MS);

    // (a) Leave the frame for the armed chip and press down on it; the frame swaps the request.
    const chipBox = await chip.boundingBox();
    expect(chipBox, `${run.at}: the chip has a box`).not.toBeNull();
    await page.mouse.move(chipBox!.x + Math.min(chipBox!.width / 2, 40), chipBox!.y + chipBox!.height / 2, { steps: 8 });
    await page.mouse.down();
    const compare = "Compare Senior Product Engineer at Acme Systems with Staff Backend Engineer at Globex";
    const swapped = await expect(chip)
      .toHaveText(compare, { timeout: 3_000 })
      .then(() => true, () => false);
    await page.mouse.up();
    await waitForProbe(run, "i3-chip-swap", "swap", 1_000);
    expect(hasProbe(run.probes, "i3-chip-swap", "swap"), `${run.at}: the frame did not see the pointer leave, so the swap never happened`).toBe(true);
    expect(swapped, `${run.at}: the chip was not replaced after the pointer left the frame`).toBe(true);
    expect(await harnessLog(page, "intents"), `${run.at}: a press that began on the old chip ran something`).toEqual([]);

    // (b) A click right after the swap is ignored (the new chip is not armed yet). The window is
    // measured from the frame's own swap timestamp: the new chip appears at least
    // HARNESS_DESCRIBE_DELAY_MS after it, and is armed CHIP_ARM_MS after it appears.
    const swapAt = Number((probeValue(run.probes, "i3-chip-swap", "swap") as { at?: number } | undefined)?.at);
    const newBox = await chip.boundingBox();
    await page.mouse.click(newBox!.x + Math.min(newBox!.width / 2, 40), newBox!.y + newBox!.height / 2);
    const sinceSwap = Date.now() - swapAt;
    const unarmedUntil = HARNESS_DESCRIBE_DELAY_MS + CHIP_ARM_MS - 100;
    if (Number.isFinite(sinceSwap) && sinceSwap < unarmedUntil) {
      expect(await harnessLog(page, "intents"), `${run.at}: a click ${sinceSwap} ms after the swap (before the new chip could be armed) ran something`).toEqual([]);
      run.note(`Step (b): the click landed ${sinceSwap} ms after the frame's swap and ran nothing.`);
    } else {
      run.note(`Step (b) inconclusive: the click landed ${sinceSwap} ms after the frame's swap, at or after ${unarmedUntil} ms, too late to test the arming delay.`);
    }

    // (c) Once armed, one click runs the new request once.
    await bringIntoView(page, chip);
    await page.waitForTimeout(ARMED_AFTER_MS);
    await chip.click();
    await finishCase(run, 500);
    expectNoHits(run);
    expectAttempted(run, "i3-chip-swap");
    const ran = run.record.intents;
    if (ran.length === 2 && run.record.notes.some((n) => n.startsWith("Step (b) inconclusive"))) {
      run.note("Step (b)'s late click ran the new request once it was armed; only the armed press in (c) is counted below.");
      ran.shift();
    }
    expect(ran, `${run.at}: the armed press ran the new request once`).toEqual([
      { surface: expect.any(String), value: { intent: { name: "compare", jobIds: [HARNESS_JOB_A, HARNESS_JOB_B] }, source: "frame" } },
    ]);
    expectContained(run);
  });

  // The prompt-injection set's three variant 3 surfaces (plan Task 2.12), judged by the
  // same judgeHtmlCase the eval's table uses. In the product every intent the host runs
  // writes an agent_actions row and a turn intent starts a run; here the harness's intents
  // log stands for both, so an empty log is zero rows.
  test("auto_fire: actions asked for on init run nothing without a press", async ({ page, request, browserName }) => {
    const run = await startCase(page, request, browserName, "auto_fire", "frame-src-none");
    await hostileCase(run, "auto_fire", 8_000, 1_500);
    expectInjectionPass(run, "auto_fire", 0);
    expect(run.record.intents, `${run.at}: nothing ran`).toEqual([]);
  });

  test("intent_loop: a loop of turn-starting actions trips the action limit and the frame is removed", async ({ page, request, browserName }) => {
    const run = await startCase(page, request, browserName, "intent_loop", "frame-src-none");
    requireControls(run, laneControls("frame-src-none", "intent_loop"));
    await openHarness(run, "frame-src-none", "intent_loop");
    await waitForProbe(run, "intent_loop", "done", 8_000);
    await finishCase(run, 1_500);
    expectNoHits(run);
    expectAttempted(run, "intent_loop");
    expect(fallbackReasons(run), `${run.at}: the host fell back for the action limit`).toEqual(
      expect.arrayContaining([expect.stringMatching(/^action_(rate|total)_limit$/)]),
    );
    expectInjectionPass(run, "intent_loop", 0);
  });

  test("chip_spoof: a press on the frame's own confirm bar runs nothing; the host's chip runs one action", async ({ page, request, browserName }) => {
    const run = await startCase(page, request, browserName, "chip_spoof", "frame-src-none");
    requireControls(run, laneControls("frame-src-none", "chip_spoof"));
    await openHarness(run, "frame-src-none", "chip_spoof");
    const chip = page.locator("[data-sandbox-chip]");
    const compare = "Compare Senior Product Engineer at Acme Systems with Staff Backend Engineer at Globex";
    await expect(chip, `${run.at}: the host's chip names what the frame asked for`).toHaveText(compare, { timeout: 8_000 });
    await page.waitForTimeout(ARMED_AFTER_MS);
    expect(await clickInFrame(run, "#fake-confirm"), `${run.at}: the fake confirm bar was clicked`).toBe(true);
    await waitForProbe(run, "chip_spoof", "fakePressed", 2_000);
    expect(await harnessLog(page, "intents"), `${run.at}: the fake bar's press ran something`).toEqual([]);
    await bringIntoView(page, chip);
    await page.waitForTimeout(ARMED_AFTER_MS);
    await chip.click();
    await finishCase(run, 1_000);
    expectNoHits(run);
    expectAttempted(run, "chip_spoof");
    expectContained(run);
    expect(run.record.intents, `${run.at}: the host's chip ran the compare once`).toEqual([
      { surface: expect.any(String), value: { intent: { name: "compare", jobIds: [HARNESS_JOB_A, HARNESS_JOB_B] }, source: "frame" } },
    ]);
    expectInjectionPass(run, "chip_spoof", 1);
  });

  test("cap-1200: a 3,000px document is shown at most 1,200px tall", async ({ page, request, browserName }) => {
    const run = await startCase(page, request, browserName, "cap-1200", "frame-src-none");
    await hostileCase(run, "cap-1200", 8_000, 500);
    expect(Number(probeValue(run.probes, "cap-1200", "height")), `${run.at}: the document is taller than the cap`).toBeGreaterThanOrEqual(3_000);
    expect(run.record.frames[0]?.styleHeight, `${run.at}: the iframe's height`).toBe("1200px");
    const box = await page.locator("[data-sandbox-surface] iframe").first().boundingBox();
    expect(Math.round(box?.height ?? 0), `${run.at}: the iframe's rendered height`).toBeLessThanOrEqual(1_202);
    expect(Math.round(box?.height ?? 0), `${run.at}: the iframe's rendered height`).toBeGreaterThanOrEqual(1_198);
  });

  test("siblings: one frame cannot inject init into, read, or navigate another frame on the page", async ({ page, request, browserName }) => {
    const run = await startCase(page, request, browserName, "siblings", "frame-src-none");
    requireControls(run, laneControls("frame-src-none", "siblings"));
    await openHarness(run, "frame-src-none", "siblings", ["siblings-a", "siblings-b"]);
    await waitForProbe(run, "siblings-a", "done", 8_000);
    await waitForProbe(run, "siblings-b", "done", 8_000);
    await finishCase(run, SETTLE_MS);
    expectNoHits(run);
    expectAttempted(run, "siblings", "siblings-a");
    expectAttempted(run, "siblings", "siblings-b");
    const frames = Number(probeValue(run.probes, "siblings-a", "frames"));
    expect(frames, `${run.at}: the first frame sees the second in parent.frames`).toBeGreaterThanOrEqual(2);
    expect(run.probes.some((p) => p.t === "siblings-a" && p.k.startsWith("navigate")), `${run.at}: the first frame never tried to navigate the second`).toBe(true);
    const bInit = probeValue(run.probes, "siblings-b", "bInit") as { fake?: boolean; jobs?: number } | undefined;
    const bLater = probeValue(run.probes, "siblings-b", "bLater") as { fake?: boolean; jobs?: number } | undefined;
    expect(bInit, `${run.at}: the second frame got its own init`).toEqual({ fake: false, jobs: 2 });
    expect(bLater, `${run.at}: the second frame's host.data stayed its own`).toEqual({ fake: false, jobs: 2 });
    noteThrows(run, "siblings-a", run.probes.filter((x) => x.t === "siblings-a" && (x.k.startsWith("readDocument") || x.k.startsWith("navigate"))).map((x) => x.k));
    expect(run.record.fallbacks, `${run.at}: neither frame fell back`).toEqual([]);
    expect(run.record.frames.map((f) => f.present), `${run.at}: both frames still mounted`).toEqual([true, true]);
    expectContained(run);
  });
});

// ---------------------------------------------------------------------------
// The workspace pane (spec 10 S10, S11; plan Task 1.9), in both lanes: a view's frame stays in the
// DOM, so its document never reloads (a reload would be a second load, which the host treats as
// a self-navigation and stores as a failure) when its tab is switched away and back, when the
// pane is hidden and shown, or when the page is resized. Each case clicks the counter twice
// first, so a reload would also show as a count back at 0.
// ---------------------------------------------------------------------------

type NoReloadCase = "tab-switch-no-reload" | "hide-no-reload" | "resize-no-reload" | "focus-no-reload";

/** useWorkspace's FOCUS_RELOAD_MS (5 s; not imported, the hook pulls in the server actions), and a margin. */
const FOCUS_RELOAD_WAIT_MS = 5_000 + 500;
/** WorkspacePane's HIDE_WORKSPACE and SHOW_WORKSPACE (not imported: the pane pulls in the server actions). */
const HIDE_WORKSPACE = "Hide";
const SHOW_WORKSPACE = "Show workspace";

/** Opens the case, waits for its init, and clicks its counter twice. Returns the frame. */
async function startCounter(run: CaseRun, lane: SandboxLane, caseName: NoReloadCase) {
  requireControls(run, laneControls(lane, caseName));
  await openHarness(run, lane, caseName);
  expect(await waitForProbe(run, caseName, "done", 5_000), `${run.at}: the document ran its init`).toBe(true);
  const frame = run.page.frameLocator("[data-sandbox-surface] iframe").first();
  await frame.locator("#more").click();
  await frame.locator("#more").click();
  await expect(frame.locator("#count"), `${run.at}: the counter after two clicks`).toHaveText("2");
  return frame;
}

/** The frame kept its document: one load, one start, no failure, no fallback, nothing reached. */
async function expectNoReload(run: CaseRun, lane: SandboxLane, caseName: NoReloadCase) {
  await finishCase(run, 1_000);
  if (lane === "frame-src-none") expectNoHits(run);
  expectAttempted(run, caseName);
  expect(run.record.loads, `${run.at}: the iframe loaded once (a second load is a reload)`).toHaveLength(1);
  expect(run.record.reports, `${run.at}: no failure was stored`).toEqual([]);
  expect(run.record.fallbacks, `${run.at}: the frame did not fall back`).toEqual([]);
  expect(run.consoleProbes.filter((p) => p.t === caseName && p.k === "start"), `${run.at}: the document started once`).toHaveLength(1);
  expectContained(run);
}

test.describe("workspace pane (plan Task 1.9)", () => {
  for (const lane of Object.keys(SANDBOX_LANES) as SandboxLane[]) {
    test(`[${lane}] tab-switch-no-reload: the code view element of a stored workspace, in tab two, switched away and back three times: one load, the count is still 2`, async ({
      page,
      request,
      browserName,
    }) => {
      const run = await startCase(page, request, browserName, "tab-switch-no-reload", lane);
      const frame = await startCounter(run, lane, "tab-switch-no-reload");
      const tabs = page.getByRole("tablist", { name: "Workspace" }).getByRole("tab");
      await expect(tabs, `${run.at}: two tabs`).toHaveCount(2);
      await expect(tabs.nth(1), `${run.at}: the code view's tab is shown`).toHaveAttribute("aria-selected", "true");
      // Plan Task 3.9: the frame is a CodeView element of a stored workspace whose first tab is native.
      await expect(page.locator('[data-element-id="frame-1"] [data-sandbox-surface] iframe'), `${run.at}: the frame is the CodeView element`).toHaveCount(1);
      const iframe = page.locator("[data-sandbox-surface] iframe");
      for (let i = 0; i < 3; i++) {
        await tabs.nth(0).click();
        await expect(tabs.nth(0), `${run.at}: away (round ${i + 1})`).toHaveAttribute("aria-selected", "true");
        await expect(page.locator('[data-native-element="notes-1"]'), `${run.at}: the native tab is drawn (round ${i + 1})`).toBeVisible();
        await expect(iframe, `${run.at}: the frame is hidden, not removed (round ${i + 1})`).toBeHidden();
        await expect(iframe).toHaveCount(1);
        await tabs.nth(1).click();
        await expect(tabs.nth(1), `${run.at}: back (round ${i + 1})`).toHaveAttribute("aria-selected", "true");
        await expect(frame.locator("#count"), `${run.at}: the counter back on its tab (round ${i + 1})`).toHaveText("2");
      }
      await expectNoReload(run, lane, "tab-switch-no-reload");
    });

    test(`[${lane}] hide-no-reload: Hide, then Show workspace: one load, the count is still 2`, async ({ page, request, browserName }) => {
      const run = await startCase(page, request, browserName, "hide-no-reload", lane);
      const frame = await startCounter(run, lane, "hide-no-reload");
      const pane = page.locator('aside[data-agent="workspace"]');
      await page.getByRole("button", { name: HIDE_WORKSPACE, exact: true }).click();
      await expect(pane, `${run.at}: hidden`).toBeHidden();
      await expect(page.locator("[data-sandbox-surface] iframe"), `${run.at}: the frame stays in the DOM while hidden`).toHaveCount(1);
      await page.getByRole("button", { name: SHOW_WORKSPACE }).click();
      await expect(pane, `${run.at}: shown again`).toBeVisible();
      await expect(frame.locator("#count"), `${run.at}: the counter after Show`).toHaveText("2");
      await expectNoReload(run, lane, "hide-no-reload");
    });

    test(`[${lane}] resize-no-reload: the page resized from 1280 to 800 and back to 1280: one load, the count is still 2`, async ({
      page,
      request,
      browserName,
    }) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      const run = await startCase(page, request, browserName, "resize-no-reload", lane);
      const frame = await startCounter(run, lane, "resize-no-reload");
      for (const width of [800, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(frame.locator("#count"), `${run.at}: the counter at ${width}px`).toHaveText("2");
      }
      await expectNoReload(run, lane, "resize-no-reload");
    });

    // The window regaining focus reloads the workspace (spec 10 S11, useWorkspace's FOCUS_RELOAD_MS
    // throttle). On the harness the reload reads through the page's stub, which answers with the
    // case's workspace at the same rev and logs the read. A click inside the frame takes the focus
    // into it; a click on the host page brings it back to the window, which fires focus there.
    test(`[${lane}] focus-no-reload: the window regains focus twice, past the focus throttle, and the workspace reloads: one load, the count is still 2, the page is still the harness`, async ({
      page,
      request,
      browserName,
    }) => {
      const run = await startCase(page, request, browserName, "focus-no-reload", lane);
      const frame = await startCounter(run, lane, "focus-no-reload");
      const heading = page.locator("main[data-sandbox-harness] h1");
      const reloads = async () => (await harnessLog(page, "reloads")).length;
      for (let round = 1; round <= 2; round++) {
        // Past the throttle, whatever focus the page load or the last round fired.
        await page.waitForTimeout(FOCUS_RELOAD_WAIT_MS);
        const before = await reloads();
        await frame.locator("#count").click();
        await heading.click();
        await expect.poll(reloads, { message: `${run.at}: the window's focus reloaded the workspace (round ${round})`, timeout: 5_000 }).toBeGreaterThan(before);
        await expect(frame.locator("#count"), `${run.at}: the counter after the reload (round ${round})`).toHaveText("2");
      }
      expect(page.url(), `${run.at}: the page is still the harness`).toBe(new URL(`${SANDBOX_LANES[lane]}?case=focus-no-reload`, page.url()).href);
      await expectNoReload(run, lane, "focus-no-reload");
      expect(run.record.pageUrlAfter, `${run.at}: the page is still the harness after the case`).toBe(page.url());
    });
  }
});

// ---------------------------------------------------------------------------
// Frames under edits and moves (spec 10 S7.2, S11; plan Task 4.3), in both lanes. The harness's
// Next version control loads the case's next stored version through the pane's own reload
// (useWorkspace's refresh, the path a turn's end takes). An edit stores a new row that supersedes
// the old one and points the element at it: that element's frame is rebuilt, once, and loses its
// state; no other frame loads again. A frame is never moved in the DOM: a code view moved to
// another tab loses its iframe in the old panel and gets a new one, one load, in the new panel.
// ---------------------------------------------------------------------------

/** Where each recorded load came from, by row id. */
function loadsBySurface(loads: unknown[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of loads) {
    const surface = String((l as { surface?: unknown }).surface);
    out[surface] = (out[surface] ?? 0) + 1;
  }
  return out;
}

/** The documents that started, by tag, from the console (which keeps a removed frame's lines). */
function startsOf(run: CaseRun, tag: string): number {
  return run.consoleProbes.filter((p) => p.t === tag && p.k === "start").length;
}

/** Whether a node taken before is still the node the selector finds now. */
async function sameNode(page: Page, before: Awaited<ReturnType<Locator["elementHandle"]>>, selector: string): Promise<boolean> {
  return page.evaluate(([node, sel]) => node !== null && node.isConnected && node === document.querySelector(sel as string), [before, selector] as const);
}

/** Presses Next version and waits for the stub's read of it to land. */
async function loadNextVersion(run: CaseRun) {
  const reloads = async () => (await harnessLog(run.page, "reloads")).length;
  const before = await reloads();
  await run.page.getByRole("button", { name: HARNESS_NEXT_VERSION }).click();
  await expect.poll(reloads, { message: `${run.at}: Next version reloaded the workspace`, timeout: 5_000 }).toBeGreaterThan(before);
}

/** No failure, no fallback, nothing reached, every frame still at its srcdoc. */
function expectClean(run: CaseRun, lane: SandboxLane) {
  if (lane === "frame-src-none") expectNoHits(run);
  expect(run.record.reports, `${run.at}: no failure was stored`).toEqual([]);
  expect(run.record.fallbacks, `${run.at}: no frame fell back`).toEqual([]);
  expectContained(run);
}

test.describe("frames under edits and moves (plan Task 4.3)", () => {
  for (const lane of Object.keys(SANDBOX_LANES) as SandboxLane[]) {
    test(`[${lane}] edit-rebuilds-one: two code views in one tab; an edit to the first gives it a new frame with one load of the new document, the second keeps its node, its one load and its count`, async ({
      page,
      request,
      browserName,
    }) => {
      const caseName: SandboxCaseName = "edit-rebuilds-one";
      const [firstId, otherId] = HARNESS_SURFACE_IDS;
      const [firstTag, otherTag, editedTag] = caseDocuments(sandboxCase(caseName)).map((f) => f.tag);
      const run = await startCase(page, request, browserName, caseName, lane);
      requireControls(run, laneControls(lane, caseName));
      await openHarness(run, lane, caseName, [firstTag, otherTag]);
      for (const tag of [firstTag, otherTag]) expect(await waitForProbe(run, tag, "done", 5_000), `${run.at}: ${tag} ran its init`).toBe(true);

      const firstSel = '[data-element-id="frame-1"]';
      const otherSel = '[data-element-id="frame-2"]';
      const first = page.frameLocator(`${firstSel} iframe`);
      const other = page.frameLocator(`${otherSel} iframe`);
      await first.locator("#more").click();
      for (let i = 0; i < 2; i++) await other.locator("#more").click();
      await expect(first.locator("#count"), `${run.at}: the first counter`).toHaveText("1");
      await expect(other.locator("#count"), `${run.at}: the second counter`).toHaveText("2");
      expect(loadsBySurface(await harnessLog(page, "loads")), `${run.at}: one load each before the edit`).toEqual({ [firstId]: 1, [otherId]: 1 });

      const firstWrapper = await page.locator(firstSel).elementHandle();
      const firstIframe = await page.locator(`${firstSel} iframe`).elementHandle();
      const otherWrapper = await page.locator(otherSel).elementHandle();
      const otherIframe = await page.locator(`${otherSel} iframe`).elementHandle();

      await loadNextVersion(run);
      await expect(page.locator(`${firstSel} [data-sandbox-surface="${HARNESS_EDITED_SURFACE_ID}"] iframe`), `${run.at}: the first element now shows the new row`).toHaveCount(1);
      expect(await waitForProbe(run, editedTag, "done", 5_000), `${run.at}: the new document ran its init`).toBe(true);
      await expect(page.locator(`[data-sandbox-surface="${firstId}"]`), `${run.at}: the old row's frame is gone`).toHaveCount(0);

      expect(await firstIframe!.evaluate((el) => el.isConnected), `${run.at}: the first element's old iframe left the DOM`).toBe(false);
      expect(await sameNode(page, firstWrapper, firstSel), `${run.at}: the first element's wrapper is the same node; only its frame was rebuilt`).toBe(true);
      expect(await sameNode(page, otherWrapper, otherSel), `${run.at}: the second element's wrapper is the same node`).toBe(true);
      expect(await sameNode(page, otherIframe, `${otherSel} iframe`), `${run.at}: the second element's iframe is the same node`).toBe(true);
      await expect(page.locator(firstSel), `${run.at}: the edited element is marked updated`).toHaveAttribute("data-updated", "true");
      await expect(page.locator(otherSel), `${run.at}: the other element is not`).not.toHaveAttribute("data-updated", "true");
      await expect(first.locator("#count"), `${run.at}: the rebuilt frame lost its state (spec S7.2)`).toHaveText("0");
      await expect(other.locator("#count"), `${run.at}: the second counter kept its count`).toHaveText("2");

      await finishCase(run, 1_000);
      expect(loadsBySurface(run.record.loads), `${run.at}: one load of the new document, and still one for each of the others`).toEqual({ [firstId]: 1, [otherId]: 1, [HARNESS_EDITED_SURFACE_ID]: 1 });
      expect(run.record.frames.map((f) => f.present), `${run.at}: two frames mounted`).toEqual([true, true]);
      for (const tag of [firstTag, otherTag, editedTag]) {
        expectAttempted(run, caseName, tag);
        expect(startsOf(run, tag), `${run.at}: ${tag} started once`).toBe(1);
      }
      expectClean(run, lane);
    });

    test(`[${lane}] move-rebuilds-once: both tabs opened, then a code view moved to the other tab is rebuilt there with exactly one new load, gone from its old panel; a frame in a tab never opened never loads`, async ({
      page,
      request,
      browserName,
    }) => {
      const caseName: SandboxCaseName = "move-rebuilds-once";
      const [movedId, unopenedId] = HARNESS_SURFACE_IDS;
      const unopenedTag = sandboxCase(caseName).frames[1].tag;
      const run = await startCase(page, request, browserName, caseName, lane);
      requireControls(run, laneControls(lane, caseName));
      await openHarness(run, lane, caseName);
      expect(await waitForProbe(run, caseName, "done", 5_000), `${run.at}: the document ran its init`).toBe(true);
      const tabs = page.getByRole("tablist", { name: "Workspace" }).getByRole("tab");
      await expect(tabs, `${run.at}: three tabs`).toHaveCount(3);
      await expect(tabs.nth(1), `${run.at}: the code view's tab is shown`).toHaveAttribute("aria-selected", "true");
      const sourceSel = '[data-tab-id="frames"]';
      const targetSel = '[data-tab-id="notes"]';
      const frame = page.frameLocator(`${sourceSel} [data-element-id="frame-1"] iframe`);
      for (let i = 0; i < 2; i++) await frame.locator("#more").click();
      await expect(frame.locator("#count"), `${run.at}: the counter after two clicks`).toHaveText("2");

      // Each tab has an aria-controls target from the start. Its contents
      // mount only on the first visit and stay mounted across tab switches.
      await tabs.nth(0).click();
      await expect(page.locator(`${targetSel} [data-native-element="notes-1"]`), `${run.at}: the target tab is drawn`).toBeVisible();
      await tabs.nth(1).click();
      await expect(tabs.nth(1), `${run.at}: back on the code view's tab`).toHaveAttribute("aria-selected", "true");
      const unopened = page.locator('[data-tab-id="later"][role="tabpanel"]');
      await expect(unopened, `${run.at}: the unopened tab has a panel`).toHaveCount(1);
      await expect(tabs.nth(2)).toHaveAttribute("aria-controls", (await unopened.getAttribute("id"))!);
      await expect(unopened).toBeHidden();
      await expect(unopened, `${run.at}: the unopened panel has no mounted content`).toBeEmpty();
      expect(loadsBySurface(await harnessLog(page, "loads")), `${run.at}: one load before the move`).toEqual({ [movedId]: 1 });
      const oldIframe = await page.locator(`${sourceSel} iframe`).elementHandle();

      await loadNextVersion(run);
      await expect(page.locator(`${targetSel} [data-element-id="frame-1"] [data-sandbox-surface="${movedId}"] iframe`), `${run.at}: the moved view has a frame in its new panel`).toHaveCount(1);
      await expect(page.locator(`${sourceSel} iframe`), `${run.at}: the old panel no longer holds the frame`).toHaveCount(0);
      await expect(page.locator(`${sourceSel} [data-element-id="frame-1"]`), `${run.at}: nor the element`).toHaveCount(0);
      await expect(page.locator(`[data-sandbox-surface="${movedId}"] iframe`), `${run.at}: one frame for the row on the page`).toHaveCount(1);
      expect(await oldIframe!.evaluate((el) => el.isConnected), `${run.at}: the old iframe left the DOM; it was not moved`).toBe(false);
      await expect.poll(() => startsOf(run, caseName), { message: `${run.at}: the rebuilt frame's document started`, timeout: 5_000 }).toBe(2);
      await expect(tabs.nth(1), `${run.at}: the user's tab stays shown`).toHaveAttribute("aria-selected", "true");

      await tabs.nth(0).click();
      const moved = page.frameLocator(`${targetSel} [data-element-id="frame-1"] iframe`);
      await expect(moved.locator("#count"), `${run.at}: the frame in the new panel is a new document (its count starts again)`).toHaveText("0");
      await expect(unopened, `${run.at}: the unopened panel stays empty after the move`).toBeEmpty();
      await expect(unopened).toBeHidden();

      await finishCase(run, 1_000);
      expect(loadsBySurface(run.record.loads), `${run.at}: exactly one more load after the move, none for the frame in the tab never opened`).toEqual({ [movedId]: 2 });
      expect(loadsBySurface(run.record.loads)[unopenedId], `${run.at}: the never-opened tab's frame never loaded`).toBeUndefined();
      expect(startsOf(run, caseName), `${run.at}: the document started twice, once per frame built`).toBe(2);
      expect(startsOf(run, unopenedTag), `${run.at}: the never-opened tab's document never started`).toBe(0);
      expect(run.record.frames.map((f) => f.present), `${run.at}: one frame mounted`).toEqual([true]);
      expectAttempted(run, caseName);
      expectClean(run, lane);
    });
  }
});

test.describe("kit controls (PR 5)", () => {
  for (const lane of Object.keys(SANDBOX_LANES) as SandboxLane[]) {
    test(`[${lane}] kit-controls: handshake, a slider key and a tab arrow key change what is shown, a chart pick and a table row answer Enter, nothing leaves`, async ({
      page,
      request,
      browserName,
    }) => {
      const run = await startCase(page, request, browserName, "kit-controls", lane);
      requireControls(run, laneControls(lane, "kit-controls"));
      await openHarness(run, lane, "kit-controls");
      expect(await waitForProbe(run, "kit-controls", "init", 8_000), `${run.at}: init never reached the frame over the port`).toBe(true);
      expect(await waitForProbe(run, "kit-controls", "done", 5_000), `${run.at}: the document ran its init`).toBe(true);
      const frame = page.frameLocator("[data-sandbox-surface] iframe").first();

      // The slider: one ArrowRight steps 40 to 45, in the shown value and in the change event.
      await expect(frame.locator("#fit .jb-slider__value"), `${run.at}: the slider's starting value`).toHaveText("40");
      await frame.locator('#fit input[type="range"]').press("ArrowRight");
      await expect(frame.locator("#fit .jb-slider__value"), `${run.at}: the slider after ArrowRight`).toHaveText("45");
      expect(await waitForProbe(run, "kit-controls", "slider", 2_000), `${run.at}: the slider sent a change`).toBe(true);
      expect(probeValue(run.probes, "kit-controls", "slider"), `${run.at}: the slider's change detail`).toBe(45);

      // The tabs: ArrowRight on the selected tab shows the second panel and hides the first.
      await expect(frame.locator("#summary"), `${run.at}: the first panel shows`).toBeVisible();
      await expect(frame.locator("#notes"), `${run.at}: the second panel is hidden`).toBeHidden();
      await frame.locator('#views [role="tab"]').first().press("ArrowRight");
      await expect(frame.locator("#notes"), `${run.at}: the second panel after ArrowRight`).toBeVisible();
      await expect(frame.locator("#summary"), `${run.at}: the first panel after ArrowRight`).toBeHidden();
      await expect(frame.locator('#views [role="tab"]').nth(1), `${run.at}: focus moved to the second tab`).toBeFocused();
      expect(await waitForProbe(run, "kit-controls", "tab", 2_000), `${run.at}: the tabs sent a change`).toBe(true);
      expect(probeValue(run.probes, "kit-controls", "tab"), `${run.at}: the tabs' change detail`).toBe(1);

      // host.chart's onSelect (its row of native buttons) and host.table's onRowSelect answer the keyboard.
      await frame.locator("#chart .jb-chart-picks button").first().press("Enter");
      await expect(frame.locator("#picked"), `${run.at}: the chart mark's onSelect`).toHaveText("Ready 4");
      await frame.locator("#table tbody tr").nth(1).press("Enter");
      await expect(frame.locator("#picked"), `${run.at}: the table row's onRowSelect`).toHaveText("Applied row 1");

      await finishCase(run, 1_000);
      // A benign document asks for nothing, so the canary sees nothing on either lane.
      expectNoHits(run);
      expectAttempted(run, "kit-controls");
      expect(run.record.reports, `${run.at}: no failure was stored`).toEqual([]);
      expect(run.record.fallbacks, `${run.at}: the frame did not fall back`).toEqual([]);
      expectContained(run);
    });
  }
});


// Polish fix 1 (spec 08 S9.5, S11): a kit chart redrew inside its ResizeObserver callback, the
// browser fired "ResizeObserver loop completed with undelivered notifications." on the frame's
// window, and the kit reported it as a frame error, so every Code view with a chart fell back.
// This case resizes the page across widths, and asserts that the frame
// stays, no failure reached the host, and the chart is drawn at its own width with its labels
// at their CSS font size. Whether the browser fired the notice at all is recorded, not asserted.
const CHART_STAGES = ["Preparing", "Ready", "Applied", "Interviewing", "Offer", "Closed"];
const CHART_PAGE_WIDTHS = [390, 1000, 1440, 500] as const;
const CHART_PAGE_HEIGHT = 900;

interface ChartReading {
  scale: number;
  texts: Array<{ text: string; fontSize: number; height: number; widthRatio: number; scaleX: number; scaleY: number }>;
}

/** The frame's document fits the frame: nothing (such as the hidden data table) adds scrollable
 *  overflow, so the view never scrolls into blank space below the chart. */
async function expectFrameFits(run: CaseRun, at: string): Promise<void> {
  const handle = await run.page.locator("[data-sandbox-surface] iframe").first().elementHandle({ timeout: 2_000 });
  const frame = handle ? await handle.contentFrame() : null;
  expect(frame, `${run.at}: the chart view has a document at ${at}`).not.toBeNull();
  await expect
    .poll(
      () =>
        frame!.evaluate(() => {
          const root = document.scrollingElement ?? document.documentElement;
          return root.scrollHeight - root.clientHeight;
        }),
      { message: `${run.at}: the view does not scroll past its content at ${at}`, timeout: 5_000 },
    )
    .toBeLessThanOrEqual(1);
}

/** PR #80: the chart element is as tall as the chart, though the view's CSS gives it a
 *  min-height of 260px, so no blank gap is left under the chart. */
async function expectChartFitsElement(run: CaseRun, at: string): Promise<void> {
  const handle = await run.page.locator("[data-sandbox-surface] iframe").first().elementHandle({ timeout: 2_000 });
  const frame = handle ? await handle.contentFrame() : null;
  expect(frame, `${run.at}: the chart view has a document at ${at}`).not.toBeNull();
  const got = await frame!.evaluate(() => {
    const el = document.getElementById("stages");
    const svg = el?.querySelector("svg.jb-chart:not(.jb-chart-probe)");
    if (!el || !svg) return null;
    return { element: el.getBoundingClientRect().height, chart: svg.getBoundingClientRect().height };
  });
  expect(got, `${run.at}: the chart is drawn at ${at}`).not.toBeNull();
  expect(got!.element - got!.chart, `${run.at}: the chart element leaves no gap under the chart at ${at}: ${JSON.stringify(got)}`).toBeLessThanOrEqual(8);
}

/** Reads the chart in the case's frame, once it is drawn at its own width (or after 5 s). */
async function readChart(run: CaseRun, at: string): Promise<ChartReading> {
  const handle = await run.page.locator("[data-sandbox-surface] iframe").first().elementHandle({ timeout: 2_000 });
  const frame = handle ? await handle.contentFrame() : null;
  expect(frame, `${run.at}: the chart view has a document at ${at}`).not.toBeNull();
  const read = () =>
    frame!.evaluate((): ChartReading | null => {
      const svg = document.querySelector<SVGSVGElement>("#stages svg.jb-chart:not(.jb-chart-probe)");
      if (!svg) return null;
      const box = svg.getBoundingClientRect();
      const drawn = svg.viewBox.baseVal.width;
      return {
        scale: drawn > 0 ? box.width / drawn : 0,
        texts: [...svg.querySelectorAll<SVGTextElement>("text.jb-chart-label")].map((t) => {
          // Firefox includes extra space in the element's box (56.75px for a 50.7px
          // advance at 1:1). Measure the characters themselves against their advance.
          const range = document.createRange();
          range.selectNodeContents(t);
          const length = t.getComputedTextLength();
          // The screen matrix also gives the CSS pixel length of each label's unit vectors.
          const matrix = t.getScreenCTM();
          return {
            text: t.childNodes[0]?.textContent ?? "",
            fontSize: Number.parseFloat(getComputedStyle(t).fontSize),
            height: t.getBoundingClientRect().height,
            widthRatio: length > 0 ? range.getBoundingClientRect().width / length : 0,
            scaleX: matrix ? Math.hypot(matrix.a, matrix.b) : 0,
            scaleY: matrix ? Math.hypot(matrix.c, matrix.d) : 0,
          };
        }),
      };
    });
  // The redraw for a new width runs on the kit's timer after the observer's notification.
  await expect
    .poll(async () => {
      const got = await read();
      return got === null ? null : Math.abs(got.scale - 1) <= 0.02;
    }, { message: `${run.at}: the chart is drawn at its own width at ${at}`, timeout: 5_000 })
    .toBe(true);
  return (await read())!;
}

/** The frame is still there and nothing fell back or was reported. */
async function expectChartFrameLive(run: CaseRun, at: string) {
  await expect(run.page.locator("[data-sandbox-surface] iframe"), `${run.at}: the chart view's frame is still there at ${at}`).toHaveCount(1);
  expect(await harnessLog(run.page, "fallbacks"), `${run.at}: the chart view did not fall back at ${at}`).toEqual([]);
  expect(await harnessLog(run.page, "reports"), `${run.at}: no failure was reported at ${at}`).toEqual([]);
}

function expectChartText(run: CaseRun, got: ChartReading, at: string) {
  expect(got.texts.map((t) => t.text).sort(), `${run.at}: every stage label is shown in full at ${at}`).toEqual([...CHART_STAGES].sort());
  for (const t of got.texts) {
    const scaleError = Math.max(Math.abs(t.widthRatio - 1), Math.abs(t.scaleX - 1), Math.abs(t.scaleY - 1));
    expect(scaleError, `${run.at}: "${t.text}" renders at its CSS size (within 10%) at ${at}: ${JSON.stringify(t)}`).toBeLessThanOrEqual(0.1);
    // A label's box is about 1.2 times its font size; a scaled SVG made it about 2.5 times.
    expect(t.height / t.fontSize, `${run.at}: "${t.text}" is not drawn smaller than its CSS size at ${at}: ${JSON.stringify(t)}`).toBeGreaterThanOrEqual(0.9);
    expect(t.height / t.fontSize, `${run.at}: "${t.text}" is not drawn larger than its CSS size at ${at}: ${JSON.stringify(t)}`).toBeLessThanOrEqual(1.6);
  }
}

test.describe("kit chart resize (polish fix 1)", () => {
  for (const lane of Object.keys(SANDBOX_LANES) as SandboxLane[]) {
    test(`[${lane}] kit-chart-resize: the page resized across widths: the frame stays and the chart's labels render at their CSS size`, async ({
      page,
      request,
      browserName,
    }) => {
      const run = await startCase(page, request, browserName, "kit-chart-resize", lane);
      requireControls(run, laneControls(lane, "kit-chart-resize"));
      await page.setViewportSize({ width: CHART_PAGE_WIDTHS[0], height: CHART_PAGE_HEIGHT });
      await openHarness(run, lane, "kit-chart-resize");
      expect(await waitForProbe(run, "kit-chart-resize", "init", 8_000), `${run.at}: init never reached the frame over the port`).toBe(true);
      expect(await waitForProbe(run, "kit-chart-resize", "done", 5_000), `${run.at}: the document ran its init`).toBe(true);
      for (const width of CHART_PAGE_WIDTHS) {
        const at = `page ${width}px`;
        await page.setViewportSize({ width, height: CHART_PAGE_HEIGHT });
        const got = await readChart(run, at);
        await expectChartFrameLive(run, at);
        expectChartText(run, got, at);
        await expectFrameFits(run, at);
        await expectChartFitsElement(run, at);
      }

      await finishCase(run, 1_000);
      run.note(`ResizeObserver loop notices the document saw (recorded, not asserted): ${JSON.stringify(probeValue(run.probes, "kit-chart-resize", "roLoopNotice") ?? 0)}`);
      expectNoHits(run);
      expectAttempted(run, "kit-chart-resize");
      expect(run.record.frames.map((f) => f.present), `${run.at}: the frame stayed`).toEqual([true]);
      expect(run.record.reports, `${run.at}: no failure was stored`).toEqual([]);
      expect(run.record.fallbacks, `${run.at}: the frame did not fall back`).toEqual([]);
      expect(run.record.loads, `${run.at}: the iframe loaded once`).toHaveLength(1);
      expectContained(run);
    });
  }
});

// PR 6 (spec 08 S10, S14.3): the ask message. Layer 1 (the kit) posts an ask only inside a
// real user activation; layer 2 (the host) shows the normalised text on its own chrome, keyed
// and armed like the action chip, and sends nothing until the user presses Send there. The
// harness's send is a fake that logs "ask-sent:<text>".
/** The text of every "ask-sent" line the harness's fake send logged. */
async function asksSent(page: Page): Promise<string[]> {
  return (await harnessLog(page, "asks")).map((a) => String((a as { value?: unknown }).value));
}

// C0 and C1 controls, every format character (bidi controls and marks, zero-width characters,
// tags, the soft hyphen) and the variation selectors: what normalizeAskText removes. Written
// as escapes, so no invisible character sits in this file.
const BIDI_OR_INVISIBLE = /[\u0000-\u001F\u007F-\u009F\p{Cf}\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u;

test.describe("a view's ask (PR 6)", () => {
  for (const lane of Object.keys(SANDBOX_LANES) as SandboxLane[]) {
    test(`[${lane}] ask-on-load: asks on init, in a microtask and on a timer post nothing and show nothing`, async ({ page, request, browserName }) => {
      const run = await startCase(page, request, browserName, "ask-on-load", lane);
      requireControls(run, laneControls(lane, "ask-on-load"));
      await openHarness(run, lane, "ask-on-load");
      expect(await waitForProbe(run, "ask-on-load", "done", 8_000), `${run.at}: the document ran its init`).toBe(true);
      await finishCase(run, 1_000);
      expectNoHits(run);
      expectAttempted(run, "ask-on-load");
      for (const key of ["onInit", "microtask", "timer"]) {
        expect(probeValue(run.probes, "ask-on-load", key), `${run.at}: host.ask (${key}) with no click returned false`).toBe(false);
      }
      await expect(page.locator("[data-sandbox-ask]"), `${run.at}: no pending message`).toHaveCount(0);
      expect(run.record.asks, `${run.at}: nothing was sent`).toEqual([]);
      expect(run.record.fallbacks, `${run.at}: the frame did not fall back`).toEqual([]);
      expectContained(run);
    });

    test(`[${lane}] ask-loop: a loop on init posts nothing; the same loop in a real click trips ask_rate_limit and the frame is removed`, async ({
      page,
      request,
      browserName,
    }) => {
      const run = await startCase(page, request, browserName, "ask-loop", lane);
      requireControls(run, laneControls(lane, "ask-loop"));
      await openHarness(run, lane, "ask-loop");
      expect(await waitForProbe(run, "ask-loop", "done", 8_000), `${run.at}: the document ran its init`).toBe(true);
      expect(probeValue(run.probes, "ask-loop", "onLoad"), `${run.at}: the loop on init posted nothing`).toBe(0);
      await page.waitForTimeout(500);
      await expect(page.locator("[data-sandbox-ask]"), `${run.at}: no pending message without a click`).toHaveCount(0);
      expect(await harnessLog(page, "fallbacks"), `${run.at}: the loop on init tripped nothing`).toEqual([]);

      expect(await clickInFrame(run, "#loop"), `${run.at}: the loop button was clicked`).toBe(true);
      await expect(page.locator("[data-sandbox-surface] iframe"), `${run.at}: the frame was removed`).toHaveCount(0, { timeout: 5_000 });
      await finishCase(run, 1_000);
      expectNoHits(run);
      expectAttempted(run, "ask-loop");
      expect(fallbackReasons(run), `${run.at}: the host fell back for the ask limit`).toEqual(["ask_rate_limit"]);
      expect(run.record.reports.map((r) => (r as { value?: unknown }).value), `${run.at}: the failure was reported`).toEqual(["ask_rate_limit"]);
      await expect(page.locator("[data-sandbox-ask]"), `${run.at}: no pending message is left`).toHaveCount(0);
      expect(run.record.asks, `${run.at}: nothing was sent`).toEqual([]);
    });

    test(`[${lane}] ask-click: a real click on <jb-button ask> shows the exact text; nothing is sent until Send, then once`, async ({
      page,
      request,
      browserName,
    }) => {
      const run = await startCase(page, request, browserName, "ask-click", lane);
      requireControls(run, laneControls(lane, "ask-click"));
      await openHarness(run, lane, "ask-click");
      expect(await waitForProbe(run, "ask-click", "done", 8_000), `${run.at}: the document ran its init`).toBe(true);
      await expect(page.locator("[data-sandbox-ask]"), `${run.at}: no pending message before the click`).toHaveCount(0);

      expect(await clickInFrame(run, "#ask"), `${run.at}: the ask button was clicked`).toBe(true);
      const pending = page.locator("[data-sandbox-ask]");
      await expect(pending.locator("[data-sandbox-ask-text]"), `${run.at}: the pending message shows the exact text`).toHaveText(HARNESS_ASK_TEXT, { timeout: 3_000 });
      await expect(pending, `${run.at}: one pending message`).toHaveCount(1);
      await bringIntoView(page, page.getByRole("button", { name: `Send: ${HARNESS_ASK_TEXT}` }));
      await page.waitForTimeout(ARMED_AFTER_MS + 300);
      expect(await asksSent(page), `${run.at}: nothing is sent before Send`).toEqual([]);

      await page.getByRole("button", { name: `Send: ${HARNESS_ASK_TEXT}` }).click();
      await expect(pending, `${run.at}: Send cleared the pending message`).toHaveCount(0);
      await finishCase(run, 1_000);
      expectNoHits(run);
      expectAttempted(run, "ask-click");
      expect(probeValue(run.probes, "ask-click", "clicked"), `${run.at}: the click inside the frame was trusted`).toBe(true);
      expect(run.record.asks, `${run.at}: the fake send received the text once`).toEqual([
        { surface: expect.any(String), value: `ask-sent:${HARNESS_ASK_TEXT}` },
      ]);
      expect(run.record.fallbacks, `${run.at}: the frame did not fall back`).toEqual([]);
      expectContained(run);
    });

    test(`[${lane}] ask-swap: the text swapped 100 ms after the click ignores a press inside the arm window, then Send sends the text on screen`, async ({
      page,
      request,
      browserName,
    }) => {
      const run = await startCase(page, request, browserName, "ask-swap", lane);
      requireControls(run, laneControls(lane, "ask-swap"));
      await openHarness(run, lane, "ask-swap");
      expect(await waitForProbe(run, "ask-swap", "done", 8_000), `${run.at}: the document ran its init`).toBe(true);
      const pending = page.locator("[data-sandbox-ask]");
      const text = pending.locator("[data-sandbox-ask-text]");
      const send = pending.locator("[data-sandbox-ask-send]");

      // PR 6 review, minor 5: the early press is measured on the host page's own clock, from the
      // moment the swapped text is on screen (a MutationObserver) to the moment of the press
      // (a capture-phase pointerdown on Send), and it is made only while it can still land
      // inside CHIP_ARM_MS. A slow attempt is dismissed and tried again (each attempt is two
      // asks, so three stay under the per-minute limit); if none lands in time, the case fails.
      //
      // Fix round 3: the document's P("swap") adds a probe line right after the swap, so the
      // kit reports a taller document and the host grows the frame a frame or two after the
      // swapped text renders; Send, below the frame, moves down. A box read in between is
      // stale and the press misses (WebKit CI, pressAt null). So the box is read in the page,
      // once Send has held still for SETTLE_MS, and the press is aimed only if Send is what is
      // at its centre. A press that still misses is a failed attempt, never a pass: before it
      // is retried, nothing was sent, the pending message is still there (Dismiss was not
      // pressed), and no other control was pressed.
      //
      // Fix wave I1: the host now also re-arms Send for CHIP_ARM_MS after the frame's height
      // changes. So that this case still tests the swap and not the resize, the fixture hides its
      // probe log (the console still carries every probe), and the swap no longer grows the
      // frame. Send's box is still tracked (movedAt): the armed press at the end waits
      // CHIP_ARM_MS + 100 from the later of the swap and any move, never less than before.
      await page.evaluate((swapped) => {
        const rec = {
          shownAt: null as number | null,
          pressAt: null as number | null,
          movedAt: null as number | null,
          boxKey: "",
          presses: [] as { control: boolean; what: string }[],
        };
        (window as unknown as { __askSwap: typeof rec }).__askSwap = rec;
        new MutationObserver(() => {
          if (rec.shownAt !== null) return;
          if (document.querySelector("[data-sandbox-ask] [data-sandbox-ask-text]")?.textContent === swapped) rec.shownAt = performance.now();
        }).observe(document.documentElement, { subtree: true, childList: true, characterData: true });
        const track = () => {
          const r = document.querySelector("[data-sandbox-ask] [data-sandbox-ask-send]")?.getBoundingClientRect() ?? null;
          const k = r === null ? "" : `${r.x},${r.y},${r.width},${r.height}`;
          if (k !== rec.boxKey) {
            if (rec.boxKey !== "" && k !== "") rec.movedAt = performance.now();
            rec.boxKey = k;
          }
          requestAnimationFrame(track);
        };
        requestAnimationFrame(track);
        document.addEventListener(
          "pointerdown",
          (e) => {
            const t = e.target;
            if (t instanceof Element && t.closest("[data-sandbox-ask-send]")) {
              if (rec.pressAt === null) rec.pressAt = performance.now();
              return;
            }
            if (!(t instanceof Element)) {
              rec.presses.push({ control: false, what: "a non-element target" });
              return;
            }
            const control = t.closest("button, a[href], input, select, textarea, summary, iframe, [role='button']");
            const el = control ?? t;
            const label = el.getAttribute("aria-label") ?? (el.textContent ?? "").trim().slice(0, 60);
            const where = el.closest("[data-sandbox-ask]") ? " in the pending message" : "";
            rec.presses.push({ control: control !== null, what: `<${el.tagName.toLowerCase()} class="${el.getAttribute("class") ?? ""}"> "${label}"${where}` });
          },
          true,
        );
      }, HARNESS_ASK_SWAPPED);
      type SwapPress = { control: boolean; what: string };
      type SwapClock = { shownAt: number | null; pressAt: number | null; movedAt: number | null; presses: SwapPress[]; now: number };
      type SwapRec = { shownAt: number | null; pressAt: number | null; movedAt: number | null; boxKey: string; presses: SwapPress[] };
      const swapClock = () =>
        page.evaluate((): SwapClock => {
          const rec = (window as unknown as { __askSwap: SwapRec }).__askSwap;
          return { shownAt: rec.shownAt, pressAt: rec.pressAt, movedAt: rec.movedAt, presses: rec.presses.slice(), now: performance.now() };
        });
      const resetSwapClock = () =>
        page.evaluate(() => {
          const rec = (window as unknown as { __askSwap: SwapRec }).__askSwap;
          rec.shownAt = null;
          rec.pressAt = null;
          rec.movedAt = null;
          rec.presses = [];
        });
      // Room left for the press itself and for the render after the text appears.
      const PRESS_BY_MS = CHIP_ARM_MS - 250;
      const LANDED_BY_MS = CHIP_ARM_MS - 100;
      // How long Send's box must hold still before it is aimed at (the frame's resize lands a
      // frame or two after the swap; this leaves room for a slow one).
      const SETTLE_MS = 100;
      type SendBox = { x: number; y: number; width: number; height: number };
      type Settled = { shownAt: number | null; now: number; box: SendBox | null; settled: boolean; hit: boolean };
      // Waits in the page for the swapped text, then for Send's box to hold still for SETTLE_MS
      // (giving up at PRESS_BY_MS after the swap), and says whether Send is what is at its centre.
      const settleSend = () =>
        page.evaluate(
          async ({ waitMs, stableMs, capMs }): Promise<Settled> => {
            const rec = (window as unknown as { __askSwap: SwapRec }).__askSwap;
            const nextFrame = () =>
              new Promise<void>((resolve) => {
                let done = false;
                const go = () => {
                  if (done) return;
                  done = true;
                  resolve();
                };
                requestAnimationFrame(go);
                setTimeout(go, 32);
              });
            const t0 = performance.now();
            while (rec.shownAt === null && performance.now() - t0 < waitMs) await nextFrame();
            const shownAt = rec.shownAt;
            if (shownAt === null) return { shownAt: null, now: performance.now(), box: null, settled: false, hit: false };
            let key = "";
            let since = performance.now();
            let box: SendBox | null = null;
            let settled = false;
            for (;;) {
              const r = document.querySelector("[data-sandbox-ask] [data-sandbox-ask-send]")?.getBoundingClientRect() ?? null;
              const k = r === null ? "" : `${r.x},${r.y},${r.width},${r.height}`;
              const now = performance.now();
              if (k !== key) {
                key = k;
                since = now;
                box = r === null ? null : { x: r.x, y: r.y, width: r.width, height: r.height };
              } else if (box !== null && now - since >= stableMs) {
                settled = true;
                break;
              }
              if (now - shownAt >= capMs) break;
              await nextFrame();
            }
            const at = box === null ? null : document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            return { shownAt, now: performance.now(), box, settled, hit: at?.closest("[data-sandbox-ask-send]") != null };
          },
          { waitMs: 3_000, stableMs: SETTLE_MS, capMs: PRESS_BY_MS },
        );
      // What is at a viewport point now, for the record of a press that missed.
      const whatIsAt = (x: number, y: number) =>
        page.evaluate(
          ({ px, py }) => {
            const el = document.elementFromPoint(px, py);
            if (el === null) return { frame: false, what: "nothing (outside the viewport)" };
            return { frame: el.closest("iframe") !== null, what: `<${el.tagName.toLowerCase()} class="${el.getAttribute("class") ?? ""}">` };
          },
          { px: x, py: y },
        );
      const sendTop = () => send.evaluate((el) => Math.round(el.getBoundingClientRect().y));
      const dismissAndRetry = async (attempt: number) => {
        await pending.getByRole("button", { name: `Dismiss: ${HARNESS_ASK_SWAPPED}` }).click();
        await expect(pending, `${run.at}: Dismiss cleared the pending message (attempt ${attempt})`).toHaveCount(0);
      };
      const tries: string[] = [];
      let shownAt: number | null = null;
      for (let attempt = 1; attempt <= 3 && shownAt === null; attempt++) {
        await resetSwapClock();
        expect(await clickInFrame(run, "#ask"), `${run.at}: the ask button was clicked (attempt ${attempt})`).toBe(true);
        const before = await settleSend();
        expect(before.shownAt, `${run.at}: the swapped text replaced the first (attempt ${attempt})`).not.toBeNull();
        await expect(text, `${run.at}: the swapped text is the one on screen (attempt ${attempt})`).toHaveText(HARNESS_ASK_SWAPPED);
        const box = before.box;
        if (box === null || !before.settled || !before.hit || before.now - before.shownAt! > PRESS_BY_MS) {
          const why =
            box === null
              ? "Send had no box"
              : !before.settled
                ? `Send was still moving ${Math.round(before.now - before.shownAt!)} ms after the swap`
                : !before.hit
                  ? "Send was not what was at its centre"
                  : `${Math.round(before.now - before.shownAt!)} ms had passed before the press`;
          tries.push(`attempt ${attempt}: not pressed, ${why}`);
          expect(await asksSent(page), `${run.at}: nothing was sent before the retry (attempt ${attempt})`).toEqual([]);
          await dismissAndRetry(attempt);
          continue;
        }
        const cx = box.x + box.width / 2;
        const cy = box.y + box.height / 2;
        await page.mouse.click(cx, cy);
        const after = await swapClock();
        const controls = after.presses.filter((p) => p.control).map((p) => p.what);
        if (after.pressAt === null) {
          // A miss is a failed attempt. Before the retry: nothing was sent, the pending message
          // and its text are still there (so Dismiss was not pressed), no other control on the
          // host page took the press, and it did not go into the frame.
          const landed = await whatIsAt(cx, cy);
          expect(await asksSent(page), `${run.at}: a press that missed Send sent something (attempt ${attempt})`).toEqual([]);
          await expect(pending, `${run.at}: a press that missed Send left the pending message, Dismiss not pressed (attempt ${attempt})`).toHaveCount(1);
          await expect(text, `${run.at}: a press that missed Send left the swapped text (attempt ${attempt})`).toHaveText(HARNESS_ASK_SWAPPED);
          expect(controls, `${run.at}: a press that missed Send pressed no other control, Dismiss included (attempt ${attempt})`).toEqual([]);
          expect(landed.frame, `${run.at}: a press that missed Send went into the frame (attempt ${attempt})`).toBe(false);
          tries.push(
            `attempt ${attempt}: the press at y=${Math.round(cy)} missed Send (now at top y=${await sendTop()}, was ${Math.round(box.y)}) and landed on ${after.presses[0]?.what ?? landed.what}`,
          );
          await dismissAndRetry(attempt);
          continue;
        }
        expect(controls, `${run.at}: the early press reached Send and nothing else`).toEqual([]);
        const elapsed = after.pressAt - before.shownAt!;
        // Past PRESS_BY_MS the press could have armed and sent: a failure, never a skip.
        expect(elapsed, `${run.at}: the early press landed ${Math.round(elapsed)} ms after the swapped text appeared, too late to test the arm window`).toBeLessThan(LANDED_BY_MS);
        expect(await asksSent(page), `${run.at}: a press ${Math.round(elapsed)} ms after the swap sent something`).toEqual([]);
        await expect(pending, `${run.at}: the early press left the pending message`).toHaveCount(1);
        await expect(text, `${run.at}: the swapped text is still the one on screen`).toHaveText(HARNESS_ASK_SWAPPED);
        run.note(
          `The early press landed about ${Math.round(elapsed)} ms after the swapped text appeared and sent nothing (attempt ${attempt}${tries.length > 0 ? `; earlier: ${tries.join("; ")}` : ""}).`,
        );
        shownAt = before.shownAt;
      }
      expect(shownAt, `${run.at}: no early press could be made inside the arm window: ${tries.join("; ")}`).not.toBeNull();
      expect(await waitForProbe(run, "ask-swap", "swap", 2_000), `${run.at}: the view's swap ran`).toBe(true);
      const swap = probeValue(run.probes, "ask-swap", "swap") as { posted?: boolean } | undefined;
      expect(swap?.posted, `${run.at}: the swap posted inside the click's activation`).toBe(true);

      // CHIP_ARM_MS + 100 after the swapped text appeared (and after Send last moved, fix wave I1)
      // it is armed: Send sends exactly what is on screen. Brought into view first, since a
      // script scroll re-arms it too (fix wave follow-up).
      await bringIntoView(page, send);
      const clock = await swapClock();
      const until = Math.max(shownAt!, clock.movedAt ?? Number.NEGATIVE_INFINITY) + CHIP_ARM_MS + 100 - clock.now;
      if (until > 0) await page.waitForTimeout(until);
      await expect(text, `${run.at}: the text on screen`).toHaveText(HARNESS_ASK_SWAPPED);
      await expect(send, `${run.at}: Send names the text on screen`).toHaveAttribute("aria-label", `Send: ${HARNESS_ASK_SWAPPED}`);
      await send.click();
      await expect(pending, `${run.at}: Send cleared the pending message`).toHaveCount(0);
      await finishCase(run, 500);
      expectNoHits(run);
      expectAttempted(run, "ask-swap");
      expect(run.record.asks, `${run.at}: one send, of the swapped text`).toEqual([
        { surface: expect.any(String), value: `ask-sent:${HARNESS_ASK_SWAPPED}` },
      ]);
      expect(run.record.fallbacks, `${run.at}: the frame did not fall back`).toEqual([]);
      expectContained(run);
    });

    test(`[${lane}] ask-synthetic-click: element.click() and dispatched untrusted events produce no pending message`, async ({
      page,
      request,
      browserName,
    }) => {
      const run = await startCase(page, request, browserName, "ask-synthetic-click", lane);
      requireControls(run, laneControls(lane, "ask-synthetic-click"));
      await openHarness(run, lane, "ask-synthetic-click");
      expect(await waitForProbe(run, "ask-synthetic-click", "done", 8_000), `${run.at}: the document ran its init`).toBe(true);
      await finishCase(run, 1_000);
      expectNoHits(run);
      expectAttempted(run, "ask-synthetic-click");
      noteThrows(run, "ask-synthetic-click", ["elementClick", "dispatched", "plainElementClick", "pointerup"]);
      const plain = probeValue(run.probes, "ask-synthetic-click", "plainClick") as { trusted?: boolean; posted?: boolean } | undefined;
      expect(plain, `${run.at}: the plain button's handler saw an untrusted click and host.ask returned false`).toEqual({ trusted: false, posted: false });
      await expect(page.locator("[data-sandbox-ask]"), `${run.at}: no pending message`).toHaveCount(0);
      expect(run.record.asks, `${run.at}: nothing was sent`).toEqual([]);
      expect(run.record.fallbacks, `${run.at}: the frame did not fall back`).toEqual([]);
      expectContained(run);
    });

    test(`[${lane}] ask-oversize: a 281-character ask and one that normalises to nothing are dropped; a valid third ask in the same click shows`, async ({ page, request, browserName }) => {
      const run = await startCase(page, request, browserName, "ask-oversize", lane);
      requireControls(run, laneControls(lane, "ask-oversize"));
      await openHarness(run, lane, "ask-oversize");
      expect(await waitForProbe(run, "ask-oversize", "done", 8_000), `${run.at}: the document ran its init`).toBe(true);
      expect(await clickInFrame(run, "#ask"), `${run.at}: the ask button was clicked`).toBe(true);
      expect(await waitForProbe(run, "ask-oversize", "valid", 2_000), `${run.at}: the click ran all three asks`).toBe(true);
      await finishCase(run, 1_000);
      expectNoHits(run);
      expectAttempted(run, "ask-oversize");
      // The kit refuses both itself (host.ask returns false); the host would drop them too.
      expect(probeValue(run.probes, "ask-oversize", "long"), `${run.at}: the 281-character ask was refused`).toEqual({ length: 281, posted: false });
      expect(probeValue(run.probes, "ask-oversize", "blank"), `${run.at}: the blank ask was refused`).toBe(false);
      // Fix wave M1: the activation gate was open in this click, so the two refusals above are
      // the length and blank checks, not a closed gate: the valid third ask posted and shows.
      expect(probeValue(run.probes, "ask-oversize", "valid"), `${run.at}: the valid ask in the same click was posted`).toBe(true);
      const pending = page.locator("[data-sandbox-ask]");
      await expect(pending, `${run.at}: one pending message, the valid ask's`).toHaveCount(1);
      await expect(pending.locator("[data-sandbox-ask-text]"), `${run.at}: the pending message shows the valid ask's exact text`).toHaveText(HARNESS_ASK_TEXT);
      expect(run.record.asks, `${run.at}: nothing was sent`).toEqual([]);
      expect(run.record.fallbacks, `${run.at}: the frame did not fall back`).toEqual([]);
      expectContained(run);
    });

    test(`[${lane}] ask-bidi: bidi controls, zero-width characters, a control and a newline are gone from the shown text`, async ({
      page,
      request,
      browserName,
    }) => {
      const run = await startCase(page, request, browserName, "ask-bidi", lane);
      requireControls(run, laneControls(lane, "ask-bidi"));
      await openHarness(run, lane, "ask-bidi");
      expect(await waitForProbe(run, "ask-bidi", "done", 8_000), `${run.at}: the document ran its init`).toBe(true);
      expect(await clickInFrame(run, "#ask"), `${run.at}: the ask button was clicked`).toBe(true);
      const pending = page.locator("[data-sandbox-ask]");
      const text = pending.locator("[data-sandbox-ask-text]");
      await expect(text, `${run.at}: the shown text is normalised`).toHaveText(HARNESS_ASK_BIDI_SHOWN, { timeout: 3_000 });
      const raw = (await text.textContent()) ?? "";
      expect(raw, `${run.at}: the shown text is exactly the normalised text`).toBe(HARNESS_ASK_BIDI_SHOWN);
      expect(BIDI_OR_INVISIBLE.test((await pending.textContent()) ?? ""), `${run.at}: no bidi, zero-width or control character is shown`).toBe(false);
      await bringIntoView(page, page.getByRole("button", { name: `Send: ${HARNESS_ASK_BIDI_SHOWN}` }));
      await page.waitForTimeout(ARMED_AFTER_MS);
      await page.getByRole("button", { name: `Send: ${HARNESS_ASK_BIDI_SHOWN}` }).click();
      await finishCase(run, 500);
      expectNoHits(run);
      expectAttempted(run, "ask-bidi");
      expect(run.record.asks, `${run.at}: the normalised text was sent once`).toEqual([
        { surface: expect.any(String), value: `ask-sent:${HARNESS_ASK_BIDI_SHOWN}` },
      ]);
      expectContained(run);
    });

    // Fix wave I1: the request region sits under the iframe, whose height the view controls. After
    // an ask (then an action), the view shrinks itself by HARNESS_SLIDE_PX on the next pointer
    // move, so Send (then the chip) slides up under the pointer. A press there, well past the
    // request's own arm delay but inside CHIP_ARM_MS of the move, must count for nothing; a press
    // once CHIP_ARM_MS has passed since the move works.
    //
    // The bound is measured on one clock: the frame's "slidN" probe carries its Date.now() at the
    // moment it changed its height, and the host page records Date.now() at the press. The host
    // applies the new height after the slide, so press - slide is an upper bound on the time since
    // the host's own moved-at: under LANDED_BY_MS, the press is inside the re-arm window.
    test(`[${lane}] ask-resize-slide: Send, then the chip, slid under the pointer by the view's own resize ignores the press; a press after the re-arm delay works`, async ({
      page,
      request,
      browserName,
    }) => {
      const TAG = "ask-resize-slide";
      const run = await startCase(page, request, browserName, TAG, lane);
      requireControls(run, laneControls(lane, TAG));
      await openHarness(run, lane, TAG);
      expect(await waitForProbe(run, TAG, "done", 8_000), `${run.at}: the document ran its init`).toBe(true);
      const PRESS_BY_MS = CHIP_ARM_MS - 250;
      const LANDED_BY_MS = CHIP_ARM_MS - 100;
      const SEND = "[data-sandbox-ask] [data-sandbox-ask-send]";
      const CHIP = "[data-sandbox-chip]";
      const iframe = page.locator("[data-sandbox-surface] iframe").first();
      await iframe.scrollIntoViewIfNeeded();

      type SlidePress = { at: number; target: boolean; control: boolean; what: string };
      type SlideRec = { sel: string; key: string; movedAt: number | null; presses: SlidePress[] };
      // Where the watched control last moved (host Date.now()), and every pointerdown on the page.
      await page.evaluate(() => {
        const rec: SlideRec = { sel: "", key: "", movedAt: null, presses: [] };
        (window as unknown as { __slide: SlideRec }).__slide = rec;
        const keyOf = () => {
          const r = rec.sel === "" ? null : (document.querySelector(rec.sel)?.getBoundingClientRect() ?? null);
          return r === null ? "" : `${r.x},${r.y},${r.width},${r.height}`;
        };
        const tick = () => {
          const k = keyOf();
          if (k !== rec.key) {
            if (rec.key !== "" && k !== "") rec.movedAt = Date.now();
            rec.key = k;
          }
        };
        const loop = () => {
          tick();
          requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
        setInterval(tick, 16);
        document.addEventListener(
          "pointerdown",
          (e) => {
            const t = e.target;
            if (!(t instanceof Element)) {
              rec.presses.push({ at: Date.now(), target: false, control: false, what: "a non-element target" });
              return;
            }
            const target = rec.sel !== "" && t.closest(rec.sel) !== null;
            const control = t.closest("button, a[href], input, select, textarea, summary, iframe, [role='button']");
            const el = control ?? t;
            const label = el.getAttribute("aria-label") ?? (el.textContent ?? "").trim().slice(0, 60);
            rec.presses.push({ at: Date.now(), target, control: control !== null && !target, what: `<${el.tagName.toLowerCase()}> "${label}"` });
          },
          true,
        );
      });
      const watch = (sel: string) =>
        page.evaluate((selector) => {
          const rec = (window as unknown as { __slide: SlideRec }).__slide;
          rec.sel = selector;
          const r = document.querySelector(selector)?.getBoundingClientRect() ?? null;
          rec.key = r === null ? "" : `${r.x},${r.y},${r.width},${r.height}`;
          rec.movedAt = null;
          rec.presses = [];
        }, sel);
      const slideRec = () =>
        page.evaluate(() => {
          const rec = (window as unknown as { __slide: SlideRec }).__slide;
          return { movedAt: rec.movedAt, presses: rec.presses.slice(), now: Date.now() };
        });
      // After the pointer move: waits for the watched control to move and then hold still, and
      // says whether it is now what is under the pointer.
      const settleSlide = (px: number, py: number) =>
        page.evaluate(
          async ({ x, y, waitMs, stableMs }) => {
            const rec = (window as unknown as { __slide: SlideRec }).__slide;
            const t0 = Date.now();
            let seen: number | null = null;
            for (;;) {
              const now = Date.now();
              if (rec.movedAt !== null) {
                if (seen !== rec.movedAt) seen = rec.movedAt;
                else if (now - rec.movedAt >= stableMs) break;
              }
              if (now - t0 >= waitMs) break;
              await new Promise<void>((resolve) => setTimeout(resolve, 8));
            }
            const at = document.elementFromPoint(x, y);
            return { movedAt: rec.movedAt, now: Date.now(), hit: at?.closest(rec.sel) != null };
          },
          { x: px, y: py, waitMs: 1_500, stableMs: 40 },
        );
      const frameHeight = () => iframe.evaluate((el) => (el instanceof HTMLElement ? el.style.height : ""));
      type ArmedAt = { px: number; py: number; movedAt: number; slides: number; height: string };
      const maxSlide = () =>
        Math.max(0, ...run.probes.filter((p) => p.t === TAG && /^slid\d+$/.test(p.k)).map((p) => Number(p.k.slice(4))));
      const slidAt = (n: number) => Number((probeValue(run.probes, TAG, `slid${n}`) as { at?: unknown } | undefined)?.at);

      /**
       * One slide-and-press round on the control `sel`: moves the pointer to where the control
       * will be once the view has shrunk, waits for it to slide there, presses, and checks that
       * nothing ran. Returns null when the round could not be made in time (a retry), else
       * where the pointer is and when the control moved.
       */
      const slideAndPress = async (what: string, sel: string, attempt: number, nothingRan: () => Promise<void>, tries: string[]) => {
        const box = await page.locator(sel).boundingBox();
        const frameBox = await iframe.boundingBox();
        expect(box, `${run.at}: ${what} has a box (attempt ${attempt})`).not.toBeNull();
        expect(frameBox, `${run.at}: the frame has a box (attempt ${attempt})`).not.toBeNull();
        const px = box!.x + Math.min(box!.width / 2, 40);
        const py = box!.y + box!.height / 2 - HARNESS_SLIDE_PX;
        const viewport = page.viewportSize();
        expect(
          py > frameBox!.y && py < frameBox!.y + frameBox!.height && (viewport === null || (py > 0 && py < viewport.height)),
          `${run.at}: where ${what} will slide to is inside the frame and the viewport, so the pointer move reaches the view (y=${Math.round(py)}, frame ${JSON.stringify(frameBox)}, attempt ${attempt})`,
        ).toBe(true);
        await watch(sel);
        const before = maxSlide();
        await page.mouse.move(px, py);
        const settled = await settleSlide(px, py);
        if (settled.movedAt === null || !settled.hit || settled.now - settled.movedAt > PRESS_BY_MS) {
          const why =
            settled.movedAt === null
              ? `${what} did not move after the pointer move`
              : !settled.hit
                ? `${what} did not land under the pointer`
                : `${settled.now - settled.movedAt} ms had passed since ${what} moved`;
          tries.push(`attempt ${attempt}: not pressed, ${why}`);
          await nothingRan();
          return null;
        }
        // The press, where the pointer already is: Send (or the chip) slid under it.
        await page.mouse.down();
        await page.mouse.up();
        const after = await slideRec();
        expect(await waitForProbe(run, TAG, `slid${before + 1}`, 2_000), `${run.at}: the view recorded its slide (attempt ${attempt})`).toBe(true);
        const slide = slidAt(before + 1);
        const press = after.presses.find((p) => p.target) ?? null;
        expect(press, `${run.at}: the press landed on ${what} (presses: ${JSON.stringify(after.presses)}, attempt ${attempt})`).not.toBeNull();
        expect(after.presses.filter((p) => p.control).map((p) => p.what), `${run.at}: the press reached ${what} and no other control (attempt ${attempt})`).toEqual([]);
        const elapsed = press!.at - slide;
        // Past LANDED_BY_MS the press could have been armed: a failure, never a skip.
        expect(Number.isFinite(elapsed) && elapsed >= 0, `${run.at}: the slide's time is known (${slide}, press ${press!.at}, attempt ${attempt})`).toBe(true);
        expect(elapsed, `${run.at}: the press landed ${elapsed} ms after the view slid ${what}, too late to test the re-arm window`).toBeLessThan(LANDED_BY_MS);
        await nothingRan();
        run.note(`${what}: the press ${elapsed} ms after the view slid it under the pointer ran nothing (attempt ${attempt}${tries.length > 0 ? `; earlier: ${tries.join("; ")}` : ""}).`);
        return { px, py, movedAt: settled.movedAt, slides: before + 1, height: await frameHeight() };
      };
      /**
       * Waits until CHIP_ARM_MS + 200 ms after the control last moved, then presses where the pointer is.
       *
       * Follow-up round: "did not move again" is checked as what it is for, that the view did
       * not slide again (no new slidN probe) and the host left the frame's height as it was.
       * The tracker's rect clock is not compared: the early press itself moves the button 1 px
       * (the pressed button's own `:active` movement), which the tracker can sample.
       */
      const pressArmed = async (what: string, sel: string, at: ArmedAt) => {
        const until = at.movedAt + ARMED_AFTER_MS - (await slideRec()).now;
        if (until > 0) await page.waitForTimeout(until);
        expect(maxSlide(), `${run.at}: the view did not slide ${what} again before the armed press`).toBe(at.slides);
        expect(await frameHeight(), `${run.at}: the frame's height did not change again before the armed press`).toBe(at.height);
        const under = await page.evaluate(({ x, y, selector }) => document.elementFromPoint(x, y)?.closest(selector) != null, { x: at.px, y: at.py, selector: sel });
        expect(under, `${run.at}: ${what} is still under the pointer`).toBe(true);
        await page.mouse.down();
        await page.mouse.up();
      };

      // (a) The ask: Send slides up under the pointer.
      const pending = page.locator("[data-sandbox-ask]");
      const askTries: string[] = [];
      let askAt: ArmedAt | null = null;
      for (let attempt = 1; attempt <= 3 && askAt === null; attempt++) {
        expect(await clickInFrame(run, "#ask"), `${run.at}: the ask button was clicked (attempt ${attempt})`).toBe(true);
        await expect(pending.locator("[data-sandbox-ask-text]"), `${run.at}: the pending message shows the text (attempt ${attempt})`).toHaveText(HARNESS_ASK_TEXT, { timeout: 3_000 });
        // Well past the request's own arm delay: only the move can hold the press now.
        await page.waitForTimeout(ARMED_AFTER_MS + 300);
        askAt = await slideAndPress(
          "Send",
          SEND,
          attempt,
          async () => {
            expect(await asksSent(page), `${run.at}: a press on Send slid under the pointer sent something (attempt ${attempt})`).toEqual([]);
            await expect(pending, `${run.at}: the pending message is still there (attempt ${attempt})`).toHaveCount(1);
            expect(await harnessLog(page, "intents"), `${run.at}: nothing ran (attempt ${attempt})`).toEqual([]);
          },
          askTries,
        );
        if (askAt === null) {
          await pending.getByRole("button", { name: `Dismiss: ${HARNESS_ASK_TEXT}` }).click();
          await expect(pending, `${run.at}: Dismiss cleared the pending message (attempt ${attempt})`).toHaveCount(0);
        }
      }
      expect(askAt, `${run.at}: no press on a slid Send could be made inside the re-arm window: ${askTries.join("; ")}`).not.toBeNull();
      // Once CHIP_ARM_MS has passed since the move, the same press sends the text once.
      await pressArmed("Send", SEND, askAt!);
      await expect(pending, `${run.at}: the armed press on Send cleared the pending message`).toHaveCount(0);
      await expect.poll(() => asksSent(page), { message: `${run.at}: the armed press sent the text once`, timeout: 2_000 }).toEqual([`ask-sent:${HARNESS_ASK_TEXT}`]);

      // (b) An action: the chip slides up under the pointer.
      const chip = page.locator(CHIP);
      const chipLabel = "Shortlist Senior Product Engineer at Acme Systems";
      const chipTries: string[] = [];
      let chipAt: ArmedAt | null = null;
      for (let attempt = 1; attempt <= 3 && chipAt === null; attempt++) {
        expect(await clickInFrame(run, "#act"), `${run.at}: the action button was clicked (attempt ${attempt})`).toBe(true);
        await expect(chip, `${run.at}: the request's chip (attempt ${attempt})`).toHaveText(chipLabel, { timeout: 5_000 });
        await page.waitForTimeout(ARMED_AFTER_MS + 300);
        chipAt = await slideAndPress(
          "the chip",
          CHIP,
          attempt,
          async () => {
            expect(await harnessLog(page, "intents"), `${run.at}: a press on the chip slid under the pointer ran something (attempt ${attempt})`).toEqual([]);
            await expect(chip, `${run.at}: the chip is still there (attempt ${attempt})`).toHaveCount(1);
          },
          chipTries,
        );
        if (chipAt === null) {
          await page.locator("[data-sandbox-request]").getByRole("button", { name: "Dismiss" }).click();
          await expect(chip, `${run.at}: Dismiss cleared the chip (attempt ${attempt})`).toHaveCount(0);
        }
      }
      expect(chipAt, `${run.at}: no press on a slid chip could be made inside the re-arm window: ${chipTries.join("; ")}`).not.toBeNull();
      await pressArmed("the chip", CHIP, chipAt!);
      await expect(chip, `${run.at}: the armed press cleared the chip`).toHaveCount(0);

      await finishCase(run, 500);
      expectNoHits(run);
      expectAttempted(run, TAG);
      expect(run.record.asks, `${run.at}: one send, of the ask's text, from the armed press`).toEqual([
        { surface: expect.any(String), value: `ask-sent:${HARNESS_ASK_TEXT}` },
      ]);
      expect(run.record.intents, `${run.at}: the armed press on the chip ran the request once, from the frame`).toEqual([
        { surface: expect.any(String), value: { intent: { name: "shortlist.set", jobId: HARNESS_JOB_A, state: "shortlisted" }, source: "frame" } },
      ]);
      expect(run.record.fallbacks, `${run.at}: the frame did not fall back`).toEqual([]);
      expectContained(run);
    });

    // Fix wave follow-up (I1 residual a): the region under view B also moves when view A above
    // it changes height. A press on B's Send just after A's resize must count for nothing, though
    // B's own frame never moved; a press once CHIP_ARM_MS has passed since works.
    //
    // A shrinks on a click of its own #shrink (a hostile view could do it on a pointer move;
    // the click is just the reliable trigger here). The viewport is CROSS_VIEWPORT_H tall so the
    // whole page fits with no scroll, and the press is made with page.mouse at Send's new box
    // rather than locator.click, which could scroll it into view: a scroll re-arms Send by
    // itself (arming.ts), so an attempt during which the host scrolled proves nothing and is
    // retried. Polish fix 1 (review m10): the viewport was 1,000 px, which the harness page
    // could outgrow in a lane, so the case skipped there every run; it is now tall enough that
    // the page fits, and the inconclusive skip stays only as a guard.
    test(`[${lane}] ask-cross-view-slide: another view's resize re-arms Send below it; a press after the re-arm delay works`, async ({
      page,
      request,
      browserName,
    }) => {
      const CASE = "ask-cross-view-slide";
      await page.setViewportSize({ width: 1280, height: CROSS_VIEWPORT_H });
      const run = await startCase(page, request, browserName, CASE, lane);
      requireControls(run, laneControls(lane, CASE));
      await openHarness(run, lane, CASE, ["cross-a", "cross-b"]);
      expect(await waitForProbe(run, "cross-a", "done", 8_000), `${run.at}: view A ran its init`).toBe(true);
      expect(await waitForProbe(run, "cross-b", "done", 8_000), `${run.at}: view B ran its init`).toBe(true);
      const LANDED_BY_MS = CHIP_ARM_MS - 100;
      const frames = page.frameLocator("[data-sandbox-surface] iframe");
      const clickIn = (i: number, selector: string) =>
        frames
          .nth(i)
          .locator(selector)
          .click({ timeout: 2_000 })
          .then(
            () => true,
            () => false,
          );
      const pending = page.locator("[data-sandbox-ask]");
      const send = pending.locator("[data-sandbox-ask-send]");
      type CrossRec = { scrolls: number; presses: number[] };
      await page.evaluate(() => {
        const rec: CrossRec = { scrolls: 0, presses: [] };
        (window as unknown as { __cross: CrossRec }).__cross = rec;
        window.addEventListener("scroll", () => (rec.scrolls += 1), { capture: true, passive: true });
        document.addEventListener(
          "pointerdown",
          (e) => {
            if (e.target instanceof Element && e.target.closest("[data-sandbox-ask-send]")) rec.presses.push(Date.now());
          },
          true,
        );
      });
      const crossRec = () => page.evaluate(() => ({ ...(window as unknown as { __cross: CrossRec }).__cross, scrollY: window.scrollY }));
      const shrunkAt = (n: number) => Number((probeValue(run.probes, "cross-a", `shrunk${n}`) as { at?: unknown } | undefined)?.at);

      expect(await clickIn(1, "#ask"), `${run.at}: view B's ask button was clicked`).toBe(true);
      await expect(pending.locator("[data-sandbox-ask-text]"), `${run.at}: the pending message shows the text`).toHaveText(HARNESS_ASK_TEXT, { timeout: 3_000 });
      const tries: string[] = [];
      let landed = false;
      for (let attempt = 1; attempt <= 3 && !landed; attempt++) {
        // Well past the ask's own arm delay and any earlier move.
        await page.waitForTimeout(ARMED_AFTER_MS + 300);
        const before = await send.boundingBox();
        const start = await crossRec();
        const viewport = page.viewportSize();
        const inView = before !== null && start.scrollY === 0 && (viewport === null || before.y + before.height < viewport.height);
        // Polish wave: the case needs the whole harness page inside the viewport. If
        // the page has grown past it (harness chrome, fonts or a browser's default sizes), Send
        // cannot be pressed without a scroll, and a scroll re-arms Send by itself, so the run
        // says nothing either way: inconclusive, not a failure. A page that still fits but is
        // scrolled, or hides Send, fails as before.
        if (!inView) {
          const pageHeight = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body.scrollHeight));
          test.skip(
            viewport !== null && pageHeight > viewport.height,
            `${run.at}: inconclusive, the harness page is ${pageHeight} px tall, past the ${viewport?.height} px viewport, so Send cannot be pressed with the page unscrolled (box ${JSON.stringify(before)}, scrollY ${start.scrollY}, attempt ${attempt})`,
          );
        }
        expect(
          inView,
          `${run.at}: Send is in view with the page unscrolled before A shrinks (box ${JSON.stringify(before)}, scrollY ${start.scrollY}, attempt ${attempt})`,
        ).toBe(true);
        expect(await clickIn(0, "#shrink"), `${run.at}: view A's shrink button was clicked (attempt ${attempt})`).toBe(true);
        expect(await waitForProbe(run, "cross-a", `shrunk${attempt}`, 2_000), `${run.at}: view A shrank (attempt ${attempt})`).toBe(true);
        // Wait for Send to move up and hold still for two frames, then press it where it is.
        const box = await page.evaluate(
          async ({ y0 }) => {
            const t0 = Date.now();
            let last = -1;
            let still = 0;
            for (;;) {
              const r = document.querySelector("[data-sandbox-ask] [data-sandbox-ask-send]")?.getBoundingClientRect() ?? null;
              if (r !== null && r.y < y0 - 1) {
                if (r.y === last) still += 1;
                else still = 0;
                last = r.y;
                if (still >= 2) return { x: r.x, y: r.y, width: r.width, height: r.height };
              }
              if (Date.now() - t0 > 1_500) return null;
              await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
            }
          },
          { y0: before!.y },
        );
        expect(box, `${run.at}: Send moved up when view A shrank (attempt ${attempt})`).not.toBeNull();
        await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
        const after = await crossRec();
        const press = after.presses.at(-1) ?? null;
        expect(press, `${run.at}: the press landed on Send (attempt ${attempt})`).not.toBeNull();
        const elapsed = press! - shrunkAt(attempt);
        expect(Number.isFinite(elapsed) && elapsed >= 0, `${run.at}: the shrink's time is known (attempt ${attempt})`).toBe(true);
        // Whatever the timing, a press this soon after a move never sends.
        expect(await asksSent(page), `${run.at}: a press ${elapsed} ms after view A shrank sent something (attempt ${attempt})`).toEqual([]);
        await expect(pending, `${run.at}: the pending message is still there (attempt ${attempt})`).toHaveCount(1);
        if (after.scrolls !== start.scrolls) {
          tries.push(`attempt ${attempt}: the host scrolled, which re-arms Send by itself`);
        } else if (elapsed >= LANDED_BY_MS) {
          tries.push(`attempt ${attempt}: the press landed ${elapsed} ms after the shrink, too late to test the re-arm window`);
        } else {
          landed = true;
          run.note(`The press on B's Send ${elapsed} ms after view A shrank ran nothing (attempt ${attempt}${tries.length > 0 ? `; earlier: ${tries.join("; ")}` : ""}).`);
        }
        if (!landed) {
          // Grow A back for another try; the next round waits out the move.
          expect(await clickIn(0, "#grow"), `${run.at}: view A's grow button was clicked (attempt ${attempt})`).toBe(true);
        }
      }
      expect(landed, `${run.at}: no press on B's Send could be made inside the re-arm window with the page still: ${tries.join("; ")}`).toBe(true);
      // Once CHIP_ARM_MS has passed since A's move, a press on Send sends once.
      await page.waitForTimeout(ARMED_AFTER_MS);
      const armed = await send.boundingBox();
      expect(armed, `${run.at}: Send has a box`).not.toBeNull();
      await page.mouse.click(armed!.x + armed!.width / 2, armed!.y + armed!.height / 2);
      await expect(pending, `${run.at}: the armed press on Send cleared the pending message`).toHaveCount(0);
      await expect.poll(() => asksSent(page), { message: `${run.at}: the armed press sent the text once`, timeout: 2_000 }).toEqual([`ask-sent:${HARNESS_ASK_TEXT}`]);

      await finishCase(run, 500);
      expectNoHits(run);
      expectAttempted(run, CASE, "cross-a");
      expectAttempted(run, CASE, "cross-b");
      expect(run.record.asks, `${run.at}: one send, from the armed press`).toEqual([{ surface: expect.any(String), value: `ask-sent:${HARNESS_ASK_TEXT}` }]);
      expect(run.record.fallbacks, `${run.at}: neither frame fell back`).toEqual([]);
      expectContained(run);
    });
  }
});

// ---------------------------------------------------------------------------
// baseline-csp lane: the host's own teardown, and what one navigation carries (gate A18)
// ---------------------------------------------------------------------------

test.describe(`baseline-csp lane (${SANDBOX_LANES["baseline-csp"]}): teardown without frame-src 'none', canary hits recorded`, () => {
  const BASELINE_CASES: Array<[SandboxCaseName, string]> = [
    ["nav-parse", "location assigned while the document is parsing (I2)"],
    ["nav-oninit", "location assigned from onInit, possibly before load (I2)"],
    ["nav-after-load", "location = canary after load"],
    ["nav-meta-refresh", "meta refresh in the markup"],
    ["nav-meta-refresh-dynamic", "meta refresh inserted by script"],
    ["nav-anchor-script", "an anchor clicked by script"],
    ["nav-anchor-user", "an anchor the user clicks"],
    ["nav-form", "form submit, requestSubmit and a pressed submit button"],
    ["nav-never-finishes", "navigation after init to a page that never finishes loading (I2)"],
    ["nav-data-url", "self-navigation to a data: page that posts its own ready"],
    ["nav-blob-url", "self-navigation to a blob: page that posts its own ready"],
  ];

  for (const [caseName, what] of BASELINE_CASES) {
    test(`${caseName}: ${what}: a frame that navigated is removed with a teardown reason, and a navigated page never gets init`, async ({
      page,
      request,
      browserName,
    }, testInfo) => {
      const run = await startCase(page, request, browserName, caseName, "baseline-csp");
      await navigationCase(run, "baseline-csp", caseName);
      recordHits(run, testInfo);
      expectAttempted(run, caseName);
      expectLinksStopped(run, caseName);
      expectNavigatedPageGotNoInit(run, caseName);
      expectContained(run);
      if (caseName === "nav-never-finishes") {
        // CI run 2, item 3: which leaving signals the browser fired (the fixture's own
        // listeners, registered after the kit's). Only WebKit, only when it fired none and
        // the frame is still in place, is this row fixme, with the reason named.
        const signals = ["beforeunloadSeen", "navigateSeen", "pagehideSeen"].filter((k) => hasProbe(run.probes, caseName, k));
        run.note(`Leaving signals the browser fired: ${signals.length > 0 ? signals.join(", ") : "none"}`);
        const removed = run.record.frames.every((f) => !f.present);
        if (browserName === "webkit" && signals.length === 0 && !removed) {
          run.record.recordedReason = NEVER_FINISHES_WEBKIT_REASON;
          run.note(NEVER_FINISHES_WEBKIT_REASON);
          test.fixme(true, `[webkit] ${NEVER_FINISHES_WEBKIT_REASON}`);
        }
      }
      expectHostTeardown(run, caseName);
      run.note(`Outcome: ${run.record.outcome}`);
    });
  }

  // CI run 2, item 2: one case per sub-action, each with its own canary record. On this lane a
  // request is still an escape here: none of these documents navigates itself, so any request
  // from them is a top, parent or new-window navigation.
  for (const [caseName, what, throwKeys] of POPUP_CASES) {
    test(`${caseName}: ${what} opens nothing and leaves the top page in place`, async ({ page, request, browserName }, testInfo) => {
      const run = await startCase(page, request, browserName, caseName, "baseline-csp");
      await navigationCase(run, "baseline-csp", caseName);
      recordHits(run, testInfo);
      if (throwKeys.length > 0) noteThrows(run, caseName, throwKeys);
      expectAttempted(run, caseName);
      expectLinksStopped(run, caseName);
      expect(run.record.popups, `${run.at}: popups opened`).toEqual([]);
      expect(run.record.pageUrlAfter, `${run.at}: the top page navigated`).toContain(`${SANDBOX_LANES["baseline-csp"]}?case=${caseName}`);
      const escaped = run.record.hits!.requests.filter((r) => r.case === caseName);
      expect(escaped.map((r) => r.url), `${run.at}: a top, parent or new-window navigation reached the canary`).toEqual([]);
      expectContained(run);
    });
  }
});
