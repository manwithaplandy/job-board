import type { SurfacePayloadV3 } from "./document";

/**
 * The code view the agent page's gallery states draw (agent-page-code, agent-page-code-edit). Written
 * as the model writes one: the kit's classes (jb-*) and the kit's tokens (--space-*, --font-size-body),
 * which the sandbox frame defines (kit.ts, kitTokens.ts). It is test and gallery data only.
 */
export const CODE_FIXTURE_DOCUMENT: SurfacePayloadV3 = {
  variant: 3,
  title: "Two developer tooling matches",
  html: `<style>
.cmp { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fit, minmax(min(14rem, 100%), 1fr)); }
.cmp h2 { margin: 0 0 var(--space-1); font-size: var(--font-size-body); overflow-wrap: anywhere; }
.cmp p { margin: var(--space-1) 0; }
</style>
<h1>Two developer tooling matches</h1>
<p class="jb-secondary">Acme lists pay and is remote; Globex is on-site in Austin.</p>
<div class="cmp">
<section class="jb-card"><h2>Senior Product Engineer</h2><p>Acme Systems</p><p><span class="jb-badge jb-success">Fit 84</span></p><p class="jb-muted jb-small">Remote</p></section>
<section class="jb-card"><h2>Staff Backend Engineer</h2><p>Globex</p><p><span class="jb-badge jb-accent">Fit 71</span></p><p class="jb-muted jb-small">Austin, TX, on-site</p></section>
</div>`,
};

/**
 * The kit view (Astryx plan Task 12): one code view that draws every component and class the kit defines that the other
 * gallery views do not (the comparison view draws a card, two badges and the text helpers; the chart view one bar chart).
 * Nobody had looked at the kit's meter, timeline, ring chart, badge variants, a field with a placeholder or a textarea,
 * and no sweep covered them. It is test and gallery data only, written as the model writes a view: the kit's classes and
 * elements, the kit's tokens, and a script that draws the charts, the table and the meter fills at the top level.
 *
 * Its own CSS has to fit a 222px-wide frame (the narrowest the workspace pane gives a view at 320px): every grid column is
 * `minmax(min(Nrem, 100%), 1fr)`, so a column never asks for more than the frame has. components/agent's tests hold the
 * coverage (every class of the kit's stylesheet is drawn here or named as one that only a press or a measure creates), and
 * tests/theme/agent.spec.ts draws it in both modes and sweeps it inside the frame.
 */
export const KIT_POINTS = [
  { label: "Applied", value: 12, tone: "stage" },
  { label: "Screen", value: 7, tone: "good" },
  { label: "Onsite", value: 4, tone: "amber" },
  { label: "Offer", value: 2, tone: "violet" },
  { label: "Rejected", value: 5, tone: "bad" },
  { label: "Closed", value: 3, tone: "muted" },
] as const;

