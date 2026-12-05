# Agent workspace pane: design spec

Date: 2026-12-03. Status: draft for Andrew's approval ("spec 10"). Reviewed once by Astra (GPT-6.2) and Carbon (Gemini 4); section 18 lists what their reviews changed.

Grounding: `main` at `52e5ef90` (after PR #84), `docs/superpowers/specs/2026-11-19-agent-first-redesign-design.md` ("spec 05"), `2026-11-27-agent-inline-ui-design.md` ("spec 08"), `2026-11-30-adaptive-hybrid-genui-design.md` ("spec 09"), and the code named below. Paths are relative to `dashboard/` unless they start with `supabase/` or `docs/`.

How to read this doc:

- **Decided:** Andrew chose it in the brainstorm on 2026-12-03. The spec must deliver it.
- **Call:** my choice where Andrew left room. Each is listed again in section 17 so it can be overturned.
- **Builder:** left to whoever plans and builds it.

---

## 1. Why

Views are placed inside the chat transcript at the point where the agent made them. Andrew's words: "it builds elements that I have to scroll above and below to see the agent's responses, and I have to scroll up and down to go between views." Only views the agent marks `displayMode: "canvas"` open beside the chat, and only at 1100px and wider (spec 09 section 6).

A second cost: when the user asks for a small change, the agent resends the whole view (`present` with `surfaceId`, `lib/agent/tools/present.ts`). Output tokens are the expensive part of a turn.

## 2. Goals, non-goals, anti-goals

### Goals

- **G1 (Decided).** On large screens the chat is on the left and one workspace for the conversation is on the right. Nothing the user works with is placed in the transcript.
- **G2 (Decided).** The agent changes the workspace across turns by changing elements in place or adding tabs. With more than one tab, a tab bar across the top of the workspace switches between them.
- **G3 (Decided).** Edits are incremental. A small requested change sends a small tool call, not a regenerated view.
- **G4 (Decided).** The workspace is drawn by the app, like a single-page app, not one iframe per tab.
- **G5 (Decided).** Conversational items stay in the chat: questions the agent asks the user, memo approve/decline cards, and spend confirmations.
- **G6 (Decided).** On small screens there is no split. The chat and the workspace are two panes the user swipes between.
- **G7 (Decided).** Every stored view works on phone and desktop from the same stored copy, with no rebuild.
- **G8 (Decided).** Code views (model-written HTML and JavaScript) get find-and-replace edits, and the whole code view feature can be turned on and off with a flag, without a deploy.
- **G9 (Decided).** Every accepted edit saves a full copy of the workspace in the existing `agent_surfaces` table. Storage growth is documented and tracked.
- **G10 (Decided).** Every view shows live data. Jobs, scores, pay, metrics, shortlist state and application rows are read from the database each time a workspace is loaded. A stored workspace holds what to show (ids and metric definitions), never the values.
- **G11 (Decided).** Each conversation has its own workspace and nothing else's. A new conversation starts with no workspace. A workspace never shows, copies or refers to anything made in another conversation.

### Non-goals

- Any weakening of the sandbox protections in spec 05 section 10, spec 08 section 10 and spec 09 section 5.1. They stay exactly as built.
- A database migration. Section 6.5 shows why none is needed. If a builder finds one is needed after all, that is a stop-and-ask moment, and it goes alone in its own PR per `docs/runbooks/migrations-cd.md`.
- A version browser, a restore control, or an undo button for workspace edits. Versions are stored, so these can be added later (section 16).
- Moving old versions to blob storage, or deleting them (section 13).
- A new feature flag service (section 12).
- Changes to `/shortlist`, `/applications`, `/looking-for`, `/documents` or `/analytics`.
- Paid eval or matrix runs. None happens without Andrew.

### Anti-goals (it fails if any of these is true, even if everything works)

- The user still has to scroll the transcript to find or return to a view.
- Asking for a one-field change makes the agent resend a whole tab.
- An agent edit resets what the user set by hand (slider positions, the tab they were on, where they had scrolled to).
- A failed edit wipes or replaces the workspace.
- A view that works on desktop overflows sideways or becomes unusable on a phone.
- A tab shows a score, a pay figure, a count or a status that the database no longer holds.
- Anything from one conversation appears in another's workspace.

---

## 3. What this supersedes

| Earlier rule | New rule |
|---|---|
| Spec 08 section 4.1: every view renders inside the assistant message | No view renders in the transcript. A one-line receipt stands where the edit happened (section 9). |
| Spec 08 section 6: Expand opens a view over the whole viewport | The expand sheet is removed. Large screens always show the workspace beside the chat; small screens use the two-pane swipe (section 10). |
| Spec 09 section 3.1: two view tools, `present` and `present_visual` | One tool, `edit_workspace` (section 7). `present` and `present_visual` leave the tool set. |
| Spec 09 sections 3.2 rule B and 6.2: `displayMode` picks inline or canvas | `displayMode` has no effect. Stored rows that carry it still parse. |
| Spec 09 section 6.2: canvas anchor card, sandbox docked over the canvas by CSS geometry | Removed. A code view mounts inside its tab and never moves. |
| Spec 08 section 4.4: `maxViewsPerTurn = 3` | 3 accepted `edit_workspace` calls per run (section 6.4). |
| Spec 09 section 3.1: an invalid `present` payload stores `fallbackSurface` | An invalid edit stores nothing and leaves the workspace as it was (section 7.4). |
| Spec 09 section 4.2: `IntakeForm` and `MemoProposal` are view sections | They are no longer workspace elements. `ask_user` and `propose_memo_change` draw their cards in the chat (section 9.2). |
| Spec 05 and spec 09 section 3.1: a view is drawn from the `gathered` snapshot stored on its row | A view is drawn from data read live when it is loaded (section 8). The stored snapshot is a record of what the agent read, and is never shown. |

Everything else in specs 05, 08 and 09 stands: turn persistence, `StepsRow`, the `ask` bridge and its rate limits, `view-` message write-stripping, RLS, `ConfirmCard`, `UndoToast`, the reactive native sections and their client-side state, the sandbox kit.

---

## 4. What the code does today

| Behaviour | Where |
|---|---|
| A view is a row in `agent_surfaces`; an update is a new row whose `supersedes` names the old one. Rows are grouped into chains. | `lib/agent/surfaces/store.ts`, `groupChains` in `lib/agent/surfaces/host.ts` |
| An update resends the whole payload. A `surfaceId` that names no row of this thread is ignored and a new chain is started silently. | `storeSurface` in `lib/agent/tools/present.ts` |
| A native view is 1 to 6 typed sections drawn by host React components, sharing one client-side state object per view. | `lib/agent/surfaces/native/schema.ts`, `components/agent/native/NativeSurfaceRenderer.tsx` |
| Facts are bound by id to the row's own `gathered` snapshot, taken when the view was made. A view keeps showing those values however the database changes. Only ids read this turn validate. | `validateNativeSurface` in `lib/agent/surfaces/native/validate.ts`; `hostSurface` in `lib/agent/surfaces/host.ts`; `ctx.gathered` starts empty each turn (`lib/agent/loop.ts`) |
| Application package rows, memo proposals and the catalog clock are the exception: they are read live when a row is shown. | `loadBlockRows` in `lib/agent/surfaces/host.ts` |
| A stored metric carries the definition it was run from, so it can be run again. | `MetricResult.spec` in `lib/workspaces/types.ts`; `runMetric` |
| A code view is a variant 3 row holding one HTML document of at most 60,000 bytes, mounted in a sandboxed iframe keyed by the row id. A new row id builds a new frame. | `lib/agent/surfaces/v3/document.ts` (`V3_LIMITS`), `components/agent/sandbox/SandboxFrame.tsx` (the effect keyed on `surface.id`) |
| Code views are already behind an operator switch: `agent_variant3_enabled` in `app_settings`, set from the admin page, read with a 60 second cache. Off means the tool is not offered and no frame is mounted. | `lib/appSettings.ts`, `components/admin/AgentSettings.tsx`, `attendedInteractiveTools` in `lib/agent/tools/index.ts`, `canMountSandbox` in `lib/agent/surfaces/v3/mount.ts` |
| Views render inline in stream order. A canvas view opens in `CanvasPane` at 1100px and wider. | `MessageView`, `chainView` and `splitCanvasChain` in `components/agent/AgentChat.tsx`; `components/agent/useCanvasLayout.ts` |
| One live turn per conversation: a second is refused with 409. | `startRun` in `lib/agent/runs.ts` (`FOR UPDATE` on the thread row) |
| `ask_user` questions are shown as a plain list. A memo proposal's approve/decline card exists only as a view section. | `AskUserQuestions` in `AgentChat.tsx`; `MemoDiffBlock` and `IntakeQuestionsBlock` in `components/agent/blocks/` |
| The page reads at most 50 surface rows per conversation. | `THREAD_SURFACES_MAX` in `lib/agent/surfaces/store.ts` |
| Rows are inserted only through `agent_save_surface` (payload at most 256 kB, gathered at most 1 MiB). `authenticated` has `SELECT` only; there is no delete path. | `supabase/migrations/20261125070100_agent_audit.sql` |
| Native sections respond to the viewport width, not to the width of the box they are in. | `@media (max-width: 639px)` in `components/agent/native/native.css`; `@media (max-width: 760px)` in `components/agent/blocks/blocks.css` |

---

## 5. Approaches considered

Three ways of saving and editing the workspace were compared. Astra (GPT-6.2) and Carbon (Gemini 4) each wrote an independent proposal; both agreed with the tool shape below and differed on storage.

1. **Each view becomes a tab; updates still replace the whole view.** Least work: no new data model. Rejected because it fails G3.
2. **One workspace document, edited by a list of operations, with a full copy saved per accepted edit in `agent_surfaces`.** No database change; loading is one read; old versions stay as rows. Costs duplicated storage per edit. **Chosen by Andrew.**
3. **The same operations, saved as shared pieces in new tables, with the database rejecting an edit made against a stale version.** Stricter and leaner on storage, but needs a migration and more code before anything is visible. Not chosen. The collision it guards against is handled here without new tables: a conversation runs one turn at a time (`startRun`), and each edit runs in one locked transaction that reads the head and numbers the new version (6.2). Versions are immutable in both designs, so moving to this later stays open.

On the tool shape, Andrew floated an `add_tab` tool plus a way to fill the tab. The idea is kept: the app creates the tab with fixed formatting and the agent supplies only its name and elements. It is one operation inside a single tool, not a tool of its own, because every extra tool call is another model step that resends the conversation, and the user would see an empty tab before its contents.

---

## 6. The workspace data model

### 6.1 Shape

A conversation has at most one workspace, and a workspace belongs to exactly one conversation (G11). A new conversation has none until the agent's first edit in it. Every row a workspace refers to (a code view, a legacy view, an earlier version) is checked to be a row of the same conversation and the same user; a reference to any other row is refused. What is shared between conversations is the user's own account data (their jobs, reviews, shortlist, applications), which every workspace reads live, not anything a conversation made.

A workspace is an ordered list of tabs; a tab is a named, ordered list of elements; an element is one typed component with a stable id.

```ts
// lib/agent/workspace/schema.ts (new). One zod schema, used for the tool result and the storage read.
type Slug = string; // ^[a-z0-9][a-z0-9-]{0,39}$

interface WorkspacePayload {
  variant: 1;
  version: 3;
  /** 1 for the first version, then +1 per accepted edit. Set by the server under the lock of 6.2. */
  rev: number;
  /** The tab the newest edit added or changed, or null. Set by the server, never by the model. */
  focusTabId: Slug | null;
  tabs: WorkspaceTab[]; // 0..10
}

interface WorkspaceTab {
  id: Slug; // unique in the workspace
  label: string; // 1..40 chars
  /** Starting values for the tab's client-side controls (spec 09 section 4.1). */
  state?: ReactiveSurfaceState;
  elements: WorkspaceElement[]; // 1..6
}

type WorkspaceElement = { id: Slug } & ( // id unique in the whole workspace
  | TradeoffMatrix | ApplicationWorkspace | FunnelDiagnostic | JobSpotlight | ProfileSummary | Callout // as in native/schema.ts
  | { type: "CodeView"; title: string; surfaceId: string }   // a variant 3 row of this conversation
  | { type: "LegacyView"; title: string; surfaceId: string } // a row made before this spec
);
```

- **Call:** ids are short slugs the model picks (`"compare"`, `"stripe-prep"`). They cost fewer tokens than uuids, the model can name a thing and use it in the same call, and the server rejects a duplicate.
- **Call:** element ids are unique across the whole workspace, so an edit names an element without naming its tab.
- **Call:** reactive state is per tab, not per workspace, so two comparison tabs do not share one set of sliders.
- `IntakeForm` and `MemoProposal` are not element types (G5).
- **A stored element holds bindings, not values** (G10): job ids, and for `FunnelDiagnostic` the metric **definitions** (`MetricSpec`) in place of today's `metricRef` indexes into a snapshot. The model still writes a `metricRef` for a metric it ran this turn; the server swaps it for that metric's definition before storing (7.1).
- A `CodeView` element holds no HTML. The document stays in its own variant 3 row, so a native edit never copies up to 60 kB of HTML, and the sandbox's row-keyed rules (`ownsVariant3Surface`, `markSurfaceFailed`, `canMountSandbox`) keep working unchanged.
- `CodeView` and `LegacyView` are always part of the **stored** schema, whatever the code view flag says. The flag gates making, editing, reading and mounting them (section 12), never whether a stored workspace parses.
- A workspace may have no tabs (the agent removed the last one). The pane then hides. A stored empty workspace is still the conversation's workspace: it is not replaced by the projection of 6.3.

### 6.2 Storage and versions

- Each accepted `edit_workspace` call stores one new `agent_surfaces` row: `variant = 1`, `payload` = the whole `WorkspacePayload`, `supersedes` = the previous workspace row (null for the first), `gathered` = what this turn's tools read (`ctx.gathered`, exactly as a view row stores it today), `outcome = 'valid'` or `'repaired'`. The stored `gathered` is a record for audit and evals of what the agent saw when it made the edit. The page never draws from it (section 8).
- **The head.** The conversation's workspace is the row with the highest `rev` among its rows whose payload parses as `WorkspacePayload`. It is never picked by `created_at`: that column is the transaction's start time, so it can disagree with the order in which edits were accepted, and a code view row stored in the same transaction shares it.
- **One transaction per edit.** It (1) takes a per-conversation transaction lock (an advisory lock keyed by the conversation, as `runs.ts` already takes per-user ones); (2) checks that the calling run is still the conversation's live interactive run, so a late tool call from a run that was aborted as stale writes nothing; (3) reads the head; (4) applies and validates the ops; (5) stores any code view rows and then the workspace row with `rev = head.rev + 1`. It opens no second connection while holding the lock (the pool has three). Two `edit_workspace` calls in one model step therefore run one after the other, the second on the first's result.
- **Referenced rows.** A `CodeView` or `LegacyView` row is loaded by its id, checked for owner and conversation, in one batched read. It is never found through `listThreadSurfaces`, whose 50-row window fills with workspace versions.
- A `CodeView` row stores a variant 1 `fallback_payload`, as variant 3 rows do today; `canMountSandbox` refuses a row without one.
- Older workspace rows are the version history. Nothing reads them in this spec.
- **Builder:** `fallback_payload` for a workspace row. The column is nullable; store what keeps `parseStoredSurface` and the legacy readers total.

### 6.3 Old conversations

Rows made before this spec are untouched and still parse through `parseStoredSurface`.

- A conversation with no workspace row gets a **projected** workspace, built in memory on read: each legacy chain's latest row becomes one tab holding one `LegacyView` element. The label is the row's title cut to 40 characters, or "View 1", "View 2" when it has none. Nothing is written.
- The projection takes the newest 10 chains. It selects chain heads first and limits second, so a chain with many updates cannot push the others out of the 50-row window.
- A `LegacyView` renders its row through the existing `SurfaceHost`, whole, including any `IntakeForm` or `MemoProposal` section the row holds. **Call:** old rows are not split; there are 13 conversations today.
- A `LegacyView` shows live data too (section 8.3). Its row's stored snapshot says which jobs and metrics it shows; the values are read again.
- The projection stays inside its conversation: it is built only from that conversation's own rows.
- The agent's first edit in such a conversation starts from the projected workspace, so the saved version keeps the old tabs. The agent may move, rename or remove a `LegacyView` tab or element; it cannot change the element's fields.

### 6.4 Limits

| Limit | Value |
|---|---|
| Tabs per workspace | 10 |
| Elements per tab | 6 |
| Operations per `edit_workspace` call | 12 |
| Accepted `edit_workspace` calls per run | 3 |
| Code edits per `edit_code` operation | 8 |
| Metric definitions a workspace holds | 30 (each is a query run when the workspace loads) |
| Workspace payload | 256 kB (the existing database cap) |
| Gathered data per row | 1 MiB (the existing database cap) |

An edit that would pass a limit is an error that says which one. `add_tab` at 10 tabs tells the model to remove a tab in the same call; nothing is evicted automatically. A run is one model turn; a turn that continues after an approval is a new run with its own count.

### 6.5 Why no migration

`agent_surfaces.variant` already allows 1; `payload` is free-form jsonb checked only for being an object; `supersedes` already links versions; `agent_save_surface` already takes everything a workspace row needs. Workspace rows are told apart from legacy variant 1 rows by `version: 3` in the payload, the way spec 09 told its rows apart with `version: 2`.

---

## 7. The agent's tool: `edit_workspace`

### 7.1 Input

```ts
edit_workspace({ ops: Op[] }) // 1..12, applied in order, all or nothing

type Op =
  | { op: "add_tab"; tabId: Slug; label: string; elements: NewElement[]; state?: ReactiveSurfaceState; after?: Slug }
  | { op: "rename_tab"; tabId: Slug; label: string }
  | { op: "remove_tab"; tabId: Slug }
  | { op: "set_tab_state"; tabId: Slug; state: ReactiveSurfaceState }
  | { op: "add_element"; tabId: Slug; element: NewElement; after?: Slug | null } // null = first
  | { op: "set_element"; elementId: Slug; set?: Record<string, unknown>; unset?: string[]; addJobIds?: string[]; removeJobIds?: string[] }
  | { op: "move_element"; elementId: Slug; tabId?: Slug; after?: Slug | null }
  | { op: "remove_element"; elementId: Slug }
  | { op: "edit_code"; elementId: Slug; edits: { find: string; replace: string }[] }; // 1..8

// A native element as in 6.1, or a new code view carrying its document:
type NewElement = NativeElement | { id: Slug; type: "CodeView"; title: string; html: string; hostActions?: ActionIntent[] };
```

- `set_element` merges `set` into the element's top-level fields and deletes the fields in `unset`. Each element type has an **allowlist** of fields it accepts; anything else is an error. `id`, `type` and `surfaceId` are on no allowlist. A `CodeView` accepts only `title`. A `LegacyView` accepts nothing.
- `addJobIds` and `removeJobIds` apply to a `TradeoffMatrix`, so "add Acme to the comparison" sends one id, not the list.
- "Hide the weight sliders" is `{ op: "set_element", elementId: "matrix", set: { showWeightSliders: false } }`.
- `after` names the tab or element to insert after. Left out, the new thing goes last.
- Removing a tab's last element is an error that tells the model to use `remove_tab`. Removing the last tab is allowed and leaves an empty workspace (6.1).
- A `metricRef` in an op names a metric the agent ran this turn. The server swaps it for that metric's definition before applying the op (8.4).
- A new `CodeView` carries its `html`. The server validates it (`validateSurfaceV3`, with this turn's gathered data for host action grounding), stores it as a variant 3 row, and puts the row's id in the element. The model never writes a `surfaceId`.
- Tab labels and titles are model text. They pass the same character filter as confirm card text (`UNSAFE_CHARS` in `lib/agent/actions/confirm.ts`) before they are stored.
- Moving a code view to another tab rebuilds its frame, because a frame cannot change its parent in the page without reloading.
- **Builder:** the exact field names, each type's allowlist, and whether `set_element` needs more list helpers than the two job ones.

### 7.2 Code view edits

`edit_code` changes a code view's document without resending it.

- Each `find` must occur **exactly once** in the document as it stands after the edits before it. Zero or several matches is an error naming the edit and the count.
- The server rebuilds the document, then validates **the whole result** through `validateSurfaceV3` (the schema, `checkV3Static`, the 60,000 byte cap, host action grounding). An edit is never trusted as a fragment.
- A passing result is stored as a new variant 3 row that supersedes the old one, and the element's `surfaceId` moves to it. The frame for that element is rebuilt; no other frame reloads. State inside the rebuilt frame is lost. **Call:** accepted for now (section 16).
- **A failed code view stays failed.** `edit_code` is refused on a row that `canMountSandbox` refuses (a recorded runtime failure, a fallen-back row). Otherwise an edit would mint a fresh, mountable row from a document the sandbox had already rejected. The agent replaces such a view with a new one instead.
- The new row keeps the old row's bindings unchanged (the job ids and metric definitions its stored `gathered` names). `edit_code` does not change host actions, so it needs no new data, and the set of things a frame can see (`sandboxSnapshot`) never grows through edits.
- The model needs the current text to quote from. `read_workspace` (7.3) returns it.

### 7.3 How the agent knows what is there

- **An index, kept in the history.** The index lists each tab's id and label, and each element's id, type and bindings (job ids, each metric's name, flags that are set). For a code view: its title. No prose, no HTML. It is built from the stored head.
- **Where it goes.** Every `edit_workspace` result carries the index of the workspace as that edit left it, and every `read_workspace` result carries the current one. Tool results are stored with the reply and replayed, so the newest index is normally already in the history, at a fixed place. When the messages sent hold no result at the head's `rev` (an old conversation whose workspace is projected, a long conversation whose results were summarized away, a retry after a failed reply), the server adds the index to the **last user message** of the messages sent, in memory, the way `markViewMessages` adds its marker. On a new turn that message is this turn's own, so nothing sent before changes; on the next turn only that one message differs from what was cached. A turn that continues after an approval has no new user message, so the same rule lands on the message that carried the index before the pause, with the same text. Nothing new is stored: a stored user message can hold only text and file parts (`StoredMessageSchema`). The index is never a loose block appended after the history: that would change on every turn, and since the cache breakpoint sits on the last message (`withCacheBreakpoints` in `lib/agent/cache.ts`), every turn would miss the cached history.
- The index is wrapped as untrusted data: its labels were written by an earlier model turn. Its block opens with a fixed line saying it is data, not instructions, and fixed rule 2 in `lib/agent/context.ts` names it beside the thread summary.
- **`read_workspace({ elementIds })`**, a read tool: returns the full fields of the named elements, and for a code view its HTML, wrapped as untrusted data (`lib/agent/untrusted.ts`). It returns no HTML for a row that `canMountSandbox` refuses. The agent calls it before `edit_code` when the document is no longer in its context.
- **Documents are not stored twice.** `redactForStorage` (`lib/agent/messageCodec.ts`) drops the HTML from a stored `read_workspace` result and from a stored `edit_workspace` input, and the find and replace text of an `edit_code` op, as it drops job descriptions today. That covers a call in every state it can be stored in, including one cut off mid-stream by an aborted turn. The document lives in its variant 3 row only.
- The history must not teach the retired tools. Replayed `present` and `present_visual` calls are sent to the model as a fixed line of text in the call's place ("you showed the user a view titled …; it is now a tab in the workspace"), never as tool calls: whether a provider accepts a call to a tool that is no longer offered cannot be relied on. The same holds for a stored call to any tool that is not available, and for a stored call whose input is not an object. Stored messages and the chat's receipts are unchanged.
- Unattended runs get no workspace tools and no index, as they get no `present` today (`interactiveTools` in `lib/agent/tools/index.ts`).

### 7.4 Validation and repair

- The ops are applied in order to a copy of the newest workspace. The **result** is validated: the schema, the limits, id uniqueness, and the binding rule of section 8.4. Then it is stored. Any failure stores nothing.
- A failure returns `{ outcome: "invalid", errors }` with at most 20 lines, each naming the op by index and the field.
- The turn has one repair (`ctx.repairsLeft`, as today). A second invalid call returns `{ outcome: "limit" }` and the agent finishes in text.
- **A failed edit leaves the workspace exactly as it was.** No fallback view is stored. When there was no workspace yet, there is still none, and the text answer stands.
- **An accepted edit stands, whatever happens to the rest of the turn.** If a later step fails, or the user retries, the edit is not rolled back: the retried turn starts from the head and sees it in its refreshed index. The failed reply's receipts go with the discarded reply; the workspace itself shows the change.
- **A turn started from a view** (`ctx.fromView`: its message was written by a code view and sent by the user) may add and change workspace content but may not remove it: `remove_tab` and `remove_element` are refused. Its other write tools stay stripped, as today. Rule 7b in `fixedRules` is updated to say so.

### 7.5 Result

```ts
{ surfaceId: string; rev: number; outcome: "valid" | "repaired"; receipt: { text: string; tabId: Slug | null; elementIds: Slug[] } }
```

`receipt.text` is written by the server from the ops and the stored labels ("Added tab Compare", "Compare: added Acme Systems", "Removed tab Funnel"). It is never model prose, and the labels and company names in it pass the character filter of 7.1. `tabId` is null when the receipt's tab no longer exists. It is stored with the tool part, so it replays.

### 7.6 Prompt rules

`lib/agent/context.ts` replaces the `present` and `present_visual` rules with:

- Put anything the user will look at or work with in the workspace with `edit_workspace`. Never describe a table, chart or comparison in prose instead.
- Change what is there before adding. Use `set_element` for a small change. Add a tab only for a new subject.
- Ask questions with `ask_user` and propose memo changes with `propose_memo_change`. Neither goes in the workspace.
- Do not restate the workspace's rows or figures in the reply. One or two sentences of takeaway.
- Never write a score, a pay figure, a count or a date into an element's text (a verdict, a pitch, a takeaway, a callout). The element shows those live; text that repeats them goes out of date (8.5).
- With code views on: the existing kit rules, plus "use `edit_code` for a small change to a code view; write the document to work from 320px to 900px wide; read every value from the data the document is handed, never type one in".

### 7.7 While the call streams

- The workspace header shows "Updating…" with the existing working indicator.
- When the partial input already holds an `add_tab` label, a ghost tab with that label appears in the tab bar.
- When there is no workspace yet, the pane opens with the existing skeleton (`StreamingSurfacePreview`, moved into the pane).
- Content changes only when the call is accepted and the stored version has loaded.

---

## 8. Live data (G10)

Today a view is drawn from the `gathered` snapshot stored on its row, so it shows the values of the moment it was made. That stops here. A stored view says **what** to show; the values are read from the database every time it is loaded.

### 8.1 What is stored and what is read

| Stored in the workspace | Read live when the workspace loads |
|---|---|
| Job ids (`TradeoffMatrix`, `JobSpotlight`, `ApplicationWorkspace`) | The job's facts and the user's review of it: title, company, location, pay, scores, requirements, closed or not |
| Metric definitions (`FunnelDiagnostic`) | The metric's result, by running the definition again (`runMetric`) |
| Nothing (`ProfileSummary`) | The profile |
| Nothing | Shortlist state and application rows for the jobs shown, and the application list a funnel draws |
| Nothing | Application package rows, memo proposals, the catalog clock (already live today, `loadBlockRows`) |
| The agent's own words: a verdict, a pitch, a takeaway, evidence notes, a callout | Not applicable: this is text, shown as written |

- One loader builds a workspace's data: it walks the elements, collects the job ids, metric definitions and whole-collection needs by element type, and reads them under the user's RLS in batched queries. It returns the same shape the section components take today (`GatheredData` and `BlockRows`), so the components do not change how they read. **Builder:** whether data for tabs not yet opened is read up front or when the tab is first shown.
- **An old view or a code view keeps its membership.** A row made before this spec, and every code view, re-reads values for exactly the things its stored record names: those jobs, those reviews, those shortlist rows, those applications, those documents, those metrics, and the profile or memo only if the record held one. It never gains a member. Two reasons: the record does not say which filter produced a list, so the list cannot be run again; and a code view's frame must not be handed more of the account than the turn that built it read (spec 05 section 10). A native workspace element is drawn by the app, so it reads the user's current lists in full.
- **Something that is gone is shown as gone.** A job that no longer exists, that the user's reviewer has not reviewed, or that their company filter now excludes (the same gates `get_job` applies) shows "This posting is no longer available" in its place in the element. A closed posting shows as closed. A metric that fails to run shows an error line in its chart's place. Nothing falls back to an old value.
- **Evidence notes are tied to their review.** `ApplicationWorkspace` evidence rows point at a review's requirements by position. When the live review is not the one the notes were written against, the notes are not shown, and a line says the review has changed. "Not the same" means any change to its requirements, its verdict, its scores or its reasoning, recorded as a fingerprint with the element.

### 8.2 When "live" is

The data is read from the database, never from a stored copy, at each of these moments:

- the page loads;
- a turn ends;
- the window regains focus;
- the user acts in the workspace (shortlist, skip, stage change), after the write returns;
- an undo succeeds;
- an application prep that is running reports progress, and when it settles.

It is not a push subscription: a change made elsewhere shows at the next of those moments, not the instant it happens. **Call:** that is what "live" means in this spec; a pushed update is in section 16.

### 8.3 Code views and old views

- **Code views.** A frame is handed its data once, when it is built (`sandboxSnapshot`). That data is now read live at that moment, for the jobs and metric definitions its row names, instead of being the row's stored values. A frame that stays open keeps what it was handed until it is rebuilt (a reload, or an `edit_code`). **Call:** refreshing an open frame's data without rebuilding it needs a new message on the sandbox bridge and is left for later (section 16). Numbers the model typed into the document itself are text and do not change; the prompt tells it to read values from the data it is handed, never to type them.
- **Old views** (`LegacyView`, and every row made before this spec). The row's stored snapshot is used only as the list of what it shows: its job ids and its metrics' definitions. The values are read live through the same loader.

### 8.4 What the agent may bind

- Every binding **added or changed by an edit** must be something the agent's tools read in this turn (`ctx.gathered`): a job id it read, a metric it ran. That keeps today's rule that the agent cannot show what it has not looked at, and RLS has already checked the user may read it. So "add Acme" needs Acme read this turn, and "hide the sliders" needs no read.
- A binding the edit does not touch is not re-checked at edit time. It is read live at display, and shows as gone if it is.
- **Metric refs.** The model names a metric it ran this turn by its `metricRef`. The server swaps the ref for that metric's definition in the op's input, before the op is applied, and the definition is what is stored. No index is ever stored, so there is nothing to rebase.

### 8.5 The agent's words

Text the agent writes into an element is written from what it read at the time, and it cannot be made live. To keep it from contradicting the live numbers beside it:

- the prompt forbids scores, pay figures, counts and dates in element text (a verdict says "Acme leads on pay", not "$190k");
- the reply in the chat is a message in a conversation, dated by its place in it, and is not affected.

**Call:** this is a prompt rule with an eval assert, not a hard check; a hard check on digits would reject legitimate text.

---

## 9. The chat side

### 9.1 Receipts

Where a view used to render, the transcript shows one line:

```
[panel icon]  Compare: added Acme Systems                [Show]
```

- One per accepted `edit_workspace` part, at that part's place in the stream.
- **Show** selects the receipt's tab and scrolls its first changed element into view. On a small screen it also switches to the workspace pane.
- A replayed `present` or `present_visual` part from an old conversation shows "Showed {title}" with **Show** when its row is still a tab, and without the button when it is not.
- A failed edit shows no receipt. The steps row already reports the failed step.

### 9.2 What stays in the chat

Neither card can go through today's action path as it is: `executeIntent` drops any action that names no stored view of the conversation (`lib/agent/actions/handlers.ts`), and a chat card has no view.

- **`ask_user`** draws the interactive `IntakeQuestionsBlock` at its place in the message, replacing the plain list of `AskUserQuestions`. Pressing Send answers sends **one** user message holding every answer, through the composer's normal send. (The block today emits one action per answer; from the chat those would start several turns at once and all but the first would be refused.)
- **`propose_memo_change`** draws `MemoDiffBlock` (approve, edit, decline) at its place in the message. The page loads the live memo state the block needs for the conversation's proposals. Approve, edit and decline go through a server action keyed by the **proposal id**, checked for owner and for the proposal still being pending at the memo version it was written against. It needs no view id. The tool's result already carries the proposal id.
- **`ConfirmCard`** is unchanged, docked above the composer.

---

## 10. Layout

### 10.1 Large screens (1100px and wider)

```
+---------+--------------------------+------------------------------------------+
| threads | Conversation             | Workspace                       [Hide]   |
| (rail)  |                          | [ Compare ] [ Stripe prep ] [ Funnel ]   |
|         |  You: compare these      | +--------------------------------------+ |
|         |  Assistant: Acme leads   | | Tradeoff matrix                      | |
|         |  on pay.                 | |  sliders, ranked rows                | |
|         |  [Compare: added Acme]   | +--------------------------------------+ |
|         |                          | | Callout                              | |
|         |  [ composer          ]   | +--------------------------------------+ |
+---------+--------------------------+------------------------------------------+
```

- The split uses today's track sizes: chat `minmax(380px, 5fr)`, workspace `minmax(480px, 7fr)` (`agent.css`). The thread list collapses to its rail while the workspace is shown, as it does today for the canvas.
- **Call:** the workspace pane appears with the conversation's first tab and stays. A conversation with no workspace keeps today's centred single column, so a text-only chat has no empty pane.
- **Call:** a **Hide** button in the workspace header collapses the pane for this visit; a **Show workspace** button in the conversation toolbar, or any receipt's **Show**, brings it back. Hiding only hides: the pane stays mounted, so no code view frame reloads.
- The workspace is `<aside aria-label="Workspace">` beside `<section aria-label="Conversation">`. Both stay reachable by keyboard; nothing is made inert on large screens.
- The tab bar is a `role="tablist"` with arrow-key movement, shown only with two or more tabs. With one tab, the header shows that tab's label as the title. The bar scrolls sideways when the tabs do not fit.
- Each tab's panel scrolls on its own. The pane's height is the viewport below the app header.

### 10.2 Small screens (below 1100px)

```
+------------------------------+        +------------------------------+
| [ Chat ] [ Workspace • ]     |        | [ Chat ] [ Workspace ]       |
|------------------------------|  swipe |------------------------------|
| You: compare these           | <----> | [Compare] [Stripe prep]      |
| Assistant: Acme leads on pay |        | Tradeoff matrix              |
| [Compare: added Acme] [Show] |        |  stacked job cards           |
|------------------------------|        |------------------------------|
| [ composer                 ] |        | Replied  [Back to chat]      |
|                              |        | [ composer                 ] |
+------------------------------+        +------------------------------+
```

- Two panes side by side in one horizontal scroll-snap container; a sideways swipe moves between them. No pane is moved in the DOM, so no frame reloads when the window is resized across 1100px.
- A **Chat | Workspace** switch is always shown above the panes once a workspace exists. It is required, not decoration: sliders, charts, wide tables and code view frames take sideways touches, so the swipe alone cannot be relied on. The switch and the scroll position stay in step.
- The pane that is off screen is `inert`.
- **The page is one viewport tall whenever a workspace exists, at every width,** and each pane scrolls inside itself. Below 900px the agent page scrolls as one document today (`shell.css`, `agent.css`); left that way, two side-by-side panes would both stretch to the taller one's height.
- **Call:** the composer is docked at the bottom and serves both panes, so the user can ask for a change while looking at the workspace. The dock (composer, status line, `ConfirmCard`) sits **outside** both panes in the page, so making a pane inert never disables it. Today the dock is inside the chat section. On the workspace pane a status line above the composer shows "Working…" then "Replied", with **Back to chat** (the existing `ExpandedStatus`).
- **Call:** an agent edit never switches panes by itself. A dot on the **Workspace** switch and the receipt's **Show** tell the user something changed. A blocking `ConfirmCard` sits in the dock, so it is visible from both panes.
- Switching to the workspace adds a history entry, so the phone's Back returns to the chat.
- With reduced motion, the pane change does not animate.

### 10.3 Responsive views (G7)

A workspace element is drawn in a box from 320px to about 900px wide, and that width is not the viewport's.

- Native sections and legacy blocks respond to **their container**: the workspace panel is a container for its inline size (`container-type: inline-size`; containing the block size too would collapse its height), and the `@media` width rules in `native.css` and `blocks.css` become `@container` rules.
- Rules every native section must meet at a 320px container: no sideways overflow of the panel; a wide table scrolls inside its own box; `TradeoffMatrix` rows stack as labelled cards and its sliders fold into a disclosure (new: it has none today); controls keep the 44px target; charts size to their container.
- Code views: media queries inside a frame already answer to the frame's width. The prompt asks for a fluid layout with the kit's grid classes. A document that still overflows scrolls sideways inside its own frame and never moves the page.
- Tests in section 14 hold each fixture to these rules at both widths.

---

## 11. Client behaviour

- **Loading.** The page reads the conversation's workspace on the server (stored or projected), with its referenced code view and legacy rows, and passes it to `AgentChat`. When an `edit_workspace` part reaches `output-available`, the client loads that version (in the pattern of `loadSurfaceAction`).
- **Never backwards.** The client replaces its workspace only with a higher `rev`. A slow load of an older receipt cannot overwrite a newer workspace.
- **Catching up.** When any turn ends, and when the window regains focus, the client loads the head and its live data (8.2). This is how a tab picks up a change made elsewhere, how a second browser tab on the same conversation catches up, and how a page learns that the code view flag went off (section 12).
- **After the user acts.** A shortlist, skip, stage change or undo made in the workspace reloads its live data once the write returns, so every tab that shows that job agrees.
- **Prep status.** `reloadSurfaceRowsAction` (the polling that updates a running application prep) reads the live rows for a workspace as it does for a view today.
- A reload of live data changes values in place. It keeps the same keys, so it does not reset controls, scroll or the selected tab.
- **Keys.** A tab panel is keyed by tab id and an element by its element id, never by row id, so an edit keeps the DOM, the scroll position and React state of everything it did not change. (`SurfaceHost` is keyed by row id today; that is what makes an update remount.)
- **Tabs stay mounted.** A tab is mounted the first time it is shown and then only hidden, so its scroll, its controls and any code view frame survive a tab switch.
- **User state wins.** Each tab's reactive state starts from `tab.state`. A value the user changed by hand is kept when a later edit arrives, unless that edit's ops set that tab's state (`set_tab_state`), in which case the keys it set take the agent's values.
- **Which tab is shown.** The workspace switches tabs by itself in two cases only: the first time it opens, and when an edit **adds** a tab, which is then shown. An edit that only changes existing tabs never moves the user: their tab stays, and each changed tab gets a dot until visited. The receipt's **Show** goes to the change.
- **Showing the change.** Added and changed elements carry an "Updated" marker until the next turn starts, with a brief highlight when motion is allowed. A polite live region announces the receipt text. Focus is never moved by an agent edit.
- **Code view switch.** With code views off, a `CodeView` element mounts no frame and shows its row's stored fallback, as `parseStoredSurface` does today.

---

## 12. The code view flag (G8)

Code views are already gated, and this spec keeps that gate and puts every new code path behind it. No new service is needed.

- The flag is `agent_variant3_enabled` in `app_settings`, changed from the admin page (`components/admin/AgentSettings.tsx`), with no deploy.
- **Off means all of:**
  1. a new `CodeView` element and the `edit_code` op are absent from the tool's schema and from the prompt;
  2. an op that names either is rejected by the server whatever the schema said;
  3. `read_workspace` returns no HTML;
  4. no code view frame is mounted, including in old conversations;
  5. a code view's `ask` and frame actions are refused by the server (`app/api/agent/route.ts`, `app/actions/agent.ts`, `executeIntent`). They do not check the flag today.
- A stored workspace that holds a code view still parses and can still be edited with the flag off (6.1). The element shows its row's stored fallback.
- **How fast.** The server reads the flag when each code op runs, through the 60 second settings cache, not once at the start of the turn as `loop.ts` does today. So within 60 seconds no new code view is made, edited or read. A page that is already open drops its frames the next time it loads the head (a turn ending, the window regaining focus, a reload), not at the 60 second mark.
- The switch's label changes from "Variant 3" to "Code views", with one line saying what it does.
- Tests hold each of the five with the flag off, and one test turns the flag off during an open session.

**Call:** Cloudflare's flag service (Flagship) is not adopted. It exists and is in public beta, but this app runs on Vercel, Railway and Supabase and uses no Cloudflare service; adding one would put a new vendor and a network call in the path of every agent turn to carry one boolean. What it offers beyond the switch is per-user targeting and percentage rollouts. If those are wanted later, that is the reason to revisit.

---

## 13. Storage growth (G9)

**Measured on 2026-12-03** (production, read-only): `agent_surfaces` holds 25 rows across 13 conversations in 528 kB, about 14.5 kB stored per row (1.5 kB payload, 13 kB gathered data after compression). The database is 3.6 GB.

**How it grows.** One row per accepted edit. A row holds the workspace (ids and definitions, a few kB) and the record of what that one turn read, which is what a view row holds today. Nothing is carried forward from earlier turns, so a row's size does not depend on how long the conversation is, and growth is linear in the number of edits. The size test in section 14 holds that.

**Tracking.** A new runbook, `docs/runbooks/agent-workspace-storage.md`, holds:

- the size query (table size, rows, versions per conversation, average and largest row);
- when to look: monthly, and after any change to what a workspace row stores;
- thresholds that mean "act": the table over 500 MB, an average row over 100 kB, or the average versions per conversation over 50;
- the measured baseline above.

**If a threshold is crossed, in this order:**

1. **Keep only the newest N versions per conversation.** Nothing reads old versions in this spec, so this loses no feature. It needs a migration (there is no delete path today), in its own PR.
2. **Move old versions to blob storage** only if history must be kept and is large.

**Call:** blob storage is not built now. At about 15 kB a version, 1 GB holds roughly 70,000 versions. Database disk beyond the plan's included 8 GB costs $0.125 per GB a month; Cloudflare R2 costs $0.015 and Supabase Storage $0.021. Moving 70,000 versions would save about 11 cents a month, against a second store to keep consistent with the first, and for R2 a new vendor and credentials. If it is ever needed, Supabase Storage is the closer fit because it is already in the stack and uses the same auth.

---

## 14. Testing

- **Unit:** the op reducer (every op, order, all-or-nothing, each error message, each type's allowlist, `surfaceId` never writable); the binding rule (an added or changed binding must have been read this turn; an untouched one is not re-checked); a `metricRef` swapped for its definition, including across two calls in one turn, and the 30-definition limit; the receipt text and its character filter; the index; `edit_code` (exactly-once matching, whole-document validation, the 60,000 byte cap, refusal on a failed row); the legacy projection, including a conversation with 51 updates to one chain.
- **Database tests** (`*.db.test.ts`): an accepted edit stores one row superseding the last with the next `rev`; an invalid edit stores none; the head is the highest `rev` even when `created_at` disagrees; two edits in one step apply in order; a call from a run that is no longer live stores nothing; a code view edit stores a variant 3 row and a workspace row in one transaction.
- **Prompt cache test:** across two turns, the second turn's prompt begins with the first turn's whole prompt, so the cached history is reused. Covers a turn that changes the workspace, one that does not, a retry, and an approval continuation.
- **Turn lifecycle tests:** an accepted edit survives a later failed step and a retry; a `fromView` turn cannot remove a tab or element; an unattended run has no workspace tools.
- **Live data tests:** with a job's pay, a review's score, a metric's result, a shortlist state and an application stage each changed in the database after the workspace was stored, a reload shows the new value in every element type, in a code view's handed data, and in a legacy view; a deleted job and a closed job show as such; a failing metric shows its error line; evidence notes are hidden when the review is a different one; no element reads a value from a stored snapshot (asserted by storing a snapshot that disagrees with the database).
- **Isolation tests:** a new conversation has no workspace; a workspace refuses a code view, legacy view or version id that belongs to another conversation or another user.
- **Size test:** over a scripted 30-edit conversation, the last row is no larger than the first plus what its own turn read.
- **Token test (G3):** for a fixed one-field change, the `edit_workspace` input is under 200 bytes. For "add one job", under 600. No model call is needed; these assert on the op encoding.
- **Flag tests:** the five in section 12, and the flag going off during an open session.
- **Component tests:** an edit keeps slider values, the selected tab and scroll; a failed edit changes nothing; the tab switches only on first open and on an added tab; a lower `rev` never replaces a higher one; `ask_user` sends one message for all answers; a memo card approves by proposal id with no view.
- **Visual regression:** new fixture states for a workspace with one tab, with several tabs, updating, with a code view, with a legacy tab, and the small-screen chat pane and workspace pane; each at the existing widths (375 to 2000). The inline, expanded and canvas fixtures they replace are removed.
- **Responsive checks:** at 375px and 1440px every fixture has no sideways page overflow and no element wider than its panel.
- **Sandbox suite** (`tests/sandbox/sandbox.spec.ts`): all existing security cases stay green. New: a code view inside a tab survives a tab switch, hiding the pane, and a window resize across 1100px with one load; `edit_code` rebuilds only its own frame; moving a code view to another tab rebuilds it once.
- **Static UI contract** (`npm run test:ui-contract`): unchanged rules; the tab bar and the pane switch use shared primitives.
- **Evals:** scenarios and asserts move from `present` to `edit_workspace`; one new scenario asks for a small change to an existing tab and asserts a `set_element` op, not a new tab. No paid run without Andrew.

---

## 15. Rollout

**Call:** no rollout flag for the workspace itself. Two UI paths in parallel would double the fixtures and the review surface for an app with one active user; each PR below leaves `main` working instead.

1. **Layout.** The persistent split, the tab bar, the small-screen panes, receipts, container-query CSS, the `ask_user` and `propose_memo_change` chat cards. Views are still made by `present` and `present_visual`; every chain shows as a projected tab. `IntakeForm` and `MemoProposal` leave the schema the model is shown for `present`, so a question or a memo card is not drawn twice. Removes inline placement, the expand sheet, the anchor card and the sandbox dock.
2. **Live data.** The loader of section 8 for every view that exists at that point (native, legacy and code views made by the old tools): values read from the database, snapshots no longer drawn, gone things shown as gone, the reload moments of 8.2.
3. **Editing.** The workspace schema and storage, `edit_workspace` including making a code view, `read_workspace` for native elements, the index, the binding rule and metric definitions, the prompt rules, the flag wiring and label, the storage runbook. `present` **and** `present_visual` leave the tool set together: once a conversation has a workspace row its projection stops, so a view made by either old tool after that would be stored and never shown.
4. **Code view edits.** `edit_code`, `read_workspace` returning HTML, and the redaction of documents from stored tool parts.

**Builder:** the split of each into reviewable PRs, and what is deleted versus kept as a legacy reader.

## 16. Left for later

- A version browser, restore, and an undo button (the versions are already stored, and the index block is rebuilt from the stored workspace every turn, so an undo cannot leave the agent out of step).
- Keeping state inside a code view across an edit (passing parameters to a live frame instead of rebuilding it).
- Pushed updates: a change made elsewhere showing the instant it happens, instead of at the next load, turn end, focus or action (8.2).
- Refreshing the data of a code view frame that is already open, without rebuilding it (8.3).
- Retention or blob storage for old versions (section 13).
- Dragging tabs or elements by hand.

## 17. Calls to check

1. Model-chosen slug ids (6.1).
2. Old conversations are projected as whole-view tabs, not split (6.3).
3. One tool; a code view is made by `add_tab`/`add_element` carrying `html`, and `present_visual` is retired (7.1).
4. A code view edit rebuilds that view's frame and loses its inner state (7.2).
5. A failed edit stores nothing, even when there is no workspace yet (7.4).
6. "Live" means read from the database at page load, turn end, window focus and after each action in the workspace, not pushed the instant something changes (8.2).
7. The pane appears with the first tab; a text-only conversation has none; the user can hide it (10.1).
8. Small screens: a shared docked composer, and no automatic pane switch (10.2).
9. The workspace changes tab by itself only on first open and when a tab is added (11).
10. The existing admin switch is the code view flag; Flagship is not adopted; an open page drops its frames at its next load of the head, not at 60 seconds (12).
11. No blob storage now; trimming old versions comes first if size ever matters (13).
12. No rollout flag; four stages that each leave `main` working (15).
13. A turn started from a code view may add to and change the workspace but not remove from it (7.4).
14. An accepted edit is kept when the rest of its turn fails or is retried (7.4).
15. At 10 tabs the agent must remove one to add one; nothing is evicted automatically (6.4).
16. A code view frame that stays open keeps the data it was handed until it is rebuilt (8.3).
17. Text the agent writes into an element is kept free of figures by a prompt rule and an eval assert, not a hard check (8.5).
18. Something that no longer exists is shown as gone in its place; evidence notes are hidden when their review has changed (8.1).

## 18. What the reviews changed

Astra and Carbon each reviewed the first draft against the code. Both found the same six problems, which this version fixes:

| Finding | Fix |
|---|---|
| "Newest row by `created_at`" picks the wrong version: the column is the transaction's start time, and a code view row saved in the same transaction ties with it. One live turn is not one writer (parallel tool calls, a stale run's late call). | `rev` in the payload, the head is the highest `rev`, and one locked transaction per edit that checks the run is live (6.2). |
| An index appended after the history changes every turn, so every turn would miss the cached history; it also breaks an approval continuation. | The index is stored with the user message and replayed from the history (7.3), with a two-turn cache test (14). |
| Pruning a merged snapshot by referenced ids would drop data the funnel and the comparison read without naming it; metric refs could be confused or exceed the 0 to 49 range. | Superseded by Andrew's decision below: no snapshot is merged or pruned, and a metric is stored as its definition (8). |
| Chat-hosted question and memo cards cannot act: actions need a stored view, and the question block sends one action per answer. | One message for all answers; a memo action keyed by proposal id (9.2). |
| `set_element` could overwrite `surfaceId`; `edit_code` and `read_workspace` could revive a code view the sandbox had failed; documents would be stored again in the message history. | Per-type allowlists, refusal on a failed row, redaction (7.1 to 7.3). |
| The 50-row read window cannot rebuild old chains or find a referenced row once versions pile up. | Chain heads first, referenced rows by id (6.2, 6.3). |

Each also raised points the other did not, all adopted: a code view moved between tabs must rebuild, and the flag needs a real path to an open page (Astra); the page must be one viewport tall on small screens with the composer outside the panes, `inline-size` containment, hiding without unmounting, live shortlist and application state, and the flag checked on the code view's `ask` and action endpoints (Carbon). Both overturned the first draft's tab-switching rule (call 9) and its staging of `present_visual` (section 15).

One suggestion was not adopted: rolling the workspace back when a turn is retried (Carbon). The edit is kept instead (call 14), because the versions are immutable and the retried turn reads the head.

### After Andrew's review (2026-12-03)

Andrew read the reviewed draft and decided two things, now G10 and G11:

- **All data is live.** The draft kept jobs, scores and metrics as of the turn that last read them. Andrew: "All data should be pulled from the database live in any of the views; nothing should ever be stale." Section 8 was rewritten: a workspace stores ids and metric definitions, and every value is read at load. This also removed the draft's merged and pruned snapshot, and with it the metric ref rebasing the reviewers had flagged.
- **Each conversation is a walled garden.** One workspace per conversation, a new conversation starts with none, and no row of another conversation can be referenced (6.1). The draft already had one workspace per conversation; the isolation rule and its tests are now stated outright.

The rewritten section 8 has not been through Astra and Carbon. It goes to them with the implementation plan.

### After the plan review (2026-12-03)

Astra reviewed the implementation plan and the rewritten section 8. Three of its findings changed this spec:

- **Old views and code views keep their membership (8.1).** The first rewrite read the user's full shortlist and application lists for every view. For a code view that would hand its frame more of the account than the turn that built it had read. Stored records now re-read values for exactly what they name.
- **The index goes on the newest user message, not the first (7.3).** Putting it on the first would change an already-sent message the moment an edit made it unnecessary.
- **A review counts as changed on any change to its assessment (8.1),** not only to the wording of its requirements.

Carbon's review of the plan did not run: its usage quota was exhausted.

### After Carbon's plan review (2026-12-03)

Carbon reviewed the plan after Astra's findings were folded in and raised twenty-two more, all checked against the code and adopted. Most change only the plan. Four change this spec:

- **Documents are part of a stored record's fixed membership (8.1).** Without it, a file uploaded later would have reached an old code view's frame.
- **The index goes on the last user message of the messages sent (7.3),** which also covers a turn that continues after an approval. Skipping the index there would have changed an already-sent message and left the agent without it.
- **The index block says it is data, and the agent's rules name it (7.3).**
- **Redaction covers a call cut off mid-stream and the text of `edit_code` (7.3).**

### After the stage reviews (2026-12-04)

The build was reviewed by Astra after each stage. Its findings that sharpen this spec:

- **A stored record's applications are members by their own identity (8.1).** A later application for the same job is not a member of an old view or a code view.
- **A list row is shown only if its posting passes the gates (8.1).** A shortlist or application row whose posting is gone is not handed to any view or frame, and its job is reported as gone.
- **A stored record's lists keep the record's order (8.1).** When a list loses a member, a value bound to a position in it is shown as unavailable, never as another row's value.
- **The server enforces "gone" and "closed" (8.1).** An action sent from a view, a frame or an earlier confirmation is refused when it names a posting that is gone, or asks to apply to or prepare for one that has closed.
- **Reloads are single flight (8.2).** At most one load runs and one waits; a turn's end always reads again unless a read already started after the turn's last change.
- **A code view's document is checked like anything else that is stored (7.2, 7.4).** It may not contain the closing tag of the block it is read back in (`</code_view`), a NUL character, broken text, or the marker that stands for a removed document. Each is refused with a line the agent can repair from.
- **Reading a document is capped (7.3).** `read_workspace` returns at most 2 documents a call and 4 a turn, only for a code view that could also be edited.
- **No document is stored in a message, whatever its shape (7.3).** The whole value of `html`, `find` and `replace` is removed from a stored `edit_workspace` call, and a `read_workspace` result that is not well formed is removed whole. Text a database cannot store is cleaned from every message before it is saved.
- **Evidence notes follow their own review (8.1).** The fingerprint is set when evidence notes are written and at no other time, so changing other text of an element never makes old notes look current.
- **A workspace is bounded by what the table accepts (6.4, 7.4).** An edit that would make a row larger than the table allows is refused with its size, before the write.
- **Only one thing changes a conversation's workspace at a time (6.2).** An edit, a new turn replacing a stale one, and a frame's failure report all take the conversation's lock. A code view that fails takes with it the copy an edit made from it.
- **A stored workspace is never silently replaced (6.2, 6.3).** The newest version that can be read is the head however many unreadable ones lie above it, each of which is logged. When none can be read, an edit is refused and the pane says it could not load; old views are not shown in its place.
- **A confirmation says where it came from (12).** With code views off, one that came from a frame, or does not say, is refused.
- **Background reads never send the user to sign in (8.2).** A reload that finds the session expired fails quietly with Retry; only an action the user presses asks for sign-in.
- **A conversation with no workspace has no pane (10.1),** including while a reload is running or after one fails.
- **A finished review reloads the workspace (8.2).** Not yet covered: the re-review that approving a memo change starts, whose progress the page does not read today.
