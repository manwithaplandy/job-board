import type { ReactNode } from "react";
import { ruleMessage, type NumberRule } from "./useNumberField";
import "./admin-layout.css";

/**
 * Holds a number field in a form of the admin consoles. A field's refusal opens under the field, and a press on a button
 * (this form's, or another's) has already moved focus off the field, and so opened the refusal of the text just left,
 * before the press ends: anything that moves in between loses the press. So the refusal never takes part in the layout.
 * The slot keeps room under the field for exactly one message (as invisible generated text of the same words where the
 * form is one column, wrapping as the message will; one line where the fields sit side by side), and lays the real
 * message over it, across the form's width (not the field's narrow column). The rules are in admin-layout.css.
 */
export function NumberSlot({ rule, children }: { rule: NumberRule; children: ReactNode }) {
  return (
    <div className="admin-slot" data-reserve={ruleMessage(rule)}>
      {children}
    </div>
  );
}
