import { useCallback, useRef, useState } from "react";

/**
 * State that also lives in a ref written in the same tick as the change. An Astryx number field commits its
 * typed value on Enter or blur, and the form's own submit can run in that same key press, before React has
 * re-rendered; the submit reads `ref.current`, so it always sends what the field committed, never the value of
 * the render before.
 */
export function useMirroredState<T>(initial: T) {
  const [value, setValue] = useState<T>(initial);
  const ref = useRef<T>(initial);
  const set = useCallback((next: T) => {
    ref.current = next;
    setValue(next);
  }, []);
  return [value, set, ref] as const;
}