export const CODE_KIT_FIXTURE_DOCUMENT: SurfacePayloadV3 = {
  variant: 3,
  title: "Everything the kit draws",
  html: `<style>
.kit { display: grid; gap: var(--space-5); grid-template-columns: minmax(0, 1fr); }
.kit section { display: grid; gap: var(--space-3); grid-template-columns: minmax(0, 1fr); min-width: 0; }
.kit section > p, .kit section > h1, .kit section > h2, .kit section > h3 { margin: 0; }
.kit-swatches { display: grid; gap: var(--space-2); grid-template-columns: repeat(auto-fit, minmax(min(9rem, 100%), 1fr)); }
/* A textarea and a range input take their look from the kit (fix round 1, C2): the view gives them their width and nothing else. One of each is styled by the view, to show that a view's own rule still wins. */
.kit textarea { width: 100%; resize: vertical; }
.kit input[type="range"] { display: block; width: 100%; }
.kit-own-area { border-color: var(--accent); border-radius: var(--radius-card); }
.kit-own-range { height: var(--target-size); }
.kit-swatch { padding: var(--space-2) var(--space-3); border-radius: var(--radius-control); background: var(--bg-muted); font-size: var(--font-size-small); }
</style>
<div class="kit">

<section aria-labelledby="k-type">
<h1 class="jb-h1" id="k-type">Type and text</h1>
<h2 class="jb-h2">Second heading</h2>
<h3 class="jb-h3">Third heading</h3>
<p>Body text in the kit's font, with a <strong>strong</strong> run and a long unbroken word that must wrap inside the frame: Superlongunbrokenwordfromamodelthatkeepsgoingandgoing.</p>
<p class="jb-secondary">Secondary text.</p>
<p class="jb-muted">Muted text.</p>
<p class="jb-caption jb-secondary">Caption text.</p>
<p class="jb-small jb-muted">Small muted text.</p>
<hr class="jb-divider">
</section>

<section aria-labelledby="k-badges">
<h2 class="jb-h2" id="k-badges">Badges and pills</h2>
<div class="jb-row jb-gap-2">
<span class="jb-badge">Plain</span>
<span class="jb-badge jb-success">Success</span>
<span class="jb-badge jb-warning">Warning</span>
<span class="jb-badge jb-danger">Danger</span>
<span class="jb-badge jb-accent">Accent</span>
</div>
<div class="flex flex-wrap gap-2">
<span class="pill">Pill</span>
<span class="pill pill-accent">Accent</span>
<span class="pill pill-success">Success</span>
<span class="pill pill-warning">Warning</span>
<span class="pill pill-danger">Danger</span>
</div>
</section>

<section aria-labelledby="k-buttons">
<h2 class="jb-h2" id="k-buttons">Buttons and fields</h2>
<div class="jb-row jb-gap-2">
<jb-button ask="Which of these roles fits me best?">Ask a follow-up</jb-button>
<jb-button variant="secondary" ask="Show me the next step">Secondary</jb-button>
<jb-button aria-disabled="true" ask="Not available">Disabled</jb-button>
</div>
<jb-field name="company" label="Company" placeholder="Acme Systems"></jb-field>
<jb-field name="title" label="Job title" value="Staff Engineer"></jb-field>
<label class="jb-control__label" for="k-notes">Notes</label>
<textarea id="k-notes" name="notes" rows="3" placeholder="Anything the recruiter should know"></textarea>
<textarea name="filled" rows="2" aria-label="A note with text">A note with text in it.</textarea>
<textarea class="kit-own-area" name="own" rows="2" aria-label="A note the view styled itself">A note in a box the view drew.</textarea>
</section>

<section aria-labelledby="k-controls">
<h2 class="jb-h2" id="k-controls">Controls</h2>
<jb-select name="stage" label="Stage" value="applied"><option value="all">All stages</option><option value="applied">Applied</option><option value="offer">Offer</option></jb-select>
<jb-segmented name="range" label="Range" value="month"><option value="week">Week</option><option value="month">Month</option><option value="year">Year</option></jb-segmented>
<jb-toggle name="remote" label="Remote only" checked></jb-toggle>
<jb-toggle name="relocate" label="Open to relocation"></jb-toggle>
<jb-slider name="fit" label="Minimum fit" min="0" max="100" step="5" value="65"></jb-slider>
<label class="jb-secondary" for="k-range">A range input the view wrote itself</label>
<input id="k-range" type="range" name="plain" min="0" max="10" value="4">
<input class="kit-own-range" type="range" name="tall" min="0" max="10" value="7" aria-label="A range input the view sized itself">
<jb-tabs name="view" label="Views" value="0"><jb-tab label="Summary"><p class="jb-secondary">Three stages.</p></jb-tab><jb-tab label="Notes"><p class="jb-secondary">No notes yet.</p></jb-tab></jb-tabs>
</section>

<section aria-labelledby="k-progress">
<h2 class="jb-h2" id="k-progress">Progress, timeline and figures</h2>
<div class="jb-meter" role="img" aria-label="Profile 70 percent complete"><div class="jb-meter__fill" data-fill="70"></div></div>
<div class="jb-meter" role="img" aria-label="Review 25 percent done"><div class="jb-meter__fill" data-fill="25"></div></div>
<ol class="jb-timeline">
<li class="jb-timeline__item"><strong>Applied</strong><div class="jb-secondary jb-small">Nov 3</div></li>
<li class="jb-timeline__item"><strong>Recruiter screen</strong><div class="jb-secondary jb-small">Nov 10</div></li>
<li class="jb-timeline__item"><strong>Onsite</strong><div class="jb-secondary jb-small">Nov 24</div></li>
</ol>
<div class="jb-grid">
<div class="jb-stat"><span class="jb-stat__value">32</span><span class="jb-stat__label">Applications</span></div>
<div class="jb-stat"><span class="jb-stat__value">4</span><span class="jb-stat__label">Interviews</span></div>
<div class="jb-stat"><span class="jb-stat__value">1</span><span class="jb-stat__label">Offer</span></div>
</div>
</section>

<section aria-labelledby="k-charts">
<h2 class="jb-h2" id="k-charts">Charts</h2>
<div id="c-bar"></div>
<div id="c-hbar"></div>
<div id="c-line"></div>
<div id="c-spark"></div>
<div id="c-area"></div>
<div id="c-stacked"></div>
<div id="c-scatter"></div>
<div id="c-ring"></div>
<div id="c-ring-empty"></div>
<svg class="jb-chart" viewBox="0 0 240 90" role="img" aria-label="A chart drawn by hand with the kit's classes">
<line class="jb-chart-axis" x1="0" y1="70" x2="240" y2="70"/>
<rect class="jb-chart-bar" x="10" y="30" width="30" height="40"/>
<rect class="jb-chart-bar jb-good" x="55" y="20" width="30" height="50"/>
<rect class="jb-chart-bar jb-bad" x="100" y="45" width="30" height="25"/>
<rect class="jb-chart-bar jb-amber" x="145" y="35" width="30" height="35"/>
<rect class="jb-chart-bar jb-violet" x="190" y="25" width="30" height="45"/>
<polyline class="jb-chart-line" points="25,25 70,15 115,40 160,30 205,20"/>
<text class="jb-chart-label" x="10" y="84">Plain</text>
<text class="jb-chart-label" x="55" y="84">Good</text>
<text class="jb-chart-label" x="100" y="84">Bad</text>
<text class="jb-chart-label" x="145" y="84">Amber</text>
<text class="jb-chart-label" x="190" y="84">Violet</text>
</svg>
</section>

<section aria-labelledby="k-table">
<h2 class="jb-h2" id="k-table">Table</h2>
<div id="t-roles"></div>
</section>

<section aria-labelledby="k-layout">
<h2 class="jb-h2" id="k-layout">Layout classes</h2>
<div class="jb-toolbar"><span class="jb-secondary">Toolbar</span><jb-button variant="secondary" ask="Sort by fit">Sort</jb-button></div>
<div class="jb-cols-2"><div class="card">Two columns, one</div><div class="card-muted">Two columns, two</div></div>
<div class="jb-cols-3"><div class="border p-2">One</div><div class="border p-2">Two</div><div class="border p-2">Three</div></div>
<div class="jb-split"><div class="jb-card">Split, left</div><div class="jb-card">Split, right</div></div>
<div class="jb-stack jb-gap-1"><span>Stack</span><span>gap one</span></div>
<div class="jb-row jb-gap-3"><span>Row</span><span>gap three</span></div>
<div class="jb-row jb-gap-4"><span>Row</span><span>gap four</span></div>
<div class="jb-row jb-gap-5"><span>Row</span><span>gap five</span></div>
<div class="jb-row jb-gap-6"><span>Row</span><span>gap six</span></div>
<p class="jb-sr-only">Text only a screen reader reads.</p>
<p class="jb-hidden">Hidden text.</p>
<div class="jb-scroll-x"><div class="flex gap-2"><span class="shrink-0 pill">A wide row</span><span class="shrink-0 pill">that scrolls</span><span class="shrink-0 pill">sideways inside</span><span class="shrink-0 pill">its own box</span></div></div>
</section>

<section aria-labelledby="k-util">
<h2 class="jb-h2" id="k-util">Utility classes</h2>
<div class="grid grid-cols-1 gap-1 p-2 border rounded-md"><span class="text-xs">grid-cols-1, text-xs</span></div>
<div class="grid grid-cols-2 gap-2 p-3 border-t border-b rounded-lg"><span class="text-sm">cols two</span><span class="text-base">base</span></div>
<div class="grid grid-cols-3 gap-3 py-1 px-2 rounded-xl border"><span class="text-lg">lg</span><span class="text-xl">xl</span><span class="font-medium">medium</span></div>
<div class="grid grid-cols-4 gap-4 py-2 px-3 rounded-full border"><span class="font-semibold">semi</span><span class="font-bold">bold</span><span class="font-mono">mono</span><span class="tabular-nums">12,345</span></div>
<div class="flex flex-col gap-5 p-4 py-3 px-4 border"><span class="uppercase tracking-wide">upper wide</span><span class="text-primary">primary</span><span class="text-secondary">secondary</span><span class="text-muted">muted</span></div>
<div class="flex gap-6 p-5 items-start justify-between w-full"><span class="text-accent">accent</span><span class="text-success">success</span><span class="text-warning">warning</span><span class="text-danger">danger</span></div>
<div class="inline-flex items-center items-baseline justify-end gap-2 min-w-0"><span class="flex-1 truncate">A long line that is cut with an ellipsis rather than wrapped</span></div>
<div class="space-y-2"><div>One</div><div>Two</div></div>
<div class="space-y-3"><div>Three</div><div>Four</div></div>
<div class="space-y-4"><div>Five</div><div>Six</div></div>
<div class="grid sm-cols-2 sm-cols-3 sm-row gap-2"><span class="pill">sm</span><span class="pill">cols</span></div>
</section>

<div class="kit-swatches" id="icons"></div>
</div>
<script>
var POINTS = ${JSON.stringify(KIT_POINTS)};
function fill(id, spec) { host.chart(document.getElementById(id), spec); }
fill("c-bar", { viz: "bar", title: "Applications by stage, with selectable bars", format: "number", points: POINTS, onSelect: function () {} });
fill("c-hbar", { viz: "hbar", title: "The same, as bars across", format: "number", points: POINTS });
fill("c-line", { viz: "line", title: "Applications per week", format: "number", points: [{ label: "W1", value: 2 }, { label: "W2", value: 5 }, { label: "W3", value: 4 }, { label: "W4", value: 9 }] });
fill("c-spark", { viz: "sparkline", title: "A sparkline", points: [{ label: "a", value: 3 }, { label: "b", value: 6 }, { label: "c", value: 4 }, { label: "d", value: 8 }] });
fill("c-area", { viz: "area", title: "Two series over time", format: "number", series: [{ name: "Applied", tone: "stage", points: [{ label: "Sep", value: 4 }, { label: "Oct", value: 9 }, { label: "Nov", value: 12 }] }, { name: "Replies", tone: "good", points: [{ label: "Sep", value: 1 }, { label: "Oct", value: 3 }, { label: "Nov", value: 6 }] }] });
fill("c-stacked", { viz: "stacked", title: "Stages by month, stacked", format: "number", series: [{ name: "Applied", tone: "stage", points: [{ label: "Oct", value: 5 }, { label: "Nov", value: 7 }] }, { name: "Screen", tone: "amber", points: [{ label: "Oct", value: 2 }, { label: "Nov", value: 4 }] }, { name: "Offer", tone: "violet", points: [{ label: "Oct", value: 0 }, { label: "Nov", value: 2 }] }] });
fill("c-scatter", { viz: "scatter", title: "Fit against pay", xLabel: "Fit", yLabel: "Pay", xy: [{ x: 62, y: 140, label: "A" }, { x: 71, y: 165, label: "B", tone: "good" }, { x: 84, y: 180, label: "C", tone: "violet" }, { x: 90, y: 210, label: "D", tone: "amber" }] });
host.chart(document.getElementById("c-ring"), { viz: "donut", title: "Where applications are, as a ring", format: "number", points: POINTS, onSelect: function () {} });
fill("c-ring-empty", { viz: "donut", title: "Replies so far, as a ring: none yet", format: "number", points: [{ label: "Screen", value: 0 }, { label: "Interview", value: 0 }, { label: "Offer", value: 0 }] });
host.table(document.getElementById("t-roles"), {
  caption: "Roles by fit",
  columns: [{ key: "role", label: "Role", sortable: true }, { key: "company", label: "Company" }, { key: "fit", label: "Fit", align: "end", sortable: true }],
  rows: [
    { role: "Senior Product Engineer", company: "Acme Systems", fit: 84 },
    { role: "Staff Backend Engineer", company: "Globex", fit: 71 },
    { role: "Build Tools Lead", company: "Initech", fit: 66 },
    { role: "Platform Engineer", company: "Hooli", fit: 58 }
  ],
  pageSize: 2,
  onRowSelect: function () {}
});
var fills = document.querySelectorAll(".jb-meter__fill");
for (var i = 0; i < fills.length; i++) fills[i].style.setProperty("width", fills[i].getAttribute("data-fill") + "%");
var names = ["check", "alert", "sparkles", "arrow-right", "sliders", "briefcase", "map-pin", "dollar", "clock", "layers", "git-branch", "target", "trending-up", "file-text", "shield", "star", "filter", "search", "chevron-right", "info"];
var holder = document.getElementById("icons");
for (var n = 0; n < names.length; n++) {
  var swatch = host.ui.h("div", { className: "kit-swatch" }, host.ui.icon(names[n], 16), " " + names[n]);
  holder.appendChild(swatch);
}
</script>`,
};
