// A tab or segment marked as changed while something else showed: a visible dot and, for
// assistive technology, " updated" at the end of its name.

/** Said after a tab's or segment's label when it is marked. */
export const MARKED_TEXT = "updated";

export function MarkedDot() {
  return (
    <>
      <span aria-hidden="true" className="agent-ws-dot" />
      <span className="sr-only"> {MARKED_TEXT}</span>
    </>
  );
}
