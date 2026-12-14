# Dashboard UI contracts

Run the commands on this page from `dashboard/`. Use the [design reference](superpowers/specs/2026-12-07-astryx-sunny-side-design.md)
and the [Astryx integration notes](superpowers/plans/2026-12-07-astryx-sunny-side-proof.md)
for the reasoning behind each component choice. The public `/ui-gallery` shows the
components together. Its fixtures use local data and stubbed actions.

## Theme and layout

- Edit `themes/sunny/palette.ts` for light and dark colour pairs. Sunny side uses
  warm white, plum interactions and a marigold primary fill. Keep marigold out of
  text, outlines and icons. Aubergine uses dark plum surfaces and lilac accents.
  Keep the numeric fit scale in `lib/rolefit/fit.ts`.
- Edit `themes/sunny/sunnyTheme.ts` for type, spacing, radius, tokens and component
  overrides. Body and headings use Outfit. Fix shared control sizes here so
  every page and pointer type gets the same 44 by 44 CSS pixel minimum.
- `app/globals.css` loads the Astryx reset, library styles, generated theme and
  shared layout sheets in that order. Keep component-specific layout CSS next
  to its component and reference theme properties. Unlayered CSS takes
  precedence over Astryx's layered defaults.
- The root layout places the small script from `lib/theme.ts` in the head. It
  reads the `rolefit-theme` cookie in the browser before paint, falling back to
  the system scheme. This keeps public entry and gallery pages static.
  `app/providers.tsx` supplies the theme and navigation adapters. Selecting a
  mode needs no server refresh. A page restored from browser history rereads
  the choice. In-app links use Next navigation with prefetch disabled.
- Authenticated pages use the shared Astryx app shell, which supplies the main
  landmark. The signed-in home is the agent at `/`. The public board is at
  `/board`. Use the entry shell for authentication and onboarding.
- Use Astryx controls, `Link` for navigation and `Button href` for a link
  presented as an action. Use the shared form components for submissions.
  Astryx controlled fields submit their value under `htmlName`. Pass
  `MENU_MAX_HEIGHT` from `components/ui/menuSize.ts` to `DropdownMenu` as
  `menuMaxHeight` so the popup and its contents agree on the height of ten rows.
  Use `useAppToast` for notifications.

After changing theme source or upgrading Astryx, run the following checks and
commit the regenerated files under `themes/sunny/built/` together with the source.
A package upgrade can change the generated CSS even when the palette is unchanged.
Keep the CLI, core and neutral theme versions aligned.

```sh
npm run astryx -- doctor
npm run theme:build
npm run theme:check
npm run test:ui-contract
npm run test:theme
```

### Icons

Pass a Lucide component from `lucide-react` to Astryx `Icon`. Give each
`IconButton` an accessible `label`. Use the following mapping when updating
examples that still refer to the retired names.

| Previous name | Lucide component |
| --- | --- |
| `alert-triangle`, `warning` | `TriangleAlert` |
| `arrow-left`, `arrow-right` | `ArrowLeft`, `ArrowRight` |
| `check`, `check-circle` | `Check`, `CircleCheck` |
| `chevron-down`, `chevron-right`, `chevron-up` | `ChevronDown`, `ChevronRight`, `ChevronUp` |
| `close`, `edit`, `refresh` | `X`, `Pencil`, `RefreshCw` |
| `copy`, `download`, `upload` | `Copy`, `Download`, `Upload` |
| `git-branch`, `layers`, `panel-right` | `GitBranch`, `Layers`, `PanelRight` |
| `menu`, `plus`, `search`, `sliders` | `Menu`, `Plus`, `Search`, `SlidersHorizontal` |
| `sparkle`, `sparkles`, `star` | `Sparkle`, `Sparkles`, `Star` |

## Source guardrails

`lib/uiContract.ts` checks application, component and theme source. Run
`npm run test:ui-contract` to check both the source and the route inventory.
Each rule has an intentionally invalid example under
`app/__fixtures__/ui-contract`. When changing a rule, check that its example
still fails with that exact code and add a nearby valid case.

| Code | What to check |
| --- | --- |
| `legacy-ui` | Retired classes, custom properties and primitive imports stay out of all three roots. |
| `raw-control` | Use an Astryx control. Hidden form values and the labelled native file pickers have narrowly scoped handling. |
| `unapproved-action` | Render actions through the shared link or button API. |
| `unicode-control-icon` | Give an icon action a Lucide icon and a text alternative. |
| `unapproved-svg-icon` | Source SVG belongs in the fit-score ring or a marked data visualization. |
| `inline-geometry` | Prefer layout props. The finite list of exceptions names the function requiring computed geometry. |
| `raw-theme-value` | Colour literals belong in the palette, the fit scale, `lib/rolefit/resumePdf.ts` or `lib/inviteEmail.ts`. |
| `undersized-target` | Keep interactive controls at least 44px high, including compact views. |
| `overflow-risk` | Keep wide data inside its own scrolling region so the page fits a phone. |
| `missing-shared-shell` | Use the shared shell for authenticated routes. |
| `undocumented-compact-density` | Reserve compact sizing for Analytics and Admin under `app/` or `components/`. |

The unit suite also checks server/client module boundaries, the hex colour
allowlist and generated styles. The browser theme tests check both modes,
including contrast, keyboard navigation, touch targets, form behaviour and
gallery isolation. The reading check includes avatar initials and fit-score
text. On touch devices it measures the date field’s visible overlay. They run without screenshot comparisons.

## Screenshot regression suite

