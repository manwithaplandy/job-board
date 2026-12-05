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
// its variant 3 row only.
//
// Tool-part fields are kept, not stripped, where the SDK needs them on a round trip:
// approval ids and signatures (Spike B: a signed approval part is patched and replayed)
// and provider metadata.
import type { UIMessage } from "ai";
import { z } from "zod";
import { parseOrNull } from "@/lib/zodParse";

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

// Tool outputs whose bulk text must never be stored: the field is replaced with null
// and the output is marked omitted (and, for get_job, descriptionOmitted is set, so a
// redacted output never reads as "this posting has no text"). The model sees the
// redacted output on the next turn and can call the tool again if it needs the text.
type Redaction = { field: string; flags: Record<string, true> };
const REDACTED_FIELDS: ReadonlyMap<string, Redaction> = new Map<string, Redaction>([
  ["tool-get_job", { field: "description", flags: { descriptionOmitted: true, omitted: true } }],
  ["tool-read_document", { field: "text", flags: { omitted: true } }],
]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

type Part = AgentUIMessage["parts"][number];

/** What a stored code view document is replaced with (spec 10 S7.3: it lives in its variant 3 row only). */
export const OMITTED_DOCUMENT = "[omitted]";

/** Ops whose new elements may carry a code view document. An op with no name yet (a call cut off mid-stream) counts. */
const ELEMENT_OPS: ReadonlySet<unknown> = new Set(["add_tab", "add_element"]);

/** A new element without its code view document; anything that is not one is returned as it is. */
function withoutDocument(element: unknown): unknown {
  if (!isRecord(element) || element.type !== "CodeView" || typeof element.html !== "string") return element;
  return { ...element, html: OMITTED_DOCUMENT };
}

/**
 * An edit_workspace input with every new code view's `html` replaced, found by structure: an `ops`
 * list whose add_tab ops carry `elements` and whose add_element ops carry `element`. The input is
 * model output of any shape, possibly cut off mid-stream, so nothing is assumed: anything that does
 * not have that structure is returned as it is, and nothing else changes.
 */
function editInputWithoutDocuments(input: unknown): unknown {
  // Not a plain object (the raw text of a call whose JSON did not parse, a list): never parsed, replaced whole.
  if (input !== undefined && !isRecord(input)) return OMITTED_DOCUMENT;
  if (!isRecord(input) || !Array.isArray(input.ops)) return input;
  let changed = false;
  const ops = input.ops.map((op: unknown) => {
    if (!isRecord(op) || (typeof op.op === "string" && !ELEMENT_OPS.has(op.op))) return op;
    let next = op;
    if (Array.isArray(op.elements)) {
      const elements = op.elements.map(withoutDocument);
      if (elements.some((e, i) => e !== (op.elements as unknown[])[i])) next = { ...next, elements };
    }
    if (op.element !== undefined) {
      const element = withoutDocument(op.element);
      if (element !== op.element) next = { ...next, element };
    }
    if (next !== op) changed = true;
    return next;
  });
  return changed ? { ...input, ops } : input;
}

/**
 * A present_visual input (a retired tool, but a model can still call it by name) without its
 * document: `payload.html` replaced; an input that is not a plain object is replaced whole.
 */
function visualInputWithoutDocument(input: unknown): unknown {
  if (input !== undefined && !isRecord(input)) return OMITTED_DOCUMENT;
  if (!isRecord(input) || !isRecord(input.payload) || !("html" in input.payload)) return input;
  return { ...input, payload: { ...input.payload, html: OMITTED_DOCUMENT } };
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
  if (part.type === "tool-edit_workspace") return redactDocumentInput(part, editInputWithoutDocuments);
  if (part.type === "tool-present_visual") return redactDocumentInput(part, visualInputWithoutDocument);
  const rule = REDACTED_FIELDS.get(part.type);
  if (!rule || !("state" in part) || part.state !== "output-available") return part;
  if (!("output" in part) || !isRecord(part.output) || !(rule.field in part.output)) return part;
  return { ...part, output: { ...part.output, [rule.field]: null, ...rule.flags } };
}

/**
 * A copy of `m` safe to store: get_job descriptions, read_document text, and the documents in
 * edit_workspace and present_visual inputs removed.
 */
export function redactForStorage(m: AgentUIMessage): AgentUIMessage {
  return { ...m, parts: m.parts.map(redactPart) };
}
