"use client";

import { useState } from "react";
import { TextArea, type TextAreaProps } from "@astryxdesign/core/TextArea";
import { TextInput, type TextInputProps } from "@astryxdesign/core/TextInput";

// Astryx's TextInput and TextArea are controlled and post under `htmlName`. A page that
// renders on the server and posts to a server action has no state to hold, so these keep
// it: the old `name` / `defaultValue` shape on top of Astryx's fields. The browser's own
// `required` and `minLength` are passed through too (Astryx only sets aria-required), so the
// browser still refuses an empty or too-short value before the action runs.
type Native = { required?: boolean; minLength?: number };

export type TextFieldProps = Omit<TextInputProps, "value" | "onChange" | "htmlName" | "isRequired"> &
  Native & { name: string; defaultValue?: string; onChange?: (value: string) => void };

export function TextField({ name, defaultValue = "", onChange, required, minLength, ...props }: TextFieldProps) {
  const [value, setValue] = useState(defaultValue);
  const native: Native = { required, minLength };
  return (
    <TextInput
      {...props}
      {...native}
      htmlName={name}
      isRequired={required}
      value={value}
      onChange={(next) => { setValue(next); onChange?.(next); }}
    />
  );
}

export type TextAreaFieldProps = Omit<TextAreaProps, "value" | "onChange" | "htmlName" | "isRequired"> &
  Native & { name: string; defaultValue?: string; onChange?: (value: string) => void };

export function TextAreaField({ name, defaultValue = "", onChange, required, minLength, ...props }: TextAreaFieldProps) {
  const [value, setValue] = useState(defaultValue);
  const native: Native = { required, minLength };
  return (
    <TextArea
      {...props}
      {...native}
      htmlName={name}
      isRequired={required}
      value={value}
      onChange={(next) => { setValue(next); onChange?.(next); }}
    />
  );
}
