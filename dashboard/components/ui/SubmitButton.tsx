"use client";

import { Children, isValidElement, type CSSProperties, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@astryxdesign/core/Button";

/** The plain text of a label, for the Button's accessible name. */
function textOf(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) => (typeof child === "string" || typeof child === "number" ? String(child) : isValidElement<{ children?: ReactNode }>(child) ? textOf(child.props.children) : ""))
    .join("");
}

// Form submit button that reflects the enclosing <form>'s pending state via
// useFormStatus (must render inside the form): Astryx's primary Button, which while the
// server action is in flight shows its spinner, is busy (aria-busy, re-activation
// blocked, focus kept) and swaps to pendingLabel.
export function SubmitButton({
  children,
  pendingLabel,
  style,
}: {
  children: ReactNode;
  pendingLabel?: ReactNode;
  style?: CSSProperties;
}) {
  const { pending } = useFormStatus();
  const shown = pending ? pendingLabel ?? children : children;
  return (
    <Button type="submit" variant="primary" label={textOf(shown)} isLoading={pending} style={style}>
      {shown}
    </Button>
  );
}
