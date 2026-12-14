// The stored-message codec (Task 0.8). agent_messages.parts is jsonb that is fed back to
// the model as trusted history, so every read is a total zod parse to a typed
// UIMessage or null (plan Global Constraints), and every write is redacted first: no
// job description or document body is stored in an agent table.
//
// Known part types are the ones phase 0 produces: text, reasoning, step-start, file,
// source-url, source-document, static tool parts (`tool-<name>`) and dynamic-tool.
// Anything else (custom, reasoning-file, data-*, steering-message) is unknown and makes
// the message unparseable; a later task that needs one adds it here.
//
// Plan Task 3.6 (spec 10 S7.3): a code view's document is kept out of stored messages; it lives in
// its variant 3 row only. Plan Task 4.1: so is the find and replace text of an edit_code op.
//
// Tool-part fields are kept, not stripped, where the SDK needs them on a round trip:
// approval ids and signatures (Spike B: a signed approval part is patched and replayed)
// and provider metadata.
import { getToolName, isToolUIPart, type UIMessage } from "ai";
import { z } from "zod";
import { parseOrNull } from "@/lib/zodParse";
import { V3_LIMITS } from "@/lib/agent/surfaces/v3/document";
import { VIEW_TITLE_MAX } from "@/lib/agent/workspace/limits";
import { safeText } from "@/lib/agent/workspace/text";
import { ReadWorkspaceOutputSchema } from "@/lib/agent/workspace/readOutput";
import { ReadLiveDocumentOutputSchema } from "@/lib/agent/workspace/liveDocumentOutput";
import { OMITTED_DOCUMENT, OMITTED_RESUME } from "@/lib/agent/omittedMarker";

export type AgentUIMessage = UIMessage;

const providerMetadata = z.record(z.string(), z.record(z.string(), z.json())).optional();

const textPart = z.object({
  type: z.literal("text"),
  text: z.string(),
  state: z.enum(["streaming", "done"]).optional(),
  providerMetadata,
});
const reasoningPart = z.object({
  type: z.literal("reasoning"),
  id: z.string().optional(),
  text: z.string(),
  state: z.enum(["streaming", "done"]).optional(),
  providerMetadata,
});
const stepStartPart = z.object({ type: z.literal("step-start") });
const filePart = z.object({
  type: z.literal("file"),
  mediaType: z.string(),
  filename: z.string().optional(),
  url: z.string(),
  providerMetadata,
});
const sourceUrlPart = z.object({
  type: z.literal("source-url"),
  sourceId: z.string(),
  url: z.string(),
  title: z.string().optional(),
  providerMetadata,
});
const sourceDocumentPart = z.object({
  type: z.literal("source-document"),
  sourceId: z.string(),
  mediaType: z.string(),
  title: z.string(),
  filename: z.string().optional(),
  providerMetadata,
});

// UIToolInvocation's states (ai@7.0.163). The approval object keeps its signature.
const approvalBase = {
  id: z.string(),
  descriptor: z.unknown().optional(),
  requestReason: z.string().optional(),
  isAutomatic: z.boolean().optional(),
  signature: z.string().optional(),
  inputSchemaInput: z.unknown().optional(),
};
const invocationCommon = {
  toolCallId: z.string().min(1),
  title: z.string().optional(),
  toolMetadata: z.record(z.string(), z.json()).optional(),
  providerExecuted: z.boolean().optional(),
  callProviderMetadata: providerMetadata,
};
const invocationStates = [
  z.object({
    state: z.literal("input-streaming"),
    input: z.unknown().optional(),
    rawInput: z.string().optional(),
    inputEncoding: z.enum(["json", "text"]).optional(),
  }),
  z.object({ state: z.literal("input-available"), input: z.unknown() }),
  z.object({
    state: z.literal("approval-requested"),
    input: z.unknown(),
    approval: z.object(approvalBase),
  }),
  z.object({
    state: z.literal("approval-responded"),
    input: z.unknown(),
    approval: z.object({ ...approvalBase, approved: z.boolean(), reason: z.string().optional() }),
  }),
  z.object({
    state: z.literal("output-available"),
    input: z.unknown(),
    output: z.unknown(),
    resultProviderMetadata: providerMetadata,
    preliminary: z.boolean().optional(),
    approval: z.object({ ...approvalBase, approved: z.literal(true), reason: z.string().optional() }).optional(),
  }),
  z.object({
    state: z.literal("output-error"),
    input: z.unknown(),
    errorText: z.string(),
    resultProviderMetadata: providerMetadata,
    approval: z.object({ ...approvalBase, approved: z.literal(true), reason: z.string().optional() }).optional(),
  }),
  z.object({
    state: z.literal("output-denied"),
    input: z.unknown(),
    approval: z.object({ ...approvalBase, approved: z.literal(false), reason: z.string().optional() }),
  }),
] as const;

