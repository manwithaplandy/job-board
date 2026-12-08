"use client";

import { Selector } from "@astryxdesign/core/Selector";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { useSectionField, useSectionValue } from "./SectionFormShell";

// Astryx sets aria-required only; the native attribute is passed through too, as the
// field wrappers in components/ui/FormFields.tsx do.
type Native = { required?: boolean };

interface FieldProps {
  /** The control's id: the error summary links to it and focuses it. */
  id: string;
  /** The FormData key the form's server action reads. */
  name: string;
  label: string;
  description?: string;
  required?: boolean;
  defaultValue?: string;
  autoComplete?: string;
  placeholder?: string;
  onChange?: (value: string) => void;
}

/**
 * A text field of a profile form: an Astryx TextInput (or, with `rows`, a TextArea) that
 * posts under `name`, shows the form's field-level error for that name, and goes back to the
 * saved text when the form is cancelled.
 */
export function Field({ id, name, label, description, required, defaultValue = "", autoComplete, placeholder, onChange, type = "text", rows }: FieldProps & { type?: "text" | "email" | "tel" | "url"; rows?: number }) {
  const { error } = useSectionField(name, id);
  const [value, setValue] = useSectionValue(defaultValue, (saved) => saved[0] ?? "", name);
  const native: Native = { required };
  const change = (next: string) => { setValue(next); onChange?.(next); };
  const status = error ? { type: "error" as const, message: error } : undefined;
  return rows ? (
    <TextArea id={id} htmlName={name} label={label} description={description} isRequired={required} {...native}
      rows={rows} value={value} onChange={change} status={status} placeholder={placeholder} autoComplete={autoComplete} />
  ) : (
    <TextInput id={id} htmlName={name} type={type} label={label} description={description} isRequired={required} {...native}
      value={value} onChange={change} status={status} placeholder={placeholder} autoComplete={autoComplete} />
  );
}

/** What a yes/no/unspecified answer posts: the same strings the old native select did. */
const TRI_STATE = [
  { value: "", label: "Not specified" },
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];

/** A profile form's yes / no / not-specified question: an Astryx Selector that posts "", "yes" or "no". */
export function TriStateField({ id, name, label, defaultValue }: { id: string; name: string; label: string; defaultValue: boolean | null }) {
  const { error } = useSectionField(name, id);
  const [value, setValue] = useSectionValue(defaultValue === true ? "yes" : defaultValue === false ? "no" : "", (saved) => saved[0] ?? "", name);
  return (
    <Selector id={id} htmlName={name} label={label} options={TRI_STATE} value={value}
      onChange={(next) => setValue(next ?? "")} status={error ? { type: "error", message: error } : undefined} />
  );
}