`tests/visual/routes.ts` lists every page. Public fixtures exercise the same
components as production, including the board's detail pane and job list.
Test drivers declare their covering spec and do not produce screenshots.
The matrix covers 1440×1000 and 390×844 in both modes. The agent workspace
checks in `tests/visual/agent-page-widths.spec.ts` also cover widths of 375,
768, 1024, 1280, 1440 and 2000px. They check pane placement, chart text,
tab focus and scroll behaviour. Narrow views include element captures for
sandbox content that might otherwise fall below the viewport. After checking
the actual phone layout and full page, the extra capture can use a taller
viewport to fit a scrolling view. It must preserve the view's width, show the
entire view inside the panel and restore the original viewport afterwards.

Before masking live data, `tests/visual/runtime-contracts.ts` checks document
width, browser-default styling, target sizes and SVG provenance. Each spec
then checks its layout. Measure the visible field, selectable card or file
picker label for its native input, and measure embedded actions independently.
Links in marked reading and consent copy and Markdown paragraphs keep their
text height. Use `data-reading` on a legal article or a link within a sentence
and `data-consent` for the sign-up text. A focused skip link must meet the
same size requirement as the other controls.

The comparison threshold is 0.2 per pixel with a maximum differing pixel ratio
of 0.5%. Declare any changing region in the reviewed route inventory. Commit
baselines under `tests/visual/__screenshots__` and keep traces, reports and
authentication state local.

The canonical screenshot baseline platform is the pinned Playwright Linux container
(`mcr.microsoft.com/playwright:v<version>-noble` on `ubuntu-24.04`, where `<version>` is the
exact `@playwright/test` pin in `dashboard/package.json`). Both public and authenticated CI
comparisons run in it so committed screenshots are never evaluated with a different font
rasterizer. Upgrading Playwright means bumping the pin and the image tag together and
regenerating every baseline. `playwright.config.ts` refuses `--update-snapshots` on any
platform other than Linux.

Use the individual public checks locally or supply the test identities for the full matrix.

```bash
VISUAL_BASE_URL="https://your-preview.vercel.app" \
VISUAL_AUTH_EMAIL="..." \
VISUAL_AUTH_PASSWORD="..." \
VISUAL_ONBOARDING_EMAIL="..." \
VISUAL_ONBOARDING_PASSWORD="..." \
VERCEL_AUTOMATION_BYPASS_SECRET="..." \
npm run test:visual
npm run test:visual:public       # committed, always-on public CI subset
npm run test:visual:update       # Linux only; use scripts/visual-baselines-docker.sh elsewhere
```

The four identity credential variables belong to dedicated synthetic test identities and
must never be committed. The established identity must render the agent page and profile routes; the
profile-less identity must render `/onboarding` without redirecting. The full local command
creates isolated, disposable Playwright storage states beneath
`test-results/visual-auth/`, fails explicitly when any credential or expected redirect is
wrong, runs the comparisons, and leaves the ignored state files available only for local
cleanup. Delete them after use.

Ordinary pull-request CI continues to run the public/deterministic gate without secrets.
Authenticated coverage is a separate workflow, `Authenticated visual`, started by Vercel's
`repository_dispatch` event (`vercel.deployment.success`) for successful Preview
deployments, so it always runs the workflow file from `main`. A secret-free first job
runs only when the deployed commit belongs to an open pull request from this repository
whose author is a person, not a bot, and posts the commit status `Authenticated visual`
(pending, then success or failure) on that commit. The comparison job checks out the exact
deployed SHA, validates the HTTPS `*.vercel.app` URL as the first executable step after
checkout, rejecting userinfo and non-default ports before any installation, and uses the
GitHub Environment `visual-test`, which exists to scope the secrets below to this job.
That environment must define `VISUAL_AUTH_EMAIL`, `VISUAL_AUTH_PASSWORD`,
`VISUAL_ONBOARDING_EMAIL`, `VISUAL_ONBOARDING_PASSWORD`, and
`VERCEL_AUTOMATION_BYPASS_SECRET`; a boolean-only presence
preflight runs before installation, while raw credentials are exposed only to the
browser steps that need them. Identity credentials remain exclusive to authentication setup;
the setup and comparison steps receive the deployment URL and Vercel bypass secret. Following
[Vercel's Protection Bypass for Automation guidance](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation),
Playwright sends `x-vercel-protection-bypass` and
`x-vercel-set-bypass-cookie: true` as HTTP headers so navigation and follow-up browser requests
reach the protected preview. Never put the bypass secret in the preview URL. An `always()`
cleanup removes both generated state files. Authentication setup, authenticated
comparison, and the aggregate credential-bearing command disable Playwright tracing so
session material cannot enter `trace.zip`; video is also disabled and credential-bearing CI
does not generate an HTML report. Public-only comparisons still retain failure traces. The
authenticated failure artifact uploads PNG comparison evidence only, excluding error context,
headers, traces, and authentication state. Do not restore the obsolete storage-state JSON secrets.

Baseline changes are review artifacts: update only after intentional UI changes, inspect
every changed PNG, and commit the PNGs with the implementation. Never use
`--update-snapshots` merely to make a failing comparison green.
Generate baseline updates with the `Visual baselines` workflow: dispatch it from `main`,
name the pull request's branch, and pick the `public` or `authenticated` scope (the
authenticated scope also needs the branch's Vercel Preview URL and uses the `visual-test`
secrets). It renders in the pinned container and commits only PNGs under
`dashboard/tests/visual/__screenshots__` to that branch; it never writes to `main` and never
force-pushes. Its commit does not start CI by itself, so CI results appear with your next
push to the branch. For public screens you can also run
`dashboard/scripts/visual-baselines-docker.sh` locally with Docker. Before merging,
inspect every changed PNG at both viewports and themes in the pull request diff and approve
it through normal review. Comparison CI never updates snapshots automatically.
Never loosen screenshot tolerances to absorb a platform mismatch; investigate the runner or
create separately reviewed baselines.
