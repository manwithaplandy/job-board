"use client";

import {
  createContext,
  type ReactNode,
  useActionState,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Link } from "@astryxdesign/core/Link";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import {
  INITIAL_SECTION_SAVE_STATE,
  type SectionSaveState,
} from "@/lib/profileSettingsState";
import { FormActions } from "@/components/ui/Navigation";
import { Alert } from "@/components/ui/SystemStates";

const SAVING = "Saving…";
export type SectionAction = (state: SectionSaveState, formData: FormData) => Promise<SectionSaveState>;

export interface SectionFormShellProps {
  action: SectionAction;
  submitLabel: string;
  children: ReactNode;
  onReset?: (values: FormData) => void;
  onSaved?: (values: FormData) => void;
}

interface SectionFormContextValue {
  fieldErrors: Record<string, string>;
  registerField: (name: string, id: string) => () => void;
  /** Counts Cancels, so a controlled control knows to go back to the saved values. */
  resetVersion: number;
  /** What the form last saved (or showed on load) under one name. */
  baselineValues: (name: string) => string[];
  /** A control whose value lives in state tells the form it changed, once the page shows it. */
  notifyChange: () => void;
}

const SectionFormContext = createContext<SectionFormContextValue>({
  fieldErrors: {},
  registerField: () => () => {},
  resetVersion: 0,
  baselineValues: () => [],
  notifyChange: () => {},
});

export function useSectionFormContext(): SectionFormContextValue {
  return useContext(SectionFormContext);
}

export function useSectionField(name: string, id: string) {
  const { fieldErrors, registerField } = useSectionFormContext();
  useEffect(() => registerField(name, id), [id, name, registerField]);
  const error = fieldErrors[name];
  return {
    error,
    errorId: `${id}-error`,
    invalid: Boolean(error) || undefined,
  };
}

/**
 * The value of a control whose value lives in state (an Astryx field, selector or checkbox)
 * rather than in the DOM. It goes back to what the form last saved when the form is
 * cancelled, and tells the form to re-check whether it is dirty once a new value is on the
 * page (a change to state raises no input event of its own).
 */
export function useSectionValue<T>(
  initial: T,
  fromBaseline: (saved: string[]) => T,
  name: string,
): [T, (next: T) => void] {
  const { resetVersion, baselineValues, notifyChange } = useSectionFormContext();
  const [value, setValue] = useState(initial);
  const [seenReset, setSeenReset] = useState(resetVersion);
  if (seenReset !== resetVersion) {
    setSeenReset(resetVersion);
    setValue(fromBaseline(baselineValues(name)));
  }
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    notifyChange();
  }, [value, notifyChange]);
  return [value, setValue];
}

function serializeFormData(formData: FormData): string {
  return JSON.stringify(Array.from(formData.entries(), ([name, value]) => [
    name,
    typeof value === "string"
      ? ["string", value]
      : ["file", value.name, value.type, value.size, value.size === 0 ? 0 : value.lastModified],
  ]));
}

function serializeForm(form: HTMLFormElement): string {
  const values = new FormData(form);
  for (const input of Array.from(form.querySelectorAll<HTMLInputElement>('input[type="file"][name]'))) {
    values.delete(input.name);
    const files = Array.from(input.files ?? []);
    if (files.length) for (const file of files) values.append(input.name, file);
    else values.append(input.name, new File([], ""));
  }
  return serializeFormData(values);
}

function serializeFormWithoutFiles(form: HTMLFormElement): string {
  const values = new FormData(form);
  for (const input of Array.from(form.querySelectorAll<HTMLInputElement>('input[type="file"][name]'))) values.delete(input.name);
  return serializeFormData(values);
}

function serializeDataWithoutFiles(values: FormData): string {
  const copy = new FormData();
  for (const [name, value] of values.entries()) if (!(value instanceof File)) copy.append(name, value);
  return serializeFormData(copy);
}

