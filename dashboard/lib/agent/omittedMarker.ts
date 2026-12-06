// The marker that stands in stored history for text kept out of it (a code view document, an
// edit_code find or replace, a read_workspace output). Pure, so the op reducer can refuse a call
// that copies it back (final review M2) without importing the message codec.

/** What a stored code view document is replaced with (spec 10 S7.3: it lives in its variant 3 row only). */
export const OMITTED_DOCUMENT = "[omitted]";

/**
 * What a stored get_resume result's markdown is replaced with. Found on the PR preview (2026-12-06):
 * with a bare null there, a later turn told the user the résumé "didn't come through" and retracted a
 * correct answer, even with a rule saying otherwise. The note sits where the model looks.
 */
export const OMITTED_RESUME =
  "[Not kept in the conversation history. This call returned the user's full résumé; call get_resume again to read it.]";
