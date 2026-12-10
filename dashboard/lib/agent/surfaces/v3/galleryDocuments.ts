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