function updateResetBaseline(form: HTMLFormElement, submitted: FormData) {
  const values = new Map<string, FormDataEntryValue[]>();
  for (const [name, value] of submitted.entries()) {
    const entries = values.get(name) ?? [];
    entries.push(value);
    values.set(name, entries);
  }
  for (const control of Array.from(form.elements)) {
    if (!(control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement)) continue;
    const submittedValues = values.get(control.name) ?? [];
    const strings = submittedValues.filter((value): value is string => typeof value === "string");
    if (control instanceof HTMLInputElement) {
      if (control.type === "checkbox" || control.type === "radio") control.defaultChecked = strings.includes(control.value);
      else if (control.type !== "file") control.defaultValue = strings[0] ?? "";
    } else if (control instanceof HTMLTextAreaElement) {
      control.defaultValue = strings[0] ?? "";
    } else {
      for (const option of Array.from(control.options)) option.defaultSelected = strings.includes(option.value);
    }
  }
}

function restoreSubmittedValues(form: HTMLFormElement, submitted: FormData) {
  updateResetBaseline(form, submitted);
  for (const control of Array.from(form.elements)) {
    if (control instanceof HTMLInputElement) {
      if (control.type === "checkbox" || control.type === "radio") control.checked = control.defaultChecked;
      else if (control.type === "file") control.value = "";
      else control.value = control.defaultValue;
    } else if (control instanceof HTMLTextAreaElement) {
      control.value = control.defaultValue;
    } else if (control instanceof HTMLSelectElement) {
      for (const option of Array.from(control.options)) option.selected = option.defaultSelected;
    }
  }
}

function copyFormData(source: FormData): FormData {
  const copy = new FormData();
  for (const [name, value] of source.entries()) copy.append(name, value);
  return copy;
}

function isPlainSameOriginClick(event: MouseEvent, anchor: HTMLAnchorElement): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  if (anchor.target && anchor.target !== "_self") return false;
  if (anchor.hasAttribute("download")) return false;
  const destination = new URL(anchor.href, window.location.href);
  if (destination.origin !== window.location.origin) return false;
  const current = new URL(window.location.href);
  return destination.pathname !== current.pathname || destination.search !== current.search;
}

