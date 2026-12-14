import { useRef, useState } from "react";
import type { DateInputEntryError, DateInputProps } from "@astryxdesign/core/DateInput";

type DateValue = DateInputProps["value"];

/**
 * Astryx keeps the last accepted ISO date while showing rejected text. Let the field
 * parse the user's locale and keep both reports available to a same-press submit.
 */
export function useOptionalDate(initial = "") {
  const [value, setValue] = useState((initial || undefined) as DateValue);
  const current = useRef(value);
  const rejected = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  function onChange(next: DateValue) {
    current.current = next;
    setValue(next);
  }

  /** An empty string means deliberately unset. A null result blocks the save. */
  function read() {
    const field = input.current;
    // A submit can arrive without a focus change. Incomplete text and deletions
    // commit on blur, which reports the error or value synchronously.
    if (field?.type === "text" && field === field.ownerDocument.activeElement) field.blur();
    if (rejected.current || field?.validity.badInput) {
      field?.focus();
      return null;
    }
    return current.current ?? "";
  }

  return {
    read,
    reset: () => onChange(undefined),
    inputProps: {
      ref: input,
      value,
      onChange,
      onEntryErrorChange: (error: DateInputEntryError | null) => { rejected.current = error !== null; },
    },
  };
}
