# Dashboard conventions

## Data boundaries: never `as`-cast a jsonb column

jsonb columns cross the DB boundary as `unknown`. postgres.js returns a jsonb **string
scalar** (from a double-encoded write) as a JS **string**, so an unvalidated
`row.some_json as SomeShape` cast can let a string reach React, where an unguarded
`.map` crashes the page (this happened: see the `application_packages` résumé crash).

Rules:
- Every jsonb read goes through a **total parser** that unwraps and validates, returning
  a valid typed value or `null` — never a bare `as` cast.
- Colocate parsers with the type they parse (see `lib/rolefit/packageCodec.ts`, `lib/rolefit/greenhouseQuestions.ts`, `lib/rolefit/boardFilters.ts`). zod is allowed anywhere it fits (pinned `^4.6.7`): use it as a total parser through `parseOrNull` in `lib/zodParse.ts` (`safeParse` to a value or `null`). Hand-rolled total parsers remain fine. One schema per shape, shared by the LLM-output check and the storage read.
- The same parser validates both the storage read AND the LLM/HTTP generation output, so
  "valid shape" has one definition and serialize/deserialize can't drift.
- Broaden the review heuristic: any `as SomeShape` on a value that crossed a process,
  network, or storage boundary is a claim needing evidence. The database is such a boundary
  — it replays data written by every past code version and every manual write.

<!-- ASTRYX:START -->
Astryx v0.7.20 · 178 components
CLI: run every command as `npx astryx <cmd>` (shown below as `astryx ...`).

SETUP (once, in app entry e.g. main.tsx) — without these, components render unstyled:
  import "@astryxdesign/core/reset.css";
  import "@astryxdesign/core/astryx.css";

WORKFLOW — start every page from a template, never from scratch:
1. `astryx build "<idea>"` — names the template to scaffold from and the parts it lacks.
2. `astryx template <name> <path>` — scaffold it; keep its frame, gap and padding; replace the content.
3. `astryx component <Name>` to read props before using one; `astryx template <Block>` prints a block example to read for a part it lacks. Astryx names differ from other libraries: buttons, badges, tokens and tabs take their text in `label` (Text, Heading and Link take children), booleans start with `is` or `has` (`isOpen`, `isDisabled`), and every input takes `value` and `onChange`.
Changing an existing page? Keep it: skip step 2 and add components inside its sections; read a block example when it helps.
Before you deliver a build, run `astryx doctor --built <dir>`; don't deliver it if it fails.
When asked to share a page as one file, run `astryx experimental export <page.tsx>`: the file opens anywhere and its controls work; `--reverse` gets the source back.

RULES:
- No <div> — components handle all layout and spacing.
- Read `astryx docs layout` before changing a template's frame.
- Dense data = rows (Table, List/Item), not Card-wrapped lists. Badge = counts only.
- Style with component props first, then tokens (var(--color-*|--spacing-*|--radius-*)). No raw hex/px. No StyleX/Tailwind compiler here — don't use xstyle/utility classes directly. Some templates use StyleX and need a compiler plugin; see `astryx docs styling-overview`.
- Palettes and custom colors go through the theme, never :root overrides; so does a denser or roomier app, never gap and padding changes page by page. A change to one kind of part (the sidebar, its selected item, the gaps in a form) is a theme change too, not props on one page. Run `astryx theme add <slug>` to import; in code, extend an imported theme to customize it; `theme eject <slug>` only forks source. See `astryx docs theme`.
- SELF-CHECK: re-read the file; replace any raw <div>/<span>, imported .css/@apply, or hardcoded #hex/px with the component or a token.

`astryx help` lists every command. Key ones beyond the workflow:
  search "<query>"   find any component / hook / doc / template
  discover <words>   integrations you could add
  docs <topic>       getting-started, principles, tokens, theme … (`astryx docs` lists all)
  docs cli           commands and API reference
  docs authoring     build an integration package, and every field it holds
  upgrade --from <old version> --apply   run after a dependency bump
To remove this block, run `astryx init --remove-agents`, which removes it from the agent files at the project root and in the folder you run it in; from any other file it leaves, delete everything from ASTRYX:START to ASTRYX:END.
<!-- ASTRYX:END -->