export function SectionFormShell({ action, submitLabel, children, onReset, onSaved }: SectionFormShellProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const pristineRef = useRef<string | null>(null);
  const initialValuesRef = useRef<FormData | null>(null);
  const savedValuesRef = useRef<FormData | null>(null);
  const [fieldIds, setFieldIds] = useState(() => new Map<string, string>());
  const [dirty, setDirty] = useState(false);
  const [resetVersion, setResetVersion] = useState(0);
  const updateDirtyRef = useRef<() => void>(() => {});
  const notifyChange = useCallback(() => updateDirtyRef.current(), []);
  const baselineValues = useCallback((name: string) => {
    const baseline = savedValuesRef.current ?? initialValuesRef.current;
    return baseline ? baseline.getAll(name).filter((value): value is string => typeof value === "string") : [];
  }, []);
  const [dismissedError, setDismissedError] = useState(false);
  const [result, formAction, pending] = useActionState(async (previous: SectionSaveState, formData: FormData) => {
    const next = await action(previous, formData);
    setDismissedError(false);
    if (next.status === "success") {
      const form = formRef.current;
      if (form) {
        for (const input of Array.from(form.querySelectorAll<HTMLInputElement>('input[type="file"]'))) input.value = "";
      }
      const postSaveValues = new FormData();
      for (const [name, value] of formData.entries()) {
        if (!(value instanceof File)) postSaveValues.append(name, value);
      }
      if (form) {
        for (const input of Array.from(form.querySelectorAll<HTMLInputElement>('input[type="file"][name]'))) {
          postSaveValues.append(input.name, new File([], ""));
        }
      }
      const savedSnapshot = serializeFormData(postSaveValues);
      if (form) updateResetBaseline(form, postSaveValues);
      savedValuesRef.current = copyFormData(postSaveValues);
      pristineRef.current = savedSnapshot;
      setDirty(form ? serializeFormWithoutFiles(form) !== serializeDataWithoutFiles(formData) : false);
      onSaved?.(copyFormData(postSaveValues));
    }
    return next;
  }, INITIAL_SECTION_SAVE_STATE);
  // A failed submission describes the abandoned draft, not the restored values.
  const state = dismissedError && result.status === "error" ? INITIAL_SECTION_SAVE_STATE : result;
  const fieldErrors = state.status === "error" ? state.fieldErrors : {};
  const registerField = useCallback((name: string, id: string) => {
    setFieldIds((current) => {
      if (current.get(name) === id) return current;
      const next = new Map(current);
      next.set(name, id);
      return next;
    });
    return () => setFieldIds((current) => {
      if (current.get(name) !== id) return current;
      const next = new Map(current);
      next.delete(name);
      return next;
    });
  }, []);

  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    if (pristineRef.current === null) {
      pristineRef.current = serializeForm(form);
      initialValuesRef.current = new FormData(form);
    }
    const updateDirty = () => {
      const snapshot = pristineRef.current;
      if (snapshot !== null) setDirty(serializeForm(form) !== snapshot);
    };
    updateDirtyRef.current = updateDirty;
    // "input" is handled through React (the form's onInput below), never a native listener:
    // a trusted input event gets a microtask checkpoint between its listeners, so a native
    // listener that sets state re-renders before React's own onChange has read the typed
    // character, and the controlled field puts its old value back (the first edit was lost).
    // "change" fires after the value is settled, so a native listener is safe for it, and
    // it also catches controls React gives no change event for (a hidden input).
    form.addEventListener("change", updateDirty);
    return () => form.removeEventListener("change", updateDirty);
  }, []);

  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    if (state.status === "error") {
      const firstId = Object.keys(state.fieldErrors)[0];
      if (firstId) document.getElementById(fieldIds.get(firstId) ?? firstId)?.focus();
    }
  }, [fieldIds, state]);

  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    const anchorClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a");
      if (!anchor || !isPlainSameOriginClick(event, anchor)) return;
      if (!window.confirm("You have unsaved changes. Leave this page?")) event.preventDefault();
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", anchorClick, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", anchorClick, true);
    };
  }, [dirty]);

  const cancel = () => {
    const form = formRef.current;
    if (!form) return;
    const baseline = savedValuesRef.current ?? initialValuesRef.current;
    if (baseline) restoreSubmittedValues(form, baseline);
    else form.reset();
    onReset?.(new FormData(form));
    setDismissedError(true);
    pristineRef.current = serializeForm(form);
    setDirty(false);
    setResetVersion((version) => version + 1);
  };

  return (
    <SectionFormContext.Provider value={{ fieldErrors, registerField, resetVersion, baselineValues, notifyChange }}>
      <form
        ref={formRef}
        action={formAction}
        noValidate
        // An error result still triggers React's form reset. Keep uncontrolled inputs
        // (including the PDF) for retry. Cancel restores the saved baseline above.
        onReset={(event) => { if (state.status === "error") event.preventDefault(); }}
        // The save button is announced as unavailable rather than natively disabled (so focus
        // stays on it), so Enter in a field must not save an unchanged or saving form.
        onInput={() => updateDirtyRef.current()}
        onSubmit={(event) => { if (!dirty || pending) event.preventDefault(); }}
      >
        <VStack gap={5}>
          {state.status === "error" && (
            <Alert tone="danger" title={state.message}>
              {Object.entries(state.fieldErrors).length > 0 && (
                <ul>
                  {Object.entries(state.fieldErrors).map(([name, message]) => (
                    <li key={name}><Link href={`#${fieldIds.get(name) ?? name}`} isStandalone>{message}</Link></li>
                  ))}
                </ul>
              )}
              {state.upgrade && (
                <Button href={state.upgrade.href} variant="primary" size="sm" label={state.upgrade.label} />
              )}
            </Alert>
          )}
          {children}
          <Card padding={3} className="profile-action-bar">
            <FormActions className="profile-actions">
              <Button type="button" variant="secondary" label="Cancel" onClick={cancel} isDisabled={!dirty || pending} />
              {/* The width is set from the longer label, so Save does not grow or shrink (and slide
                  Cancel under a double click) when it turns into "Saving…". */}
              <Button type="submit" variant="primary" width={`${Math.max(submitLabel.length, SAVING.length) + 8}ch`} label={pending ? SAVING : submitLabel} isLoading={pending} isDisabled={!dirty} />
              {/* Always present, so the message is announced when it appears; its room is
                  reserved, so the buttons do not move when it does. */}
              <HStack className="profile-save-status">
                <Text as="span" role="status" aria-live="polite" color="accent" weight="bold">
                  {state.status === "success" && !dirty ? "Changes saved" : ""}
                </Text>
              </HStack>
            </FormActions>
          </Card>
        </VStack>
      </form>
    </SectionFormContext.Provider>
  );
}
