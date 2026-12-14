import { useRef, useState, type InputEvent } from "react";
import type { DateInputEntryError, DateInputProps } from "@astryxdesign/core/DateInput";
import "./optional-date.css";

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
  const [nativeError, setNativeError] = useState("");

  function onChange(next: DateValue) {
    const field = input.current;
    // Astryx leaves a focused native picker alone. Its separate Clear button
    // can otherwise hide the date but let blur commit the old DOM value again.
    // Only the separate Clear button sends undefined while the DOM still
    // contains a complete date. Do not write during a native picker edit.
    if (next === undefined && field?.type === "date" && field.value !== "") field.value = "";
    if (!field?.validity.badInput) setNativeError("");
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
      if (field?.validity.badInput) setNativeError(field.validationMessage);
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
      controlClassName: "optional-date",
      value,
      onChange,
      // Hardware keyboards can leave a native date partially filled. Its
      // ISO value is then empty, but the browser distinguishes it from Clear.
      onInput: ({ currentTarget: field }: InputEvent<HTMLInputElement>) => {
        setNativeError(field.validity.badInput ? field.validationMessage : "");
      },
      status: nativeError ? { type: "error" as const, message: nativeError } : undefined,
      onEntryErrorChange: (error: DateInputEntryError | null) => { rejected.current = error !== null; },
    },
  };
}
