// The marker that stands in stored history for text kept out of it (a code view document, an
// edit_code find or replace, a read_workspace output). Pure, so the op reducer can refuse a call
// that copies it back (final review M2) without importing the message codec.

/** What a stored code view document is replaced with (spec 10 S7.3: it lives in its variant 3 row only). */
export const OMITTED_DOCUMENT = "[omitted]";
