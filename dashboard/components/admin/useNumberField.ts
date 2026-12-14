import { useCallback, useRef, useState, type InputEvent, type KeyboardEvent, type Ref } from "react";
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
  const places = rule.integer ? 0 : stepDecimals(rule);
  const precision = places > 0 ? `, with up to ${places} decimal ${places === 1 ? "place" : "places"}` : "";
  return `Enter ${rule.integer ? "a whole number" : "a number"} from ${rule.min} to ${rule.max}${precision}.`;
}

/** How many digits after the point the rule's step allows (0.01 is 2); none for a rule without a step. */
function stepDecimals(rule: NumberRule): number {
  return rule.step === undefined ? 0 : (String(rule.step).split(".")[1] ?? "").length;
}

/**
 * The number a field's text names under the rule, or null when it names none: empty, not a plain number (letters,
 * a lone sign or dot, an exponent, Infinity), a fraction where a whole number is required, or outside the range.
 * A thousands separator typed or shown ("1,000") is read as the number it spells.
 */
export function parseNumberText(text: string, rule: NumberRule): number | null {
  const plain = text.trim().replace(/^([+-]?\d{1,3})((?:,\d{3})+)(\.\d*)?$/, (_all, head: string, groups: string, fraction?: string) => `${head}${groups.replace(/,/g, "")}${fraction ?? ""}`);
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(plain)) return null;
  // The fraction is judged on the text, before it becomes a number: 1000.00000000000001 is not 1000, and 0.0000004 is not 0. Trailing
  // zeros say nothing (5.0 and 12.50 are fine); any other digit past what the rule allows refuses the text.
  const fraction = (plain.split(".")[1] ?? "").replace(/0+$/, "");
  if (fraction.length > (rule.integer ? 0 : rule.step === undefined ? Number.POSITIVE_INFINITY : stepDecimals(rule))) return null;
  const value = Number(plain);
  if (!Number.isFinite(value)) return null;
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
  // The text as the person last typed it (an `input` event), kept apart from what the Astryx field shows: the field
  // commits text it can read on blur (it turns "1e3" into 1000), but that is not what was typed. A press is judged
  // on the typed text, by the one parser below, so the button and Enter always give the same answer.
  // The launcher also needs that text during render to price a draft before blur or Enter.
  const [draft, setDraft, typedRef] = useMirroredState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const attach = useCallback((node: HTMLInputElement | null) => {
    inputRef.current = node;
  }, []);

  /** Puts the field's text back to what was typed (the field rewrote it on blur), without committing it. */
  const showTyped = useCallback((typed: string) => {
    const input = inputRef.current;
    if (!input || input.value === typed) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, typed);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, []);

  const focus = useCallback(() => {
    inputRef.current?.focus();
  }, []);
  const refuse = useCallback((takeFocus: boolean) => {
    setMessage(ruleMessage(rule));
    if (refusedByPress.current) setRefusals((n) => n + 1);
    refusedByPress.current = true;
    if (typedRef.current !== null) showTyped(typedRef.current);
    if (takeFocus) inputRef.current?.focus();
  }, [rule, showTyped, typedRef]);

  /** The number to send, or null (the field now says why, and has focus unless `takeFocus` is false). */
  const read = useCallback((takeFocus = true): number | null => {
    const shown = typedRef.current ?? inputRef.current?.value;
    const current = rule;
    const parsed = shown !== undefined ? parseNumberText(shown, current) : valueRef.current !== null && parseNumberText(String(valueRef.current), current) !== null ? valueRef.current : null;
    if (parsed === null) {
      refuse(takeFocus);
      return null;
    }
    refusedByPress.current = false;
    setMessage(null);
    return parsed;
  }, [refuse, valueRef, rule, typedRef]);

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
    /** The number a press would send, without focusing the field or raising an error. */
    draftValue: parseNumberText(draft ?? String(value ?? ""), rule),
    message,
    refusals,
    read,
    focus,
    /** Props for the Astryx NumberInput (spread them, then give it its label and width). */
    inputProps: {
      ref: attach as Ref<HTMLInputElement>,
      value,
      hasClear: true as const,
      // Batch the estimate with Astryx's own React change handler. A native
      // input listener can re-render the old controlled value between keys.
      onInput: (event: InputEvent<HTMLInputElement>) => {
        const text = event.currentTarget.value;
        setDraft(text);
        // Paste and mobile input can correct a refusal without a keydown.
        // Replaying rejected text in showTyped must leave the warning intact.
        if (shown !== null && parseNumberText(text, rule) !== null) {
          refusedByPress.current = false;
          setMessage(null);
        }
      },
      onChange: (next: number | null) => {
        // On clear or a valid commit, fall back to the field's new value. Keep a refused draft
        // even if Astryx rewrites it (e.g. "1e3" to 1000), so both preview and press reject it.
        const typed = typedRef.current;
        if (next === null || typed === null || parseNumberText(typed, rule) !== null) {
          setDraft(null);
        }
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
      setDraft(null);
      refusedByPress.current = false;
      setMessage(null);
      setValue(next);
    },
  };
}