const toolType = z.templateLiteral(["tool-", z.string().regex(/^[A-Za-z0-9_-]+$/)]);
const toolPart = z.intersection(
  z.object({ type: toolType, ...invocationCommon }),
  z.discriminatedUnion("state", invocationStates),
);
const dynamicToolPart = z.intersection(
  z.object({
    type: z.literal("dynamic-tool"),
    dynamic: z.literal(false).optional(),
    toolName: z.string().min(1),
    ...invocationCommon,
  }),
  z.discriminatedUnion("state", invocationStates),
);

const partSchema = z.union([
  textPart,
  reasoningPart,
  stepStartPart,
  filePart,
  sourceUrlPart,
  sourceDocumentPart,
  toolPart,
  dynamicToolPart,
]);

export const MESSAGE_STATUSES = ["complete", "pending", "failed"] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

const messageCommon = { id: z.string().min(1).max(200), status: z.enum(MESSAGE_STATUSES) };

/**
 * One agent_messages row as stored: the UIMessage plus its persistence status. A user
 * message carries only text and file parts (PR C batch 2 review M10): a tool, approval,
 * reasoning or step part on a user message would be replayed to the model as trusted
 * history, so it never parses, whoever wrote it.
 */
export const StoredMessageSchema = z.discriminatedUnion("role", [
  z.object({ ...messageCommon, role: z.literal("user"), parts: z.array(z.union([textPart, filePart])) }),
  z.object({ ...messageCommon, role: z.literal("assistant"), parts: z.array(partSchema) }),
]);

/**
 * A stored row (or any raw value) as a typed UIMessage, or null when it does not parse.
 * The row's status travels in `metadata.status`, so a reader can show a pending turn as
 * interrupted.
 */
export function parseStoredMessage(raw: unknown): AgentUIMessage | null {
  const row = parseOrNull(StoredMessageSchema, raw);
  if (!row) return null;
  const parts: AgentUIMessage["parts"] = row.parts;
  return { id: row.id, role: row.role, parts, metadata: { status: row.status } };
}

// Tool outputs whose bulk text must never be stored: the field is replaced with null (or,
// where a null misleads the model, with a note saying what was there) and the output is
// marked omitted (and, for get_job, descriptionOmitted is set, so a redacted output never
// reads as "this posting has no text"). The model sees the redacted output on the next turn
// and can call the tool again if it needs the text.
type Redaction = { field: string; flags: Record<string, true>; replacement?: string };
const REDACTED_FIELDS: ReadonlyMap<string, Redaction> = new Map<string, Redaction>([
  ["tool-get_job", { field: "description", flags: { descriptionOmitted: true, omitted: true } }],
  ["tool-read_document", { field: "text", flags: { omitted: true } }],
  ["tool-get_resume", { field: "markdown", flags: { omitted: true }, replacement: OMITTED_RESUME }],
]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

type Part = AgentUIMessage["parts"][number];

export { OMITTED_DOCUMENT };

/**
 * The edit_workspace and live document fields that can hold a document: a code view's `html`,
 * a live document's `content`, and an edit's `find` and `replace`.
 */
const DOCUMENT_KEYS: ReadonlySet<string> = new Set(["html", "content", "find", "replace"]);

/**
 * `value` with the whole value of every `html`, `find` and `replace` property, at any depth and of
 * any type (a string, a list, an object, a number), replaced by the omitted marker; the same object
 * when there is none. Any type, because an invalid call (`find: [document]`) is refused by the reducer
 * but still stored (stage 4 review F1). Nothing waits for the element's `type` or the op's name: JSON
 * properties arrive in any order, and a call cut off mid-stream may hold a document with neither
 * (stage 3 review F1), or an edit's `find` before its op's `op`.
 */
function withoutDocuments(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value.map(withoutDocuments);
    return items.some((v, i) => v !== value[i]) ? items : value;
  }
  if (!isRecord(value)) return value;
  const entries = Object.entries(value);
  const next = entries.map(([key, v]): [string, unknown] => [key, DOCUMENT_KEYS.has(key) ? OMITTED_DOCUMENT : withoutDocuments(v)]);
  // fromEntries defines own properties, so a model-written "__proto__" key stays a plain key.
  return next.some(([, v], i) => v !== entries[i][1]) ? Object.fromEntries(next) : value;
}

