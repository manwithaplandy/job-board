import type { ReactNode } from "react";
import { ruleMessage, type NumberRule } from "./useNumberField";
import "./admin-layout.css";

/**
 * Holds a number field in a form whose button is below it. A field's refusal opens under the field, and a press on
 * the button below it has already moved focus (and so opened the refusal of the text just left) before the press
 * ends: a button that moves in between loses the press. Where the button is below (a one-column form, or the
 * launcher always), the slot keeps the room the message needs, exactly its height, as invisible generated text of
 * the same words, and lays the real message over that room, so nothing below the field ever moves. Where the button is
 * beside the field the slot is only a wrapper. The rules are in admin-layout.css.
 */
export function NumberSlot({ rule, below = false, children }: { rule: NumberRule; /** The button is below the field at every width. */ below?: boolean; children: ReactNode }) {
  return (
    <div className={below ? "admin-slot admin-slot--below" : "admin-slot"} data-reserve={ruleMessage(rule)}>
      {children}
    </div>
  );
}
