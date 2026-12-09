import { useCallback, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { useMirroredState } from "./useMirroredState";

/**
 * One number field of an admin form: what is allowed, what is shown, and what a press may send.
 *
 * The rule (Task 9 fix round 1): a value that is empty, not a number, not a whole number where one is required, or outside the allowed
 * range is never turned into another number and never sent. The Astryx field is therefore given no `min`, `max` or
 * `isIntegerOnly` (it would clamp, snap back to the previous number, or keep a draft it does not report), and
 * `hasClear`, so an emptied field stays empty and says so. What is sent is read from the text the field shows at
 * the moment of the press (`read`), parsed here, so an Enter that commits and submits in one key press, a button
 * pressed with the draft still in the field, and a field left with text it rejected all see the same thing the
 * person sees.
 */
export type NumberRule = {
  min: number;
  max: number;
  /** Whole numbers only. */
  integer: boolean;
  /** One arrow-key step (and the finest the field offers). */
  step?: number;
};

/** What the field says when its text is refused, naming what is allowed. */
export function ruleMessage(rule: NumberRule): string {
  return `Enter ${rule.integer ? "a whole number" : "a number"} from ${rule.min} to ${rule.max}.`;
}

/**
 * The number a field's text names under the rule, or null when it names none: empty, not a plain number (letters,
 * a lone sign or dot, an exponent, Infinity), a fraction where a whole number is required, or outside the range.
 * A thousands separator typed or shown ("1,000") is read as the number it spells.
 */
export function parseNumberText(text: string, rule: NumberRule): number | null {
  const plain = text.trim().replace(/^([+-]?\d{1,3})((?:,\d{3})+)(\.\d+)?$/, (_all, head: string, groups: string, fraction?: string) => `${head}${groups.replace(/,/g, "")}${fraction ?? ""}`);
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(plain)) return null;
  const value = Number(plain);
  if (!Number.isFinite(value)) return null;
  if (rule.integer && !Number.isInteger(value)) return null;
  if (value < rule.min || value > rule.max) return null;
  return value;
}

function roundToStep(value: number, step: number): number {
  const decimals = (String(step).split(".")[1] ?? "").length;
  return Number(value.toFixed(decimals));
}

export function useNumberField(initial: number | null, rule: NumberRule) {
  const [value, setValue, valueRef] = useMirroredState<number | null>(initial);
  const [shown, setMessage] = useState<string | null>(null);
  // Counts the refusals. The field announces its message when it appears or changes, so a second refusal of the same
  // text would be silent; every other refusal carries an invisible zero-width space, which changes the message (and
  // so is announced again) without changing a word of it.
  const [refusals, setRefusals] = useState(0);
  const message = shown === null ? null : `${shown}${refusals % 2 === 1 ? "\u200b" : ""}`;
  // Whether the message on show came from a press (not from the field rejecting text as it was left): only a refusal
  // that follows another refusal by a press is a new event to announce.
  const refusedByPress = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const focus = useCallback(() => {
    inputRef.current?.focus();
    setTimeout(() => inputRef.current?.focus(), 0);
  }, []);
  const refuse = useCallback((takeFocus: boolean) => {
    setMessage(ruleMessage(rule));
    if (refusedByPress.current) setRefusals((n) => n + 1);
    refusedByPress.current = true;
    if (takeFocus) {
      // Now, and once more after the press has finished: a button takes focus as its press ends, after its click handler.
      inputRef.current?.focus();
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [rule]);

  /** The number to send, or null (the field now says why, and has focus unless `takeFocus` is false). */
  const read = useCallback((takeFocus = true): number | null => {
    const shown = inputRef.current?.value;
    const current = rule;
    const parsed = shown !== undefined ? parseNumberText(shown, current) : valueRef.current !== null && parseNumberText(String(valueRef.current), current) !== null ? valueRef.current : null;
    if (parsed === null) {
      refuse(takeFocus);
      return null;
    }
    refusedByPress.current = false;
    setMessage(null);
    return parsed;
  }, [refuse, valueRef, rule]);

  /** Arrow keys step within the range (from the typed text), as the shortlist's Minimum fit does. */
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      // The first edit after a refusal takes the message away at once (not when the field is left, which would move the
      // button under a press that is already on its way).
      if (event.key.length === 1 || event.key === "Backspace" || event.key === "Delete") {
        refusedByPress.current = false;
        setMessage(null);
      }
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      const { min, max, step = 1 } = rule;
      const input = event.currentTarget;
      const text = input.value.trim();
      const typed = text === "" ? Number.NaN : Number(text.replace(/,/g, ""));
      const up = event.key === "ArrowUp";
      let next: number;
      if (!Number.isFinite(typed)) next = min;
      else if (typed < min) next = min;
      else if (typed > max) next = max;
      else next = Math.min(max, Math.max(min, roundToStep(typed + (up ? step : -step), step)));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, String(next));
      input.dispatchEvent(new Event("input", { bubbles: true }));
      setMessage(null);
      setValue(next);
    },
    [setValue, rule],
  );

  return {
    value,
    message,
    refusals,
    read,
    focus,
    /** Props for the Astryx NumberInput (spread them, then give it its label and width). */
    inputProps: {
      ref: inputRef as Ref<HTMLInputElement>,
      value,
      hasClear: true as const,
      onChange: (next: number | null) => {
        refusedByPress.current = false;
        setMessage(null);
        setValue(next);
      },
      onKeyDown,
      // Text the field itself rejects (not a number) at Enter or blur: say what is allowed, in the same words.
      onEntryErrorChange: (error: unknown) => {
        if (error) {
          refusedByPress.current = false;
          setMessage(ruleMessage(rule));
        }
      },
      statusVariant: "detached" as const,
      status: message ? { type: "error" as const, message } : undefined,
    },
    /** Put the field back to a value (a form reset). */
    reset: (next: number | null) => {
      refusedByPress.current = false;
      setMessage(null);
      setValue(next);
    },
  };
}
