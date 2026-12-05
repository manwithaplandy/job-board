// Canonical JSON (jsonb key order), kept pure so client code (the workspace schema) can use it
// without reaching the AI SDK. `@/lib/agent/cache` re-exports both functions.
const encoder = new TextEncoder();

/** Postgres jsonb's object key order: shorter keys first (in UTF-8 bytes), then bytewise. */
export function jsonbKeyOrder(a: string, b: string): number {
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  if (x.length !== y.length) return x.length - y.length;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

function sortJsonb(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJsonb);
  if (value !== null && typeof value === "object") {
    // Object.fromEntries defines each key as an own property, so a "__proto__" key from
    // JSON.parse stays a key (an assignment would set the prototype and drop it).
    return Object.fromEntries(
      Object.keys(value)
        .sort(jsonbKeyOrder)
        .map((key) => [key, sortJsonb((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

/**
 * `value` as plain JSON (what JSON.stringify would send: toJSON applied, undefined dropped)
 * with every object's keys in jsonb order. A value JSON cannot represent comes back as is.
 */
export function canonicalJson(value: unknown): unknown {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? value : sortJsonb(JSON.parse(text));
  } catch {
    return value;
  }
}