/**
 * An edit_workspace input with every code view document and edit text replaced (`withoutDocuments`).
 * The input is model output of any shape, possibly cut off mid-stream, so nothing is assumed about
 * its structure.
 */
function editInputWithoutDocuments(input: unknown): unknown {
  // Not a plain object (the raw text of a call whose JSON did not parse, a list): never parsed, replaced whole.
  if (input !== undefined && !isRecord(input)) return OMITTED_DOCUMENT;
  return withoutDocuments(input);
}

/**
 * A stored read_workspace output without any document (Task 4.2, spec S7.3). An output that parses
 * with ReadWorkspaceOutputSchema is stored as parsed (a key the schema does not name is dropped), with
 * every entry that carries an `html` or is a code view given `html: null` and `htmlOmitted: true`. Any
 * other output is replaced whole by the omitted marker (stage 4 review F1): a malformed output is never
 * stored piecemeal. A later turn sends that string as a text tool result (the SDK's default model
 * output for a string), which every provider accepts.
 */
function readOutputWithoutDocuments(output: unknown): unknown {
  const parsed = ReadWorkspaceOutputSchema.safeParse(output);
  if (!parsed.success) return output === OMITTED_DOCUMENT ? output : OMITTED_DOCUMENT;
  const elements = parsed.data.elements.map((entry) =>
    entry.html !== undefined || entry.element.type === "CodeView" ? { ...entry, html: null, htmlOmitted: true as const } : entry,
  );
  return { ...parsed.data, elements };
}

function readLiveDocOutputWithoutContent(output: unknown): unknown {
  const parsed = ReadLiveDocumentOutputSchema.safeParse(output);
  if (!parsed.success) return output === OMITTED_DOCUMENT ? output : OMITTED_DOCUMENT;
  if (parsed.data.status !== "ok") return parsed.data;
  return { ...parsed.data, content: null, contentOmitted: true as const };
}

// A retired view call's title, where a payload (or a made-up call) puts it.
const TitledSchema = z.union([z.object({ payload: z.object({ title: z.string() }) }), z.object({ title: z.string() })]);

/** A retired view call's input reduced to its cleaned title, `{ payload: { title } }`, or the omitted marker. */
function titleOnly(input: unknown): unknown {
  const parsed = TitledSchema.safeParse(input);
  if (!parsed.success) return OMITTED_DOCUMENT;
  const title = "payload" in parsed.data ? parsed.data.payload.title : parsed.data.title;
  return { payload: { title: safeText(title, VIEW_TITLE_MAX) } };
}

/**
 * A present_visual input (a retired tool, but a model can still call it by name, with no schema
 * to say where a document sits): nothing is kept but its title. The chat reads only the output's
 * surfaceId for such a part, never its input.
 */
function visualInputWithoutDocument(input: unknown): unknown {
  return input === undefined ? input : titleOnly(input);
}

/**
 * The most bytes of a present input kept in storage: a native payload has no document, but a
 * made-up call could carry anything. The cap is the code view document cap (V3_LIMITS.maxBytes):
 * no view payload, document included, was ever allowed to be larger.
 */
export const PRESENT_INPUT_MAX_BYTES = V3_LIMITS.maxBytes;

/** A present input as it is, unless it is not a plain object or is over PRESENT_INPUT_MAX_BYTES: then its title only. */
function presentInputCapped(input: unknown): unknown {
  if (input === undefined) return input;
  if (isRecord(input) && Buffer.byteLength(JSON.stringify(input), "utf8") <= PRESENT_INPUT_MAX_BYTES) return input;
  return titleOnly(input);
}

/**
 * A part, in any state, whose input may hold a document (edit_workspace, present_visual), with the
 * document removed by `strip`; a part that holds `rawInput`, the call's raw text, loses it too.
 */
function redactDocumentInput(part: Part, strip: (input: unknown) => unknown): Part {
  if (!("state" in part) || !("input" in part || "rawInput" in part)) return part;
  const input = "input" in part ? strip(part.input) : undefined;
  const hasRaw = "rawInput" in part;
  if (!hasRaw && (!("input" in part) || input === part.input)) return part;
  const { rawInput: _raw, ...rest } = part as Part & { rawInput?: unknown };
  return ("input" in part ? { ...rest, input } : rest) as Part;
}

function redactPart(part: Part): Part {
  // By tool name, so a static part (tool-<name>) and a dynamic-tool part (an invalid call the SDK
  // stores as dynamic) are treated alike.
  const key = isToolUIPart(part) ? `tool-${getToolName(part)}` : part.type;
  if (key === "tool-edit_workspace" || key === "tool-create_live_document" || key === "tool-update_live_document") {
    return redactDocumentInput(part, editInputWithoutDocuments);
  }
  if (key === "tool-read_workspace") {
    if (!("output" in part)) return part;
    const output = readOutputWithoutDocuments(part.output);
    return output === part.output ? part : ({ ...part, output } as Part);
  }
  if (key === "tool-read_live_document") {
    if (!("output" in part)) return part;
    const output = readLiveDocOutputWithoutContent(part.output);
    return output === part.output ? part : ({ ...part, output } as Part);
  }
  if (key === "tool-present_visual") return redactDocumentInput(part, visualInputWithoutDocument);
  if (key === "tool-present") {
    const capped = "input" in part ? presentInputCapped(part.input) : undefined;
    return "input" in part && capped !== part.input ? ({ ...part, input: capped } as Part) : part;
  }
  const rule = REDACTED_FIELDS.get(key);
  if (!rule || !("state" in part) || part.state !== "output-available") return part;
  if (!("output" in part) || !isRecord(part.output) || !(rule.field in part.output)) return part;
  return { ...part, output: { ...part.output, [rule.field]: rule.replacement ?? null, ...rule.flags } };
}

/** True when jsonb would refuse `s`: it holds U+0000 or is not well-formed UTF-16 (an unpaired surrogate). */
function unstorable(s: string): boolean {
  return s.includes("\u0000") || !s.isWellFormed();
}

/** `s` as jsonb accepts it: U+0000 removed, each unpaired surrogate replaced with U+FFFD. */
function storableText(s: string): string {
  return s.replaceAll("\u0000", "").toWellFormed();
}

/** True when any string value or key in `value`, at any depth, is one jsonb refuses. Iterative. */
function holdsUnstorableText(value: unknown): boolean {
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const v = stack.pop();
    if (typeof v === "string") {
      if (unstorable(v)) return true;
    } else if (Array.isArray(v)) {
      stack.push(...v);
    } else if (isRecord(v)) {
      for (const [key, inner] of Object.entries(v)) {
        if (unstorable(key)) return true;
        stack.push(inner);
      }
    }
  }
  return false;
}

/** Makes every string value and key of `root`, at any depth, storable, in place. Iterative. */
function makeTextStorable(root: unknown): void {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const v = stack.pop();
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        if (typeof item === "string") v[i] = storableText(item);
        else stack.push(item);
      });
    } else if (isRecord(v)) {
      for (const [key, inner] of Object.entries(v)) {
        const next = typeof inner === "string" ? storableText(inner) : inner;
        const name = storableText(key);
        if (name !== key) delete v[key];
        // defineProperty, so a model-written "__proto__" key stays a plain key.
        if (name !== key || next !== inner) Object.defineProperty(v, name, { value: next, enumerable: true, writable: true, configurable: true });
        if (typeof inner !== "string") stack.push(inner);
      }
    }
  }
}

/**
 * `value` with U+0000 removed and every unpaired surrogate replaced with U+FFFD in each string and
 * key at any depth (final review M3): jsonb refuses both, so a model that emitted either would make
 * the save fail. The same value when nothing needs it; otherwise a copy, so the caller's is untouched.
 * Never throws: a value that cannot be copied is returned as it is.
 */
function withStorableText<T>(value: T): T {
  if (!holdsUnstorableText(value)) return value;
  try {
    const copy = structuredClone(value);
    makeTextStorable(copy);
    return copy;
  } catch {
    return value;
  }
}

/**
 * A copy of `m` safe to store: get_job descriptions, read_document text, the documents in
 * edit_workspace and present_visual inputs, and the documents in read_workspace outputs removed;
 * and every string in its parts made storable as jsonb (`withStorableText`).
 */
export function redactForStorage(m: AgentUIMessage): AgentUIMessage {
  return { ...m, parts: withStorableText(m.parts.map(redactPart)) };
}
